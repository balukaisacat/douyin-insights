/**
 * lib/frames.mjs —— 用 ffmpeg 抽帧拼成带时间戳索引的分镜图。
 * 只依赖本机 ffmpeg（PATH 里有就用 PATH 的，没有试常见安装路径）。
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'

const CANDIDATES = [
  process.env.FFMPEG_PATH,
  'ffmpeg',
  'D:/tools/ffmpeg/bin/ffmpeg.exe',
  'C:/ffmpeg/bin/ffmpeg.exe',
  '/usr/bin/ffmpeg',
  '/usr/local/bin/ffmpeg',
].filter(Boolean)

let cachedFfmpeg = null

function run(cmd, args, { timeoutMs = 120000 } = {}) {
  return new Promise((resolve) => {
    let stdout = ''; let stderr = ''
    let child
    try { child = spawn(cmd, args, { windowsHide: true }) } catch (e) { resolve({ code: -1, stdout: '', stderr: String(e?.message || e) }); return }
    const timer = setTimeout(() => { try { child.kill() } catch { /* 忽略 */ } }, timeoutMs)
    child.stdout?.on('data', (d) => { stdout += d })
    child.stderr?.on('data', (d) => { stderr += d })
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, stdout, stderr: stderr + String(e?.message || e) }) })
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? -1, stdout, stderr }) })
  })
}

export async function resolveFfmpeg() {
  if (cachedFfmpeg) return cachedFfmpeg
  for (const c of CANDIDATES) {
    if (c !== 'ffmpeg' && !existsSync(c)) continue
    const r = await run(c, ['-version'], { timeoutMs: 10000 })
    if (r.code === 0) { cachedFfmpeg = c; return c }
  }
  return null
}

export async function probeDuration(ffmpeg, file) {
  const r = await run(ffmpeg, ['-hide_banner', '-i', file], { timeoutMs: 30000 })
  const m = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(r.stderr || '')
  if (!m) return null
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])
}

export const TILE_LAYOUT = { 4: [2, 2], 6: [3, 2], 9: [3, 3], 12: [4, 3] }

/**
 * 抽 count 帧、按 cols×rows 拼成一张 jpg。
 * @returns {{ok:boolean, outPath?:string, duration?:number|null, frameTimes?:number[], error?:string}}
 */
export async function makeContactSheet({ ffmpeg, file, count = 9, outPath }) {
  const n = TILE_LAYOUT[count] ? count : 9
  const [cols, rows] = TILE_LAYOUT[n]
  const duration = await probeDuration(ffmpeg, file)
  if (!duration || !(duration > 0)) return { ok: false, error: '读不出视频时长（文件损坏或格式不支持）' }
  const fps = Math.max(0.01, n / duration)
  const vf = `fps=${fps.toFixed(4)},scale=480:-2,tile=${cols}x${rows}`
  const r = await run(ffmpeg, ['-y', '-loglevel', 'error', '-i', file, '-vf', vf, '-frames:v', '1', '-q:v', '4', outPath], { timeoutMs: 180000 })
  if (r.code !== 0 || !existsSync(outPath)) {
    return { ok: false, error: '抽帧失败：' + (r.stderr || '').slice(0, 300), duration }
  }
  const frameTimes = []
  for (let i = 0; i < n; i++) frameTimes.push(Math.round((i * duration / n) * 10) / 10)
  return { ok: true, outPath, duration: Math.round(duration * 10) / 10, frameTimes }
}
