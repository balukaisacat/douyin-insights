/**
 * lib/text.mjs —— 页面文本里抠数字的小工具。
 */
const NUM_RE = /^([0-9][0-9,]*(?:\.[0-9]+)?)\s*(万|亿|w|W|%|分钟|秒|小时)?/

export function parseNumber(raw) {
  if (raw === undefined || raw === null) return null
  const s = String(raw).replace(/,/g, '').trim()
  const m = NUM_RE.exec(s)
  if (!m) return null
  let v = Number(m[1])
  if (!Number.isFinite(v)) return null
  const unit = m[2] || ''
  if (unit === '万' || unit === 'w' || unit === 'W') v *= 10000
  if (unit === '亿') v *= 100000000
  return Math.round(v * 100) / 100
}

export function parseNumberText(text) {
  const m = /([0-9][0-9,]*(?:\.[0-9]+)?)\s*(万|亿|w|W)?/.exec(String(text || ''))
  if (!m) return null
  let v = Number(m[1].replace(/,/g, ''))
  if (!Number.isFinite(v)) return null
  if (m[2] === '万' || m[2] === 'w' || m[2] === 'W') v *= 10000
  if (m[2] === '亿') v *= 100000000
  return Math.round(v * 100) / 100
}

/** 创作者中心常见的指标标签（按长词优先匹配） */
export const METRIC_LABELS = [
  '播放量', '播放次数', '总播放量', '播放', '点赞量', '总点赞量', '点赞', '评论量', '总评论量', '评论',
  '分享量', '总分享量', '分享', '收藏量', '收藏', '净增粉丝', '粉丝净增', '新增粉丝', '吸粉量', '脱粉量',
  '总粉丝量', '粉丝数', '粉丝', '回访粉丝量', '主页访问量', '主页访问', '完播率', '5秒完播率', '2秒跳出率',
  '封面点击率', '平均播放时长', '作品数', '投稿量', '获赞', '涨粉', '互动率', '互动量',
].sort((a, b) => b.length - a.length)

/**
 * 从页面可见文本里找「指标标签 + 数字」。返回 [{ label, value, raw, line }]。
 * 标签与数字可能在同一行，也可能分成两行（创作者中心的卡片是分行渲染的）。
 */
export function extractMetrics(text) {
  const flat = String(text || '').replace(/\r/g, '')
  const lines = flat.split('\n').map((l) => l.trim()).filter(Boolean)
  const out = []
  const seen = new Set()
  const add = (label, value, raw, line) => {
    if (value === null || value === undefined) return
    if (seen.has(label)) return
    seen.add(label)
    out.push({ label, value, raw, line: String(line).slice(0, 80) })
  }
  for (const label of METRIC_LABELS) {
    let from = 0
    for (let guard = 0; guard < 30; guard++) {
      const i = flat.indexOf(label, from)
      if (i < 0) break
      from = i + label.length
      const rest = flat.slice(i + label.length, i + label.length + 60)
      const m = /^[\s:：\-–—]*([0-9][0-9,]*(?:\.[0-9]+)?\s*(?:万|亿|w|W|%|s|秒)?)/.exec(rest)
      if (m) { add(label, parseNumber(m[1]), m[1], lines.find((l) => l.includes(label)) || ''); break }
      const nextLine = rest.split('\n').map((s) => s.trim()).filter(Boolean)[0]
      if (nextLine) {
        const mm = NUM_RE.exec(nextLine)
        if (mm) { add(label, parseNumber(mm[0]), mm[0], lines.find((l) => l.includes(label)) || ''); break }
      }
    }
  }
  return out
}

const WORK_LABELS = ['播放', '点赞', '评论', '分享', '收藏', '完播率', '2秒跳出率', '吸粉量']
const WORK_UI = new Set(['编辑作品', '设置权限', '作品置顶', '取消置顶', '分享', '删除作品'])

/** 从「作品管理」页文本解析逐条作品（时长行 → 标题 → 日期 → 播放/点赞/... 成对标签） */
export function extractWorks(text) {
  const lines = String(text || '').split('\n').map((s) => s.trim()).filter(Boolean)
  const isDur = (s) => /^\d{1,2}:\d{2}$/.test(s)
  const isDate = (s) => /^\d{4}年\d{1,2}月\d{1,2}日\s+\d{1,2}:\d{2}$/.test(s)
  const works = []
  let cur = null
  for (let i = 0; i < lines.length; i++) {
    const L = lines[i]
    if (isDur(L)) {
      cur = { duration: L, title: null, publishedAt: null, stats: {} }
      const t = lines[i + 1]
      if (t && !WORK_UI.has(t) && !isDate(t) && !isDur(t) && t.length <= 200) cur.title = t
      works.push(cur)
      continue
    }
    if (!cur) continue
    if (isDate(L)) { cur.publishedAt = L; continue }
    if (WORK_LABELS.includes(L)) {
      const v = lines[i + 1]
      if (v === undefined) continue
      let num = null
      if (/^[\d.,]+\s*%$/.test(v)) num = Number(v.replace(/[%,\s]/g, ''))
      else num = parseNumber(v)
      if (num !== null && num !== undefined) cur.stats[L] = num
    }
  }
  return works.filter((w) => w.title)
}

export function metricsToMap(metrics) {
  const m = {}
  for (const it of metrics || []) if (it && it.label) m[it.label] = it.value
  return m
}

export function diffMetrics(prevMap, curMap) {
  const out = {}
  if (!prevMap || !curMap) return out
  for (const k of Object.keys(curMap)) {
    if (!(k in prevMap)) continue
    const a = prevMap[k]; const b = curMap[k]
    if (typeof a !== 'number' || typeof b !== 'number') continue
    out[k] = { from: a, to: b, delta: Math.round((b - a) * 100) / 100 }
  }
  return out
}

export function clip(s, max = 6000) {
  const t = String(s ?? '')
  return t.length > max ? t.slice(0, max) + '\n…（已截断）' : t
}
