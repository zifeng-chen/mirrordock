import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'

interface AndroidDevice {
  serial: string
  state: string
  model: string | null
  wireless: boolean
}

interface ToolStatus {
  scrcpy: boolean
  adb: boolean
  uxplay: boolean
}

interface QualityPreset {
  label: string
  bitrate: string
  max_fps: number
  max_size: number
}

interface AdbResult {
  ok: boolean
  stdout: string
  stderr: string
}

type Page = 'android' | 'ios' | 'tools' | 'about'

const state = {
  page: 'android' as Page,
  tools: { scrcpy: false, adb: false, uxplay: false } as ToolStatus,
  devices: [] as AndroidDevice[],
  presets: [] as QualityPreset[],
  presetIndex: 1,
  running: [] as string[],
  wirelessEndpoint: '',
  iosName: 'MirrorDock',
  turnScreenOff: false,
  stayAwake: false,
  diag: null as unknown,
}

const icons = {
  android:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M10 5.5h4M11 18.5h2"/></svg>',
  ios: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2" y="5" width="14" height="10" rx="1.5"/><rect x="5" y="9" width="16" height="10" rx="1.5"/></svg>',
  tools:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M14.7 6.3a4 4 0 1 0 5 5L21 21H3l7.7-9.3"/><circle cx="17" cy="7" r="1"/></svg>',
  about:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/></svg>',
  play: '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>',
  stop: '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="1.5"/></svg>',
}

function esc(s: string): string {
  const d = document.createElement('div')
  d.textContent = s
  return d.innerHTML
}

function toast(msg: string, kind: 'ok' | 'err' | 'info' = 'info') {
  const host = document.querySelector('.toast-host')!
  const el = document.createElement('div')
  el.className = `toast ${kind === 'ok' ? 'ok' : kind === 'err' ? 'err' : ''}`
  el.textContent = msg
  host.appendChild(el)
  setTimeout(() => {
    el.style.opacity = '0'
    el.style.transition = 'opacity .25s'
    setTimeout(() => el.remove(), 260)
  }, 3200)
}

function render() {
  const app = document.getElementById('app')!
  app.innerHTML = `
    <div class="shell">
      <div class="titlebar">
        <div class="brand"><span class="brand-dot"></span>MirrorDock</div>
        <div class="win-controls">
          <button class="win-btn min" data-win="min"></button>
          <button class="win-btn max" data-win="max"></button>
          <button class="win-btn close" data-win="close"></button>
        </div>
      </div>
      <div class="body-wrap">
        <div class="sidebar">
          ${navItem('android', '安卓投屏', icons.android)}
          ${navItem('ios', 'iPhone 投屏', icons.ios)}
          ${navItem('tools', '组件管理', icons.tools)}
          ${navItem('about', '关于', icons.about)}
          <div class="sidebar-foot">v0.1.0<br/>跨平台手机投屏</div>
        </div>
        <div class="content">${pageContent()}</div>
      </div>
      <div class="toast-host"></div>
    </div>
  `
  bind()
}

function navItem(page: Page, label: string, icon: string): string {
  const active = state.page === page ? 'active' : ''
  return `<button class="nav-item ${active}" data-page="${page}">
    <span class="nav-icon">${icon}</span>${label}
  </button>`
}

function pageContent(): string {
  switch (state.page) {
    case 'android':
      return androidPage()
    case 'ios':
      return iosPage()
    case 'tools':
      return toolsPage()
    case 'about':
      return aboutPage()
  }
}

function androidPage(): string {
  const ready = state.tools.scrcpy && state.tools.adb
  const preset = state.presets[state.presetIndex]

  let list = ''
  if (!ready) {
    list = `<div class="empty">尚未安装投屏组件<br/>请先前往「组件管理」下载</div>`
  } else if (state.devices.length === 0) {
    list = `<div class="empty">未检测到安卓设备<br/>请用数据线连接手机并开启 USB 调试<br/>或使用下方无线连接</div>`
  } else {
    list = state.devices
      .map((d) => {
        const id = `android:${d.serial}`
        const isRunning = state.running.includes(id)
        const canStart = d.state === 'device'
        const stateLabel =
          d.state === 'device'
            ? '已授权'
            : d.state === 'unauthorized'
              ? '待授权'
              : d.state === 'offline'
                ? '离线'
                : d.state
        return `<div class="device-card">
          <div class="dev-main">
            <div class="dev-icon">${icons.android}</div>
            <div>
              <div class="dev-name">${esc(d.model || '安卓设备')}</div>
              <div class="dev-serial">${esc(d.serial)} · ${esc(stateLabel)}${
                d.wireless ? ' · 无线' : ''
              }</div>
            </div>
          </div>
          <button class="btn ${isRunning ? 'btn-danger' : 'btn-primary'}"
            data-action="${isRunning ? 'stop' : 'start-android'}"
            data-id="${esc(id)}" data-serial="${esc(d.serial)}"
            ${!canStart && !isRunning ? 'disabled' : ''}>
            ${isRunning ? '停止' : '投屏'}
          </button>
        </div>`
      })
      .join('')
  }

  return `
    <div class="page-head">
      <div class="page-title">安卓投屏</div>
      <div class="page-sub">基于 scrcpy，支持 USB 与无线调试连接</div>
    </div>

    <div class="card">
      <div class="card-title">已连接设备</div>
      <div class="card-desc">${
        ready ? '刷新可重新扫描设备' : '需要先安装 scrcpy 与 Android 工具'
      }</div>
      <div style="margin-bottom:14px">
        <button class="btn btn-ghost" data-action="refresh" ${ready ? '' : 'disabled'}>
          刷新设备
        </button>
      </div>
      <div class="device-list">${list}</div>
    </div>

    <div class="card">
      <div class="card-title">画质设置</div>
      <div class="card-desc">当前：${
        preset ? `${preset.label} · ${preset.bitrate} · ${preset.max_fps}fps` : '-'
      }</div>
      <div class="field">
        <label>画质预设</label>
        <select data-field="preset">
          ${state.presets
            .map(
              (p, i) =>
                `<option value="${i}" ${i === state.presetIndex ? 'selected' : ''}>${p.label}（${p.bitrate} / ${p.max_fps}fps）</option>`,
            )
            .join('')}
        </select>
      </div>
      <div class="switch-row">
        <div>
          <div style="font-size:13px">投屏时关闭手机屏幕</div>
          <div class="tool-note">节省手机电量，画面仍正常显示</div>
        </div>
        <button class="switch ${state.turnScreenOff ? 'on' : ''}" data-toggle="turnScreenOff"></button>
      </div>
      <div class="switch-row">
        <div>
          <div style="font-size:13px">保持手机唤醒</div>
          <div class="tool-note">避免投屏过程中自动锁屏</div>
        </div>
        <button class="switch ${state.stayAwake ? 'on' : ''}" data-toggle="stayAwake"></button>
      </div>
    </div>

    <div class="card">
      <div class="card-title">无线连接</div>
      <div class="card-desc">Android 11+ 需先开启无线调试并配对；也可先用 USB 连接后拔线</div>
      <div class="field">
        <label>设备地址</label>
        <input data-field="endpoint" placeholder="192.168.1.10:5555" value="${esc(
          state.wirelessEndpoint,
        )}" />
      </div>
      <button class="btn btn-ghost" data-action="connect-wifi" ${ready ? '' : 'disabled'}>
        连接
      </button>
    </div>
  `
}

function iosPage(): string {
  const ready = state.tools.uxplay
  const id = `ios:${state.iosName}`
  const running = state.running.includes(id)

  return `
    <div class="page-head">
      <div class="page-title">iPhone 投屏</div>
      <div class="page-sub">基于 AirPlay 协议，iPhone 无需安装任何 App</div>
    </div>

    <div class="card">
      <div class="card-title">AirPlay 接收</div>
      <div class="card-desc">
        ${
          ready
            ? '启动接收端后，在 iPhone 控制中心点「屏幕镜像」，选择下方名称即可'
            : '需要先安装 iOS 投屏引擎（uxplay）'
        }
      </div>
      <div class="field">
        <label>接收端显示名称</label>
        <input data-field="iosName" value="${esc(state.iosName)}" />
      </div>
      <button class="btn ${running ? 'btn-danger' : 'btn-primary'}"
        data-action="${running ? 'stop' : 'start-ios'}" data-id="${esc(id)}"
        ${ready ? '' : 'disabled'}>
        ${running ? '停止接收' : '启动接收端'}
      </button>
      ${
        !ready
          ? `<div class="tool-note" style="margin-top:12px">前往「组件管理」可下载 iOS 投屏引擎</div>`
          : ''
      }
    </div>

    <div class="card">
      <div class="card-title">使用说明</div>
      <div class="card-desc" style="margin-bottom:0">
        1. 点击「启动接收端」，保持程序运行<br/>
        2. iPhone 与电脑连接同一 Wi-Fi<br/>
        3. iPhone 从右上角下拉打开控制中心<br/>
        4. 点击「屏幕镜像」，选择「${esc(state.iosName)}」<br/>
        5. 首次连接可能需要在系统弹窗中允许本地网络访问
      </div>
    </div>
  `
}

function toolsPage(): string {
  const rows = [
    {
      name: 'scrcpy 投屏引擎',
      note: '安卓投屏核心，随安装包内置',
      ok: state.tools.scrcpy,
    },
    {
      name: 'adb 设备工具',
      note: '设备通信，scrcpy 包内自带',
      ok: state.tools.adb,
    },
    {
      name: 'AirPlay 接收端',
      note: 'iPhone 投屏支持',
      ok: state.tools.uxplay,
    },
  ]

  const body = rows
    .map(
      (r) => `<div class="tool-row">
        <div class="tool-info">
          <div>
            <div class="tool-name">${r.name} ${
              r.ok
                ? '<span class="status-pill ok">已就绪</span>'
                : '<span class="status-pill miss">缺失</span>'
            }</div>
            <div class="tool-note">${r.note}</div>
          </div>
        </div>
      </div>`,
    )
    .join('')

  const allOk = state.tools.scrcpy && state.tools.adb
  const tip = allOk
    ? '组件已随安装包内置，无需下载，可直接使用。'
    : '部分组件缺失。点击下方「查看诊断」可看到实际查找路径。'

  const diagHtml =
    state.diag && !allOk
      ? `<div class="card">
          <div class="card-title">诊断信息</div>
          <pre style="font-size:11px;line-height:1.6;color:#a8b0c2;white-space:pre-wrap;word-break:break-all;margin:0">${esc(
            JSON.stringify(state.diag, null, 2),
          )}</pre>
        </div>`
      : ''

  return `
    <div class="page-head">
      <div class="page-title">组件状态</div>
      <div class="page-sub">投屏引擎已内置在安装包中，无需联网下载</div>
    </div>
    <div class="card">
      <div class="card-title">投屏组件</div>
      <div class="card-desc">${tip}</div>
      ${body}
      ${
        !allOk
          ? `<div style="margin-top:14px">
              <button class="btn btn-ghost" data-action="diagnose">查看诊断</button>
            </div>`
          : ''
      }
    </div>
    ${diagHtml}
    <div class="card">
      <div class="card-title">说明</div>
      <div class="card-desc" style="margin-bottom:0;line-height:1.8">
        安卓投屏所需的 scrcpy 与 adb 已随程序打包，安装后立即可用。<br/>
        iPhone 投屏依赖 AirPlay 接收端，当前版本未内置。
      </div>
    </div>
  `
}

function aboutPage(): string {
  return `
    <div class="page-head">
      <div class="page-title">关于 MirrorDock</div>
      <div class="page-sub">跨平台手机投屏工具</div>
    </div>
    <div class="card">
      <div class="card-title">项目说明</div>
      <div class="card-desc" style="margin-bottom:0">
        基于 Tauri + Rust 构建，通过调度成熟的开源工具实现手机投屏。
        程序本身不含投屏协议实现，所有投屏能力由 scrcpy / uxplay 提供。
      </div>
    </div>
    <div class="card">
      <div class="card-title">开源组件</div>
      <div class="card-desc" style="margin-bottom:0;line-height:1.9">
        · scrcpy — Apache-2.0<br/>
        · Android Platform Tools — Apache-2.0<br/>
        · uxplay — GPL-3.0（独立进程调用）
      </div>
    </div>
  `
}

function bind() {
  document.querySelectorAll('[data-page]').forEach((el) => {
    el.addEventListener('click', () => {
      state.page = (el as HTMLElement).dataset.page as Page
      render()
      if (state.page === 'android') refreshDevices()
    })
  })

  document.querySelectorAll('[data-win]').forEach((el) => {
    el.addEventListener('click', async () => {
      const w = getCurrentWindow()
      const action = (el as HTMLElement).dataset.win
      if (action === 'close') await w.close()
      else if (action === 'min') await w.minimize()
      else if (action === 'max') await w.toggleMaximize()
    })
  })

  document.querySelectorAll('[data-toggle]').forEach((el) => {
    el.addEventListener('click', () => {
      const key = (el as HTMLElement).dataset.toggle as 'turnScreenOff' | 'stayAwake'
      state[key] = !state[key]
      render()
    })
  })

  const presetSel = document.querySelector('[data-field="preset"]') as HTMLSelectElement | null
  presetSel?.addEventListener('change', () => {
    state.presetIndex = Number(presetSel.value)
    render()
  })

  const epInput = document.querySelector('[data-field="endpoint"]') as HTMLInputElement | null
  epInput?.addEventListener('input', () => {
    state.wirelessEndpoint = epInput.value
  })

  const iosInput = document.querySelector('[data-field="iosName"]') as HTMLInputElement | null
  iosInput?.addEventListener('input', () => {
    state.iosName = iosInput.value
  })

  document.querySelectorAll('[data-action]').forEach((el) => {
    el.addEventListener('click', () => handleAction(el as HTMLElement))
  })
}

async function handleAction(el: HTMLElement) {
  const action = el.dataset.action

  try {
    switch (action) {
      case 'refresh':
        await refreshDevices()
        break

      case 'start-android': {
        const serial = el.dataset.serial!
        const p = state.presets[state.presetIndex]
        if (!p) return
        await invoke<string>('start_android_mirror', {
          serial,
          bitrate: p.bitrate,
          maxFps: p.max_fps,
          maxSize: p.max_size,
          turnScreenOff: state.turnScreenOff,
          stayAwake: state.stayAwake,
        })
        toast('投屏已启动', 'ok')
        await refreshRunning()
        break
      }

      case 'start-ios': {
        await invoke<string>('start_ios_mirror', { name: state.iosName })
        toast('接收端已启动，请在 iPhone 控制中心连接', 'ok')
        await refreshRunning()
        break
      }

      case 'stop': {
        const id = el.dataset.id!
        await invoke<boolean>('stop_mirror', { id })
        toast('已停止')
        await refreshRunning()
        break
      }

      case 'diagnose': {
        try {
          state.diag = await invoke('diagnose')
          render()
        } catch (e) {
          toast(String(e), 'err')
        }
        break
      }

      case 'connect-wifi': {
        const ep = state.wirelessEndpoint.trim()
        if (!ep) {
          toast('请输入设备地址', 'err')
          return
        }
        const r = await invoke<AdbResult>('adb_connect', { endpoint: ep })
        toast(r.ok ? '连接成功' : `连接失败：${r.stdout || r.stderr}`, r.ok ? 'ok' : 'err')
        await refreshDevices()
        break
      }
    }
  } catch (e) {
    toast(String(e), 'err')
  }
}

async function refreshTools() {
  try {
    state.tools = await invoke<ToolStatus>('tool_status')
  } catch {
    /* 忽略 */
  }
}

async function refreshDevices() {
  try {
    state.devices = await invoke<AndroidDevice[]>('list_android_devices')
  } catch (e) {
    state.devices = []
    if (state.tools.adb) toast(String(e), 'err')
  }
  render()
}

async function refreshRunning() {
  try {
    state.running = await invoke<string[]>('running_mirrors')
  } catch {
    state.running = []
  }
  render()
}

async function init() {
  render()

  state.presets = await invoke<QualityPreset[]>('quality_options').catch(() => [])
  await refreshTools()
  await refreshRunning()

  if (state.page === 'android') await refreshDevices()
  render()
}

init()
