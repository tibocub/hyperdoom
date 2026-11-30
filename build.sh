#!/bin/sh
# Builds UZDoom (../uzdoom-wasm, its Dockerfile) into ./site, a HyperBrowser site with Freedoom and multiplayer.
set -e
cd "$(dirname "$0")"
docker build --target builder -t hb-uzdoom-build "${1:-../uzdoom-wasm}"
rm -rf site
id=$(docker create hb-uzdoom-build)
trap 'docker rm "$id" >/dev/null' EXIT
docker cp "$id":/stage site
cp site.json uzdoom-net.js site/
# the port's page, minified: the multiplayer script goes right after its loader
sed -i 's|<script src="\{0,1\}uzdoom-loader.js"\{0,1\}></script>|&<script src=uzdoom-net.js></script>|' site/index.html
grep -q 'src=uzdoom-net.js' site/index.html || { echo 'index.html: no loader script to put multiplayer after' >&2; exit 1; }
