import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';

/* ---------------- 类型 ---------------- */

type Platform = 'android' | 'ios' | 'harmony';
type Theme = 'system' | 'light' | 'dark';
type Filter = 'all' | Platform;

interface Device {
  id: string;
  name: string;
  platform: Platform;
  state: string;
  source: string;
  address?: string | null;
  model?: string | null;
  can_start: boolean;
}

interface ToolStatus {
  scrcpy: boolean;
  adb: boolean;
  uxplay: boolean;
  hdc: boolean;
}

interface Prefs {
  theme: Theme;
  scan_interval: number;
  minimize_to_tray: boolean;
  quality_preset: number;
  turn_screen_off: boolean;
  stay_awake: boolean;
}

interface QualityPreset {
  name: string;
  bitrate: string;
  max_fps: number;
  max_size: number;
  desc?: string;
}

/* ---------------- 状态 ---------------- */

const PLATFORM_LABEL: Record<Platform, string> = {
  android: '安卓',
  ios: 'iPhone',
  harmony: '鸿蒙',
};

const STATE_LABEL: Record<string, string> = {
  ready: '可投屏',
  running: '投屏中',
  unauthorized: '未授权',
  offline: '离线',
  waiting: '等待连接',
};

const state = {
  devices: [] as Device[],
  running: new Set<string>(),
  tools: null as ToolStatus | null,
  prefs: null as Prefs | null,
  quality: [] as QualityPreset[],
  filter: 'all' as Filter,
  scanning: false,
  view: 'devices' as 'devices' | 'windows' | 'tools' | 'about',
  manualPlatform: 'android' as Platform,
  manualAddress: '',
};

/* ---------------- 图标 ---------------- */

const ICONS = {
  logo: `<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg>`,
  scan: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4"/><circle cx="12" cy="12" r="3.2"/></svg>`,
  theme: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 3v18" /><path d="M12 3a9 9 0 010 18" fill="currentColor" stroke="none"/></svg>`,
  minim: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12h14"/></svg>`,
  tray: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 13h5l2 3h4l2-3h5"/><path d="M5 13V6a1 1 0 011-1h12a1 1 0 011 1v7"/><path d="M4 13v5a1 1 0 001 1h14a1 1 0 001-1v-5"/></svg>`,
  devices: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="2" y="4" width="15" height="11" rx="2"/><rect x="17" y="9" width="5" height="11" rx="1.5"/></svg>`,
  windows: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/></svg>`,
  tools: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M14.7 6.3a4 4 0 00-5.4 5.4L4 17l3 3 5.3-5.3a4 4 0 005.4-5.4l-2.4 2.4-2.6-2.6z"/></svg>`,
  info: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8v.5"/></svg>`,
  droid: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 10a6 6 0 1112 0v6a2 2 0 01-2 2H8a2 2 0 01-2-2z"/><path d="M8 10h.01M16 10h.01"/><path d="M7 5L5.5 3M17 5l1.5-2"/></svg>`,
  apple: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M16.4 12.7c0-2.2 1.8-3.3 1.9-3.4-1-1.5-2.6-1.7-3.2-1.7-1.4-.1-2.7.8-3.4.8-.7 0-1.8-.8-3-.8-1.5 0-2.9.9-3.7 2.2-1.6 2.7-.4 6.8 1.1 9 .7 1.1 1.6 2.3 2.7 2.2 1.1 0 1.5-.7 2.8-.7 1.3 0 1.6.7 2.7.7 1.1 0 1.8-1.1 2.5-2.2.8-1.2 1.1-2.3 1.2-2.4-.1 0-2.3-.9-2.3-3.7zM14.3 5.6c.6-.7 1-1.7.9-2.6-.9 0-2 .6-2.6 1.3-.6.6-1 1.6-.9 2.5 1 .1 2-.5 2.6-1.2z"/></svg>`,
  harmony: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l1.8 6.2L20 5l-4.2 5.4L22 12l-6.2 1.6L20 19l-6.2-3.2L12 22l-1.8-6.2L4 19l4.2-5.4L2 12l6.2-1.6L4 5l6.2 3.2z"/></svg>`,
  play: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4l13 8-13 8z"/></svg>`,
  stop: `<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>`,
  plug: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 3v6M15 3v6"/><path d="M6 9h12v3a6 6 0 01-12 0z"/><path d="M12 18v3"/></svg>`,
  empty: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg>`,
  sun: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4"/></svg>`,
  moon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 13a9 9 0 01-10-10 9 9 0 1010 10z"/></svg>`,
  auto: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8M12 17v4"/><path d="M7 11h10"/></svg>`,
};

/* ---------------- 工具函数 ---------------- */

function el(html: string): HTMLElement {
  const d = document.createElement('div');
  d.innerHTML = html.trim();
  return d.firstElementChild as HTMLElement;
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string;
  });
}

type ToastKind = 'ok' | 'err' | '';

function toast(msg: string, kind: ToastKind = '') {
  let host = document.querySelector('.toast-host');
  if (!host) {
    host = el('<div class="toast-host"></div>');
    document.body.appendChild(host);
  }
  const t = el(`<div class="toast ${kind}">${esc(msg)}</div>`);
  host.appendChild(t);
  setTimeout(() => {
    t.style.opacity = '0';
    t.style.transition = 'opacity .2s';
    setTimeout(() => t.remove(), 220);
  }, 2600);
}

function errText(e: unknown): string {
  if (typeof e === 'string') return e;
  if (e instanceof Error) return e.message;
  return String(e);
}

/* ---------------- 主题 ---------------- */

const media = window.matchMedia('(prefers-color-scheme: dark)');

function resolvedTheme(pref: Theme): 'dark' | 'light' {
  if (pref === 'system') return media.matches ? 'dark' : 'light';
  return pref;
}

function applyTheme() {
  const pref = state.prefs?.theme ?? 'system';
  document.documentElement.setAttribute('data-theme', resolvedTheme(pref));
}

media.addEventListener('change', () => {
  if ((state.prefs?.theme ?? 'system') === 'system') applyTheme();
});

const THEME_CYCLE: Theme[] = ['system', 'light', 'dark'];

async function cycleTheme() {
  if (!state.prefs) return;
  const i = THEME_CYCLE.indexOf(state.prefs.theme);
  state.prefs.theme = THEME_CYCLE[(i + 1) % THEME_CYCLE.length];
  applyTheme();
  await persist();
  const label = { system: '跟随系统', light: '浅色', dark: '深色' }[state.prefs.theme];
  toast(`主题：${label}`);
}

/* ---------------- 持久化 ---------------- */

async function persist() {
  if (!state.prefs) return;
  try {
    await invoke('save_prefs', { prefs: state.prefs });
  } catch (e) {
    toast(`保存设置失败：${errText(e)}`, 'err');
  }
}

/* ---------------- 渲染 ---------------- */

function render() {
  const app = document.getElementById('app');
  if (!app) return;
  app.innerHTML = '';
  app.appendChild(renderShell());
}

function renderShell(): HTMLElement {
  const shell = el('<div class="shell"></div>');
  shell.appendChild(renderTitlebar());
  const wrap = el('<div class="body-wrap"></div>');
  wrap.appendChild(renderSidebar());
  wrap.appendChild(renderMain());
  shell.appendChild(wrap);
  shell.appendChild(renderStatusbar());
  return shell;
}

function renderTitlebar(): HTMLElement {
  const themeLabels: Record<Theme, string> = {
    system: '主题：跟随系统',
    light: '主题：浅色',
    dark: '主题：深色',
  };
  const theme = state.prefs?.theme ?? 'system';
  const tb = el(`
    <div class="titlebar" data-tauri-drag-region>
      <div class="brand" data-tauri-drag-region>
        <div class="logo">${ICONS.logo}</div>
        <span>MirrorDock</span>
      </div>
      <div class="tb-right">
        <button class="icon-btn ${state.scanning ? 'scanning' : ''}" id="btn-scan" title="重新扫描局域网设备">${ICONS.scan}</button>
        <button class="icon-btn" id="btn-theme" title="${themeLabels[theme]}">${ICONS.theme}</button>
        <button class="icon-btn" id="btn-tray" title="最小化到系统托盘">${ICONS.tray}</button>
        <div class="win-btns">
          <button class="wb min" id="wb-min" title="最小化"></button>
          <button class="wb max" id="wb-max" title="最大化"></button>
          <button class="wb close" id="wb-close" title="关闭"></button>
        </div>
      </div>
    </div>
  `);

  tb.querySelector('#btn-scan')!.addEventListener('click', () => void scan());
  tb.querySelector('#btn-theme')!.addEventListener('click', () => void cycleTheme());
  tb.querySelector('#btn-tray')!.addEventListener('click', () => void hideToTray());
  tb.querySelector('#wb-min')!.addEventListener('click', () => void getCurrentWindow().minimize());
  tb.querySelector('#wb-max')!.addEventListener('click', () => void toggleMaximize());
  tb.querySelector('#wb-close')!.addEventListener('click', () => void closeWindow());
  return tb;
}

async function toggleMaximize() {
  const w = getCurrentWindow();
  if (await w.isMaximized()) await w.unmaximize();
  else await w.maximize();
}

async function closeWindow() {
  if (state.prefs?.minimize_to_tray) {
    await hideToTray();
  } else {
    await getCurrentWindow().close();
  }
}

async function hideToTray() {
  await getCurrentWindow().hide();
  toast('已最小化到系统托盘');
}

function navCounts(): Record<string, number> {
  const c = { devices: state.devices.length, windows: state.running.size, tools: 0, about: 0 };
  if (state.tools) {
    const t = state.tools;
    c.tools = [t.scrcpy, t.adb, t.uxplay, t.hdc].filter(Boolean).length;
  }
  return c;
}

function renderSidebar(): HTMLElement {
  const counts = navCounts();
  const items: Array<[typeof state.view, string, string]> = [
    ['devices', '设备', ICONS.devices],
    ['windows', '投屏窗口', ICONS.windows],
    ['tools', '组件管理', ICONS.tools],
    ['about', '关于', ICONS.info],
  ];

  const sb = el('<div class="sidebar"></div>');
  sb.appendChild(el('<div class="side-title">导航</div>'));
  for (const [key, label, icon] of items) {
    const n = counts[key as keyof typeof counts];
    const btn = el(`
      <button class="nav-item ${state.view === key ? 'active' : ''}">
        <span class="nav-icon">${icon}</span>
        <span>${label}</span>
        ${n ? `<span class="nav-cnt">${n}</span>` : ''}
      </button>
    `);
    btn.addEventListener('click', () => {
      state.view = key;
      render();
    });
    sb.appendChild(btn);
  }
  sb.appendChild(el('<div class="sidebar-foot">支持安卓 · iPhone · 鸿蒙<br>局域网自动发现</div>'));
  return sb;
}

function renderMain(): HTMLElement {
  const main = el('<div class="main"></div>');
  if (state.view === 'devices') main.appendChild(renderDevicesView());
  else if (state.view === 'windows') main.appendChild(renderWindowsView());
  else if (state.view === 'tools') main.appendChild(renderToolsView());
  else main.appendChild(renderAboutView());
  return main;
}

/* ---------- 设备页 ---------- */

function platformCounts() {
  const c: Record<Filter, number> = { all: state.devices.length, android: 0, ios: 0, harmony: 0 };
  for (const d of state.devices) c[d.platform] += 1;
  return c;
}

function renderDevicesView(): HTMLElement {
  const wrap = el('<div style="display:flex;flex-direction:column;flex:1;min-height:0"></div>');

  const head = el(`
    <div class="main-head">
      <div>
        <div class="page-title">选择投屏设备</div>
        <div class="page-sub">
          <span class="dot g"></span>
          局域网自动发现 · 共 ${state.devices.length} 台设备
        </div>
      </div>
      <div class="mh-actions">
        <button class="btn btn-primary" id="btn-rescan">${ICONS.scan}重新扫描</button>
      </div>
    </div>
  `);
  head.querySelector('#btn-rescan')!.addEventListener('click', () => void scan());
  wrap.appendChild(head);

  const banner = el(`
    <div class="scan-banner ${state.scanning ? '' : 'off'}">
      ${state.scanning ? '<div class="scan-spin"></div>' : `<span class="dot ${state.devices.length ? 'g' : 'r'}"></span>`}
      <span>${state.scanning ? '正在扫描局域网中的设备…' : '扫描完成，设备列表已是最新'}</span>
      <button class="scan-link" id="banner-scan">${state.scanning ? '' : '再次扫描'}</button>
    </div>
  `);
  banner.querySelector('#banner-scan')?.addEventListener('click', () => void scan());
  wrap.appendChild(banner);

  const counts = platformCounts();
  const filters = el(`
    <div class="filters">
      ${(['all', 'android', 'ios', 'harmony'] as Filter[])
        .map((f) => {
          const label = f === 'all' ? '全部' : PLATFORM_LABEL[f];
          return `<button class="chip ${state.filter === f ? 'on' : ''}" data-f="${f}">${label}<span class="chip-n">${counts[f]}</span></button>`;
        })
        .join('')}
      <div class="filters-spacer"></div>
      <div class="auto-tag">${ICONS.scan}已开启自动发现</div>
    </div>
  `);
  filters.querySelectorAll<HTMLElement>('.chip').forEach((c) => {
    c.addEventListener('click', () => {
      state.filter = c.dataset.f as Filter;
      render();
    });
  });
  wrap.appendChild(filters);

  const content = el('<div class="content"></div>');
  const list = state.devices.filter((d) => state.filter === 'all' || d.platform === state.filter);

  const grid = el('<div class="device-list"></div>');
  for (const d of list) grid.appendChild(renderDeviceCard(d));
  grid.appendChild(renderManualCard());

  if (list.length === 0) {
    const empty = el(`
      <div class="empty" style="grid-column:1/-1">
        ${ICONS.empty}
        <div>当前筛选下没有设备</div>
        <div style="font-size:12px;opacity:.8">
          安卓：需开启「无线调试」· iPhone：点上方「开启接收」后用控制中心镜像 · 鸿蒙：需 USB 或手动连接
        </div>
      </div>
    `);
    grid.insertBefore(empty, grid.firstChild);
  }

  content.appendChild(grid);
  wrap.appendChild(content);
  return wrap;
}

function platformIcon(p: Platform): string {
  return p === 'android' ? ICONS.droid : p === 'ios' ? ICONS.apple : ICONS.harmony;
}

function renderDeviceCard(d: Device): HTMLElement {
  const running = state.running.has(d.id);
  const dotClass = running ? 'g' : d.state === 'ready' ? 'b' : d.state === 'waiting' ? 'y' : 'r';
  const stateText = running ? '投屏中' : (STATE_LABEL[d.state] ?? d.state);

  const sourceText: Record<string, string> = {
    usb: 'USB 连接',
    mdns: '无线调试',
    bonjour: 'AirPlay 接收端',
    manual: '手动添加',
  };

  const card = el(`
    <div class="device-card ${running ? 'running' : ''} ${d.state !== 'ready' && !running ? 'dim' : ''}">
      <div class="dev-top">
        <div class="dev-icon">${platformIcon(d.platform)}</div>
        <div class="dev-info">
          <div class="dev-name">
            ${esc(d.name)}
            <span class="badge ${d.platform === 'android' ? 'droid' : d.platform === 'ios' ? 'ios' : 'harmony'}">${PLATFORM_LABEL[d.platform]}</span>
          </div>
          <div class="dev-serial">${esc(
            d.platform === 'ios'
              ? d.address
                ? `本机 ${d.address} · 手机需在同一 Wi-Fi`
                : '本机 · 手机需在同一 Wi-Fi'
              : d.address || d.id,
          )}</div>
        </div>
      </div>
      <div class="dev-meta">
        <div class="meta-i">状态<b style="display:flex;align-items:center;gap:6px"><span class="dot ${dotClass}"></span>${esc(stateText)}</b></div>
        <div class="meta-i">连接方式<b>${esc(sourceText[d.source] ?? d.source)}</b></div>
      </div>
      <div class="dev-foot">${renderDeviceActions(d, running)}</div>
    </div>
  `);

  card.querySelectorAll<HTMLElement>('[data-act]').forEach((btn) => {
    btn.addEventListener('click', () => void handleDeviceAction(btn.dataset.act!, d));
  });
  return card;
}

function renderDeviceActions(d: Device, running: boolean): string {
  if (running) {
    return `<button class="btn btn-danger btn-flex" data-act="stop">${ICONS.stop}停止投屏</button>`;
  }
  if (d.platform === 'ios') {
    // 引擎缺失时不要让用户点了才报错，直接说明原因
    if (!state.tools?.uxplay) {
      return `<button class="btn btn-ghost btn-flex" data-act="hint">${ICONS.play}AirPlay 引擎缺失</button>`;
    }
    return `
      <button class="btn btn-primary btn-flex" data-act="start">${ICONS.play}开启接收</button>
      <button class="btn btn-ghost" data-act="hint">怎么投？</button>
    `;
  }
  if (d.platform === 'harmony' && !state.tools?.hdc) {
    return `<button class="btn btn-ghost btn-flex" data-act="hint">鸿蒙引擎未内置</button>`;
  }
  if (d.state === 'unauthorized') {
    return `<button class="btn btn-ghost btn-flex" data-act="hint">请在手机上允许调试</button>`;
  }
  if (!d.can_start) {
    return `<button class="btn btn-ghost btn-flex" disabled>设备不可用</button>`;
  }
  return `<button class="btn btn-primary btn-flex" data-act="start">${ICONS.play}开始投屏</button>`;
}

function renderManualCard(): HTMLElement {
  const card = el(`
    <div class="manual-card">
      <div class="manual-title">${ICONS.plug}手动连接</div>
      <div class="manual-desc">没搜到设备？输入 IP 直接连接。安卓默认 5555 端口，鸿蒙默认 8710。</div>
      <div class="manual-row">
        <select id="man-platform">
          <option value="android" ${state.manualPlatform === 'android' ? 'selected' : ''}>安卓</option>
          <option value="harmony" ${state.manualPlatform === 'harmony' ? 'selected' : ''}>鸿蒙</option>
        </select>
        <input id="man-addr" placeholder="192.168.1.100" value="${esc(state.manualAddress)}" />
      </div>
      <button class="btn btn-ghost" id="man-go">连接</button>
    </div>
  `);

  const sel = card.querySelector<HTMLSelectElement>('#man-platform')!;
  const inp = card.querySelector<HTMLInputElement>('#man-addr')!;
  sel.addEventListener('change', () => (state.manualPlatform = sel.value as Platform));
  inp.addEventListener('input', () => (state.manualAddress = inp.value));
  card.querySelector('#man-go')!.addEventListener('click', () => void doManualConnect());
  return card;
}

async function doManualConnect() {
  const addr = state.manualAddress.trim();
  if (!addr) {
    toast('请填写 IP 地址', 'err');
    return;
  }
  try {
    const d = await invoke<Device>('manual_connect', {
      platform: state.manualPlatform,
      address: addr,
    });
    toast(`已连接 ${d.address}`, 'ok');
    await scan();
  } catch (e) {
    toast(errText(e), 'err');
  }
}

async function handleDeviceAction(act: string, d: Device) {
  if (act === 'hint') {
    if (d.platform === 'ios') {
      if (!state.tools?.uxplay) {
        toast('安装包内缺少 AirPlay 引擎，请重新安装完整版本', 'err');
      } else {
        toast('点「开启接收」，然后在 iPhone 控制中心点「屏幕镜像」，选中本机名称');
      }
    } else if (d.platform === 'harmony') {
      toast('鸿蒙投屏需内置 hdc 引擎，当前安装包未包含', 'err');
    } else {
      toast('请在手机开发者选项里打开「USB 调试」并允许此电脑');
    }
    return;
  }

  if (act === 'stop') {
    try {
      await invoke('stop_mirror', { id: d.id });
      state.running.delete(d.id);
      render();
      toast('已停止投屏');
    } catch (e) {
      toast(errText(e), 'err');
    }
    return;
  }

  if (act === 'start') {
    try {
      if (d.platform === 'ios') {
        await invoke('start_ios_mirror', { name: d.name });
      } else if (d.platform === 'android') {
        const q = state.quality[state.prefs?.quality_preset ?? 1];
        const serial = d.address || d.id.replace('android:', '');
        await invoke('start_android_mirror', {
          serial,
          bitrate: q?.bitrate ?? '8M',
          maxFps: q?.max_fps ?? 60,
          maxSize: q?.max_size ?? 1920,
          turnScreenOff: state.prefs?.turn_screen_off ?? false,
          stayAwake: state.prefs?.stay_awake ?? false,
        });
      } else {
        // 鸿蒙投屏需要 hdc 引擎，但 hdc 无官方独立分发，本项目暂未内置。
        // 这里不假装能启动，直接说明情况。
        toast('鸿蒙投屏引擎（hdc）未内置，暂不支持', 'err');
        return;
      }
      state.running.add(d.id);
      render();
      toast('投屏已启动', 'ok');
    } catch (e) {
      toast(errText(e), 'err');
    }
  }
}

/* ---------- 投屏窗口页 ---------- */

function renderWindowsView(): HTMLElement {
  const wrap = el('<div style="display:flex;flex-direction:column;flex:1;min-height:0"></div>');
  wrap.appendChild(
    el(`
    <div class="main-head">
      <div>
        <div class="page-title">投屏窗口</div>
        <div class="page-sub">正在投屏 ${state.running.size} 个窗口</div>
      </div>
      <div class="mh-actions">
        <button class="btn btn-danger" id="stop-all" ${state.running.size ? '' : 'disabled'}>${ICONS.stop}全部停止</button>
      </div>
    </div>
  `),
  );

  const content = el('<div class="content"></div>');
  if (state.running.size === 0) {
    content.appendChild(
      el(`
      <div class="empty">
        ${ICONS.windows}
        <div>当前没有正在投屏的窗口</div>
        <div style="font-size:12px;opacity:.8">去「设备」页选择一台设备开始投屏</div>
      </div>
    `),
    );
  } else {
    const grid = el('<div class="device-list"></div>');
    for (const id of state.running) {
      const d = state.devices.find((x) => x.id === id);
      const platform: Platform = (id.split(':')[0] as Platform) ?? 'android';
      const card = el(`
        <div class="device-card running">
          <div class="dev-top">
            <div class="dev-icon">${platformIcon(platform)}</div>
            <div class="dev-info">
              <div class="dev-name">${esc(d?.name ?? id)}</div>
              <div class="dev-serial">${esc(d?.address || id)}</div>
            </div>
          </div>
          <div class="dev-meta">
            <div class="meta-i">状态<b style="display:flex;align-items:center;gap:6px"><span class="dot g"></span>投屏中</b></div>
            <div class="meta-i">平台<b>${PLATFORM_LABEL[platform] ?? platform}</b></div>
          </div>
          <div class="dev-foot">
            <button class="btn btn-danger btn-flex" data-id="${esc(id)}">${ICONS.stop}停止</button>
          </div>
        </div>
      `);
      card.querySelector('[data-id]')!.addEventListener('click', async () => {
        await invoke('stop_mirror', { id });
        state.running.delete(id);
        render();
      });
      grid.appendChild(card);
    }
    content.appendChild(grid);
  }

  wrap.appendChild(content);
  wrap.querySelector('#stop-all')?.addEventListener('click', async () => {
    await invoke('stop_all_mirrors');
    state.running.clear();
    render();
    toast('已停止所有投屏');
  });
  return wrap;
}

/* ---------- 组件管理 ---------- */

function renderToolsView(): HTMLElement {
  const wrap = el('<div style="display:flex;flex-direction:column;flex:1;min-height:0"></div>');
  wrap.appendChild(
    el(`
    <div class="main-head">
      <div>
        <div class="page-title">组件管理</div>
        <div class="page-sub">投屏引擎已随安装包内置，无需联网下载</div>
      </div>
    </div>
  `),
  );

  const rows: Array<[keyof ToolStatus, string, string]> = [
    ['scrcpy', 'scrcpy 投屏引擎', '安卓屏幕镜像与控制'],
    ['adb', 'adb 设备工具', '设备发现与无线调试'],
    ['uxplay', 'AirPlay 接收端', 'iPhone 屏幕镜像接收'],
    ['hdc', 'hdc 鸿蒙工具', '鸿蒙设备连接'],
  ];

  const content = el('<div class="content"></div>');
  const card = el('<div class="card"></div>');
  for (const [key, name, note] of rows) {
    const ok = state.tools?.[key] ?? false;
    card.appendChild(
      el(`
      <div class="tool-row">
        <div>
          <div class="tool-name">${name}</div>
          <div class="tool-note">${note}</div>
        </div>
        <span class="pill ${ok ? 'ok' : 'miss'}">${ok ? '已就绪' : '缺失'}</span>
      </div>
    `),
    );
  }
  content.appendChild(card);

  const diagCard = el(`
    <div class="card">
      <div class="card-title">诊断信息</div>
      <div class="card-desc">组件显示缺失时，把这段内容提供给开发者</div>
      <pre class="diag" id="diag">加载中…</pre>
    </div>
  `);
  content.appendChild(diagCard);
  wrap.appendChild(content);

  invoke('diagnose')
    .then((d) => {
      const pre = wrap.querySelector('#diag');
      if (pre) pre.textContent = JSON.stringify(d, null, 2);
    })
    .catch((e) => {
      const pre = wrap.querySelector('#diag');
      if (pre) pre.textContent = errText(e);
    });

  return wrap;
}

/* ---------- 关于 ---------- */

function renderAboutView(): HTMLElement {
  const wrap = el('<div style="display:flex;flex-direction:column;flex:1;min-height:0"></div>');
  wrap.appendChild(
    el(`
    <div class="main-head">
      <div>
        <div class="page-title">关于 MirrorDock</div>
        <div class="page-sub">开源手机投屏工具 · Windows / macOS</div>
      </div>
    </div>
  `),
  );

  const content = el('<div class="content"></div>');

  const themeCard = el(`
    <div class="card">
      <div class="card-title">外观</div>
      <div class="card-desc">选择界面主题。跟随系统时，会随操作系统自动切换深色/浅色。</div>
      <div class="seg" id="theme-seg">
        <button class="seg-btn ${state.prefs?.theme === 'system' ? 'on' : ''}" data-t="system">${ICONS.auto}跟随系统</button>
        <button class="seg-btn ${state.prefs?.theme === 'light' ? 'on' : ''}" data-t="light">${ICONS.sun}浅色</button>
        <button class="seg-btn ${state.prefs?.theme === 'dark' ? 'on' : ''}" data-t="dark">${ICONS.moon}深色</button>
      </div>
    </div>
  `);
  themeCard.querySelectorAll<HTMLElement>('.seg-btn').forEach((b) => {
    b.addEventListener('click', async () => {
      if (!state.prefs) return;
      state.prefs.theme = b.dataset.t as Theme;
      applyTheme();
      await persist();
      render();
    });
  });
  content.appendChild(themeCard);

  const info = el(`
    <div class="card">
      <div class="card-title">说明</div>
      <div class="card-desc" style="margin-bottom:0;line-height:1.9">
        · 安卓投屏基于 scrcpy，需在手机开启「USB 调试」或「无线调试」<br>
        · iPhone 走 AirPlay 协议，启动接收端后在控制中心选择「屏幕镜像」<br>
        · 鸿蒙设备需启用无线调试后手动填写 IP 连接<br>
        · 所有投屏数据只在局域网内传输，不经过任何服务器
      </div>
    </div>
  `);
  content.appendChild(info);
  wrap.appendChild(content);
  return wrap;
}

/* ---------- 状态栏 ---------- */

function renderStatusbar(): HTMLElement {
  const t = state.tools;
  const item = (ok: boolean, label: string) =>
    `<span class="status-item"><span class="dot ${ok ? 'g' : 'r'}"></span>${label}</span>`;

  return el(`
    <div class="statusbar">
      ${item(t?.scrcpy ?? false, 'scrcpy')}
      ${item(t?.adb ?? false, 'adb')}
      ${item(t?.hdc ?? false, 'hdc')}
      ${item(t?.uxplay ?? false, 'AirPlay')}
      <div class="status-right">
        <span>${state.devices.length} 台设备</span>
        <span>${state.running.size} 个投屏中</span>
      </div>
    </div>
  `);
}

/* ---------------- 扫描 ---------------- */

let scanTimer: number | undefined;

async function scan() {
  if (state.scanning) return;
  state.scanning = true;
  render();
  try {
    state.devices = await invoke<Device[]>('scan_devices');
    const running = await invoke<string[]>('running_mirrors');
    state.running = new Set(running);
  } catch (e) {
    toast(`扫描失败：${errText(e)}`, 'err');
  } finally {
    state.scanning = false;
    render();
  }
}

function scheduleScan() {
  if (scanTimer) window.clearInterval(scanTimer);
  const sec = state.prefs?.scan_interval ?? 0;
  if (sec > 0) {
    scanTimer = window.setInterval(() => {
      if (!document.hidden && !state.scanning) void scan();
    }, sec * 1000);
  }
}

/* ---------------- 启动 ---------------- */

async function boot() {
  try {
    state.prefs = await invoke<Prefs>('load_prefs');
  } catch {
    state.prefs = {
      theme: 'system',
      scan_interval: 5,
      minimize_to_tray: true,
      quality_preset: 1,
      turn_screen_off: false,
      stay_awake: false,
    };
  }
  applyTheme();

  try {
    state.tools = await invoke<ToolStatus>('tool_status');
  } catch {
    state.tools = null;
  }

  try {
    state.quality = await invoke<QualityPreset[]>('quality_options');
  } catch {
    state.quality = [];
  }

  render();
  await scan();
  scheduleScan();

  await listen('mirrors-stopped', () => {
    state.running.clear();
    render();
  });

  void invoke('ready_to_show');
}

void boot();
