// 开发自检/手动采集：不经过 DSH 宿主，直接用插件 runtime 采一次数据（用于校准页面）
// 用法：node test/collect.mjs [overview|works|fans]   数据目录默认 E:/kanpan/douyin-ops
import { DouyinRuntime } from '../lib/runtime.mjs'
import { loadSelectors } from '../lib/selectors.mjs'
import { createConfigStore } from '../lib/config.mjs'

const home = process.env.DSH_DOUYIN_OPS_HOME || 'E:/kanpan/douyin-ops'
const cfgStore = createConfigStore({ home })
const rt = new DouyinRuntime({
  home,
  log: (m) => console.error('[rt]', m),
  selectors: loadSelectors(),
  getCfg: () => cfgStore.get(),
})
const part = process.argv[2] || 'overview'
try {
  const r = await rt.collectAccount({ part, hidden: true, trigger: 'manual' })
  console.log(JSON.stringify(r, null, 2))
} catch (e) {
  console.log(JSON.stringify({ ok: false, error: String(e?.message || e) }))
} finally {
  await rt.dispose()
  process.exit(0)
}
