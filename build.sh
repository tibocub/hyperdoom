#!/bin/sh
# Builds UZDoom (../uzdoom-wasm, its Dockerfile) into ./site, a HyperBrowser site: its engine, hyperdoom's page.
# Two engines: the one with threads (needs a cross-origin isolated page: desktop) and st/, without (Android's WebView).
set -e
cd "$(dirname "$0")"
src="${1:-../uzdoom-wasm}"
docker build --target builder -t hb-uzdoom-build "$src"
docker build --build-arg THREADS=0 --target builder -t hb-uzdoom-build-st "$src"
rm -rf site
id=$(docker create hb-uzdoom-build)
id2=$(docker create hb-uzdoom-build-st)
trap 'docker rm "$id" "$id2" >/dev/null' EXIT
docker cp "$id":/stage site
# the port's own page and scripts: replaced by web/
rm site/index.html site/uzdoom-loader.js site/uzdoom-melt.js site/uzdoom-touch.js
mkdir site/st
docker cp "$id2":/stage/uzdoom.js site/st/uzdoom.js
docker cp "$id2":/stage/uzdoom.wasm site/st/uzdoom.wasm
# the data package is the same file in both builds: st/ loads the root one (game.js), so the build stops if it ever differs
docker cp "$id2":/stage/uzdoom.data st-uzdoom.data
cmp site/uzdoom.data st-uzdoom.data
rm st-uzdoom.data
# what players' games are matched on: the threaded engine's hash, for both builds
sha256sum site/uzdoom.wasm | cut -c1-16 > site/build.txt
cp -r site.json web/. site/
