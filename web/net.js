// Multiplayer over HyperBrowser's live rooms: a lobby that agrees on files and rules, then carries the engine's
// packets. No DOM here: the page reads `games`, `peers`, `hosting`, `joined` and redraws on `change`.
import { MAX_PLAYERS, validGame, match, engineArgs } from './lib.js'

const encode = (m) => new TextEncoder().encode(JSON.stringify(m))
const decode = (d) => { try { return JSON.parse(new TextDecoder().decode(d)) } catch (e) { return null } }
const text = (v) => typeof v === 'string' ? v.slice(0, 24) : ''
const random = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('')

// hyper: window.hyper. on: { change(), say(text), invited(device, game), play({ game, files, net }) }
export function lobby ({ hyper, build, name, on }) {
  const games = new Map() // host device -> what it offers
  const peers = new Map() // device -> { identity, name }
  let room = null
  let hosting = null // { game, files, guests: Map device -> { name, identity }, room }
  let joined = null // { host, game, files, room }
  let playing = null // once started: { room, players: [device], you, deliver, early }

  const quiet = (p) => p.catch((e) => on.say(e.message || String(e)))
  const send = (m, to) => quiet(room.send(encode(m), to))

  function offer (to) {
    if (hosting) send({ t: 'game', players: hosting.guests.size + 1, ...hosting.game }, to)
  }

  function drop (device) {
    if (!hosting || playing || !hosting.guests.delete(device)) return
    offer()
  }

  function heard (e) {
    if (e.type === 'leave') { peers.delete(e.device); games.delete(e.device); drop(e.device); on.change(); return }
    const peer = peers.get(e.device) || { identity: null, name: '' }
    peer.identity = e.identity || peer.identity
    peers.set(e.device, peer)
    if (e.type === 'join') { send({ t: 'hi', name: name() }, e.device); offer(e.device); on.change(); return }
    const m = decode(e.data)
    if (!m) return
    if (m.t === 'hi') peer.name = text(m.name)
    if (m.t === 'game' && validGame(m)) { games.set(e.device, m); peer.name = text(m.name) }
    if (m.t === 'closed') {
      games.delete(e.device)
      if (joined && joined.host === e.device && !playing) { leaveGame(); on.say('The host closed that game.') }
    }
    if (m.t === 'join' && hosting && !playing && m.id === hosting.game.id && hosting.guests.size + 1 < MAX_PLAYERS) {
      peer.name = text(m.name)
      hosting.guests.set(e.device, peer)
      offer()
    }
    if (m.t === 'leave' && !playing) drop(e.device)
    if (m.t === 'invite' && games.get(e.device)?.id === m.id) on.invited(e.device, games.get(e.device))
    if (m.t === 'start' && joined && e.device === joined.host && !playing) onStart(m)
    on.change()
  }

  async function open () {
    if (room) return
    room = hyper.room('lobby', heard)
    try {
      await room.joined
    } catch (e) {
      room = null
      throw e
    }
    on.change()
  }

  async function gameRoom (id) {
    const r = hyper.room('game-' + id, onGame)
    await r.joined
    return r
  }

  function leaveGame () {
    if (hosting) { send({ t: 'closed' }); hosting.room.leave() }
    if (joined) { send({ t: 'leave' }, joined.host); joined.room.leave() }
    hosting = joined = null
    on.change()
  }

  // rules: { mode, skill, map }. files: [{ name, hash, ... }], the IWAD first
  async function host (rules, files) {
    await open()
    const game = { id: random(6), ...rules, build, name: text(name()), files: files.map((f) => ({ name: f.name, hash: f.hash })) }
    if (!validGame({ ...game, players: 1 })) throw new Error('A map name is like MAP01 or E1M1, and a game has at most 32 files.')
    leaveGame()
    hosting = { game, files, guests: new Map(), room: await gameRoom(game.id) }
    offer()
    on.change()
  }

  async function join (device, have) {
    const game = games.get(device)
    if (!game) throw new Error('That game is gone.')
    if (game.build !== build) throw new Error('That game runs another version of this app. Reload both.')
    const m = match(game.files, have)
    if (m.missing.length) throw new Error('You don\'t have (the same version of): ' + m.missing.join(', '))
    leaveGame()
    joined = { host: device, game, files: m.files, room: await gameRoom(game.id) }
    await room.send(encode({ t: 'join', id: game.id, name: text(name()) }), device)
    on.change()
  }

  // ---- Start and play -------------------------------------------------------

  async function start () {
    if (!hosting || !hosting.guests.size || playing) return
    const { game, files, guests } = hosting
    const seed = crypto.getRandomValues(new Uint32Array(1))[0] >>> 1
    const devices = [...guests.keys()]
    playing = { room: hosting.room, players: [null, ...devices], you: 0, deliver: null, early: [] }
    await Promise.all(devices.map((d, i) => room.send(encode({ t: 'start', id: game.id, you: i + 1, seed, players: playing.players }), d)))
    send({ t: 'closed' })
    play(game, files, seed)
  }

  function onStart (m) {
    const p = m.players
    if (m.id !== joined.game.id || !Array.isArray(p) || p.length < 2 || p.length > MAX_PLAYERS) return
    if (!Number.isInteger(m.you) || m.you < 1 || m.you >= p.length || !Number.isInteger(m.seed) || m.seed < 0) return
    if (!p.slice(1).every((d) => typeof d === 'string')) return
    // we know the host as the one who sent this
    playing = { room: joined.room, players: [joined.host, ...p.slice(1)], you: m.you, deliver: null, early: [] }
    play(joined.game, joined.files, m.seed)
  }

  function receive (player, data) {
    if (playing.deliver) playing.deliver(player, data)
    else if (playing.early.length < 4096) playing.early.push([player, data]) // before the engine runs
  }

  function onGame (e) {
    if (!playing) return
    const player = playing.players.indexOf(e.device)
    if (player < 0 || player === playing.you) return
    if (e.type === 'message' && e.data.length) receive(player, e.data)
    if (e.type === 'leave') receive(player, new Uint8Array([0x80])) // the engine's "this player quit"
  }

  function play (game, files, seed) {
    const p = playing
    on.play({
      game,
      files,
      net: {
        args: engineArgs(game, p.you, p.players.length, seed),
        send: (player, data) => {
          const device = p.players[player]
          if (device) p.room.send(data, device).catch(() => {}) // a lost packet is the netcode's to resend
        },
        started: (deliver) => {
          p.deliver = deliver
          for (const [player, data] of p.early.splice(0)) deliver(player, data)
        }
      }
    })
  }

  return {
    games,
    peers,
    get hosting () { return hosting },
    get joined () { return joined },
    get open () { return !!room },
    enter: open,
    host,
    join,
    start,
    leaveGame,
    rename: () => { if (room) { send({ t: 'hi', name: name() }); if (hosting) { hosting.game.name = text(name()); offer() } } },
    invite: (device) => { if (hosting) send({ t: 'invite', id: hosting.game.id }, device) }
  }
}
