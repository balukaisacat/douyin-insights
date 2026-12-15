/**
 * lib/config.mjs —— 插件配置：默认值 + config.json（本地优先）+ 宿主 Config 兜底。
 * 插件设置页（client.js）读写的是 config.json；DSH 原生设置表单里的值只作为「没在本地设过的键」的兜底。
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const DEFAULTS = {
  dailySnapshot: false,   // 每天自动采一次账号数据
  snapshotTime: '23:00',  // HH:MM（北京时间）
  showBrowser: true,      // 手动采集/登录时显示浏览器窗口
  frames: 9,              // douyin_video 分镜帧数（4 / 6 / 9 / 12）
}

export const CONFIG_KEYS = Object.keys(DEFAULTS)

export function normalizeConfig(raw, fallback = DEFAULTS) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const out = { ...fallback }
  for (const k of CONFIG_KEYS) if (src[k] !== undefined) out[k] = src[k]
  const asBool = (v) => v === true || v === 'true' || v === 1 || v === '1'
  out.dailySnapshot = asBool(out.dailySnapshot)
  out.showBrowser = out.showBrowser === undefined ? true : asBool(out.showBrowser)
  let t = String(out.snapshotTime ?? '23:00')
  if (!/^\d{1,2}:\d{2}$/.test(t)) t = '23:00'
  const [h, m] = t.split(':').map((x) => Number(x))
  if (!(h >= 0 && h < 24) || !(m >= 0 && m < 60)) t = '23:00'
  const tp = t.split(':')
  out.snapshotTime = String(Number(tp[0])).padStart(2, '0') + ':' + String(Number(tp[1])).padStart(2, '0')
  const f = Number(out.frames)
  out.frames = [4, 6, 9, 12].includes(f) ? f : 9
  return out
}

export function createConfigStore({ home, log }) {
  const file = join(home, 'config.json')
  const readRaw = () => { try { return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {} } catch { return {} } }
  const raw0 = readRaw()
  const touched = new Set(Array.isArray(raw0._set)
    ? raw0._set
    : Object.keys(raw0).filter((k) => k in DEFAULTS && JSON.stringify(raw0[k]) !== JSON.stringify(DEFAULTS[k])))

  function get(hostConfig) {
    const raw = readRaw()
    const out = { ...DEFAULTS }
    for (const k of CONFIG_KEYS) {
      if (touched.has(k) && raw[k] !== undefined) out[k] = raw[k]
      else if (hostConfig && hostConfig[k] !== undefined) out[k] = hostConfig[k]
      else if (raw[k] !== undefined) out[k] = raw[k]
    }
    return normalizeConfig(out)
  }

  function save(patch) {
    const cur = get()
    const next = normalizeConfig({ ...cur, ...(patch || {}) }, cur)
    for (const k of Object.keys(patch || {})) if (k in DEFAULTS) touched.add(k)
    writeFileSync(file, JSON.stringify({ ...next, _set: [...touched] }, null, 2), 'utf8')
    try { log?.(`config saved: ${JSON.stringify(patch)}`) } catch { /* 忽略 */ }
    return next
  }

  return { file, get, save, touched: () => [...touched] }
}
