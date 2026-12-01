// node test.js
import assert from 'node:assert'
import { validGame, match, engineArgs, filterGames, profileId, readProfile } from './web/lib.js'
import { lobby } from './web/net.js'

const hash = 'a'.repeat(64)
const game = { id: 'deadbeef01', mode: 'deathmatch', skill: 3, map: 'MAP01', build: 'x', players: 1, files: [{ name: 'doom2.wad', hash }] }
assert(validGame(game))
// nothing from a peer may become another argument
for (const bad of [{ map: '-file x' }, { skill: '3' }, { skill: 9 }, { mode: 'x' }, { name: 'n'.repeat(25) }, { files: [] }, { files: [{ name: 'x', hash: 'bundled:../etc' }] }, { id: '../x' }]) {
  assert(!validGame({ ...game, ...bad }), JSON.stringify(bad))
}
const have = [{ hash: 'b', name: 'mod' }, { hash: 'a', name: 'iwad' }]
assert.deepStrictEqual(match([{ hash: 'a', name: 'doom2' }, { hash: 'b', name: 'mod' }], have), { files: [have[1], have[0]], missing: [] })
assert.deepStrictEqual(match([{ hash: 'c', name: 'other.wad' }], have).missing, ['other.wad'])
assert.deepStrictEqual(engineArgs(game, 1, 2, 7), ['-webnet', '1', '2', '-rngseed', '7', '-skill', '3', '-noautoload', '-deathmatch', '+map', 'MAP01'])

const coop = { game: { ...game, mode: 'coop', files: [{ name: 'x', hash: 'c' }] }, friend: true }
const dm = { game, friend: false }
const none = { joinable: false, mode: '', uses: [], friends: false }
const only = (filter) => filterGames([dm, coop], { ...none, ...filter }, [{ hash }], 'x')
assert.deepStrictEqual(only({}), [coop, dm], 'friends first')
assert.deepStrictEqual(only({ joinable: true }), [dm])
assert.deepStrictEqual(only({ mode: 'coop' }), [coop])
assert.deepStrictEqual(only({ uses: [hash] }), [dm])
assert.deepStrictEqual(only({ friends: true }), [coop])

assert.equal(profileId('Brutal Doom!', ['brutal-doom']), 'brutal-doom-2')
assert.equal(profileId('../..', []), 'profile')
assert.deepStrictEqual(readProfile({ mods: ['a', 3] }, 'p'), { id: 'p', name: 'p', iwad: 'bundled:freedoom2.wad', mods: ['a'], soundfont: '' })

// two lobbies over a stand-in hyper.room: host, join by hash, start, packets both ways
const rooms = new Map()
const hyperFor = (device) => ({
  room (name, fn) {
    const members = rooms.get(name) || rooms.set(name, new Map()).get(name)
    for (const [other, theirs] of members) { queueMicrotask(() => theirs({ type: 'join', device, identity: 'id-' + device })); queueMicrotask(() => fn({ type: 'join', device: other, identity: 'id-' + other })) }
    members.set(device, fn)
    return {
      joined: Promise.resolve(true),
      async send (data, to) { for (const [other, theirs] of members) if (other !== device && (!to || to === other)) queueMicrotask(() => theirs({ type: 'message', device, identity: 'id-' + device, data })) },
      leave: () => members.delete(device)
    }
  }
})
const tick = () => new Promise((resolve) => setTimeout(resolve, 5))
const started = {}
const invites = []
const player = (device) => lobby({ hyper: hyperFor(device), build: 'x', name: () => device, on: { change () {}, say: (t) => { throw new Error(t) }, invited: (from) => invites.push(from), play: (s) => { started[device] = s } } })
const a = player('a')
const b = player('b')
await a.enter()
await b.enter()
await a.host({ mode: 'coop', skill: 2, map: '' }, [{ name: 'doom2.wad', hash }])
await tick()
assert.equal(b.games.get('a').name, 'a')
a.invite('b')
await assert.rejects(b.join('a', []), /doom2\.wad/)
await b.join('a', [{ name: 'DOOM2.WAD', hash }])
await tick()
assert.deepStrictEqual(invites, ['a'])
assert.equal(a.hosting.guests.get('b').identity, 'id-b')
await a.start()
await tick()
assert.equal(started.b.files[0].name, 'DOOM2.WAD')
assert.equal(started.b.net.args[1], '1')
const got = []
started.b.net.send(0, new Uint8Array([7]))
await tick() // before the host's engine runs
started.a.net.started((from, data) => got.push([from, data[0]]))
assert.deepStrictEqual(got, [[1, 7]])
console.log('ok')
