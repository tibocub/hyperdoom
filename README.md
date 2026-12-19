# hyperdoom

UZDoom as a [HyperBrowser](https://github.com/tibocub/HyperBrowser) app. Coop and PvP over P2P.

`./build.sh` writes `site/` from ../uzdoom-wasm, branch `hyperbrowser` of [UZDoom](https://github.com/tibocub/uzdoom-wasm)
(needs Docker): the port's engine files, with the page in `web/`.

Publish it with the engine (it must stay running for others to download the app):

    node ../hyperbrowser/engine/cli.js publish site

## Playing

Open the key in HyperBrowser. In Settings, choose a folder for the game, such as `~/Doom` (not your home folder
itself). The app makes in it:

- `wads/`: your IWADs (doom.wad, doom2.wad...). Freedoom is built in.
- `mods/`: mods, music packs too.
- `music/`: SoundFonts (.sf2).
- `profiles/`: one folder per profile, with its game and mods, keys, settings and saves.

Copy files in: links to files elsewhere don't work. A profile (Play tab) is a game, mods in load order and its own
settings. Without a folder you can play Freedoom, and nothing is kept.

For multiplayer (Lobbies tab) you need a main identity (anonymous ones get no live rooms), the same app version and
the same game files, whatever their names. Nothing is sent to others but the game's inputs: everyone brings their
own files. No joining a game already started. Settings changed during a multiplayer game are not kept.

## In Peersky

The same `site/` runs in [Peersky](https://github.com/p2plabsxyz/peersky-browser) (checked on 1.1.1, desktop Electron),
as a drive: upload the folder in `peersky://p2p/hyperdrive`, or `PUT` each file to `hyper://localhost/?key=hyperdoom`.
Without `window.hyper` the page adapts:

- Files: the browser's own storage (OPFS). Add games, mods and SoundFonts in the Library tab; Peersky refuses pages a folder.
- Engine: `hyper://` can't send the headers that make a page cross-origin isolated, so it runs the `st/` build (no
  threads). The threaded one needs a server sending `Cross-Origin-Opener-Policy: same-origin` and
  `Cross-Origin-Embedder-Policy: require-corp`: over plain http that does isolate a Peersky tab.
- Multiplayer: no rooms there, so `peer-rooms.js` makes WebRTC channels between people who pair by copying a code
  each way (Lobbies tab), then the lobby is the same as ever. Use a STUN server (Google's, a checkbox) to connect across the internet; it sees your IP.

Not checked: sound, pointer lock and full screen prompts, and a full two-player game at speed (the test machine was too slow).

## The code

`web/`: `app.js` (the menu), `folder.js` (your folder), `net.js` (lobby and packets over `hyper.room`), `peer-rooms.js` (`hyper.room` for other browsers), `game.js`
(runs the engine), `lib.js` (the decisions, tested). `ping/` is a page that measures room latency. In the port: what
any web page could use (`-webnet`, packets in and out). Check: `node test.js`.


## TODO

- better HyperBrowser integration (send invite to contacts/friends, quick-join
games hosted by friends, send a contact invite to someone in the current lobby/game...)
- a proper menu interface with profiles (to save and manage iwads and mods), better
- save settings per profiles (in-game keybinds and settings)
lobby search and creation, etc.
- improve the sound engine (fix the glitchs and stutter when a lot of sounds are
triggered at once)
- optional iwads and mods sharing/download to join any lobby without manual downloads
and setup (and we must check how dangerous that can be)
- better lobby search filters (only coop, only deathmatch, filter iwads, etc.)
- optionally search only for any online lobbies that uses iwads and mods we already have


# LICENSE

UZDoom is GPLv3 and Freedoom is BSD-3.
Hyperdoom follows UZDoom with GPLv3 to
keep things simple.
