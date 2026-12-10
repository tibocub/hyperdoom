// Runs the engine in this page. Once per page load: leaving a game reloads the page.

// Emscripten's OpenAL hands WebAudio non-finite values (a sound at the listener's position), which throw and stop
// the game.
function guardAudio () {
  const proto = window.AudioParam && window.AudioParam.prototype
  if (!proto) return
  const finite = (v) => Number.isFinite(v) ? v : 0
  const value = Object.getOwnPropertyDescriptor(proto, 'value')
  Object.defineProperty(proto, 'value', { ...value, set (v) { value.set.call(this, finite(v)) } })
  for (const name of ['setValueAtTime', 'linearRampToValueAtTime', 'setTargetAtTime']) {
    const original = proto[name]
    proto[name] = function (v, ...rest) { return original.call(this, finite(v), ...rest) }
  }
}

const ASSETS = ['uzdoom.pk3', 'game_support.pk3', 'brightmaps.pk3', 'lights.pk3', 'game_widescreen_gfx.pk3',
  'soundfonts/uzdoom.sf2', 'fm_banks/GENMIDI.GS.wopl', 'fm_banks/gs-by-papiezak-and-sneakernets.wopn']
const HOME = '/profile'
// The engine uses threads, which need a page that is cross-origin isolated; Android's WebView never is. There, the
// build without threads (st/): the same game, so players of both builds can play together.
const ENGINE = window.crossOriginIsolated ? '' : 'st/'

function loadEngine (canvas, onExit, onStatus) {
  return new Promise((resolve, reject) => {
    const Module = {
      canvas,
      // st/ has no data package of its own: it is the same one as the threaded engine's
      locateFile: (file, prefix) => file.endsWith('.data') ? '/' + file : prefix + file,
      arguments: [],
      print: (t) => console.log('[uzdoom]', t),
      printErr: (t) => console.warn('[uzdoom]', t),
      setStatus: (s) => { if (s) onStatus(s) },
      onRuntimeInitialized: () => resolve(Module),
      onEngineExit: (code, reason) => onExit(code, reason),
      onExit: (code) => onExit(code)
    }
    window.Module = Module
    const script = document.createElement('script')
    script.src = ENGINE + 'uzdoom.js'
    script.onerror = () => reject(new Error('The engine did not load.'))
    document.body.append(script)
  })
}

// Keeps the profile's folder up to date with what the engine wrote.
function mirror (FS, store, known, { settings, onError }) {
  let queue = Promise.resolve()
  const list = () => {
    const out = new Map()
    const add = (path) => {
      try {
        const s = FS.stat(HOME + '/' + path)
        if (!FS.isDir(s.mode)) out.set(path, s.size + ':' + s.mtime.getTime())
      } catch (e) {}
    }
    if (settings) add('uzdoom.ini')
    for (const name of FS.readdir(HOME + '/saves')) add('saves/' + name)
    return out
  }
  for (const [path, stamp] of list()) known.set(path, stamp)
  return () => {
    // read now: after the engine exits, its memory may be gone by the time the folder is written
    const now = list()
    const changed = [...now].filter(([p, s]) => known.get(p) !== s).map(([p, s]) => [p, s, FS.readFile(HOME + '/' + p)])
    const gone = [...known.keys()].filter((p) => !now.has(p) && p.startsWith('saves/'))
    queue = queue.then(async () => {
      for (const [path, stamp, data] of changed) { await store.write(path, data); known.set(path, stamp) }
      for (const path of gone) { await store.remove(path); known.delete(path) }
    }).catch((e) => { console.warn('saving the profile:', e); onError(e) })
    return queue
  }
}

function captureMouse (canvas, Module, running, onMenuClosed) {
  // Captured exactly while the game plays: a menu or the console releases it, closing them takes it back, and losing
  // it (the browser's own Escape, another window) opens the menu, which pauses.
  const wants = () => running() && !!Module._uzdoom_wants_mouse()
  const lock = () => {
    if (document.pointerLockElement === canvas) return
    const p = canvas.requestPointerLock()
    if (p) p.catch(() => {}) // refused without a click: the next click takes it
  }
  canvas.addEventListener('click', () => { if (wants()) lock() })
  let wanted = false
  setInterval(() => {
    const now = wants()
    if (now === wanted) return
    wanted = now
    if (now) { lock(); onMenuClosed() } else if (document.pointerLockElement) document.exitPointerLock()
  }, 50)
  document.addEventListener('pointerlockchange', () => {
    if (!document.pointerLockElement && wants()) Module.ccall('uzdoom_exec_console_command', null, ['string'], ['menu_main'])
  })
}

// files: [{ name, bundled? , data? }], the IWAD first. profile: { read, write, remove } or null.
// net: { args, send, started(deliver) } or null.
export async function run ({ canvas, files, soundfont, profile, net, onStatus, onReady, onExit }) {
  guardAudio()
  let exited = false
  let save = () => Promise.resolve()
  const Module = await loadEngine(canvas, (code, reason) => {
    if (exited) return
    exited = true
    let saving
    try { saving = save() } catch (e) { saving = Promise.reject(e) }
    saving.catch((e) => console.warn('saving the profile:', e)).finally(() => onExit(code, reason))
  }, onStatus)
  const FS = window.FS || Module.FS

  for (const url of ASSETS) {
    onStatus('Loading ' + url + '…')
    const res = await fetch(url)
    if (!res.ok) throw new Error('Could not load ' + url)
    if (url.includes('/')) FS.mkdirTree('/' + url.slice(0, url.lastIndexOf('/')))
    FS.writeFile('/' + url, new Uint8Array(await res.arrayBuffer()))
  }

  const args = []
  FS.mkdirTree('/game')
  files.forEach((f, i) => {
    // numbered: two files of a load order may share a name
    const path = f.bundled ? '/' + f.bundled : '/game/' + i + '/' + f.name
    if (!f.bundled) { FS.mkdirTree('/game/' + i); FS.writeFile(path, f.data) }
    args.push(i ? '-file' : '-iwad', path)
  })
  if (soundfont) FS.writeFile('/soundfonts/uzdoom.sf2', soundfont)

  FS.mkdirTree(HOME + '/saves')
  if (profile) for (const f of await profile.read()) FS.writeFile(HOME + '/' + f.path, f.data)
  args.push('-config', HOME + '/uzdoom.ini', '-savedir', HOME + '/saves')
  if (net) {
    args.push(...net.args)
    Module.netSend = net.send
  }
  // the engine's default goes full screen by itself
  args.push('+vid_fullscreen', '0')

  const known = new Map()
  // a netgame puts its own player name and rules over the person's: its settings are not kept, its saves are
  if (profile) save = mirror(FS, profile, known, { settings: !net, onError: () => onStatus('Could not save to your game folder.') })
  const running = () => !exited
  const command = (c) => Module.ccall('uzdoom_exec_console_command', null, ['string'], [c])
  canvas.focus()
  Module.callMain(args)
  onReady()
  if (net) net.started((player, data) => Module.ccall('uzdoom_net_packet', null, ['number', 'array', 'number'], [player, data, data.length]))
  captureMouse(canvas, Module, running, () => {
    // keys and settings are only in memory until written: leaving the menu is when they changed
    if (!profile || net) return
    command('writeini')
    setTimeout(() => { if (running()) save() }, 500)
  })
  setInterval(() => { if (running()) save() }, 10000)
  document.addEventListener('visibilitychange', () => { if (running() && document.hidden) save() })
}

export function toggleFullscreen () {
  if (document.fullscreenElement) document.exitFullscreen()
  else document.documentElement.requestFullscreen().catch(() => {})
}
// full screen, Escape is the game's (its menu)
document.addEventListener('fullscreenchange', () => {
  if (document.fullscreenElement) navigator.keyboard?.lock?.(['Escape']).catch(() => {})
  else navigator.keyboard?.unlock?.()
})
