/**
 * lib/store.mjs —— 家目录下的持久化：快照、状态、日志、调试快照。
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export function ensureDirs(home) {
  for (const d of ['', 'logs', 'cache', 'cache/video', 'cache/frames', 'debug', 'drafts']) {
    mkdirSync(join(home, d), { recursive: true })
  }
}

const SH = 'Asia/Shanghai'
export function dayKey(date = new Date()) {
  try {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: SH, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
  } catch { return date.toISOString().slice(0, 10) }
}
export function hmKey(date = new Date()) {
  try {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: SH, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date)
  } catch { return date.toISOString().slice(11, 16) }
}
export function nowIso() { return new Date().toISOString() }
export function stampForFile(date = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: SH, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).format(date).replace(/[ T]/g, '-').replace(/:/g, '')
}

export function appendLog(home, message) {
  try {
    ensureDirs(home)
    const line = `[${nowIso()}] ${message}\n`
    appendFileSync(join(home, 'logs', 'plugin.log'), line, 'utf8')
  } catch { /* 日志失败不影响主流程 */ }
}

/* ---------- snapshots.jsonl ---------- */
export function snapshotsPath(home) { return join(home, 'snapshots.jsonl') }

export function appendSnapshot(home, record) {
  appendFileSync(snapshotsPath(home), JSON.stringify(record) + '\n', 'utf8')
  return record
}

export function readSnapshots(home, limit = 200) {
  try {
    const p = snapshotsPath(home)
    if (!existsSync(p)) return []
    const lines = readFileSync(p, 'utf8').split('\n').filter(Boolean)
    const out = []
    for (const line of lines.slice(-limit)) {
      try { out.push(JSON.parse(line)) } catch { /* 坏行跳过 */ }
    }
    return out
  } catch { return [] }
}

export function lastSnapshot(home, part = null) {
  const all = readSnapshots(home, 400)
  for (let i = all.length - 1; i >= 0; i--) {
    if (!part || all[i].part === part) return all[i]
  }
  return null
}

export function previousSamePart(home, part, beforeTs) {
  const all = readSnapshots(home, 400)
  let out = null
  for (const s of all) {
    if (s.part !== part) continue
    if (beforeTs && String(s.ts) >= String(beforeTs)) continue
    out = s
  }
  return out
}

/* ---------- state.json（登录态、自动快照上次结果） ---------- */
export function readState(home) {
  try {
    const p = join(home, 'state.json')
    if (!existsSync(p)) return {}
    return JSON.parse(readFileSync(p, 'utf8')) || {}
  } catch { return {} }
}
export function writeState(home, patch) {
  const next = { ...readState(home), ...patch }
  try { writeFileSync(join(home, 'state.json'), JSON.stringify(next, null, 2), 'utf8') } catch { /* 忽略 */ }
  return next
}
