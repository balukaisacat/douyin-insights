/**
 * lib/selectors.mjs —— 读取 selectors.json，提供「候选定位器」工具函数。
 */
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))

export function loadSelectors() {
  try {
    return JSON.parse(readFileSync(join(HERE, 'selectors.json'), 'utf8'))
  } catch (e) {
    return { _error: String(e?.message || e) }
  }
}

export function asArray(v) {
  if (Array.isArray(v)) return v.filter(Boolean)
  if (v === undefined || v === null) return []
  return [v]
}

/** 返回第一个在页面上存在（count>0）的候选定位器；找不到返回 null */
export async function firstLocator(page, candidates, { timeout = 1500 } = {}) {
  for (const sel of asArray(candidates)) {
    try {
      const loc = page.locator(sel).first()
      const n = await loc.count()
      if (n > 0) return loc
    } catch { /* 试下一个 */ }
  }
  return null
}

export async function clickIfVisible(page, candidates) {
  const loc = await firstLocator(page, candidates)
  if (!loc) return false
  try {
    await loc.click({ timeout: 2500 })
    return true
  } catch {
    try { await loc.click({ timeout: 2500, force: true }); return true } catch { return false }
  }
}

export async function textIfPresent(page, candidates) {
  const loc = await firstLocator(page, candidates)
  if (!loc) return null
  try { return (await loc.innerText({ timeout: 2000 })).trim() } catch { return null }
}

/** 页面可见文本（body.innerText），压缩空行 */
export async function pageText(page, max = 8000) {
  let t = ''
  try {
    t = await page.evaluate(() => (document.body?.innerText || '').replace(/\u00a0/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim())
  } catch { t = '' }
  return t.length > max ? t.slice(0, max) + '\n…（已截断）' : t
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
