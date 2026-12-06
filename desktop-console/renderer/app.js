const $ = (s) => document.querySelector(s)
const API = window.axon

let S = {
  running: false, ip: '127.0.0.1', port: 6969, sharePort: 6971,
  token: '', serverVersion: null, apkExists: false, autostart: false
}
let busy = false

function toast(t) {
  const e = $('#toast')
  e.textContent = t
  e.classList.add('show')
  clearTimeout(toast._t)
  toast._t = setTimeout(() => e.classList.remove('show'), 1700)
}

function shortToken(t) {
  if (!t) return '—'
  return t.slice(0, 8) + '…' + t.slice(-5)
}

function setQR(el, text) {
  try {
    const qr = qrcode(0, 'M')
    qr.addData(text)
    qr.make()
    el.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 1 })
  } catch (e) {
    el.textContent = '二维码生成失败'
  }
}

function shareUrl() {
  return `http://${S.ip}:${S.sharePort}/`
}
function tokenUrl() {
  return `http://${S.ip}:${S.port}/?token=${encodeURIComponent(S.token || '')}`
}

function render() {
  $('#pulse').classList.toggle('off', !S.running)
  $('#stTitle').textContent = S.running ? '服务运行中' : '服务已停止'
  $('#stSub').textContent = S.running ? `${S.ip} : ${S.port}` : '启动后手机即可连接'
  $('#stRight').textContent = S.running ? (S.serverVersion ? '服务 v' + S.serverVersion : '运行中') : '未运行'

  const b = $('#btnToggle')
  b.textContent = busy ? '处理中…' : (S.running ? '停止服务' : '启动服务')
  b.classList.toggle('stop', S.running)
  b.disabled = busy

  $('#shareUrl').textContent = `${S.ip}:${S.sharePort}`
  setQR($('#qrShare'), shareUrl())

  $('#token').textContent = shortToken(S.token)
  $('#token').title = S.token
  setQR($('#qrToken'), tokenUrl())

  $('#switchAuto').classList.toggle('on', !!S.autostart)
}

async function refresh() {
  S = await API.status()
  render()
}

async function toggleService() {
  if (busy) return
  busy = true
  render()
  try {
    S = S.running ? await API.stop() : await API.start()
    toast(S.running ? '服务已启动' : '服务已停止，电脑可以睡眠了')
  } catch (e) {
    toast('操作失败：' + (e && e.message ? e.message : e))
  }
  busy = false
  render()
}

// ---- 事件 ----
$('#btnToggle').onclick = toggleService
$('#btnCopyLink').onclick = async () => {
  await API.copy(shareUrl())
  toast('链接已复制')
}
$('#btnApk').onclick = () => API.openUrl(shareUrl())
$('#btnCopyToken').onclick = async () => {
  if (!S.token) return toast('暂无秘钥')
  await API.copy(S.token)
  toast('秘钥已复制')
}
$('#btnNewToken').onclick = async () => {
  if (!confirm('换新后手机需要重新连接，确定吗？')) return
  busy = true
  render()
  try {
    S = await API.newToken()
    toast('秘钥已换新')
  } catch (e) {
    toast('换新失败')
  }
  busy = false
  render()
}
$('#switchAuto').onclick = async () => {
  const next = !S.autostart
  const r = await API.setAutostart(next)
  if (r && r.ok) {
    S.autostart = next
    render()
    toast(next ? '已开启开机自启' : '已关闭开机自启')
  } else {
    toast('设置失败：' + ((r && r.error) || '未知错误'))
  }
}
$('#openDir').onclick = () => API.openDir()
$('#btnMin').onclick = () => API.hide()
$('#btnClose').onclick = () => API.hide()

document.querySelectorAll('.theme button').forEach(b => {
  b.onclick = () => {
    document.querySelectorAll('.theme button').forEach(x => x.classList.remove('active'))
    b.classList.add('active')
    document.documentElement.classList.toggle('light', b.dataset.theme === 'light')
  }
})

// ---- 启动 ----
API.onStatus((s) => { S = s; render() })
refresh()
