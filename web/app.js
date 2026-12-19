// The menu: tabs Play (profiles), Library, Lobbies, Settings.
import './peer-rooms.js' // first: it makes window.hyper where there is none
import * as folder from './folder.js'
import { run, toggleFullscreen } from './game.js'
import { lobby } from './net.js'
import { BUNDLED, MAX_PLAYERS, filterGames, match, profileId } from './lib.js'

const hyper = window.hyper
const $ = (selector) => document.querySelector(selector)

function h (tag, attrs, ...children) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else if (k !== 'value' && v !== false && v != null) el.setAttribute(k, v === true ? '' : v)
  }
  el.append(...children.flat().filter((c) => c !== null && c !== false && c !== undefined))
  if ('value' in (attrs || {})) el.value = attrs.value // after the options of a select
  return el
}
const button = (text, onclick, attrs) => h('button', { type: 'button', ...attrs, onclick: () => act(onclick) }, text)
function select (value, options, onchange, attrs) {
  const el = h('select', { ...attrs, onchange: (e) => act(() => onchange(e.target.value)) }, options.map(([, t]) => h('option', null, t)))
  options.forEach(([v], i) => { el.options[i].value = v })
  el.value = value
  return el
}

const say = (text) => { $('#status').textContent = text || '' }
async function act (fn) {
  try {
    say('')
    await fn()
  } catch (e) {
    if (e.name !== 'AbortError') say(e.message || String(e))
  }
}

const stored = (key, otherwise) => { try { return localStorage.getItem(key) ?? otherwise } catch (e) { return otherwise } }
const store = (key, value) => { try { localStorage.setItem(key, value) } catch (e) {} }

const state = {
  tab: 'play',
  folder: '', // '' none picked, 'ok', 'lost'
  library: { wads: [], mods: [], music: [] },
  profiles: [],
  profile: stored('profile', ''),
  name: stored('name', ''),
  filter: { joinable: true, mode: '', uses: [], friends: false },
  rules: { mode: 'coop', skill: '3', map: '' },
  friends: new Set(), // identity keys
  invite: null, // { device, game }
  build: '',
  net: null,
  confirmDelete: false,
  playing: false
}

// ---- Data --------------------------------------------------------------------

// Without a folder there is nowhere to keep profiles: the built-in games, settings not kept.
const temporary = () => BUNDLED.map((iwad, i) => ({ id: 'freedoom' + (2 - i), name: 'Freedoom: Phase ' + (2 - i), iwad, mods: [], soundfont: '', temporary: true }))
const current = () => state.profiles.find((p) => p.id === state.profile) || state.profiles[0]

async function reload () {
  state.library = await folder.scan()
  let profiles = await folder.profiles()
  if (state.folder === 'ok' && !profiles.length) {
    for (const p of temporary()) await folder.saveProfile({ id: p.id, name: p.name, iwad: p.iwad, mods: [], soundfont: '' })
    profiles = await folder.profiles()
  }
  state.profiles = state.folder === 'ok' ? profiles : temporary()
  render()
}

const find = (list, id) => list.find((f) => f.id === id)
const have = () => [...state.library.wads, ...state.library.mods]

// The profile's files as the library has them, the IWAD first; throws naming what is gone.
function filesOf (profile) {
  const wanted = [[state.library.wads, profile.iwad], ...profile.mods.map((m) => [state.library.mods, m])]
  const missing = wanted.filter(([list, id]) => !find(list, id)).map(([, id]) => id)
  if (missing.length) throw new Error('Not in your folder any more: ' + missing.join(', '))
  return wanted.map(([list, id]) => find(list, id))
}

async function change (profile, changes) {
  Object.assign(profile, changes)
  if (!profile.temporary) {
    const { temporary, ...saved } = profile
    await folder.saveProfile(saved)
  }
  render()
}

// ---- Playing -----------------------------------------------------------------

async function play (files, net) {
  if (state.playing) return
  const profile = current()
  // read everything before leaving the menu: a file may be gone
  const loaded = []
  for (const f of files) loaded.push(f.bundled ? { name: f.name, bundled: f.bundled } : { name: f.name, data: await folder.bytes(f) })
  const font = profile.soundfont && find(state.library.music, profile.soundfont)
  const soundfont = font ? await folder.bytes(font) : null
  const kept = profile.temporary ? null : await folder.profileFiles(profile.id)
  state.playing = true
  $('#menu').hidden = true
  $('#game').hidden = false
  try {
    await run({
      canvas: $('#canvas'),
      files: loaded,
      soundfont,
      profile: kept,
      net,
      onStatus: (s) => { $('#loading').textContent = s },
      onReady: () => { $('#loading').textContent = '' },
      onExit: (code, reason) => ended(code && reason !== 'quit' && reason !== 'restart' ? 'The engine stopped: ' + (reason || 'code ' + code) : '', net)
    })
  } catch (e) {
    if (e && e.name === 'ExitStatus') return
    console.error(e)
    ended(e.message || String(e), net)
  }
}

// The engine runs once per page: back to the menu is a reload, on the tab the game came from.
function ended (reason, net) {
  state.net?.leaveGame() // or the others wait for us forever
  // anything still shown over the game is an error (a save that failed)
  const message = reason || $('#loading').textContent
  try { sessionStorage.setItem('back', JSON.stringify({ tab: net ? 'lobbies' : 'play', message })) } catch (e) {}
  location.reload()
}

function cameBack () {
  try {
    const back = JSON.parse(sessionStorage.getItem('back'))
    sessionStorage.removeItem('back')
    return back
  } catch (e) {
    return null
  }
}

// ---- Multiplayer -------------------------------------------------------------

async function online () {
  if (!hyper || !hyper.room) throw new Error('Playing with others needs HyperBrowser.')
  if (!state.net) {
    // build.txt: the threaded engine's hash, which the build without threads (phones) answers to as well
    state.build = (await (await fetch('build.txt')).text()).trim()
    state.net = state.net || lobby({
      hyper,
      build: state.build,
      name: () => state.name,
      on: {
        change: () => { if (state.tab === 'lobbies' && !typing()) render() },
        say,
        invited: (device, game) => { state.invite = { device, game }; say((game.name || 'Someone') + ' invites you to play: see Lobbies.') },
        play: ({ files, net }) => act(() => play(files, net))
      }
    })
  }
  await state.net.enter()
}

// A redraw would take the caret out of a field being typed in.
const typing = () => !!document.activeElement?.matches('textarea, input:not([type=checkbox])')

async function readFriends () {
  const list = await hyper.contacts.list()
  state.friends = new Set(list.filter((c) => c.state === 'friend').map((c) => c.identity))
  if (!typing()) render()
}

async function loadFriends () {
  try {
    await readFriends()
  } catch (e) {
    store('friends', '') // refused or taken back: the button asks again
    throw e
  }
  store('friends', 'on')
  hyper.contacts.on(() => act(readFriends))
  render()
}

// ---- Play tab ----------------------------------------------------------------

function noFolder () {
  if (state.folder === 'ok') return null
  return h('section', null,
    h('p', null, state.folder === 'lost'
      ? 'Your game folder is no longer allowed or no longer there.'
      : 'Choose a folder to add your own WADs and mods, and to keep settings and saves. Without one you can play Freedoom, and nothing is kept.'),
    button('Choose folder…', chooseFolder))
}

async function chooseFolder () {
  try {
    await folder.pick()
  } catch (e) {
    if (e.name !== 'AbortError') throw e
    // a refusal looks like Cancel: say what else it can be
    throw new Error('No folder was set. If you did pick one and weren’t asked to allow it, this HyperBrowser is too old for folders, or the folder holds its own data (your home folder does).')
  }
  state.folder = 'ok'
  await reload()
}

function modList (profile) {
  const move = (i, by) => {
    const mods = [...profile.mods]
    mods.splice(i + by, 0, ...mods.splice(i, 1))
    return change(profile, { mods })
  }
  const unused = state.library.mods.filter((m) => !profile.mods.includes(m.id))
  return [
    h('p', { class: 'dim' }, 'Mods, loaded in this order:'),
    h('ul', null, profile.mods.map((id, i) => h('li', null,
      h('span', { class: 'grow' }, (i + 1) + '. ' + id, find(state.library.mods, id) ? null : h('span', { class: 'bad' }, ' (not in your folder)')),
      button('▲', () => move(i, -1), { disabled: i === 0, 'aria-label': 'Load ' + id + ' earlier' }),
      button('▼', () => move(i, 1), { disabled: i === profile.mods.length - 1, 'aria-label': 'Load ' + id + ' later' }),
      button('×', () => change(profile, { mods: profile.mods.filter((m) => m !== id) }), { 'aria-label': 'Remove ' + id })))),
    unused.length
      ? h('div', { class: 'row' }, select('', [['', 'Add a mod…'], ...unused.map((m) => [m.id, m.name])], (id) => id && change(profile, { mods: [...profile.mods, id] }), { 'aria-label': 'Add a mod' }))
      : h('p', { class: 'dim' }, state.library.mods.length ? 'All your mods are in.' : 'No mods yet: drop files in the mods folder.')
  ]
}

function playTab () {
  const profile = current()
  const kept = state.folder === 'ok'
  const wads = state.library.wads.map((w) => [w.id, w.bundled ? w.name + ' (built in)' : w.name])
  if (!find(state.library.wads, profile.iwad)) wads.push([profile.iwad, profile.iwad + ' (not in your folder)'])
  return [
    noFolder(),
    h('div', { class: 'columns' },
      h('section', null,
        h('h2', null, 'Profiles'),
        h('ul', { class: 'pick' }, state.profiles.map((p) => h('li', null,
          button(p.name, () => { state.profile = p.id; state.confirmDelete = false; store('profile', p.id); render() }, { 'aria-current': p.id === profile.id })))),
        kept && button('New profile', async () => {
          const id = profileId('New profile', state.profiles.map((p) => p.id))
          await folder.saveProfile({ id, name: 'New profile', iwad: profile.iwad, mods: [], soundfont: '' })
          state.profile = id
          store('profile', id)
          await reload()
        })),
      h('section', null,
        kept
          ? h('div', { class: 'row' }, h('label', { class: 'grow' }, 'Name',
            h('input', { class: 'grow', maxlength: 40, value: profile.name, onchange: (e) => act(() => change(profile, { name: e.target.value.trim() || profile.id })) })))
          : h('h2', null, profile.name),
        h('div', { class: 'row' }, h('label', null, 'Game', select(profile.iwad, wads, (iwad) => change(profile, { iwad })))),
        modList(profile),
        state.library.music.length
          ? h('div', { class: 'row' }, h('label', null, 'SoundFont', select(profile.soundfont, [['', 'Built in'], ...state.library.music.map((m) => [m.id, m.name])], (soundfont) => change(profile, { soundfont }))))
          : null,
        h('div', { class: 'row' },
          button('Play', () => play(filesOf(profile), null), { class: 'big' }),
          h('span', { class: 'grow dim' }, kept ? 'Keys, settings and saves are this profile\'s.' : ''),
          kept && button(state.confirmDelete ? 'Really delete, saves too?' : 'Delete', async () => {
            if (!state.confirmDelete) { state.confirmDelete = true; render(); return }
            state.confirmDelete = false
            await folder.deleteProfile(profile.id)
            await reload()
          }))))
  ]
}

// ---- Library tab ---------------------------------------------------------------

const size = (n) => n === undefined ? 'built in' : n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.ceil(n / 1024) + ' KB'

function libraryTab () {
  const list = (title, dir, items, empty) => h('section', null,
    h('h2', null, title, ' ', h('span', { class: 'dim' }, dir + '/')),
    items.length
      ? h('ul', null, items.map((f) => h('li', null,
        h('span', { class: 'grow' }, f.name),
        h('span', { class: 'dim' }, size(f.size)),
        f.hash && !f.bundled ? h('span', { class: 'dim', title: 'SHA-256 ' + f.hash }, f.hash.slice(0, 8)) : null)))
      : h('p', { class: 'dim' }, empty))
  return [
    noFolder(),
    folder.inBrowser
      ? h('div', { class: 'row' },
        h('span', { class: 'grow' }, 'Your files are kept by this browser. Add:'),
        ...[['wads', 'Games…'], ['mods', 'Mods…'], ['music', 'SoundFonts…']].map(([dir, label]) => {
          const input = h('input', { type: 'file', multiple: true, hidden: true, onchange: (e) => act(async () => {
            const skipped = await folder.addFiles(dir, [...e.target.files])
            if (skipped.length) say('Not the right kind of file for ' + dir + ': ' + skipped.join(', '))
            await reload()
          }) })
          return [input, button(label, () => input.click())]
        }))
      : state.folder === 'ok' && h('div', { class: 'row' },
        h('span', { class: 'grow' }, 'Drop files into your folder “' + folder.folderName() + '”, then come back here.'),
        button('Rescan', reload)),
    list('Games (IWADs)', 'wads', state.library.wads, ''),
    list('Mods', 'mods', state.library.mods, 'None yet: .wad, .pk3, .pk7, .zip, .deh or .bex files.'),
    list('SoundFonts', 'music', state.library.music, 'None: .sf2 files change how the music sounds. Music packs (.pk3) are mods.')
  ]
}

// ---- Lobbies tab -----------------------------------------------------------------

const describe = (g) => (g.mode === 'coop' ? 'Co-op' : 'Deathmatch') + ' · skill ' + g.skill + (g.map ? ' · ' + g.map : '')
const fileNames = (g) => g.files.map((f) => f.hash.startsWith('bundled:') ? f.hash.slice(8) : f.name).join(' + ')

function person (device, peer, extra) {
  const friend = peer.identity && state.friends.has(peer.identity)
  return h('li', null,
    h('span', { class: 'grow' }, peer.name || 'Unnamed', friend ? h('span', { class: 'friend' }, ' ★ friend') : null,
      peer.identity ? h('span', { class: 'dim' }, ' ' + peer.identity.slice(0, 6)) : null),
    extra,
    peer.identity && hyper.people && (friend
      ? button('Message', () => hyper.people.chat(peer.identity))
      : button('Add friend', () => hyper.people.request(peer.identity, peer.name || undefined))))
}

function gameRow (net, device, game, friend) {
  const missing = match(game.files, have()).missing
  const other = game.build !== state.build
  const mine = net.joined && net.joined.host === device
  return h('li', null,
    h('span', { class: 'grow' },
      h('b', null, game.name || 'Unnamed'), friend ? h('span', { class: 'friend' }, ' ★ friend') : null,
      ' · ' + describe(game) + ' · ' + game.players + '/' + MAX_PLAYERS,
      h('br'), h('span', { class: 'dim' }, fileNames(game)),
      other ? h('span', { class: 'bad' }, ' · another app version') : missing.length ? h('span', { class: 'bad' }, ' · you lack: ' + missing.join(', ')) : null),
    mine
      ? button('Leave', () => net.leaveGame())
      : button('Join', () => { state.invite = null; return net.join(device, have()) }, { disabled: other || missing.length > 0 }))
}

// Without HyperBrowser, players pair by copying a code each way (peer-rooms.js).
const pair = { offer: '', reply: '', code: '', answer: '' }
function pairing () {
  const area = (key, attrs) => h('textarea', { rows: 3, spellcheck: 'false', value: pair[key], oninput: (e) => { pair[key] = e.target.value.trim() }, ...attrs })
  const copy = (text) => button('Copy', async () => { await navigator.clipboard.writeText(text); say('Copied.') })
  return h('section', null,
    h('h2', null, 'Connect to a player'),
    h('p', { class: 'dim' }, 'No lobby here: one of you makes an invitation and sends it (chat, mail...), the other pastes it and sends back a reply. ' +
      hyper.manual.peers + ' connected.'),
    h('div', { class: 'columns' },
      h('div', null,
        h('h3', null, 'Invite someone'),
        button('Make invitation', async () => { pair.offer = await hyper.manual.offer(); render() }),
        pair.offer && [area('offer', { readonly: true, value: pair.offer }), copy(pair.offer),
          h('label', null, 'Their reply', area('reply')),
          button('Connect', async () => { await hyper.manual.finish(pair.reply); pair.offer = pair.reply = ''; say('Connecting…'); render() })]),
      h('div', null,
        h('h3', null, 'Got an invitation?'),
        h('label', null, 'Paste it here', area('code')),
        button('Make reply', async () => { pair.answer = await hyper.manual.accept(pair.code); pair.code = ''; render() }),
        pair.answer && [area('answer', { readonly: true, value: pair.answer }), copy(pair.answer), h('p', { class: 'dim' }, 'Send this back. You are connected when they press Connect.')])),
    h('label', null, h('input', { type: 'checkbox', checked: localStorage.getItem('stun') !== 'off', onchange: (e) => { store('stun', e.target.checked ? 'on' : 'off') } }),
      ' Use a public STUN server (Google’s): needed to connect across the internet, and it sees your IP address. Applies to the next code you make.'))
}

function lobbiesTab () {
  const net = state.net
  if (!net || !net.open) {
    return [h('section', null,
      hyper.manual
        ? h('p', null, 'Play with the people you connect to below.')
        : h('p', null, 'Play with everyone who has this app open. It takes your main identity: anonymous ones can’t.'),
      button('Go online', async () => { await online(); render() }, { class: 'big' })),
    hyper.manual && pairing()]
  }
  const profile = current()
  const friendOf = (device) => !!net.peers.get(device)?.identity && state.friends.has(net.peers.get(device).identity)
  const all = [...net.games].map(([device, game]) => ({ device, game, friend: friendOf(device) }))
  const shown = filterGames(all, state.filter, have(), state.build)
  const filter = (changes) => { Object.assign(state.filter, changes); render() }
  const rule = (key) => (v) => { state.rules[key] = v }
  const box = (checked, text, onchange) => h('label', null,
    h('input', { type: 'checkbox', checked, onchange: (e) => onchange(e.target.checked) }), text)
  const files = have().filter((f, i, list) => list.findIndex((o) => o.hash === f.hash) === i)

  const hosting = net.hosting && h('section', null,
    h('h2', null, 'Your game'),
    h('p', null, describe(net.hosting.game), h('br'), h('span', { class: 'dim' }, fileNames(net.hosting.game))),
    h('ul', null, [...net.hosting.guests].map(([device, peer]) => person(device, peer))),
    h('div', { class: 'row' },
      button('Start', () => net.start(), { class: 'big', disabled: !net.hosting.guests.size }),
      h('span', { class: 'grow dim' }, net.hosting.guests.size ? '' : 'Waiting for someone to join. Invite people below.'),
      button('Cancel', () => net.leaveGame())))

  const joined = net.joined && h('section', null,
    h('h2', null, 'Joined'),
    h('p', null, 'Waiting for ' + (net.joined.game.name || 'the host') + ' to start.'),
    button('Leave', () => net.leaveGame()))

  const host = !net.hosting && h('section', null,
    h('h2', null, 'Host a game'),
    h('div', { class: 'row' },
      h('label', null, 'Profile', select(profile.id, state.profiles.map((p) => [p.id, p.name]), (id) => { state.profile = id; store('profile', id); render() })),
      h('label', null, 'Mode', select(state.rules.mode, [['coop', 'Co-op'], ['deathmatch', 'Deathmatch']], rule('mode'))),
      h('label', null, 'Skill', select(state.rules.skill, ['1', '2', '3', '4', '5'].map((n) => [n, n]), rule('skill'))),
      h('label', null, 'Map', h('input', { size: 8, maxlength: 8, placeholder: 'first', value: state.rules.map, oninput: (e) => { state.rules.map = e.target.value.trim() } })),
      button('Host', () => net.host({ mode: state.rules.mode, skill: Number(state.rules.skill), map: state.rules.map }, filesOf(current())))),
    h('p', { class: 'dim' }, 'The profile gives the game, the mods and your keys. Settings changed during a multiplayer game are not kept.'))

  const invite = state.invite && net.games.get(state.invite.device)?.id === state.invite.game.id && h('section', null,
    h('h2', null, 'Invitation'),
    h('ul', null, gameRow(net, state.invite.device, net.games.get(state.invite.device), friendOf(state.invite.device))),
    button('Dismiss', () => { state.invite = null; render() }))

  return [
    invite,
    hosting || joined,
    h('section', null,
      h('h2', null, 'Games'),
      h('div', { class: 'row' },
        box(state.filter.joinable, 'Only ones I can join', (joinable) => filter({ joinable })),
        box(state.filter.friends, 'Only friends’', (friends) => filter({ friends })),
        select(state.filter.mode, [['', 'Any mode'], ['coop', 'Co-op'], ['deathmatch', 'Deathmatch']], (mode) => filter({ mode }), { 'aria-label': 'Mode' }),
        select('', [['', 'Using file…'], ...files.filter((f) => !state.filter.uses.includes(f.hash)).map((f) => [f.hash, f.name])],
          (hash) => hash && filter({ uses: [...state.filter.uses, hash] }), { 'aria-label': 'Only games using a file' }),
        state.filter.uses.map((hash) => button((files.find((f) => f.hash === hash)?.name || hash.slice(0, 8)) + ' ×',
          () => filter({ uses: state.filter.uses.filter((u) => u !== hash) }), { 'aria-label': 'Stop filtering by this file' }))),
      shown.length
        ? h('ul', null, shown.map((g) => gameRow(net, g.device, g.game, g.friend)))
        : h('p', { class: 'dim' }, all.length ? all.length + ' game(s) hidden by the filters.' : 'No games yet.')),
    host,
    hyper.manual && pairing(),
    h('section', null,
      h('h2', null, 'In the lobby'),
      net.peers.size
        ? h('ul', null, [...net.peers].map(([device, peer]) => person(device, peer,
          net.hosting && !net.hosting.guests.has(device) ? button('Invite', () => { net.invite(device); say('Invitation sent.') }) : null)))
        : h('p', { class: 'dim' }, 'Nobody else yet.'))
  ]
}

// ---- Settings tab ----------------------------------------------------------------

function settingsTab () {
  return [
    folder.inBrowser ? h('section', null,
      h('h2', null, 'Game files'),
      h('p', null, 'Games, mods, settings and saves are kept by this browser. Add files in the Library tab.')) : h('section', null,
      h('h2', null, 'Game folder'),
      h('p', null, state.folder === 'ok' ? 'Using “' + folder.folderName() + '”.' : state.folder === 'lost' ? 'The folder picked before can’t be used.' : 'None picked.'),
      h('p', { class: 'dim' }, 'It holds wads/ (games), mods/, music/ (SoundFonts) and profiles/ (settings and saves). Make one for this, such as “Doom”: your home folder is refused. Copy files in; links to files elsewhere don’t work.'),
      button(state.folder === 'ok' ? 'Choose another folder…' : 'Choose folder…', chooseFolder)),
    h('section', null,
      h('h2', null, 'Playing with others'),
      h('div', { class: 'row' }, h('label', null, 'Your name',
        h('input', { maxlength: 24, value: state.name, onchange: (e) => { state.name = e.target.value.trim(); store('name', state.name); state.net?.rename() } }))),
      hyper?.contacts && h('div', { class: 'row' },
        button('Mark my friends', loadFriends, { disabled: stored('friends') === 'on' }),
        h('span', { class: 'grow dim' }, 'Shows which games and players are your friends’. HyperBrowser asks you first: it lets this app see and manage your contacts.')))
  ]
}

// ---- Page --------------------------------------------------------------------------

const TABS = { play: playTab, library: libraryTab, lobbies: lobbiesTab, settings: settingsTab }

function render () {
  for (const b of document.querySelectorAll('nav button')) {
    if (b.dataset.tab === state.tab) b.setAttribute('aria-current', 'page')
    else b.removeAttribute('aria-current')
  }
  // keep the keyboard where it was: the same control of the redrawn tab
  const controls = () => [...document.querySelectorAll('main button, main input, main select, main textarea')]
  const named = (el) => el.tagName + (el.getAttribute('aria-label') || el.closest('label')?.firstChild.textContent || (el.tagName === 'BUTTON' ? el.textContent : ''))
  const focused = controls().indexOf(document.activeElement)
  const was = focused >= 0 ? named(document.activeElement) : ''
  $('main').replaceChildren(...TABS[state.tab]().flat().filter(Boolean))
  // not another control that moved into its place: Enter would press it
  const next = controls()[focused]
  if (next && named(next) === was) next.focus()
}

for (const b of document.querySelectorAll('nav button')) {
  b.addEventListener('click', () => {
    state.tab = b.dataset.tab
    state.confirmDelete = false
    say('')
    render()
    // files dropped into the folder show up by changing tab
    if (state.folder === 'ok' && state.tab !== 'settings') act(reload)
  })
}
window.addEventListener('focus', () => { if (!state.playing && state.folder === 'ok' && !typing()) act(reload) })
$('#fullscreen').addEventListener('click', () => { toggleFullscreen(); $('#canvas').focus() })
$('#canvas').addEventListener('contextmenu', (e) => e.preventDefault())
const back = cameBack()
if (back && TABS[back.tab]) state.tab = back.tab
state.profiles = temporary()
render()
act(async () => {
  state.folder = await folder.restore()
  await reload()
  if (hyper?.contacts && stored('friends') === 'on') await loadFriends()
  if (state.tab === 'lobbies') { await online(); render() }
  say(back?.message)
})
