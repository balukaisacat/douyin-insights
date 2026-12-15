// 探测创作者中心：数据总览 / 作品数据 / 粉丝数据 / 内容管理页文本
import { DouyinBrowser } from '../lib/browser.mjs'
const home = process.env.DSH_DOUYIN_OPS_HOME || 'E:/kanpan/douyin-ops'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const b = new DouyinBrowser({ userDataDir: home + '/browser-profile', log: console.log })
const clean = (t) => t.replace(/\n+/g, ' | ').replace(/\s+/g, ' ').slice(0, 1800)
try {
  await b.launch({ hidden: true })
  const page = b.page
  await page.goto('https://creator.douyin.com/creator-micro/data-center/operation', { waitUntil: 'domcontentloaded', timeout: 45000 })
  await sleep(5000)
  console.log('== 数据总览 ==', page.url())
  console.log(clean(await page.evaluate(() => document.body.innerText)))
  for (const tab of ['作品数据', '粉丝数据', '粉丝画像']) {
    const loc = page.locator('text=' + tab).first()
    if (await loc.count()) { await loc.click().catch(() => {}); await sleep(4000) }
    console.log('== ' + tab + ' ==', page.url())
    console.log(clean(await page.evaluate(() => document.body.innerText)))
  }
  await page.goto('https://creator.douyin.com/creator-micro/content/manage', { waitUntil: 'domcontentloaded', timeout: 45000 })
  await sleep(6000)
  await page.mouse.wheel(0, 600).catch(() => {})
  await sleep(2000)
  console.log('== 内容管理 ==', page.url())
  console.log(clean(await page.evaluate(() => document.body.innerText)))
} catch (e) {
  console.log('PROBE ERROR:', String(e?.message || e))
} finally {
  await b.close()
  process.exit(0)
}
