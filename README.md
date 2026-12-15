# dsh-douyin-ops

DeepSeek Harness（DSH）插件：**只读版抖音运营助手**——读创作者中心的账号数据，搜视频、看分镜帧和评论，帮你看数据、定选题。
**不做**：发布、点赞、收藏、发评论、私信、群聊、ASR（语音转文字）。

代码仓库：<https://github.com/balukaisacat/douyin-insights>

> 非抖音 / DeepSeek 官方产品。页面自动化依赖抖音网页版，改版时需要维护 `lib/selectors.json`。
> 只在你自己的账号上用；自动化操作抖音网页存在风控/验证码，遇到验证码时插件会停下等人处理，不会绕过。

## 安装

```powershell
# 从 GitHub 安装
dsh plugin --profile web add github:balukaisacat/douyin-insights

# 本地开发时也可以直接链接源码目录
dsh plugin --profile web add link:E:/kanpan/dsh-douyin-ops
```

**装完需要重启 DSH**（把启动 GUI 的那个终端关掉，重新运行你原来的启动命令）之后，设置里才会出现「抖音运营」，会话里才会出现 `douyin_*` 工具。

数据目录默认是「插件目录的上一级/douyin-ops」（本地开发时即 `E:\kanpan\douyin-ops\`），也可用环境变量 `DSH_DOUYIN_OPS_HOME` 覆盖。

| 路径 | 内容 |
|---|---|
| `config.json` | 开关：每日自动快照、时间、是否显示窗口、分镜帧数 |
| `browser-profile/` | 专用 Edge 的登录态（**别分享这个目录**） |
| `snapshots.jsonl` | 每次采集的快照（算差值和趋势用） |
| `cache/video/` `cache/frames/` | 下载的视频与分镜图（6 小时内复用） |
| `debug/` | 采集/出错时的截图与页面 HTML |
| `logs/plugin.log` | 运行日志 |

## 第一次使用

1. 重启 DSH → 左下角头像 → **设置 → 抖音运营**。
2. 点 **「打开抖音扫码登录」**，在弹出来的 Edge 窗口里用抖音 App 扫码（可能要手机短信验证）。登录态存在专用浏览器配置里，之后不用再扫。
3. 面板显示「抖音已登录」，或会话里问我 `douyin_status`。
4. 点 **「立即采集账号数据」**；或直接对我说「看看我的抖音账号数据」。

第一次采集如果解析不出指标（创作者中心页面结构和预期不一样），工具会照常返回 `pageText`（页面可见文本）和 `screenshot`（`debug/` 下的截图路径）——把那两个发给我，我改 `selectors.json` 就行。

## 工具

| 工具 | 做什么 |
|---|---|
| `douyin_status` | 登录态、浏览器是否开着、上次采集时间、自动快照开关 |
| `douyin_login` | 打开 Edge 到登录页并等扫码（最多 90 秒） |
| `douyin_account` | 读创作者中心：`overview`=数据总览（默认）/ `works`=内容管理 / `home`=创作首页（昵称/抖音号/粉丝/获赞）/ `fans`=粉丝数据；返回指标、与上次快照的差值、页面文本、截图 |
| `douyin_my_videos` | 「内容管理」页的逐条作品（解析成 `works` 数组：时长/标题/发布日期/播放/点赞/评论/分享/收藏/完播率/2秒跳出率/吸粉量）+ 页面文本 |
| `douyin_search` | 按关键词搜视频（综合 / 最新 / 点赞），返回 id、链接、卡片文本 |
| `douyin_comments` | 读一条视频的评论区（作者/内容/点赞，页面原顺序） |
| `douyin_video` | 下载视频 → ffmpeg 抽 4/6/9/12 帧拼分镜图（给我看）→ 顺带返回文案、互动数据、顶部评论 |
| `douyin_prefs` | 读 / 改开关（和设置页同步） |

工具都是只读的。没有任何会改账号状态的操作。

## 每日自动快照

- 设置页里的开关（默认**关**），时间默认 **23:00**（北京时间）。
- 只有 **DSH 开着**才会在设定时间跑；当天已采过就不再采。
- 后台模式：把 Edge 窗口放到屏幕外（`--window-position=-2400,-2400`）。**不是无头**——实测无头访问抖音会直接落到「验证码中间页」。
- 失败（登录失效、验证码、页面结构变了）会记在状态里并在设置页显示，**不自动重试**。
- 成功后 `snapshots.jsonl` 里多一条；之后 `douyin_account` 会返回和上次的差值（涨了多少、哪项涨了）。

## 看视频是怎么做的（无 ASR）

1. 打开 `douyin.com/video/<id>`，取页面可见文案/作者/互动数据；
2. 用分享页数据拿无水印播放地址下载到 `cache/video/`；
3. ffmpeg 按等间隔抽 `frames` 帧、拼成一张 3×3 / 4×3 的分镜图（480px/格），作为图片交给模型看；
4. 读顶部评论（默认 10 条）；
5. 返回结果里带每帧对应的大致秒数 `frameTimes`。

局限：只看到十来帧，看不到每句话；没有字幕的口播视频只能靠画面和文案判断。

## 校准（抖音改版时）

改 `lib/selectors.json`（每个字段可以是字符串或候选数组，按顺序试），必要时再改 `lib/runtime.mjs` 里的解析。
改完重启 DSH 生效。工具失败时会在 `debug/` 存 `*.png` + `*.html`（文件名带时间），把它们发我即可校准。

## 开发自检

```powershell
cd douyin-insights
node test/register.mjs        # 假 ctx：确认 8 个工具、路由、清理函数都注册成功
node test/browser-smoke.mjs   # 真的开一次 Edge 访问 douyin.com，看是否落到验证码页
```

## 设计取舍

- **不用无头**：本机实测无头必落验证码页 → 用「有头 + 窗口在屏幕外」当后台模式。
- **不逆向接口**：只操作页面、读可见文本 / 页面自带数据，不调签名接口。
- **只做串行**：同一时间一个浏览器任务；其它调用会被告知「有任务在执行」。
- **配置双写**：本地 `config.json` 为准（设置页读写它），同时尽量同步写入 DSH 原生设置表单；写失败不影响本地开关。
- **骨架参考** [dsh-bili-scroll](https://github.com/c1overzz/dsh-bili-scroll)（MIT）的插件写法（`dsh.bundle.patch` / `dsh.client` / `ctx.tools.register` / `ctx.webServer.register` / volatile Config / hostdeps 兜底），`hostdeps.mjs` 的逻辑与其同源。
