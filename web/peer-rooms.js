// window.hyper.room for browsers that have none (Peersky...): WebRTC data channels between people who paired by
// copying a code each way. Same shape as HyperBrowser's rooms, so net.js runs as it is.
// shortcut: one reliable ordered channel per peer (a lost packet stalls the ones behind it) and no signalling
// server, so no lobby of strangers; upgrade by relaying the codes through a server or a Hyperswarm topic.
const STUN = [{ urls: 'stun:stun.l.google.com:19302' }]
const text = new TextEncoder()
const CONTROL = 0
const MESSAGE = 1

const hex = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('')
const bytes = async (stream) => new Uint8Array(await new Response(stream).arrayBuffer())

// A session description as a short string to copy.
async function pack (desc) {
  const json = text.encode(JSON.stringify({ type: desc.type, sdp: desc.sdp }))
  const z = await bytes(new Blob([json]).stream().pipeThrough(new CompressionStream('deflate-raw')))
  return btoa(String.fromCharCode(...z))
}

async function unpack (code) {
  const z = Uint8Array.from(atob(code.replace(/\s+/g, '')), (c) => c.charCodeAt(0))
  const { type, sdp } = JSON.parse(new TextDecoder().decode(await bytes(new Blob([z]).stream().pipeThrough(new DecompressionStream('deflate-raw')))))
  if (typeof sdp !== 'string' || (type !== 'offer' && type !== 'answer')) throw new Error('That is not a code from this app.')
  return { type, sdp }
}

// The code is only good with every candidate in it: wait for them (a few seconds at most).
const gathered = (pc) => new Promise((resolve) => {
  if (pc.iceGatheringState === 'complete') return resolve()
  const done = () => { clearTimeout(timer); pc.removeEventListener('icegatheringstatechange', check); resolve() }
  const check = () => { if (pc.iceGatheringState === 'complete') done() }
  const timer = setTimeout(done, 4000)
  pc.addEventListener('icegatheringstatechange', check)
})

export function install () {
  const me = hex(8)
  const conns = new Map() // device -> { id, pc, dc, rooms: Set of names the other side is in }
  const rooms = new Map() // name -> handler
  let pending = null // the offer made, waiting for its reply

  const frame = (kind, body) => { const out = new Uint8Array(body.length + 1); out[0] = kind; out.set(body, 1); return out }
  const control = (conn, m) => { if (conn.dc.readyState === 'open') conn.dc.send(frame(CONTROL, text.encode(JSON.stringify(m)))) }
  const tell = (m) => conns.forEach((c) => c.id && control(c, m))

  function heard (conn, data) {
    if (data[0] === MESSAGE) {
      const n = data[1]
      const name = new TextDecoder().decode(data.subarray(2, 2 + n))
      if (conn.id && rooms.has(name)) rooms.get(name)({ type: 'message', device: conn.id, data: data.slice(2 + n) })
      return
    }
    let m
    try { m = JSON.parse(new TextDecoder().decode(data.subarray(1))) } catch (e) { return }
    if (m.t === 'hello' && typeof m.id === 'string' && !conn.id && !conns.has(m.id)) {
      conn.id = m.id
      conns.set(m.id, conn)
      for (const name of rooms.keys()) control(conn, { t: 'join', room: name })
    } else if (m.t === 'join' && conn.id && typeof m.room === 'string') {
      conn.rooms.add(m.room)
      rooms.get(m.room)?.({ type: 'join', device: conn.id })
    } else if (m.t === 'leave' && conn.id && conn.rooms.delete(m.room)) {
      rooms.get(m.room)?.({ type: 'leave', device: conn.id })
    }
  }

  function drop (conn) {
    if (!conn.id || conns.get(conn.id) !== conn) return
    conns.delete(conn.id)
    for (const name of conn.rooms) rooms.get(name)?.({ type: 'leave', device: conn.id })
    conn.rooms.clear()
  }

  function adopt (pc, dc) {
    const conn = { id: null, pc, dc, rooms: new Set() }
    dc.binaryType = 'arraybuffer'
    dc.onopen = () => control(conn, { t: 'hello', id: me })
    dc.onmessage = (e) => heard(conn, new Uint8Array(e.data))
    dc.onclose = () => drop(conn)
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' || pc.connectionState === 'closed') drop(conn) }
  }

  const newPeer = () => new RTCPeerConnection({ iceServers: localStorage.getItem('stun') === 'off' ? [] : STUN })

  function room (name, handler) {
    rooms.set(name, handler)
    tell({ t: 'join', room: name })
    for (const c of conns.values()) if (c.rooms.has(name)) handler({ type: 'join', device: c.id })
    return {
      joined: Promise.resolve(),
      send (data, to) {
        const targets = to === undefined ? [...conns.values()].filter((c) => c.rooms.has(name)) : [conns.get(to)]
        const n = text.encode(name)
        const body = new Uint8Array(1 + n.length + data.length)
        body[0] = n.length
        body.set(n, 1)
        body.set(data, 1 + n.length)
        for (const c of targets) {
          if (!c || c.dc.readyState !== 'open') return Promise.reject(new Error('That player is not connected.'))
          c.dc.send(frame(MESSAGE, body))
        }
        return Promise.resolve()
      },
      leave () {
        if (rooms.get(name) !== handler) return
        rooms.delete(name)
        tell({ t: 'leave', room: name })
      }
    }
  }

  // Pairing: A offers() and sends the code, B accepts() it and sends the reply back, A finish()es with it.
  const manual = {
    get peers () { return conns.size },
    async offer () {
      const pc = newPeer()
      adopt(pc, pc.createDataChannel('game'))
      await pc.setLocalDescription(await pc.createOffer())
      await gathered(pc)
      pending?.close()
      pending = pc
      return pack(pc.localDescription)
    },
    async accept (code) {
      const offer = await unpack(code)
      if (offer.type !== 'offer') throw new Error('That is a reply, not an invitation.')
      const pc = newPeer()
      pc.ondatachannel = (e) => adopt(pc, e.channel)
      await pc.setRemoteDescription(offer)
      await pc.setLocalDescription(await pc.createAnswer())
      await gathered(pc)
      return pack(pc.localDescription)
    },
    async finish (code) {
      const answer = await unpack(code)
      if (answer.type !== 'answer') throw new Error('That is an invitation, not a reply.')
      if (!pending) throw new Error('Make an invitation first.')
      const pc = pending
      pending = null
      await pc.setRemoteDescription(answer)
    }
  }

  window.hyper = { room, manual }
}

if (!window.hyper) install()
