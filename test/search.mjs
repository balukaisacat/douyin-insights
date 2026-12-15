// 开发自检：跑一次 douyin_search（校准搜索页）
// 用法：node test/search.mjs "关键词" [条数] [sort]
import { DouyinRuntime } from '../lib/runtime.mjs'
import { loadSelectors } from '../lib/selectors.mjs'
import { createConfigStore } from '../lib/config.mjs'
const home = process.env.DSH_DOUYIN_OPS_HOME || 'E:/kanpan/douyin-ops'
const cfgStore = createConfigStore({ home })
const rt = new DouyinRuntime({ home, log: (m) => console.error('[rt]', m), selectors: loadSelectors(), getCfg: () => cfgStore.get() })
try {
  const r = await rt.search({ keyword: process.argv[2] || 'AI 二创', num: Number(process.argv[3] || 10), sort: process.argv[4] || '综合' })
  console.log(JSON.stringify(r, null, 2))
} catch (e) {
  console.log(JSON.stringify({ ok: false, error: String(e?.message || e) }))
} finally {
  await rt.dispose()
  process.exit(0)
}
