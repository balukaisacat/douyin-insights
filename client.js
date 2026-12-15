/**
 * dsh-douyin-ops —— 浏览器半端：设置 → 「抖音运营」一页
 * client bundle 是自注册脚本（不是 ESM）：
 *   window.__ModuleLoader__.load({ id: '<包名>', factory: (require) => ({ inject, apply(ctx) }) })
 * 进设置页：slots.inject('settings.section', () => slots.register({ name:'settings.section', id:'douyin-ops', label:'抖音运营' }, () => h(Panel)))
 */
window.__ModuleLoader__.load({
  id: 'dsh-douyin-ops',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement
    const API = '/api/douyin-ops'

    const asJson = async (res) => {
      if (res.ok) return res.json()
      let detail = ''
      try { detail = (await res.text()).slice(0, 160) } catch { /* 忽略 */ }
      throw new Error('HTTP ' + res.status + (detail ? ' ' + detail : ''))
    }
    const jget = (p) => fetch(API + p, { cache: 'no-store' }).then(asJson)
    const jpost = (p, body) => fetch(API + p, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body || {}),
    }).then(asJson)

    const box = { border: '1px solid rgba(128,128,128,.28)', borderRadius: 12, padding: '14px 16px', marginTop: 14 }
    const muted = { fontSize: 12.5, opacity: 0.62, lineHeight: 1.6, margin: '6px 0 0' }
    const rowStyle = { display: 'flex', alignItems: 'center', gap: 14, marginTop: 12, flexWrap: 'wrap' }
    const field = { width: 96, padding: '5px 8px', borderRadius: 8, border: '1px solid rgba(128,128,128,.35)', background: 'transparent', color: 'inherit', fontSize: 13 }
    const btn = { padding: '7px 14px', borderRadius: 8, border: '1px solid rgba(128,128,128,.35)', background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: 13 }
    const btnPrimary = { ...btn, background: '#4d6bfe', borderColor: 'transparent', color: '#fff', fontWeight: 600 }
    const dotOn = { display: 'inline-block', width: 8, height: 8, borderRadius: 8, background: '#22c55e', marginRight: 6 }
    const dotOff = { ...dotOn, background: '#9ca3af' }

    function Panel() {
      const [status, setStatus] = React.useState(null)
      const [cfg, setCfg] = React.useState(null)
      const [msg, setMsg] = React.useState('')
      const [busy, setBusy] = React.useState('')

      const load = React.useCallback(async () => {
        try {
          const [s, c] = await Promise.all([jget('/status'), jget('/config')])
          setStatus(s)
          setCfg((prev) => prev || c.config)
        } catch (e) {
          setMsg('读取状态失败：' + String(e?.message || e))
        }
      }, [])
      React.useEffect(() => {
        load()
        const t = setInterval(load, 5000)
        return () => clearInterval(t)
      }, [load])

      const save = async (patch) => {
        setBusy('save')
        setMsg('')
        try {
          const r = await jpost('/config', patch)
          setCfg(r.config)
          setMsg('已保存')
          load()
        } catch (e) {
          setMsg('保存失败：' + String(e?.message || e))
        } finally { setBusy('') }
      }

      const doAction = async (kind) => {
        setBusy(kind)
        setMsg(kind === 'login' ? '正在打开浏览器窗口，请扫码登录…' : '正在采集账号数据（可能要十几秒）…')
        try {
          const r = kind === 'login' ? await jpost('/login') : await jpost('/collect')
          if (kind === 'login') {
            setMsg(r.hint || '浏览器窗口已打开')
          } else if (r.ok) {
            const m = (r.metrics || []).slice(0, 6).map((x) => `${x.label} ${x.raw || x.value}`).join(' · ')
            setMsg('采集完成' + (r.nickname ? '（' + r.nickname + '）' : '') + (m ? '：' + m : '（未解析出指标，看 pageText / 截图）'))
          } else {
            setMsg('采集失败：' + (r.error || r.hint || '未知错误'))
          }
          load()
        } catch (e) {
          setMsg((kind === 'login' ? '打开登录失败：' : '采集失败：') + String(e?.message || e))
        } finally { setBusy('') }
      }

      const st = status || {}
      const c = cfg || {}
      const logged = Boolean(st.loggedIn)

      return h('div', { style: { padding: '8px 0 24px', maxWidth: 720 } }, [
        h('h2', { key: 't', style: { fontSize: 18, margin: '0 0 4px' } }, '抖音运营 · 只读'),
        h('p', { key: 'd', style: muted }, '读创作者中心的账号数据，搜视频、看分镜和评论。不发布、不点赞、不发评论、不回私信。'),

        h('div', { key: 's', style: box }, [
          h('div', { key: 'l1', style: { fontSize: 13.5, marginBottom: 8 } }, [
            h('span', { key: 'd', style: logged ? dotOn : dotOff }),
            logged ? '抖音已登录' : '抖音未登录',
            st.nickname ? ' · ' + st.nickname : '',
          ]),
          h('div', { key: 'l2', style: { fontSize: 12.5, opacity: 0.7 } },
            '浏览器窗口：' + (st.browserRunning ? (st.browserHidden ? '后台运行（无头）' : '打开着') : '未打开')
            + '　上次数据：' + (st.lastAccountAt ? new Date(st.lastAccountAt).toLocaleString() : '还没有')),
          st.auto ? h('div', { key: 'l3', style: { fontSize: 12.5, opacity: 0.7, marginTop: 6 } },
            '自动快照：' + (st.auto.ok ? '最近一次成功 ' : '最近一次失败 ') + new Date(st.auto.at).toLocaleString()
            + (st.auto.ok ? '' : '（' + (st.auto.error || '') + '）')) : null,
          h('div', { key: 'b', style: rowStyle }, [
            h('button', { key: 'login', style: btn, disabled: busy !== '', onClick: () => doAction('login') },
              logged ? '重新登录 / 打开窗口' : '打开抖音扫码登录'),
            h('button', { key: 'collect', style: btnPrimary, disabled: busy !== '', onClick: () => doAction('collect') },
              busy === 'collect' ? '采集中…' : '立即采集账号数据'),
          ]),
        ]),

        h('div', { key: 'a', style: box }, [
          h('div', { key: 'h', style: { fontSize: 14, fontWeight: 600 } }, '每日自动快照'),
          h('label', { key: 'l', style: rowStyle }, [
            h('input', {
              key: 'cb', type: 'checkbox', checked: Boolean(c.dailySnapshot),
              onChange: (e) => save({ dailySnapshot: e.target.checked }),
            }),
            h('span', { key: 't', style: { fontSize: 13.5 } }, '每天自动采一次账号数据（积累趋势）'),
          ]),
          h('div', { key: 'r', style: rowStyle }, [
            h('span', { key: 't', style: { fontSize: 13 } }, '每天几点（北京时间）'),
            h('input', {
              key: 'tm', type: 'time', value: c.snapshotTime || '23:00', style: field,
              onChange: (e) => setCfg((prev) => ({ ...(prev || {}), snapshotTime: e.target.value })),
              onBlur: (e) => { if (e.target.value && e.target.value !== (status?.config?.snapshotTime || '')) save({ snapshotTime: e.target.value }) },
            }),
          ]),
          h('p', { key: 'p', style: muted },
            '需要 DSH 开着才会在设定时间跑；后台无头采集，不弹窗口。遇到登录失效或验证码会失败并记下来，不会自动重试。'),
        ]),

        h('div', { key: 'o', style: box }, [
          h('div', { key: 'h', style: { fontSize: 14, fontWeight: 600 } }, '其他'),
          h('label', { key: 'l', style: rowStyle }, [
            h('input', {
              key: 'cb', type: 'checkbox', checked: Boolean(c.showBrowser),
              onChange: (e) => save({ showBrowser: e.target.checked }),
            }),
            h('span', { key: 't', style: { fontSize: 13.5 } }, '手动采集/看视频时显示浏览器窗口（关掉就后台跑）'),
          ]),
          h('div', { key: 'f', style: rowStyle }, [
            h('span', { key: 't', style: { fontSize: 13 } }, '分镜帧数'),
            h('select', {
              key: 'sel', value: String(c.frames || 9), style: { ...field, width: 80 },
              onChange: (e) => save({ frames: Number(e.target.value) }),
            }, [4, 6, 9, 12].map((n) => h('option', { key: n, value: String(n) }, n + ' 帧'))),
          ]),
          st.home ? h('p', { key: 'home', style: muted }, '数据目录：' + st.home) : null,
        ]),

        msg ? h('div', { key: 'm', style: { fontSize: 12.5, marginTop: 10, opacity: 0.85, whiteSpace: 'pre-wrap' } }, msg) : null,
      ])
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const slots = (typeof ctx.get === 'function' ? ctx.get('slots') : undefined) || ctx.slots
        if (!slots) return
        slots.inject('settings.section', () => slots.register(
          { name: 'settings.section', id: 'douyin-ops', order: 31, label: '抖音运营' },
          () => h(Panel),
        ))
      },
    }
  },
})
