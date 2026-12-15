/**
 * lib/browser.mjs —— 一个专用 Edge 持久化浏览器（独立 user-data-dir，登录态留在本机）。
 * 只用本机安装的 Edge（channel: 'msedge'），不下载浏览器、不伪装指纹、不绕过验证码。
 *
 * 隐藏方式：DSH 这个机器上无头（headless）访问抖音会直接落到「验证码中间页」，
 * 所以「后台模式」不是无头，而是把有头窗口挪到屏幕外（--window-position=-2400,-2400）。
 * 登录/需要人处理验证时用可见窗口。
 */
import { chromium } from 'playwright-core'

const LOGIN_COOKIE_NAMES = ['sessionid', 'sessionid_ss', 'sid_tt', 'uid_tt', 'uid_tt_ss']

export class DouyinBrowser {
  constructor({ userDataDir, log }) {
    this.userDataDir = userDataDir
    this.log = log || (() => {})
    this.context = null
    this.page = null
    this.hidden = null
    this.launching = null
  }

  get running() { return Boolean(this.context) }

  async launch({ hidden = false } = {}) {
    if (this.context) {
      if (this.hidden === hidden) return this.context
      await this.close()
    }
    if (this.launching) return this.launching
    const doLaunch = async () => {
      const args = ['--no-first-run', '--no-default-browser-check']
      if (hidden) args.push('--window-position=-2400,-2400', '--window-size=1200,800')
      const ctx = await chromium.launchPersistentContext(this.userDataDir, {
        channel: 'msedge',
        headless: false,
        viewport: { width: 1440, height: 900 },
        locale: 'zh-CN',
        timezoneId: 'Asia/Shanghai',
        args,
      })
      this.context = ctx
      this.hidden = hidden
      const page = ctx.pages()[0] || await ctx.newPage()
      this.page = page
      page.setDefaultTimeout(25000)
      ctx.on('close', () => {
        this.context = null
        this.page = null
        this.hidden = null
      })
      this.log(`browser launched (hidden=${hidden})`)
      return ctx
    }
    this.launching = doLaunch().finally(() => { this.launching = null })
    return this.launching
  }

  async close() {
    try { if (this.context) await this.context.close() } catch { /* 忽略 */ }
    this.context = null
    this.page = null
    this.hidden = null
  }

  async cookies() {
    if (!this.context) return []
    try { return await this.context.cookies() } catch { return [] }
  }

  /** 登录态看 cookie：sessionid 一类存在即视为已登录；不输出 cookie 值 */
  async isLoggedIn() {
    const cs = await this.cookies()
    return cs.some((c) => LOGIN_COOKIE_NAMES.includes(c.name) && c.value && c.value.length > 4)
  }
}
