// The person's folder: wads/, mods/, music/, profiles/<id>/{profile.json, uzdoom.ini, saves/}.
import { BUNDLED, EXTENSIONS, readProfile } from './lib.js'

const DIRS = ['wads', 'mods', 'music', 'profiles']
let root = null

// Without HyperBrowser there is no folder to pick (Peersky refuses pages one): the page's own storage plays that part
// and the Library tab fills it.
export const inBrowser = !window.hyper

function handles (mode, run) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('hyperdoom', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('handles')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const tx = open.result.transaction('handles', mode)
      const req = run(tx.objectStore('handles'))
      tx.oncomplete = () => { open.result.close(); resolve(req.result) }
      tx.onerror = () => reject(tx.error)
    }
  })
}

async function use (handle) {
  for (const name of DIRS) await handle.getDirectoryHandle(name, { create: true })
  root = handle
}

export const folderName = () => root && (inBrowser ? 'this browser' : root.name)

// The folder picked before, if we may still use it. Returns '' | 'ok' | 'lost'.
export async function restore () {
  if (inBrowser) {
    await use(await navigator.storage.getDirectory())
    navigator.storage.persist?.() // or the browser may clear it when space is short
    return 'ok'
  }
  const handle = await handles('readonly', (s) => s.get('root'))
  if (!handle) return ''
  try {
    if (handle.queryPermission && await handle.queryPermission({ mode: 'readwrite' }) !== 'granted') return 'lost'
    await use(handle)
    return 'ok'
  } catch (e) {
    return 'lost' // removed in HyperBrowser's Configuration, or the folder is gone
  }
}

export async function pick () {
  const handle = await window.showDirectoryPicker({ mode: 'readwrite', id: 'hyperdoom' })
  await use(handle)
  await handles('readwrite', (s) => s.put(handle, 'root'))
}

async function entries (dir) {
  const out = []
  for await (const [name, handle] of dir.entries()) out.push([name, handle])
  return out.sort((a, b) => a[0].localeCompare(b[0]))
}

// Copies the person's files into wads/, mods/ or music/. Returns the names it left out for their extension.
export async function addFiles (dir, files) {
  const target = await root.getDirectoryHandle(dir, { create: true })
  const skipped = []
  for (const file of files) {
    if (!EXTENSIONS[dir].test(file.name)) { skipped.push(file.name); continue }
    const w = await (await target.getFileHandle(file.name, { create: true })).createWritable()
    await file.stream().pipeTo(w)
  }
  return skipped
}

const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')
export const sha256 = async (data) => hex(await crypto.subtle.digest('SHA-256', data))

// Hashing a big WAD takes a while: remembered until the file's size or date changes.
async function hashOf (path, file) {
  const key = 'hash:' + [path, file.size, file.lastModified].join(':')
  let hash = null
  try { hash = localStorage.getItem(key) } catch (e) {}
  if (!hash) {
    hash = await sha256(await file.arrayBuffer())
    try { localStorage.setItem(key, hash) } catch (e) {}
  }
  return hash
}

const builtIn = () => BUNDLED.map((id) => ({ id, name: id.slice('bundled:'.length), hash: id, bundled: id.slice('bundled:'.length) }))

// { wads, mods, music }: { id, name, size, hash?, handle?, bundled? }; the built-in WADs are in wads.
export async function scan () {
  const out = { wads: [], mods: [], music: [] }
  if (root) {
    for (const dir of ['wads', 'mods', 'music']) {
      for (const [name, handle] of await entries(await root.getDirectoryHandle(dir, { create: true }))) {
        if (handle.kind !== 'file' || !EXTENSIONS[dir].test(name)) continue
        const file = await handle.getFile()
        const hash = dir === 'music' ? undefined : await hashOf(dir + '/' + name, file)
        out[dir].push({ id: name, name, size: file.size, hash, handle })
      }
    }
  }
  out.wads.push(...builtIn())
  return out
}

export const bytes = async (item) => new Uint8Array(await (await item.handle.getFile()).arrayBuffer())

// ---- Profiles ---------------------------------------------------------------

const profilesDir = () => root.getDirectoryHandle('profiles', { create: true })

async function write (dir, name, data) {
  const w = await (await dir.getFileHandle(name, { create: true })).createWritable()
  await w.write(data)
  await w.close()
}

export async function profiles () {
  if (!root) return []
  const out = []
  for (const [id, handle] of await entries(await profilesDir())) {
    if (handle.kind !== 'directory') continue
    let json = null
    try { json = JSON.parse(await (await (await handle.getFileHandle('profile.json')).getFile()).text()) } catch (e) {}
    out.push(readProfile(json, id))
  }
  return out
}

export async function saveProfile ({ id, ...rest }) {
  const dir = await (await profilesDir()).getDirectoryHandle(id, { create: true })
  await write(dir, 'profile.json', JSON.stringify(rest, null, 2))
}

export const deleteProfile = async (id) => (await profilesDir()).removeEntry(id, { recursive: true })

// The profile's engine files (settings and saves), to and from the engine's memory.
export async function profileFiles (id) {
  const dir = await (await profilesDir()).getDirectoryHandle(id, { create: true })
  const saves = await dir.getDirectoryHandle('saves', { create: true })
  return {
    async read () {
      const out = []
      try { out.push({ path: 'uzdoom.ini', data: new Uint8Array(await (await (await dir.getFileHandle('uzdoom.ini')).getFile()).arrayBuffer()) }) } catch (e) {}
      for (const [name, handle] of await entries(saves)) {
        if (handle.kind === 'file') out.push({ path: 'saves/' + name, data: new Uint8Array(await (await handle.getFile()).arrayBuffer()) })
      }
      return out
    },
    write: (path, data) => path.startsWith('saves/') ? write(saves, path.slice(6), data) : write(dir, path, data),
    remove: (path) => saves.removeEntry(path.slice(6))
  }
}
