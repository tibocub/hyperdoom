// 20 pings of 100 bytes a second (about what a game sends): each peer's round trip over the last 30 s.
const status = document.getElementById('status')
const peers = new Map() // device -> { sent: Map(n -> time), times: [], lost: 0 }
let n = 0
const room = window.hyper.room('ping', (e) => {
  if (e.type === 'join') peers.set(e.device, { sent: new Map(), times: [], lost: 0 })
  if (e.type === 'leave') peers.delete(e.device)
  if (e.type !== 'message') return
  const view = new DataView(e.data.buffer, e.data.byteOffset)
  const kind = view.getUint8(0)
  if (kind === 0) { const pong = e.data.slice(); pong[0] = 1; room.send(pong, e.device).catch(() => {}); return }
  const p = peers.get(e.device)
  const at = p?.sent.get(view.getUint32(1))
  if (at === undefined) return
  p.sent.delete(view.getUint32(1))
  p.times.push(performance.now() - at)
  if (p.times.length > 600) p.times.shift()
})
room.joined.then(() => { status.textContent = 'Waiting for someone else with this page open…' }, (err) => { status.textContent = 'Could not join: ' + err.message })
setInterval(() => {
  const data = new Uint8Array(100)
  new DataView(data.buffer).setUint32(1, ++n)
  for (const [device, p] of peers) {
    for (const [k, at] of p.sent) if (performance.now() - at > 2000) { p.sent.delete(k); p.lost++ }
    p.sent.set(n, performance.now())
    room.send(data, device).catch(() => {})
  }
}, 50)
setInterval(() => {
  if (peers.size) status.textContent = peers.size + ' other(s) here. Milliseconds, there and back:'
  document.getElementById('rows').replaceChildren(...[...peers].map(([device, p]) => {
    const sorted = [...p.times].sort((a, b) => a - b)
    const at = (q) => sorted.length ? sorted[Math.floor((sorted.length - 1) * q)].toFixed(0) : '–'
    const tr = document.createElement('tr')
    for (const v of [device.slice(0, 8), p.times.length ? p.times.at(-1).toFixed(0) : '–', at(0.5), at(0.95), at(1), p.lost]) tr.append(Object.assign(document.createElement('td'), { textContent: v }))
    return tr
  }))
}, 500)
