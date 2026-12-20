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
        out.on('finish', () => {
          process.stdout.write(`  下载完成 ${(got / 1048576).toFixed(1)} MB\n`)
          out.close(() => resolve())
        })
        out.on('error', reject)
      })
      .on('error', reject)
  })
}

function extract(archive, outDir, kind) {
  fs.mkdirSync(outDir, { recursive: true })
  if (kind === 'zip') {
    if (process.platform === 'win32') {
      execFileSync(
        'powershell',
        [
          '-NoProfile',
          '-Command',
          `Expand-Archive -LiteralPath '${archive}' -DestinationPath '${outDir}' -Force`,
        ],
        { stdio: 'inherit' },
      )
    } else {
      execFileSync('unzip', ['-o', '-q', archive, '-d', outDir], { stdio: 'inherit' })
    }
  } else {
    execFileSync('tar', ['-xzf', archive, '-C', outDir], { stdio: 'inherit' })
  }
}

function flatten(dir) {
  // scrcpy 包里通常有一层同名目录，把内容上提一层便于查找。
  // 注意：目录里可能有 .gitkeep，判断时须忽略它，否则上提不会执行。
  const IGNORE = new Set(['.gitkeep', '.DS_Store', 'Thumbs.db'])
  const entries = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => !IGNORE.has(e.name))
  const dirs = entries.filter((e) => e.isDirectory())
  const files = entries.filter((e) => e.isFile())

  if (files.length === 0 && dirs.length === 1) {
    const inner = path.join(dir, dirs[0].name)
    for (const item of fs.readdirSync(inner)) {
      const from = path.join(inner, item)
      const to = path.join(dir, item)
      // 目标已存在时先删除，避免 Windows 上 rename 失败
      if (fs.existsSync(to)) fs.rmSync(to, { recursive: true, force: true })
      fs.renameSync(from, to)
    }
    fs.rmdirSync(inner)
  }
}

function ensureExecutable(dir) {
  if (process.platform === 'win32') return
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name)
    if (fs.statSync(p).isFile() && (name === 'scrcpy' || name === 'adb' || name === 'uxplay')) {
      fs.chmodSync(p, 0o755)
    }
  }
}

async function main() {
  const sub = platformDir()
  const target = path.join(RES_TOOLS, sub)

  if (fs.existsSync(target) && !FORCE) {
    const hasScrcpy = fs
      .readdirSync(target)
      .some((f) => f.includes('scrcpy') || fs.existsSync(path.join(target, f, 'scrcpy')))
    if (hasScrcpy) {
      console.log(`[准备工具] ${sub} 已存在，跳过（--force 可强制重下）`)
      return
    }
  }

  console.log(`[准备工具] 平台: ${sub}`)
  fs.mkdirSync(target, { recursive: true })

  const asset = scrcpyAsset()
  const tmp = path.join(target, `_${asset.file}`)

  console.log(`[准备工具] 下载 ${asset.url}`)
  await download(asset.url, tmp)

  console.log('[准备工具] 解压')
  extract(tmp, target, asset.kind)
  fs.rmSync(tmp, { force: true })

  flatten(target)
  ensureExecutable(target)

  // 校验关键文件
  const has = (n) => fs.existsSync(path.join(target, n))
  const sfx = process.platform === 'win32' ? '.exe' : ''
  if (!has(`scrcpy${sfx}`) && !has('scrcpy')) {
    throw new Error('解压后未找到 scrcpy 可执行文件，请检查包结构')
  }

  console.log('[准备工具] 完成')
  for (const f of fs.readdirSync(target)) {
    const p = path.join(target, f)
    if (fs.statSync(p).isFile()) {
      console.log(`  ${f}`)
    }
  }
}

main().catch((e) => {
  console.error('[准备工具] 失败:', e.message)
  process.exit(1)
})
