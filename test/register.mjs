// 开发自检：用假 ctx 加载插件，确认工具/路由/清理函数都能注册（不启动浏览器）
const registered = []
const effects = []
const plugin = await import('../index.js')
const ctx = {
  tools: { register: (t) => { registered.push(t); return () => {} } },
  webServer: { register: (r) => { registered.push({ __web: r }); return () => {} } },
  settings: { describe: () => [], update: async () => {} },
  effect: (fn) => { const d = fn(); effects.push(d); return () => {} },
  get: () => null,
}
plugin.apply(ctx, {})
console.log('plugin:', plugin.name, '| inject:', JSON.stringify(plugin.inject), '| Config:', Boolean(plugin.Config))
const tools = registered.filter((t) => t && t.name && t.parameters)
console.log('tools(' + tools.length + '):', tools.map((t) => t.name).join(', '))
const web = registered.find((t) => t && t.__web)
console.log('route:', web ? web.__web.path + ' kind=' + web.__web.kind : 'MISSING')
const s = tools.find((t) => t.name === 'douyin_search')
console.log('sample params:', JSON.stringify(s?.parameters))
console.log('effects:', effects.length)
process.exit(0)
