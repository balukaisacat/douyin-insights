// 开发自检：真实启动一次 Edge（屏幕外窗口），打开 douyin.com，看页面是否可访问、登录态怎么判断
import { DouyinBrowser } from '../lib/browser.mjs'
import { join } from 'node:path'
import { homedir } from 'node:os'

const home = process.env.DSH_HOME || join(homedir(), '.dsh')
const b = new DouyinBrowser({ userDataDir: join(home, 'douyin-ops', 'browser-profile'), log: (m) => console.log('[browser]', m) })
try {
  await b.launch({ hidden: true })
  const page = b.page
  await page.goto('https://www.douyin.com/', { waitUntil: 'domcontentloaded', timeout: 45000 })
  await new Promise((r) => setTimeout(r, 4000))
  console.log('TITLE:', await page.title())
  console.log('URL:', page.url())
  console.log('LOGGED_IN:', await b.isLoggedIn())
  const cookies = await b.cookies()
  console.log('COOKIE_NAMES:', cookies.map((c) => c.name).join(', ').slice(0, 300))
  const txt = await page.evaluate(() => (document.body?.innerText || '').slice(0, 500))
  console.log('TEXT:', txt.replace(/\n+/g, ' | '))
} catch (e) {
  console.log('SMOKE ERROR:', String(e?.message || e))
} finally {
  await b.close()
  process.exit(0)
}
