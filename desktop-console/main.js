const { app, BrowserWindow, Tray, Menu, ipcMain, clipboard, shell, nativeImage } = require('electron')
const path = require('path')
const fs = require('fs')
const os = require('os')
const http = require('http')
const { spawn } = require('child_process')

const APP_DIR = 'D:\\Apps\\axon-touchpad'
const START_PS1 = path.join(APP_DIR, 'start.ps1')
const STOP_PS1 = path.join(APP_DIR, 'stop.ps1')
const TOKEN_FILE = path.join(APP_DIR, 'axon-token.txt')
const APK_FILE = path.join(__dirname, 'apk', 'axon.apk')
const LOGO = path.join(__dirname, 'renderer', 'logo.png')
const ICO = path.join(__dirname, 'renderer', 'axon.ico')
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
const RUN_NAME = 'JunliraConsole'
const SERVICE_PORT = 6969
const SHARE_PORT = 6971

let win = null
let tray = null
let shareServer = null
let pollTimer = null
let quitting = false

// ---------- 工具 ----------
function localIP() {
  const nets = os.networkInterfaces()
  let best = null
  for (const name of Object.keys(nets)) {
    for (const n of nets[name] || []) {
      if (n.family !== 'IPv4' || n.internal) continue
      if (n.address.startsWith('169.254.')) continue
      if (n.address.startsWith('192.168.')) return n.address
      if (!best) best = n.address
    }
  }
  return best || '127.0.0.1'
}

function readToken() {
  try { return fs.readFileSync(TOKEN_FILE, 'utf8').trim() } catch { return '' }
}

function parseVersion(text) {
  const m = /server=([0-9.]+)/.exec(text || '')
  return m ? m[1] : null
}

function httpGet(url, timeoutMs) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: timeoutMs || 900 }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (d) => { body += d })
      res.on('end', () => resolve({ ok: true, body, status: res.statusCode }))
    })
    req.on('timeout', () => { req.destroy(); resolve({ ok: false }) })
    req.on('error', () => resolve({ ok: false }))
  })
}

function runPs1(file) {
  return new Promise((resolve) => {
    let out = ''
    let done = false
    const ps = spawn('powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file],
      { cwd: APP_DIR, windowsHide: true })
    const finish = (code) => {
      if (done) return
      done = true
      resolve({ code, out })
    }
    ps.stdout.on('data', (d) => { out += d.toString() })
    ps.stderr.on('data', (d) => { out += d.toString() })
    ps.on('close', (code) => finish(code))
    setTimeout(() => {
      try { ps.kill() } catch { /* ignore */ }
      finish(-1)
    }, 30000)
  })
}

function regQuery() {
  try {
    const out = require('child_process').execSync(
      `reg query "${RUN_KEY}" /v ${RUN_NAME}`, { windowsHide: true }).toString()
    return out.includes(RUN_NAME)
  } catch {
    return false
  }
}

function setAutostart(enable) {
  const exe = path.join(__dirname, 'runtime', 'electron.exe')
  const target = fs.existsSync(exe) ? exe : process.execPath
  const cmd = `"${target}" "${__dirname}"`
  try {
    if (enable) {
      require('child_process').execSync(
        `reg add "${RUN_KEY}" /v ${RUN_NAME} /t REG_SZ /d "${cmd}" /f`, { windowsHide: true })
    } else {
      require('child_process').execSync(
        `reg delete "${RUN_KEY}" /v ${RUN_NAME} /f`, { windowsHide: true })
    }
    return { ok: true }
  } catch (e) {
    return { ok: false, error: String(e.message || e) }
  }
}

function createShortcut() {
  const exe = path.join(__dirname, 'runtime', 'electron.exe')
  const target = fs.existsSync(exe) ? exe : process.execPath
  const ps = [
    "$ws = New-Object -ComObject WScript.Shell",
    "$desktop = [Environment]::GetFolderPath('Desktop')",
    "$lnk = $ws.CreateShortcut((Join-Path $desktop 'Junlira 触控板.lnk'))",
    "$lnk.TargetPath = '" + target.replace(/\\/g, '\\\\') + "'",
    "$lnk.Arguments = '" + __dirname.replace(/\\/g, '\\\\') + "'",
    "$lnk.WorkingDirectory = '" + __dirname.replace(/\\/g, '\\\\') + "'",
    "$lnk.IconLocation = '" + LOGO.replace(/\\/g, '\\\\') + "'",
    "$lnk.Description = 'Junlira 触控板控制台'",
    "$lnk.Save()",
    "Write-Output 'ok'"
  ].join('\r\n')
  const tmp = path.join(os.tmpdir(), 'axon-shortcut.ps1')
  fs.writeFileSync(tmp, ps, 'utf8')
  try {
    const out = require('child_process').execSync(
      `powershell.exe -NoProfile -ExecutionPolicy Bypass -File "${tmp}"`, { windowsHide: true }).toString()
    return { ok: out.includes('ok') }
  } catch (e) {
    return { ok: false, error: String(e.message || e) }
  }
}

// ---------- 分享服务（手机下载 APK，不依赖 Go 服务端） ----------
function startShareServer() {
  if (shareServer) return
  shareServer = http.createServer((req, res) => {
    const url = req.url.split('?')[0]
    if (url === '/logo.png') {
      const p = path.join(__dirname, 'renderer', 'logo.png')
      if (!fs.existsSync(p)) {
        res.writeHead(404, { 'Content-Type': 'text/plain' })
        res.end('no logo')
        return
      }
      const stat = fs.statSync(p)
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': stat.size })
      fs.createReadStream(p).pipe(res)
      return
    }
    if (url === '/axon.apk') {
      if (!fs.existsSync(APK_FILE)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('APK missing')
        return
      }
      const stat = fs.statSync(APK_FILE)
      res.writeHead(200, {
        'Content-Type': 'application/vnd.android.package-archive',
        'Content-Length': stat.size,
        'Content-Disposition': 'attachment; filename="AxonTouchpad.apk"'
      })
      fs.createReadStream(APK_FILE).pipe(res)
      return
    }
    if (url === '/' || url === '/index.html') {
      const size = fs.existsSync(APK_FILE)
        ? (fs.statSync(APK_FILE).size / 1024 / 1024).toFixed(2) + ' MB'
        : '-'
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(sharePage(size))
      return
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('not found')
  })
  shareServer.on('error', () => { shareServer = null })
  shareServer.listen(SHARE_PORT, '0.0.0.0')
}

function sharePage(sizeText) {
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Junlira 触控板 · 下载</title><style>
*{box-sizing:border-box;margin:0;padding:0}
body{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;
font-family:-apple-system,"PingFang SC","Noto Sans CJK SC",sans-serif;
background:radial-gradient(120% 90% at 50% -10%,#141c33 0%,#0a0f1c 55%,#0d1427 100%);color:#e9eef9}
.card{width:100%;max-width:380px;text-align:center}
.logo{width:88px;height:88px;border-radius:26px;margin:0 auto 22px;
background:#0b1226;display:flex;align-items:center;justify-content:center;overflow:hidden}
h1{font-size:21px;font-weight:700;letter-spacing:.3px}
p{color:#8b96ab;font-size:13px;line-height:1.8;margin-top:10px}
.btn{display:block;margin:26px auto 0;width:100%;height:52px;border-radius:15px;
background:linear-gradient(135deg,#22D3EE,#A78BFA);color:#04121f;font-size:16px;font-weight:700;
text-decoration:none;line-height:52px;box-shadow:0 10px 26px rgba(34,211,238,.25)}
.meta{margin-top:14px;font-size:11.5px;color:#5d6a80}
.tip{margin-top:22px;padding:14px 16px;border-radius:14px;background:rgba(255,255,255,.05);
border:1px solid rgba(255,255,255,.09);font-size:12px;color:#8b96ab;line-height:1.8;text-align:left}
</style></head><body><div class="card">
<div class="logo"><img src="/logo.png" style="width:100%;height:100%;object-fit:cover" alt=""></div>
<h1>Junlira 触控板</h1>
<p>把手机变成电脑的无线触控板<br>装好后和电脑连同一个 WiFi 自动发现</p>
<a class="btn" href="/axon.apk">下载安装</a>
<div class="meta">Android APK · ${sizeText}</div>
<div class="tip">安装时如果提示「未知来源」，选允许即可。<br>装好后打开 App，电脑端服务开着会自动出现你的电脑。</div>
</div></body></html>`
}

// ---------- 状态 ----------
async function getStatus() {
  const v = await httpGet(`http://127.0.0.1:${SERVICE_PORT}/version`)
  return {
    running: v.ok,
    ip: localIP(),
    port: SERVICE_PORT,
    sharePort: SHARE_PORT,
    token: readToken(),
    serverVersion: v.ok ? parseVersion(v.body) : null,
    apkExists: fs.existsSync(APK_FILE),
    autostart: regQuery()
  }
}

async function pushStatus() {
  if (!win || win.isDestroyed()) return
  win.webContents.send('status-changed', await getStatus())
}

// ---------- 窗口 / 托盘 ----------
function createWindow() {
  win = new BrowserWindow({
    width: 480,
    height: 900,
    minWidth: 430,
    minHeight: 640,
    show: false,
    frame: false,
    resizable: true,
    backgroundColor: '#0a0f1c',
    icon: fs.existsSync(ICO) ? ICO : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'))
  win.once('ready-to-show', () => win.show())
  win.on('close', (e) => {
    if (!quitting) {
      e.preventDefault()
      win.hide()
    }
  })
}

function createTray() {
  const img = fs.existsSync(LOGO)
    ? nativeImage.createFromPath(LOGO).resize({ width: 20, height: 20 })
    : nativeImage.createEmpty()
  tray = new Tray(img)
  tray.setToolTip('Junlira 触控板')
  const menu = Menu.buildFromTemplate([
    { label: '打开控制台', click: () => { win.show(); win.focus() } },
    { type: 'separator' },
    { label: '启动服务', click: () => startService() },
    { label: '停止服务', click: () => stopService() },
    { type: 'separator' },
    { label: '退出', click: () => { quitting = true; app.quit() } }
  ])
  tray.setContextMenu(menu)
  tray.on('click', () => { win.show(); win.focus() })
}

async function startService() {
  await runPs1(START_PS1)
  await new Promise(r => setTimeout(r, 600))
  await pushStatus()
  return getStatus()
}

async function stopService() {
  await runPs1(STOP_PS1)
  await new Promise(r => setTimeout(r, 400))
  await pushStatus()
  return getStatus()
}

// ---------- IPC ----------
ipcMain.handle('status', () => getStatus())
ipcMain.handle('start', () => startService())
ipcMain.handle('stop', () => stopService())
ipcMain.handle('copy', (e, text) => { clipboard.writeText(String(text || '')); return { ok: true } })
ipcMain.handle('open-dir', () => { shell.openPath(APP_DIR); return { ok: true } })
ipcMain.handle('open-url', (e, url) => { shell.openExternal(String(url)); return { ok: true } })
ipcMain.handle('new-token', async () => {
  const token = Array.from({ length: 32 }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('')
  fs.writeFileSync(TOKEN_FILE, token, 'utf8')
  await runPs1(STOP_PS1)
  await runPs1(START_PS1)
  await new Promise(r => setTimeout(r, 700))
  await pushStatus()
  return getStatus()
})
ipcMain.handle('autostart', (e, enable) => setAutostart(!!enable))
ipcMain.handle('get-autostart', () => regQuery())
ipcMain.handle('create-shortcut', () => createShortcut())
ipcMain.handle('hide', () => { win.hide(); return { ok: true } })

// ---------- 启动 ----------
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  try { app.setAppUserModelId('com.junlira.touchpad.console') } catch { /* ignore */ }
  app.on('second-instance', () => { if (win) { win.show(); win.focus() } })
  app.whenReady().then(async () => {
    createWindow()
    createTray()
    startShareServer()
    await pushStatus()
    pollTimer = setInterval(pushStatus, 3000)
  })
  app.on('window-all-closed', () => { /* 托盘常驻，不退出 */ })
  app.on('before-quit', () => { quitting = true })
}
