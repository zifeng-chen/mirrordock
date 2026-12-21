#!/usr/bin/env node
/**
 * 构建前准备内置投屏工具。
 *
 * 作用：把当前平台对应的 scrcpy 发布包下载并解压到
 *   src-tauri/resources/tools/<platform>/
 * Tauri 打包时会把 resources/ 一并放进安装目录，运行时从资源目录直接使用。
 *
 * 已存在则跳过，可通过 --force 强制重下。
 */
import fs from 'node:fs'
import path from 'node:path'
import https from 'node:https'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const RES_TOOLS = path.join(ROOT, 'src-tauri', 'resources', 'tools')

const SCRCPY_VERSION = '3.1'

// iOS AirPlay 接收端：MacDock 作者维护的 UxPlay Windows 原生移植。
// 体积仅 12MB 且自带源码，避免了上游 UxPlay 依赖 GStreamer 难以移植的问题。
// 该二进制为 GPL-3.0，随包附带的 source/ 与 licenses/ 需一并分发以合规。
const IOS_ENGINE_REPO = 'bestkakkoii/MirrorDock'
const IOS_ENGINE_TAG = 'win-native-1.12'

const FORCE = process.argv.includes('--force')

function platformDir() {
  if (process.platform === 'win32') return 'windows'
  if (process.platform === 'darwin') return 'macos'
  return 'linux'
}

function scrcpyAsset() {
  const v = SCRCPY_VERSION
  if (process.platform === 'win32') {
    return {
      url: `https://github.com/Genymobile/scrcpy/releases/download/v${v}/scrcpy-win64-v${v}.zip`,
      file: `scrcpy-win64-v${v}.zip`,
      kind: 'zip',
    }
  }
  if (process.platform === 'darwin') {
    const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64'
    return {
      url: `https://github.com/Genymobile/scrcpy/releases/download/v${v}/scrcpy-macos-${arch}-v${v}.tar.gz`,
      file: `scrcpy-macos-${arch}-v${v}.tar.gz`,
      kind: 'tar',
    }
  }
  if (process.arch !== 'x64') {
    throw new Error(
      `scrcpy 官方未提供 linux-${process.arch} 预编译包。本项目只支持 Windows 与 macOS 构建。`,
    )
  }
  return {
    url: `https://github.com/Genymobile/scrcpy/releases/download/v${v}/scrcpy-linux-x86_64-v${v}.tar.gz`,
    file: `scrcpy-linux-x86_64-v${v}.tar.gz`,
    kind: 'tar',
  }
}

function download(url, dest, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 8) return reject(new Error('重定向过多'))
    https
      .get(url, { headers: { 'User-Agent': 'mirrordock-build' } }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume()
          return download(res.headers.location, dest, redirects + 1).then(resolve, reject)
        }
        if (res.statusCode !== 200) {
          res.resume()
          return reject(new Error(`下载失败 HTTP ${res.statusCode}: ${url}`))
        }
        const total = Number(res.headers['content-length'] || 0)
        let got = 0
        let lastPct = -1
        const out = fs.createWriteStream(dest)
        res.on('data', (c) => {
          got += c.length
          if (total > 0) {
            const pct = Math.floor((got / total) * 100)
            if (pct !== lastPct && pct % 10 === 0) {
              process.stdout.write(`  下载中 ${pct}%\r`)
              lastPct = pct
            }
          }
        })
        res.pipe(out)
        out.on('close', () => {
          // close 在文件描述符完全释放后触发，Windows 上也安全
          process.stdout.write(`  下载完成 ${(got / 1048576).toFixed(1)} MB\n`)
          if (total > 0 && got !== total) {
            return reject(new Error(`下载不完整: ${got}/${total} 字节`))
          }
          resolve()
        })
        out.on('error', reject)
        res.on('error', reject)
      })
      .on('error', reject)
  })
}

function extract(archive, outDir, kind) {
  fs.mkdirSync(outDir, { recursive: true })
  if (kind === 'zip') {
    // 用系统工具解压 zip，跨平台分支处理，避免依赖 npm 包
    if (process.platform === 'win32') {
      // Windows: 优先用 tar（Win10 1803+ 内置 bsdtar，支持 zip）
      try {
        execFileSync('tar', ['-xf', archive, '-C', outDir], { stdio: 'inherit' })
        return
      } catch {
        // 回退到 PowerShell，注意路径需转义单引号
        const esc = (s) => s.replace(/'/g, "''")
        execFileSync(
          'powershell',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `$ErrorActionPreference='Stop'; Expand-Archive -LiteralPath '${esc(archive)}' -DestinationPath '${esc(outDir)}' -Force`,
          ],
          { stdio: 'inherit' },
        )
        return
      }
    }
    execFileSync('unzip', ['-o', '-q', archive, '-d', outDir], { stdio: 'inherit' })
  } else {
    execFileSync('tar', ['-xzf', archive, '-C', outDir], { stdio: 'inherit' })
  }
}

function flatten(dir) {
  // scrcpy 包里通常有一层同名目录，把内容上提一层便于查找。
  const IGNORE = new Set(['.gitkeep', '.DS_Store', 'Thumbs.db'])
  // 目标目录里可能已预先放了 iOS 引擎（macOS 由 CI 编译，文件名 uxplay），
  // 这些不是 scrcpy 包内的文件，若不排除会让 files.length !== 0，
  // 导致上提被跳过、scrcpy 留在子目录里。
  const PREEXISTING = new Set(['uxplay', 'mirror_dock', 'mirror_dock.exe', 'hdc', 'hdc.exe'])

  const classify = () =>
    fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => !IGNORE.has(e.name) && !PREEXISTING.has(e.name))

  let entries = classify()
  let dirs = entries.filter((e) => e.isDirectory())
  let files = entries.filter((e) => e.isFile())

  // 若同时存在多个目录或既有目录又有文件，说明目录里混入了上一轮构建的残留，
  // 这种情况上提条件根本不成立。改为找出唯一那个"scrcpy 包目录"（内含 scrcpy 可执行文件），
  // 只对它做上提，避免被无关残留干扰。
  if (!(files.length === 0 && dirs.length === 1)) {
    const pkgDirs = dirs.filter((d) =>
      fs.existsSync(path.join(dir, d.name, process.platform === 'win32' ? 'scrcpy.exe' : 'scrcpy')),
    )
    if (pkgDirs.length !== 1) {
      return
    }
    dirs = pkgDirs
  }

  const inner = path.join(dir, dirs[0].name)
  for (const item of fs.readdirSync(inner)) {
    const from = path.join(inner, item)
    const to = path.join(dir, item)
    if (fs.existsSync(to)) fs.rmSync(to, { recursive: true, force: true })
    fs.renameSync(from, to)
  }
  fs.rmSync(inner, { recursive: true, force: true })
}

function ensureExecutable(dir) {
  if (process.platform === 'win32') return
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name)
    if (!fs.statSync(p).isFile()) continue
    // macOS 的 uxplay 由 CI 预先编译放入，同样需要可执行位
    if (name === 'scrcpy' || name === 'adb' || name === 'uxplay' || name === 'hdc') {
      fs.chmodSync(p, 0o755)
    }
  }
}

async function ensureIosEngine(target) {
  const sfx = process.platform === 'win32' ? '.exe' : ''

  // 两个可能的引擎文件名：
  //   Windows -> mirror_dock.exe（MacDock 版 UxPlay 移植）
  //   macOS   -> uxplay（CI 从上游源码编译）
  // 注意这里不受 FORCE 影响：非 Windows 平台的引擎本来就是外部预置的，
  // 若因 --force 而重下，只会得到一个不存在的下载地址。
  const candidates = [path.join(target, `mirror_dock${sfx}`), path.join(target, `uxplay${sfx}`)]
  if (candidates.some((p) => fs.existsSync(p))) {
    console.log('[准备工具] iOS 引擎已就位，跳过')
    return
  }

  if (process.platform !== 'win32') {
    // macOS 的引擎由 CI 在前一步编译产出；此处置于 scrcpy 解压之后，
    // 若真的没编译出来说明上游步骤有问题，但不能因此拖垮安卓投屏的构建。
    console.log('[准备工具] 未找到 iOS 引擎，iPhone 投屏将不可用（不影响安卓投屏）')
    return
  }

  const asset = `https://github.com/${IOS_ENGINE_REPO}/releases/download/${IOS_ENGINE_TAG}/mirror_dock_win64.zip`
  console.log(`[准备工具] 下载 iOS 引擎 ${asset}`)

  const os = await import('node:os')
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mirrordock-ios-'))
  const zipPath = path.join(tmpDir, 'mirror_dock_win64.zip')
  const stageDir = path.join(tmpDir, 'stage')

  try {
    await download(asset, zipPath)
    const size = fs.statSync(zipPath).size
    if (size < 1024 * 1024) {
      throw new Error(`iOS 引擎下载文件过小 (${size} 字节)`)
    }
    extract(zipPath, stageDir, 'zip')

    // 包内结构为 MirrorDock/{mirror_dock.exe, licenses/, user_guide/, source/, *.cmd}
    // 只取运行时与合规所需内容，丢掉说明书等无关文件
    const inner = path.join(stageDir, 'MirrorDock')
    if (!fs.existsSync(path.join(inner, `mirror_dock${sfx}`))) {
      throw new Error(`iOS 引擎包结构异常，未找到 mirror_dock${sfx}`)
    }

    copyDir(inner, target)

    // GPL-3.0 要求分发二进制时提供对应源码，必须随包保留
    if (!fs.existsSync(path.join(target, 'source'))) {
      throw new Error('iOS 引擎缺少 source/ 目录，分发将不符合 GPL-3.0，已中止')
    }
    console.log('[准备工具] iOS 引擎已就位（含 licences 与 GPL 源码）')
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      /* 临时目录清理失败不影响结果 */
    }
  }
}

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true })
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, e.name)
    const dst = path.join(to, e.name)
    if (e.isDirectory()) {
      copyDir(src, dst)
    } else {
      fs.copyFileSync(src, dst)
    }
  }
}

async function main() {
  const sub = platformDir()
  const target = path.join(RES_TOOLS, sub)

  const sfx0 = process.platform === 'win32' ? '.exe' : ''
  const alreadyReady =
    fs.existsSync(path.join(target, `scrcpy${sfx0}`)) &&
    // iOS 引擎只在 Windows 上强制要求，其它平台允许缺失
    (process.platform !== 'win32' || fs.existsSync(path.join(target, `mirror_dock${sfx0}`)))

  if (fs.existsSync(target) && !FORCE && alreadyReady) {
    console.log(`[准备工具] ${sub} 已存在，跳过（--force 可强制重下）`)
    return
  }

  console.log(`[准备工具] 平台: ${sub}`)
  fs.mkdirSync(target, { recursive: true })

  // --force 时清掉上一轮 scrcpy 残留，否则旧的可执行文件会让 flatten 判定条件不成立。
  // 但必须保留预置的 iOS 引擎（macOS 由 CI 在前一步编译产出）与 .gitkeep。
  const KEEP = new Set(['.gitkeep', '.DS_Store', 'Thumbs.db', 'uxplay', 'mirror_dock', 'mirror_dock.exe', 'hdc', 'hdc.exe', 'licenses', 'source', 'user_guide'])
  for (const e of fs.readdirSync(target, { withFileTypes: true })) {
    if (KEEP.has(e.name)) continue
    fs.rmSync(path.join(target, e.name), { recursive: true, force: true })
  }

  const asset = scrcpyAsset()
  // 压缩包放到系统临时目录，避免污染目标目录、也避免 Windows 文件锁影响 flatten
  const os = await import('node:os')
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mirrordock-'))
  const tmp = path.join(tmpDir, asset.file)

  console.log(`[准备工具] 下载 ${asset.url}`)
  console.log(`[准备工具] 临时文件 ${tmp}`)
  await download(asset.url, tmp)

  const dlSize = fs.statSync(tmp).size
  console.log(`[准备工具] 下载文件大小: ${dlSize} 字节`)
  if (dlSize < 1024 * 1024) {
    throw new Error(`下载文件过小 (${dlSize} 字节)，可能不是有效压缩包`)
  }

  console.log('[准备工具] 解压')
  extract(tmp, target, asset.kind)

  console.log('[准备工具] 解压后目录内容:')
  for (const f of fs.readdirSync(target)) {
    const p = path.join(target, f)
    const t = fs.statSync(p)
    console.log(`   ${t.isDirectory() ? '[DIR] ' : '      '}${f}${t.isFile() ? ` (${t.size})` : ''}`)
  }

  flatten(target)
  console.log('[准备工具] 上提后目录内容:')
  for (const f of fs.readdirSync(target)) {
    console.log(`   ${f}`)
  }
  ensureExecutable(target)

  // 清理临时目录
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  } catch {
    /* 临时文件清理失败不影响结果 */
  }

  // 校验关键文件
  const sfx = process.platform === 'win32' ? '.exe' : ''
  const scrcpyPath = path.join(target, `scrcpy${sfx}`)
  const adbPath = path.join(target, `adb${sfx}`)
  if (!fs.existsSync(scrcpyPath)) {
    throw new Error(`解压后未找到 scrcpy${sfx}，实际内容: ${fs.readdirSync(target).join(', ')}`)
  }
  if (!fs.existsSync(adbPath)) {
    throw new Error(`解压后未找到 adb${sfx}，实际内容: ${fs.readdirSync(target).join(', ')}`)
  }

  console.log('[准备工具] 完成：scrcpy 与 adb 均已就位')

  // iOS 引擎放在 scrcpy 解压之后，避免其自带的 cmd/说明书被 flatten 影响
  await ensureIosEngine(target)

  const iosEngine = path.join(target, `mirror_dock${sfx}`)
  if (fs.existsSync(iosEngine)) {
    const mb = (fs.statSync(iosEngine).size / 1048576).toFixed(1)
    console.log(`[准备工具] iPhone 投屏可用（mirror_dock${sfx}, ${mb} MB）`)
  } else if (process.platform === 'win32') {
    throw new Error('Windows 构建必须内置 iOS 引擎，否则 iPhone 投屏不可用')
  }

  // hdc（鸿蒙）没有官方独立分发，只能从 DevEco Studio 提取，体积达数 GB，
  // 因此这里只做探测：仓库里预置了就保留，没有就跳过，不阻塞构建。
  const hdcPath = path.join(target, `hdc${sfx}`)
  if (fs.existsSync(hdcPath)) {
    console.log('[准备工具] 已检测到预置的 hdc，鸿蒙投屏可用')
  } else {
    console.log('[准备工具] 未预置 hdc，鸿蒙投屏将不可用（不影响安卓与 iPhone）')
  }
}

main().catch((e) => {
  console.error('[准备工具] 失败:', e.message)
  console.error('[准备工具] 平台:', process.platform, process.arch)
  console.error('[准备工具] 目录:', RES_TOOLS)
  if (e.stack) console.error(e.stack)
  process.exit(1)
})
