# hyperdoom

UZDoom as a [HyperBrowser](https://github.com/tibocub/HyperBrowser) app. Coop and PvP over P2P.

`./build.sh` writes `site/` from ../uzdoom-wasm, branch `hyperbrowser` of [UZDoom](https://github.com/tibocub/uzdoom-wasm)
(needs Docker).

Publish it with the engine (it must stay running for others to download the app):

    node ../hyperbrowser/engine/cli.js publish site

Open the key in HyperBrowser on each device, with a main identity (anonymous ones get no live rooms).
Press "Play with others", pick the game files, then host or join. Everyone needs the same app version and the
same game files; Freedoom is included.

Here: what is HyperBrowser's (`uzdoom-net.js`: the lobby, packets over `hyper.room`; `site.json`; `ping/`, a page
that measures room latency). In the port: what any web page could use (`-webnet`, packets in and out, the
launcher hook). Check: `node uzdoom-net.test.js`. No joining a game already started.

UZDoom is GPLv3 (see ../uzdoom-wasm/LICENSE) and Freedoom is BSD-3: whoever publishes `site/` must offer the
matching UZDoom source.
