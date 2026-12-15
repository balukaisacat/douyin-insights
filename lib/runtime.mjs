/**
 * lib/runtime.mjs —— 所有只读操作的实现：账号数据（创作者中心）、我的作品、搜索、评论、
 * 单条视频（分镜帧 + 元数据 + 评论）。全部串行；同一时间只允许一个任务。
 */
import { existsSync, readFileSync, writeFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { DouyinBrowser } from './browser.mjs'
import { asArray, clickIfVisible, firstLocator, pageText, sleep, textIfPresent } from './selectors.mjs'
import { appendSnapshot, dayKey, lastSnapshot, previousSamePart, readState, stampForFile, writeState } from './store.mjs'
import { clip, diffMetrics, extractMetrics, extractWorks, metricsToMap, parseNumberText } from './text.mjs'
import { makeContactSheet, resolveFfmpeg } from './frames.mjs'

const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const CACHE_TTL_MS = 6 * 60 * 60 * 1000

export class DouyinRuntime {
  constructor({ home, log, selectors, getCfg }) {
    this.home = home
    this.log = log || (() => {})
    this.sel = selectors || {}
    this.getCfg = getCfg || (() => ({}))
    this.busy = false
    this.browser = new DouyinBrowser({ userDataDir: join(home, 'browser-profile'), log: this.log })
  }

  /* ───────────── 基础 ───────────── */
  async _serial(label, fn) {
    if (this.busy) return { ok: false, error: '有另一个抖音任务正在执行，请稍后再试', busy: true }
    this.busy = true
    const t0 = Date.now()
    try {
      const r = await fn()
      this.log(`${label}: done in ${Date.now() - t0}ms ok=${r?.ok !== false}`)
      return r
    } catch (e) {
      this.log(`${label}: failed ${String(e?.stack || e).slice(0, 400)}`)
      return { ok: false, error: String(e?.message || e) }
    } finally {
      this.busy = false
    }
  }

  _manualHidden() { return !this.getCfg().showBrowser }

  async _launch(hidden) {
    if (this.browser.running) return this.browser.page
    await this.browser.launch({ hidden: Boolean(hidden) })
    return this.browser.page
  }

  async _debug(page, label) {
    try {
      const base = join(this.home, 'debug', stampForFile() + '-' + label)
      await page.screenshot({ path: base + '.png' })
      try { writeFileSync(base + '.html', await page.content(), 'utf8') } catch { /* 忽略 */ }
      return { png: base + '.png', html: base + '.html' }
    } catch { return null }
  }

  async status() {
    const cfg = this.getCfg()
    const state = readState(this.home)
    const running = this.browser.running
    let loggedIn = state.loggedIn === true
    if (running) {
      const live = await this.browser.isLoggedIn().catch(() => false)
      if (live !== state.loggedIn) writeState(this.home, { loggedIn: live })
      loggedIn = live
    }
    const last = lastSnapshot(this.home)
    return {
      ok: true,
      loggedIn,
      browserRunning: running,
      browserHidden: running ? this.browser.hidden : null,
      nickname: state.nickname || null,
      lastAccountAt: last ? last.ts : null,
      auto: state.auto || null,
      busy: this.busy,
      config: cfg,
      home: this.home,
    }
  }

  /* ───────────── 登录 ───────────── */
  async openLoginSerial() { return this._serial('login-open', () => this.openLogin()) }

  async openLogin() {
    // 登录必须让人看见窗口：如果后台正以无头模式跑着，先关掉重开一个可见窗口
    if (this.browser.running && this.browser.hidden) { try { await this.browser.close() } catch { /* 忽略 */ } }
    const page = await this._launch(false)
    try { await page.goto(this.sel.home?.url || 'https://www.douyin.com/', { waitUntil: 'domcontentloaded', timeout: 45000 }) } catch { /* 忽略 */ }
    await sleep(2500)
    const logged = await this.browser.isLoggedIn()
    if (!logged) {
      for (const t of asArray(this.sel.home?.loginButtonTexts)) {
        try {
          const loc = page.getByText(t, { exact: true }).first()
          if (await loc.count() > 0) { await loc.click({ timeout: 2500 }); await sleep(1200); break }
        } catch { /* 试下一个 */ }
      }
    }
    writeState(this.home, { loggedIn: logged })
    return {
      ok: true,
      loggedIn: logged,
      hint: logged ? '已经登录过了' : '浏览器窗口已打开，请在窗口里用抖音 App 扫码登录（可能要手机验证）；登录后告诉我一声。',
    }
  }

  async login({ waitSec = 90 } = {}) {
    return this._serial('login', async () => {
      const opened = await this.openLogin()
      if (opened.loggedIn) return { ok: true, loggedIn: true, state: 'logged_in' }
      const t0 = Date.now()
      while (Date.now() - t0 < waitSec * 1000) {
        await sleep(2000)
        if (!this.browser.running) return { ok: false, loggedIn: false, error: '浏览器窗口被关闭了' }
        if (await this.browser.isLoggedIn()) {
          writeState(this.home, { loggedIn: true })
          return { ok: true, loggedIn: true, state: 'logged_in' }
        }
      }
      return { ok: true, loggedIn: false, state: 'waiting', hint: '还没检测到登录：扫码完成后调 douyin_status 看看，或再让我检查一次。' }
    })
  }

  /* ───────────── 创作者中心 ───────────── */
  async _gotoCreator(page, part) {
    const c = this.sel.creator || {}
    const notes = []
    for (const u of asArray(c.directUrls?.[part])) {
      try {
        const resp = await page.goto(u, { waitUntil: 'domcontentloaded', timeout: 45000 })
        await sleep(1800)
        if (resp && resp.status() < 400 && !/login/i.test(page.url())) {
          notes.push('opened ' + u)
          return { notes }
        }
        notes.push(`direct url not usable: ${u} status=${resp ? resp.status() : '?'}`)
      } catch (e) { notes.push(`direct url failed: ${String(e?.message || e).slice(0, 80)}`) }
    }
    try { await page.goto(c.base || 'https://creator.douyin.com/', { waitUntil: 'domcontentloaded', timeout: 45000 }) } catch { /* 忽略 */ }
    await sleep(2800)
    if (/login/i.test(page.url())) return { notes: [...notes, '需要登录'] }
    for (const t of asArray(c.navText?.[part])) {
      try {
        const loc = page.getByText(t, { exact: true }).first()
        if (await loc.count() > 0) {
          await loc.click({ timeout: 3000 })
          notes.push('clicked nav: ' + t)
          await sleep(2500)
          return { notes }
        }
      } catch { /* 试下一个 */ }
    }
    notes.push('没找到入口（创作者中心可能改版，需要校准 selectors.json 的 creator 段）')
    return { notes }
  }

  _nicknameFromText(text) {
    const m = /(?:你好|您好|欢迎)[，,\s]*([^\n，,]{1,24})/.exec(text || '')
    return m ? m[1].trim() : null
  }

  async _collectAccount({ part = 'overview', hidden = false, trigger = 'manual' }) {
    const page = await this._launch(hidden)
    if (!(await this.browser.isLoggedIn())) {
      writeState(this.home, { loggedIn: false })
      return { ok: false, needLogin: true, error: '还没登录抖音', hint: '调 douyin_login，扫码后重试' }
    }
    writeState(this.home, { loggedIn: true })
    const nav = await this._gotoCreator(page, part)
    await sleep(3500)
    const url = page.url()
    let text = await pageText(page, 12000)
    if (/加载中|请稍候/.test(text)) { await sleep(2500); text = await pageText(page, 12000) }
    if (/login/i.test(url) || /扫码登录|登录后查看|请先登录/.test(text.slice(0, 400))) {
      return { ok: false, needLogin: true, error: '创作者中心要求重新登录', url, notes: nav.notes }
    }
    const metrics = extractMetrics(text)
    let nickname = (await textIfPresent(page, this.sel.creator?.nickname)) || this._nicknameFromText(text)
    let douyinId = null
    const idMatch = /抖音号[:：]\s*([0-9A-Za-z_.\-]+)/.exec(text)
    if (idMatch) {
      douyinId = idMatch[1]
      if (!nickname) {
        const i = text.indexOf('抖音号')
        if (i > 0) {
          const before = text.slice(0, i).trim().split('\n').map((s) => s.trim()).filter(Boolean)
          const cand = before[before.length - 1]
          if (cand && cand.length <= 30) nickname = cand
        }
      }
    }
    const ts = new Date().toISOString()
    const record = { ts, date: dayKey(), part, trigger, url, nickname: nickname || null, douyinId: douyinId || null, metrics: metricsToMap(metrics) }
    const lines = text.split('\n').map((s) => s.trim()).filter(Boolean)
    const works = part === 'works' ? extractWorks(text) : undefined
    if (part === 'works') { record.lines = lines.slice(0, 150); record.works = works }
    appendSnapshot(this.home, record)
    const prev = previousSamePart(this.home, part, ts)
    const deltas = prev ? diffMetrics(prev.metrics, record.metrics) : {}
    const shot = await this._debug(page, 'account-' + part)
    const st = readState(this.home)
    const nextState = { loggedIn: true, nickname: nickname || st.nickname || null, douyinId: douyinId || st.douyinId || null, lastAccountAt: ts }
    if (trigger === 'daily') nextState.auto = { at: ts, ok: true, part }
    writeState(this.home, nextState)
    return {
      ok: true,
      part,
      url,
      collectedAt: ts,
      nickname: nickname || null,
      douyinId: douyinId || null,
      metrics,
      deltas: prev ? deltas : null,
      prevAt: prev ? prev.ts : null,
      lines: part === 'works' ? lines.slice(0, 60) : undefined,
      works: part === 'works' ? works : undefined,
      pageText: clip(text, 6000),
      screenshot: shot?.png || null,
      notes: nav.notes,
      hint: metrics.length ? undefined : '页面上没解析出数字：可能是没加载完或页面改版，先看 pageText 和截图。',
    }
  }

  async collectAccount(opts = {}) {
    return this._serial('account', () => this._collectAccount(opts))
  }

  async myVideos({ limit = 20 } = {}) {
    return this._serial('my-videos', async () => {
      const r = await this._collectAccount({ part: 'works', hidden: this._manualHidden(), trigger: 'manual' })
      if (!r.ok) return r
      const works = (r.works || []).slice(0, Math.max(1, limit))
      return {
        ok: true,
        count: works.length,
        works,
        lines: (r.lines || []).slice(0, Math.max(20, limit * 4)),
        metrics: r.metrics,
        pageText: clip(r.pageText || '', 7000),
        screenshot: r.screenshot,
        notes: r.notes,
        hint: works.length ? undefined : '没解析出作品行：看 lines / 截图，把页面结构发我校准。',
      }
    })
  }

  /* ───────────── 搜索 ───────────── */
  async search({ keyword, num = 10, sort = '综合' } = {}) {
    return this._serial('search', async () => {
      const page = await this._launch(this._manualHidden())
      if (!(await this.browser.isLoggedIn())) {
        writeState(this.home, { loggedIn: false })
        return { ok: false, needLogin: true, error: '还没登录抖音', hint: '调 douyin_login，扫码后重试' }
      }
      const tpl = this.sel.search?.urlTemplate || 'https://www.douyin.com/search/{kw}?type=video'
      const url = tpl.replace('{kw}', encodeURIComponent(String(keyword || '')))
      try { await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 }) } catch { /* 忽略 */ }
      await sleep(3500)
      if (sort && sort !== '综合') {
        for (const t of asArray(this.sel.search?.sortTexts?.[sort])) {
          try {
            const loc = page.getByText(t, { exact: true }).first()
            if (await loc.count() > 0) { await loc.click({ timeout: 2500 }); await sleep(2200); break }
          } catch { /* 试下一个 */ }
        }
      }
      let raw = []
      try {
        raw = await page.$$eval(this.sel.search?.videoLink || "a[href*='/video/']", (els) =>
          els.map((a) => ({ href: a.href, text: (a.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 200) })))
      } catch { raw = [] }
      const seen = new Set()
      const items = []
      for (const a of raw) {
        const m = /\/video\/(\d+)/.exec(a.href || '')
        if (!m) continue
        if (seen.has(m[1])) continue
        seen.add(m[1])
        items.push({ id: m[1], url: 'https://www.douyin.com/video/' + m[1], card: a.text })
        if (items.length >= Math.max(1, Math.min(num, 30))) break
      }
      const text = await pageText(page, 2500)
      const shot = await this._debug(page, 'search')
      return {
        ok: true, keyword, sort, pageUrl: page.url(), count: items.length, items,
        pageText: text, screenshot: shot?.png || null,
        hint: items.length ? undefined : '没抓到视频链接：可能搜索页需要登录或改版了，截图存在 debug/，可以发我校准。',
      }
    })
  }

  /* ───────────── 视频 / 评论 ───────────── */
  _videoIdFromInput(input) {
    const s = String(input || '').trim()
    const m = /(?:video|note)\/(\d+)/.exec(s)
    if (m) return m[1]
    if (/^\d{6,}$/.test(s)) return s
    return null
  }

  async _openVideo(page, input) {
    let id = this._videoIdFromInput(input)
    if (!id) {
      const m = /https?:\/\/[^\s"'<>]+/.exec(String(input || ''))
      if (m) {
        try { await page.goto(m[0], { waitUntil: 'domcontentloaded', timeout: 45000 }) } catch { /* 忽略 */ }
        await sleep(2500)
        id = this._videoIdFromInput(page.url())
      }
    }
    if (!id) return null
    if (!page.url().includes(id)) {
      try { await page.goto('https://www.douyin.com/video/' + id, { waitUntil: 'domcontentloaded', timeout: 45000 }) } catch { /* 忽略 */ }
      await sleep(2800)
    }
    return id
  }

  _parseRouter(html) {
    const s = String(html || '')
    const idx = s.indexOf('_ROUTER_DATA')
    if (idx < 0) return null
    const eq = s.indexOf('=', idx)
    if (eq < 0) return null
    const start = s.indexOf('{', eq)
    if (start < 0) return null
    let depth = 0; let inStr = false; let esc = false
    for (let i = start; i < s.length; i++) {
      const ch = s[i]
      if (inStr) {
        if (esc) esc = false
        else if (ch === '\\') esc = true
        else if (ch === '"') inStr = false
        continue
      }
      if (ch === '"') { inStr = true; continue }
      if (ch === '{') depth++
      else if (ch === '}') {
        depth--
        if (depth === 0) {
          try { return JSON.parse(s.slice(start, i + 1)) } catch { return null }
        }
      }
    }
    return null
  }

  _findVideoItem(root) {
    const q = [root]
    let guard = 0
    while (q.length && guard++ < 8000) {
      const cur = q.shift()
      if (!cur || typeof cur !== 'object') continue
      if (cur.video && cur.video.play_addr && Array.isArray(cur.video.play_addr.url_list)) return cur
      if (Array.isArray(cur)) { for (const x of cur) if (x && typeof x === 'object') q.push(x); continue }
      for (const v of Object.values(cur)) if (v && typeof v === 'object') q.push(v)
    }
    return null
  }

  async _shareData(page, id) {
    const ua = this.sel.userAgent?.mobile || DEFAULT_UA
    let html = ''
    try {
      const resp = await this.browser.context.request.get('https://www.iesdouyin.com/share/video/' + id + '/', {
        headers: { 'user-agent': ua, referer: 'https://www.douyin.com/' }, timeout: 30000,
      })
      if (resp.ok()) html = await resp.text()
    } catch { /* 试页面 */ }
    let data = this._parseRouter(html)
    if (!data) {
      try {
        const scriptText = await page.evaluate(() => {
          for (const s of document.scripts) {
            const t = s.textContent || ''
            if (t.includes('_ROUTER_DATA')) return t
          }
          return ''
        })
        data = this._parseRouter(scriptText)
      } catch { /* 忽略 */ }
    }
    const item = data ? this._findVideoItem(data) : null
    if (!item) return null
    const urls = item.video?.play_addr?.url_list || []
    return {
      playUrls: urls.map((u) => String(u).replace('playwm', 'play')),
      desc: item.desc || item.video?.desc || null,
      author: item.author?.nickname || null,
      duration: item.video?.duration ? Number(item.video.duration) / 1000 : null,
      statistics: item.statistics || null,
    }
  }

  async _downloadVideo(playUrl, dest) {
    const resp = await this.browser.context.request.get(playUrl, {
      headers: { referer: 'https://www.douyin.com/', 'user-agent': DEFAULT_UA }, timeout: 120000,
    })
    if (!resp.ok()) throw new Error('HTTP ' + resp.status())
    const buf = await resp.body()
    if (!buf || buf.length < 20000) throw new Error('下载内容太小（' + (buf ? buf.length : 0) + 'B）')
    writeFileSync(dest, buf)
    return buf.length
  }

  async _readComments(page, num) {
    const sel = this.sel.video || {}
    const grab = async () => {
      for (const s of asArray(sel.commentItem)) {
        try {
          const loc = page.locator(s)
          const n = await loc.count()
          if (!n) continue
          const out = []
          for (let i = 0; i < Math.min(n, num); i++) {
            try {
              const t = (await loc.nth(i).innerText({ timeout: 1200 })).trim()
              if (t) out.push(t.replace(/\n{2,}/g, '\n').slice(0, 500))
            } catch { /* 跳过 */ }
          }
          if (out.length) return out
        } catch { /* 试下一个选择器 */ }
      }
      return []
    }
    let items = await grab()
    if (items.length < num) {
      const panel = await firstLocator(page, sel.commentPanel)
      if (!panel) await clickIfVisible(page, sel.commentIcon)
      await sleep(1500)
      items = await grab()
      for (let k = 0; k < 3 && items.length && items.length < num; k++) {
        try { await page.mouse.wheel(0, 1400) } catch { /* 忽略 */ }
        await sleep(1000)
        items = await grab()
      }
    }
    const seen = new Set()
    const out = []
    for (const t of items) {
      if (seen.has(t)) continue
      seen.add(t)
      out.push({ text: t, lines: t.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 10) })
    }
    return out.slice(0, num)
  }

  async comments({ video, num = 20 } = {}) {
    return this._serial('comments', async () => {
      const page = await this._launch(this._manualHidden())
      if (!(await this.browser.isLoggedIn())) {
        writeState(this.home, { loggedIn: false })
        return { ok: false, needLogin: true, error: '还没登录抖音', hint: '调 douyin_login，扫码后重试' }
      }
      const id = await this._openVideo(page, video)
      if (!id) return { ok: false, error: '没认出视频 id 或链接' }
      await sleep(1800)
      const items = await this._readComments(page, Math.max(1, Math.min(num, 60)))
      const text = await pageText(page, 2500)
      const shot = items.length ? null : await this._debug(page, 'comments')
      return {
        ok: items.length > 0, video: id, url: 'https://www.douyin.com/video/' + id, count: items.length, items,
        pageText: text, screenshot: shot?.png || null,
        hint: items.length ? undefined : '评论区没读出来：可能要校准 selectors.json 里 video.commentItem，截图已存 debug/',
      }
    })
  }

  async video({ video, frames, withComments = true, commentNum = 10, force = false } = {}) {
    const cfg = this.getCfg()
    const wantFrames = [4, 6, 9, 12].includes(Number(frames)) ? Number(frames) : cfg.frames
    const notes = []
    let id = this._videoIdFromInput(video)
    const videoFile = () => join(this.home, 'cache', 'video', id + '.mp4')
    const sheetPath = () => join(this.home, 'cache', 'frames', `${id}_${wantFrames}.jpg`)
    const cachePath = () => join(this.home, 'cache', 'video', id + '.json')

    const cachedRead = () => {
      try {
        if (!id) return null
        if (force) return null
        if (!existsSync(cachePath()) || !existsSync(sheetPath())) return null
        if (Date.now() - statSync(cachePath()).mtimeMs > CACHE_TTL_MS) return null
        const meta = JSON.parse(readFileSync(cachePath(), 'utf8'))
        return { ...meta, cached: true, image: { mimeType: 'image/jpeg', data: readFileSync(sheetPath()).toString('base64') } }
      } catch { return null }
    }

    return this._serial('video', async () => {
      const hit = cachedRead()
      if (hit) return hit
      const page = await this._launch(this._manualHidden())
      if (!(await this.browser.isLoggedIn())) {
        writeState(this.home, { loggedIn: false })
        return { ok: false, needLogin: true, error: '还没登录抖音', hint: '调 douyin_login，扫码后重试' }
      }
      id = await this._openVideo(page, video)
      if (!id) return { ok: false, error: '没认出视频 id 或链接' }
      const hit2 = cachedRead()
      if (hit2) return hit2

      const sel = this.sel.video || {}
      const descSel = await textIfPresent(page, sel.desc)
      const authorSel = await textIfPresent(page, sel.author)
      const likeSel = await textIfPresent(page, sel.likeCount)
      const commentCntSel = await textIfPresent(page, sel.commentCount)
      const visible = await pageText(page, 5000)

      const share = await this._shareData(page, id)
      const desc = descSel || share?.desc || null
      const author = authorSel || share?.author || null
      const stats = {}
      if (likeSel) stats.like = parseNumberText(likeSel)
      if (commentCntSel) stats.comment = parseNumberText(commentCntSel)
      if (share?.statistics) {
        const st = share.statistics
        if (st.digg_count !== undefined && stats.like === undefined) stats.like = Number(st.digg_count)
        if (st.comment_count !== undefined && stats.comment === undefined) stats.comment = Number(st.comment_count)
        if (st.share_count !== undefined) stats.share = Number(st.share_count)
        if (st.collect_count !== undefined) stats.collect = Number(st.collect_count)
        if (st.play_count !== undefined) stats.play = Number(st.play_count)
      }

      // 下载 + 抽帧
      let sheetInfo = null
      const dest = videoFile()
      if (!existsSync(dest) || force) {
        const playUrl = (share?.playUrls || []).find(Boolean)
        if (playUrl) {
          try {
            const size = await this._downloadVideo(playUrl, dest)
            notes.push(`视频已下载 ${(size / 1024 / 1024).toFixed(1)}MB`)
          } catch (e) {
            notes.push('下载失败：' + String(e?.message || e).slice(0, 120))
            try {
              const src = await page.evaluate(() => { const v = document.querySelector('video'); return v ? (v.currentSrc || v.src || '') : '' })
              if (src && /^https?:/i.test(src)) {
                await this._downloadVideo(src, dest)
                notes.push('改用页面里的视频地址下载')
              }
            } catch (e2) { notes.push('备用地址也失败：' + String(e2?.message || e2).slice(0, 80)) }
          }
        } else {
          notes.push('没拿到无水印播放地址（分享页结构可能变了）')
        }
      } else notes.push('用缓存的视频文件')

      if (existsSync(dest)) {
        const ffmpeg = await resolveFfmpeg()
        if (!ffmpeg) notes.push('没找到 ffmpeg，无法抽帧')
        else {
          const r = await makeContactSheet({ ffmpeg, file: dest, count: wantFrames, outPath: sheetPath() })
          if (r.ok) sheetInfo = r
          else notes.push('抽帧失败：' + (r.error || ''))
        }
      }

      const comments = withComments ? await this._readComments(page, Math.max(1, Math.min(commentNum, 30))) : []
      const meta = {
        ok: true,
        id,
        url: 'https://www.douyin.com/video/' + id,
        title: await page.title(),
        desc,
        author,
        stats,
        duration: sheetInfo?.duration ?? (share?.duration || null),
        frameTimes: sheetInfo?.frameTimes || null,
        sheetPath: sheetInfo?.outPath || null,
        comments,
        pageText: clip(visible, 1800),
        notes,
        fetchedAt: new Date().toISOString(),
        frameLayout: wantFrames,
      }
      try { writeFileSync(cachePath(), JSON.stringify(meta, null, 2), 'utf8') } catch { /* 忽略 */ }
      if (!sheetInfo) {
        const shot = await this._debug(page, 'video-' + id)
        meta.screenshot = shot?.png || null
        return meta
      }
      return { ...meta, image: { mimeType: 'image/jpeg', data: readFileSync(sheetInfo.outPath).toString('base64') } }
    })
  }

  async dispose() {
    try { await this.browser.close() } catch { /* 忽略 */ }
  }
}
