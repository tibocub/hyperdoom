// What the menu decides without a page: also run by test.js.

export const MAX_PLAYERS = 8
export const BUNDLED = ['bundled:freedoom2.wad', 'bundled:freedoom1.wad']
const RE_ID = /^[a-z0-9]{8,16}$/
const RE_HASH = /^(bundled:freedoom[12]\.wad|[0-9a-f]{64})$/
export const RE_MAP = /^[A-Za-z0-9_]{0,8}$/

export const EXTENSIONS = {
  wads: /\.(wad|iwad|ipk3|pk3)$/i,
  mods: /\.(wad|pk3|pk7|ipk3|zip|deh|bex)$/i,
  music: /\.sf2$/i
}

// What peers say is untrusted, and ends up on the command line.
export function validGame (m) {
  return !!m && RE_ID.test(m.id) && (m.mode === 'coop' || m.mode === 'deathmatch') &&
    Number.isInteger(m.skill) && m.skill >= 1 && m.skill <= 5 && typeof m.map === 'string' && RE_MAP.test(m.map) &&
    typeof m.build === 'string' && Number.isInteger(m.players) && m.players >= 1 && m.players <= MAX_PLAYERS &&
    (m.name === undefined || (typeof m.name === 'string' && m.name.length <= 24)) &&
    Array.isArray(m.files) && m.files.length >= 1 && m.files.length <= 32 &&
    m.files.every((f) => !!f && typeof f.name === 'string' && f.name.length <= 128 && RE_HASH.test(f.hash))
}

// The player's own files in the host's order, whatever they are called; the ones they don't have are `missing`.
export function match (wanted, have) {
  const found = wanted.map((w) => have.find((h) => h.hash === w.hash))
  return { files: found, missing: wanted.filter((w, i) => !found[i]).map((w) => w.name) }
}

export function engineArgs (game, you, count, seed) {
  const args = ['-webnet', String(you), String(count), '-rngseed', String(seed), '-skill', String(game.skill), '-noautoload']
  if (game.mode === 'deathmatch') args.push('-deathmatch')
  if (game.map) args.push('+map', game.map)
  return args
}

// games: [{ game, friend }]. filter: { joinable, mode: '' | 'coop' | 'deathmatch', uses: [hash], friends }
export function filterGames (games, filter, have, build) {
  return games.filter(({ game, friend }) =>
    (!filter.joinable || (game.build === build && !match(game.files, have).missing.length)) &&
    (!filter.mode || game.mode === filter.mode) &&
    filter.uses.every((hash) => game.files.some((f) => f.hash === hash)) &&
    (!filter.friends || friend)
  ).sort((a, b) => Number(b.friend) - Number(a.friend))
}

// A folder name from what the person typed, not one already used.
export function profileId (name, taken) {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'profile'
  const used = new Set(taken)
  let id = base
  for (let n = 2; used.has(id); n++) id = base + '-' + n
  return id
}

// profile.json is the person's to edit by hand: take what makes sense of it.
export function readProfile (json, id) {
  const p = json && typeof json === 'object' ? json : {}
  const text = (v, otherwise) => typeof v === 'string' && v ? v : otherwise
  return {
    id,
    name: text(p.name, id),
    iwad: text(p.iwad, BUNDLED[0]),
    mods: Array.isArray(p.mods) ? p.mods.filter((m) => typeof m === 'string') : [],
    soundfont: text(p.soundfont, '')
  }
}
