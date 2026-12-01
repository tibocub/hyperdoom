#!/bin/sh
# Builds UZDoom (../uzdoom-wasm, its Dockerfile) into ./site, a HyperBrowser site: its engine, hyperdoom's page.
set -e
cd "$(dirname "$0")"
docker build --target builder -t hb-uzdoom-build "${1:-../uzdoom-wasm}"
rm -rf site
id=$(docker create hb-uzdoom-build)
trap 'docker rm "$id" >/dev/null' EXIT
docker cp "$id":/stage site
# the port's own page and scripts: replaced by web/
rm site/index.html site/uzdoom-loader.js site/uzdoom-melt.js site/uzdoom-touch.js
cp -r site.json web/. site/
