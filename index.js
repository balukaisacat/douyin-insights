/**
 * dsh-douyin-ops —— host 半端
 * ============================================================================
 * 只读版抖音运营助手：
 *   · 读「创作者中心」的账号数据 / 我的作品 / 粉丝画像（打开自有 Edge 窗口，扫码登录一次）
 *   · 按关键词搜视频，读一条视频的分镜帧（ffmpeg 抽帧拼图）+ 文案 + 评论
 *   · 每 调一次账号数据 就把当次快照写进 snapshots.jsonl，并算与上次的差值
 *   · 每日自动快照（默认关，可在「设置 → 抖音运营」里开关，或 douyin_prefs 工具）
 * 不做：发布、点赞、评论、私信、群聊、ASR。不绕过验证码，不伪装指纹。
 * 数据目录：<插件目录的上一级>/douyin-ops（config.json / browser-profile / snapshots.jsonl / cache / debug / logs）
 */
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadHostDeps } from './lib/hostdeps.mjs'
import { createConfigStore, DEFAULTS } from './lib/config.mjs'
import { DouyinRuntime } from './lib/runtime.mjs'
import { loadSelectors } from './lib/selectors.mjs'
import { appendLog, dayKey, ensureDirs, hmKey, lastSnapshot, readState, writeState } from './lib/store.mjs'

const hostDeps = await loadHostDeps()
const z = hostDeps.z
const defineTool = hostDeps.defineTool

export const name = 'douyin-ops'
export const inject = ['webServer', 'tools', 'settings']

export const Config = z ? z.object({
  dailySnapshot: z.boolean().default(DEFAULTS.dailySnapshot).extra('volatile', true),
  snapshotTime: z.string().default(DEFAULTS.snapshotTime).extra('volatile', true),
  showBrowser: z.boolean().default(DEFAULTS.showBrowser).extra('volatile', true),
  frames: z.natural().default(DEFAULTS.frames).extra('volatile', true),
}) : undefined

export function apply(ctx, config) {
  // 数据目录默认放在工作区里：<插件目录的上一级>/douyin-ops
  // 可用环境变量 DSH_DOUYIN_OPS_HOME 覆盖。
  const pluginDir = dirname(fileURLToPath(import.meta.url))
  const home = process.env.DSH_DOUYIN_OPS_HOME || join(dirname(pluginDir), 'douyin-ops')
  ensureDirs(home)
  const log = (m) => appendLog(home, m)
  for (const n of hostDeps.notes || []) log('[hostdeps] ' + n)
  log('plugin mounted')

  const cfgStore = createConfigStore({ home, log })
  /** 宿主当前生效的配置：优先取 DSH 设置服务 describe() 里的 value（和 profile 层一致），拿不到再退回 apply 的 config */
  const hostConfigNow = () => {
    try {
      const rows = (typeof ctx.settings?.describe === 'function' ? ctx.settings.describe() : []) || []
      const row = rows.find((r) => r?.value && 'dailySnapshot' in r.value && 'snapshotTime' in r.value && 'showBrowser' in r.value)
      if (row) return { ...row.value }
    } catch { /* 忽略 */ }
    return null
  }
  // 注意：apply 收到的 config 里 volatile 字段是引用对象（JSON 里是 {}），不能直接当标量读；
  // 值以「设置页写的 config.json」为准，其次取 settings.describe() 的生效值，再不然用默认值。
  void config
  const getCfg = () => cfgStore.get(hostConfigNow() || {})
  try { log('config diag: ' + JSON.stringify({ row: hostConfigNow() }).slice(0, 300)) } catch { /* 忽略 */ }
  const selectors = loadSelectors()
  const runtime = new DouyinRuntime({ home, log, selectors, getCfg })

  /* ───────────────── 工具 ───────────────── */
  const safe = (v) => {
    if (v === undefined || v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v
    try { return JSON.parse(JSON.stringify(v)) } catch { return String(v) }
  }
  const textOutput = {
    schema: { type: 'object', properties: {}, additionalProperties: true },
    render: (_args, value) => [{ type: 'text', text: JSON.stringify(value ?? null, null, 2) }],
  }
  const imageOutput = {
    schema: { type: 'object', properties: {}, additionalProperties: true },
    render: (_args, value) => {
      const src = value && typeof value === 'object' ? value : { value }
      const { image, images, ...rest } = src
      const parts = [{ type: 'text', text: JSON.stringify(rest, null, 2) }]
      const refs = [...(image ? [image] : []), ...(Array.isArray(images) ? images : [])]
      for (const ref of refs) parts.push({ type: 'image', attachment: ref })
      return parts
    },
  }
  /** 图片在工具结果里是附件引用：字节先存进 ctx.get('attachments') */
  const attachImages = async (exec, images) => {
    const attachments = (typeof ctx.get === 'function' ? ctx.get('attachments') : null) || ctx.attachments
    if (!attachments?.saveImages) return { ok: false, reason: 'attachments', hint: '宿主的图片服务不可用' }
    const llm = (typeof ctx.get === 'function' ? ctx.get('llm') : null) || ctx.llm
    const routed = exec?.agent?.session?.requestHeader?.()?.config
    const provider = routed?.provider ?? exec?.agent?.options?.provider
    const model = routed?.model ?? exec?.agent?.options?.model
    if (!llm?.resolveModelInfo) return { ok: false, reason: 'model_probe', hint: '查不到模型能力' }
    let modalities
    try { modalities = (await llm.resolveModelInfo(provider, model, exec?.signal))?.inputModalities } catch (e) {
      return { ok: false, reason: 'model_probe', hint: '查模型能力失败：' + String(e?.message || e) }
    }
    if (!Array.isArray(modalities) || !modalities.includes('image')) {
      return { ok: false, reason: 'model_no_image', hint: '当前模型不支持图片输入，分镜图看不了（文案和评论照常有）' }
    }
    try {
      const refs = await attachments.saveImages(images.map((i) => ({ data: Buffer.from(i.data, 'base64'), mediaType: i.mimeType })))
      return { ok: true, refs }
    } catch (e) {
      return { ok: false, reason: 'save_failed', hint: '存图片失败：' + String(e?.message || e) }
    }
  }

  const tool = (spec) => ctx.tools.register(defineTool({
    ...spec,
    output: spec.output || textOutput,
    async execute(args, exec) {
      try { return safe(await spec.execute(args || {}, exec)) } catch (e) { return { ok: false, error: String(e?.message || e) } }
    },
  }))

  tool({
    name: 'douyin_status',
    description: '看抖音运营插件的状态：是否已登录、浏览器是否开着、上次账号数据快照的时间与账号名、每日自动快照开关（由用户在设置页或 douyin_prefs 里控制）。',
    parameters: {},
    async execute() {
      const st = await runtime.status()
      return { ...st, selectors: { ok: !selectors._error, keys: Object.keys(selectors) } }
    },
  })

  tool({
    name: 'douyin_login',
    description: '打开专用 Edge 窗口到抖音登录页，等用户用抖音 App 扫码登录（默认最多等 90 秒）。登录态保存在本机专用浏览器配置里，之后不用再扫。第一次使用必须先调它。',
    parameters: {
      waitSec: { type: 'number', description: '最多等多少秒（默认 90，最大 180）' },
    },
    async execute(args) {
      return runtime.login({ waitSec: Math.max(5, Math.min(180, Number(args.waitSec) || 90)) })
    },
  })

  tool({
    name: 'douyin_account',
    description: '读抖音「创作者中心」的账号数据（只读）。part: overview=数据总览（默认，近7/30天播放、互动率、完播率、粉丝净增等）、works=内容管理（逐条作品数据，解析成 works 数组）、home=创作首页（昵称、抖音号、关注/粉丝/获赞）、fans=粉丝数据。返回解析出的指标、与上一次快照的差值、页面可见文本和截图路径。',
    parameters: {
      part: { type: 'string', description: 'overview | works | home | fans（默认 overview）' },
    },
    async execute(args) {
      const part = ['overview', 'works', 'home', 'fans'].includes(args.part) ? args.part : 'overview'
      return runtime.collectAccount({ part, hidden: !getCfg().showBrowser, trigger: 'manual' })
    },
  })

  tool({
    name: 'douyin_my_videos',
    description: '读「作品管理」页，返回可见文本按行切开的 lines（逐条作品的标题与数据都在里面）以及解析出的指标和截图。适合复查自己最近发的作品数据。',
    parameters: {
      limit: { type: 'number', description: '最多看多少条（默认 20）' },
    },
    async execute(args) {
      return runtime.myVideos({ limit: Math.max(5, Math.min(100, Number(args.limit) || 20)) })
    },
  })

  tool({
    name: 'douyin_search',
    description: '按关键词搜抖音视频（只读）。返回 video id / 链接 / 卡片文本。可用于选题选材，再对感兴趣的调 douyin_video 细看。',
    parameters: {
      keyword: { type: 'string', required: true, description: '搜索关键词' },
      num: { type: 'number', description: '返回条数（默认 10，最大 30）' },
      sort: { type: 'string', description: '综合 | 最新 | 点赞（默认 综合）' },
    },
    async execute(args) {
      return runtime.search({
        keyword: String(args.keyword || ''),
        num: Math.max(1, Math.min(30, Number(args.num) || 10)),
        sort: ['综合', '最新', '点赞'].includes(args.sort) ? args.sort : '综合',
      })
    },
  })

  tool({
    name: 'douyin_comments',
    description: '读一条抖音视频的评论区（只读）。返回评论块文本（每条含作者/内容/点赞，按页面原有顺序）。适合看完视频后挖观众需求。',
    parameters: {
      video: { type: 'string', required: true, description: '视频链接、分享文本里的链接，或纯数字作品 id' },
      num: { type: 'number', description: '取多少条（默认 20，最大 60）' },
    },
    async execute(args) {
      return runtime.comments({ video: String(args.video || ''), num: Math.max(1, Math.min(60, Number(args.num) || 20)) })
    },
  })

  tool({
    name: 'douyin_video',
    description: '「看」一条抖音视频：下载视频 → ffmpeg 抽帧拼成带时间索引的分镜图（图片直接给你看）→ 同时返回文案、作者、互动数据、顶部评论。文案和评论之外还有画面信息。无字幕/无 ASR（本版）。6 小时内重复调用走缓存。',
    parameters: {
      video: { type: 'string', required: true, description: '视频链接 / 分享文本 / 作品 id' },
      frames: { type: 'number', description: '分镜帧数 4 / 6 / 9 / 12（默认取配置值 9）' },
      comments: { type: 'boolean', description: '是否同时读评论（默认 true）' },
      commentNum: { type: 'number', description: '附带评论条数（默认 10）' },
      force: { type: 'boolean', description: '忽略 6 小时缓存，重新下载并抽帧' },
    },
    output: imageOutput,
    async execute(args, exec) {
      const r = await runtime.video({
        video: String(args.video || ''),
        frames: args.frames !== undefined ? Number(args.frames) : undefined,
        withComments: args.comments !== false,
        commentNum: Math.max(1, Math.min(30, Number(args.commentNum) || 10)),
        force: Boolean(args.force),
      })
      if (!r.ok || !r.image) return r
      const { image, ...meta } = r
      const a = await attachImages(exec, [image])
      return a.ok
        ? { ...meta, image_attached: true, image: a.refs[0] }
        : { ...meta, image_attached: false, image_skip_reason: a.reason, hint: a.hint }
    },
  })

  tool({
    name: 'douyin_prefs',
    description: '读 / 改抖音运营插件的设置：dailySnapshot（每日自动快照，默认关）、snapshotTime（HH:MM，北京时间）、showBrowser（是否弹出浏览器窗口）、frames（分镜帧数）。不传参数 = 只查看。用户在「设置 → 抖音运营」里也有同样的开关。',
    parameters: {
      dailySnapshot: { type: 'boolean', description: '每日自动快照开关' },
      snapshotTime: { type: 'string', description: '每天几点采数据，HH:MM（北京时间）' },
      showBrowser: { type: 'boolean', description: '手动采集时是否显示浏览器窗口' },
      frames: { type: 'number', description: '分镜帧数 4 | 6 | 9 | 12' },
    },
    async execute(args) {
      const patch = {}
      for (const k of ['dailySnapshot', 'snapshotTime', 'showBrowser', 'frames']) {
        if (args[k] !== undefined && args[k] !== null) patch[k] = args[k]
      }
      if (!Object.keys(patch).length) return { ok: true, config: getCfg() }
      const saved = cfgStore.save(patch)
      try { await updateHostSettings(patch) } catch { /* 宿主设置表单写失败不影响本地 */ }
      return { ok: true, config: saved }
    },
  })

  /* ───────────────── 设置表单同步（best-effort） ───────────────── */
  async function updateHostSettings(patch) {
    const st = ctx.settings
    if (!st?.describe || typeof st.update !== 'function') return
    const rows = st.describe() || []
    const row = rows.find((r) => r?.value && 'dailySnapshot' in r.value && 'snapshotTime' in r.value && 'showBrowser' in r.value)
    if (!row?.ns) return
    try { await st.update(row.ns, patch, row.revision) } catch (e) { log('host settings update failed: ' + String(e?.message || e)) }
  }

  /* ───────────────── HTTP 接口（给设置页用） ───────────────── */
  const sendJson = (res, code, obj) => {
    try { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)) } catch { /* 忽略 */ }
  }
  const readBody = (req) => new Promise((resolve) => {
    let data = ''
    let done = false
    const finish = (v) => { if (!done) { done = true; resolve(v) } }
    req.on('data', (c) => { data += c; if (data.length > 1_000_000) { data = ''; finish({}); req.destroy() } })
    req.on('end', () => { try { finish(JSON.parse(data || '{}')) } catch { finish({}) } })
    req.on('error', () => finish({}))
  })

  let connCached = null
  let connTried = false
  const getConnection = () => {
    if (connTried) return connCached
    connTried = true
    const tries = [
      () => (typeof ctx.get === 'function' ? ctx.get('connection') : null),
      () => Reflect.get(ctx, 'connection'),
      () => (ctx.root && typeof ctx.root === 'object' ? ctx.root.connection : null),
    ]
    for (const fn of tries) {
      try {
        const c = fn()
        if (c && typeof c.requestRejection === 'function') { connCached = c; return c }
      } catch { /* 试下一个 */ }
    }
    return null
  }
  const fenceReject = (req, res) => {
    const conn = getConnection()
    if (!conn) return false
    try {
      const rej = conn.requestRejection({ headers: req.headers })
      if (rej === undefined) return false
      res.statusCode = typeof rej === 'number' ? rej : 403
      try { res.end() } catch { /* 忽略 */ }
      return true
    } catch {
      res.statusCode = 403
      try { res.end() } catch { /* 忽略 */ }
      return true
    }
  }
  const sameOriginOk = (req) => {
    try {
      const host = String(req.headers.host || '')
      if (!host) return true
      if (!/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(host)) return false
      const pick = String(req.headers.origin || req.headers.referer || '')
      if (!pick) return true
      const u = new URL(pick)
      const originAuthority = String(u.host || '').toLowerCase()
      const hostAuthority = String(host).toLowerCase()
      if (originAuthority && originAuthority === hostAuthority) return true
      const defaultPort = u.protocol === 'https:' ? '443' : '80'
      const originPort = u.port || defaultPort
      const hostPort = (host.match(/:(\d+)$/) || [])[1] || defaultPort
      return u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]'
        ? originPort === hostPort
        : false
    } catch { return false }
  }

  const handle = async (req, res, url) => {
    const p = url.pathname.replace(/^\/api\/douyin-ops/, '') || '/'
    if (req.method === 'GET' && p === '/status') return sendJson(res, 200, await runtime.status())
    if (req.method === 'GET' && p === '/config') return sendJson(res, 200, { ok: true, config: getCfg() })
    if (req.method === 'POST' && p === '/config') {
      const body = await readBody(req)
      const patch = {}
      for (const k of ['dailySnapshot', 'snapshotTime', 'showBrowser', 'frames']) {
        if (body && body[k] !== undefined) patch[k] = body[k]
      }
      if (!Object.keys(patch).length) return sendJson(res, 400, { ok: false, error: '没有可改的字段' })
      const saved = cfgStore.save(patch)
      await updateHostSettings(patch).catch(() => {})
      return sendJson(res, 200, { ok: true, config: saved })
    }
    if (req.method === 'POST' && p === '/login') {
      runtime.openLoginSerial().then((r) => log('login-open: ' + JSON.stringify(r).slice(0, 200))).catch((e) => log('login-open failed: ' + String(e?.message || e)))
      return sendJson(res, 200, { ok: true, started: true, hint: '浏览器窗口已开始打开，请在窗口里扫码' })
    }
    if (req.method === 'POST' && p === '/collect') {
      const r = await runtime.collectAccount({ part: 'overview', hidden: !getCfg().showBrowser, trigger: 'manual' })
      return sendJson(res, 200, r)
    }
    return sendJson(res, 404, { ok: false, error: 'not found' })
  }

  try {
    ctx.effect(() => ctx.webServer.register({
      kind: 'prefix',
      path: '/api/douyin-ops',
      handler: async (req, res) => {
        if (fenceReject(req, res)) return
        if (!sameOriginOk(req)) {
          try { sendJson(res, 403, { ok: false, error: '只接受本机同源请求' }) } catch { /* 忽略 */ }
          return
        }
        try { await handle(req, res, new URL(req.url, 'http://127.0.0.1')) } catch (err) {
          sendJson(res, 500, { ok: false, error: String(err?.message || err) })
        }
      },
    }), 'douyin-ops: /api/douyin-ops 路由')
  } catch (e) { log('HTTP 路由没挂上：' + String(e?.message || e)) }

  /* ───────────────── 每日自动快照定时器 ───────────────── */
  let tickBusy = false
  const tick = async () => {
    if (tickBusy) return
    const cfg = getCfg()
    if (!cfg.dailySnapshot) return
    if (hmKey() < cfg.snapshotTime) return
    const last = lastSnapshot(home, 'overview')
    if (last && last.date === dayKey()) return
    if (runtime.busy) return
    tickBusy = true
    try {
      const r = await runtime.collectAccount({ part: 'overview', hidden: true, trigger: 'daily' })
      if (!r.ok) {
        writeState(home, { auto: { at: new Date().toISOString(), ok: false, error: r.error || r.hint || 'failed' } })
        log('daily snapshot failed: ' + String(r.error || r.hint || ''))
      } else {
        log('daily snapshot ok')
      }
    } catch (e) {
      writeState(home, { auto: { at: new Date().toISOString(), ok: false, error: String(e?.message || e) } })
      log('daily snapshot crashed: ' + String(e?.message || e))
    } finally {
      tickBusy = false
    }
  }
  try {
    const timer = setInterval(() => { tick().catch(() => {}) }, 60 * 1000)
    timer.unref?.()
    ctx.effect(() => () => { clearInterval(timer) }, 'douyin-ops: 定时器')
  } catch (e) { log('定时器没挂上：' + String(e?.message || e)) }
  ctx.effect(() => () => { runtime.dispose().catch(() => {}) }, 'douyin-ops: 关闭浏览器')

  const st0 = readState(home)
  log(`已挂载：家=${home} 已登录=${st0.loggedIn === true} 自动快照=${getCfg().dailySnapshot ? getCfg().snapshotTime : '关'}`)
}
