/**
 * lib/hostdeps.mjs —— 从宿主那棵树里取 @deepseek-ai/dsh-tools 的 defineTool
 * 以及 @deepseek-ai/schemastery 的 z（拿不到就退到自己的依赖 / 本地等价实现）。
 * 思路参考 dsh-bili-scroll 的 lib/hostdeps.mjs（MIT）：宿主树优先、自己依赖兜底、
 * schemastery 彻底拿不到时插件照样加载（只是没有 Config）。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

const SELF_MODULES = join(dirname(fileURLToPath(import.meta.url)), '..', 'node_modules', '@deepseek-ai')

export function candidateRoots() {
  const out = []
  const push = (p) => { if (p && !out.includes(p)) out.push(p) }
  push(process.env.DSH_HOST_MODULES)
  // ① 宿主进程入口往上找 node_modules（这台机器 dsh 装在 D:\environment\node\node_global）
  try {
    const entry = process.argv[1]
    if (entry) {
      let dir = dirname(entry)
      for (let i = 0; i < 8; i++) {
        push(join(dir, 'node_modules', '@deepseek-ai'))
        push(join(dir, 'node_modules', '@deepseek-ai', 'dsh', 'node_modules', '@deepseek-ai'))
        const up = dirname(dir)
        if (up === dir) break
        dir = up
      }
    }
  } catch { /* 忽略 */ }
  // ② 按 Node 的模块解析规则从宿主入口解析
  try {
    const entry = process.argv[1] || process.cwd()
    const req = createRequire(entry)
    try {
      const pkgPath = req.resolve('@deepseek-ai/dsh/package.json')
      push(join(dirname(pkgPath), 'node_modules', '@deepseek-ai'))
    } catch { /* 忽略 */ }
  } catch { /* 忽略 */ }
  // ③ 老路径
  const appdata = process.env.APPDATA
  if (appdata) {
    const npm = join(appdata, 'npm', 'node_modules')
    push(join(npm, '@deepseek-ai', 'dsh', 'node_modules', '@deepseek-ai'))
    push(join(npm, '@deepseek-ai'))
  }
  // ④ profile 树（别的插件 hoist 出来的）
  try {
    const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')
    for (const p of readdirSync(join(dshHome, 'profiles'))) {
      push(join(dshHome, 'profiles', p, 'node_modules', '@deepseek-ai'))
    }
  } catch { /* 忽略 */ }
  // ⑤ 自己那份
  push(SELF_MODULES)
  return out
}

function entryUrlFor(root, name) {
  try {
    const dir = join(root, name)
    const pkgFile = join(dir, 'package.json')
    if (!existsSync(pkgFile)) return null
    const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'))
    const dot = pkg.exports?.['.']
    const rel = typeof dot === 'string' ? dot : (dot?.import || dot?.default || pkg.module || pkg.main)
    if (!rel) return null
    const file = join(dir, String(rel).replace(/^\.\//, ''))
    return existsSync(file) ? pathToFileURL(file).href : null
  } catch { return null }
}

async function fromHostTree(name, log) {
  for (const root of candidateRoots()) {
    const url = entryUrlFor(root, name)
    if (!url) continue
    try {
      const mod = await import(url)
      log(`${name}: 从 ${root} 取到`)
      return mod
    } catch { /* 试下一个 */ }
  }
  return null
}

/** 本地等价实现：把我们的「属性表 DSL」编译成 JSON Schema 的 object 参数定义 */
function toJsonSchema(spec) {
  if (!spec || typeof spec !== 'object') return { type: 'object', properties: {} }
  if (spec.type === 'object' && spec.properties) return spec
  const properties = {}
  const required = []
  for (const [k, v] of Object.entries(spec)) {
    if (!v || typeof v !== 'object') continue
    const { required: req, ...rest } = v
    properties[k] = rest
    if (req === true) required.push(k)
  }
  return { type: 'object', properties, ...(required.length ? { required } : {}) }
}

function localDefineTool(options) {
  return {
    ...options,
    parameters: toJsonSchema(options.parameters),
  }
}

export async function loadHostDeps() {
  const notes = []
  const log = (m) => notes.push(m)

  let z = null
  let zMod = await fromHostTree('schemastery', log)
  if (!zMod) {
    try { zMod = await import('@deepseek-ai/schemastery'); log('schemastery: 用自己依赖里那份') }
    catch (e) { log(`schemastery 拿不到（${String(e?.message || e).slice(0, 120)}）—— 这一份插件没有 Config，设置页降级`) }
  }
  z = zMod?.default ?? zMod ?? null

  let dtMod = await fromHostTree('dsh-tools', log)
  if (!dtMod) {
    try { dtMod = await import('@deepseek-ai/dsh-tools'); log('dsh-tools: 用自己依赖里那份') }
    catch { log('dsh-tools 拿不到 —— 用本地等价实现') }
  }
  const defineTool = dtMod?.defineTool || localDefineTool

  return { z, defineTool, notes }
}
