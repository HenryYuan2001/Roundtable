#!/bin/sh
# One operator action on a dedicated Debian/Ubuntu x86-64 server. Run from
# the release directory as a regular user. No API or Google login is needed.
set -eu
case "${1:-}" in
  --install|--test) action=$1 ;;
  *) echo "Usage: sh deploy/prepare-research.sh --install|--test [local-codex.tgz]" >&2; exit 2 ;;
esac
if [ "$(uname -sm)" != "Linux x86_64" ] || [ "$(id -u)" = 0 ]; then
  echo "Use a non-root operator on Linux x86-64." >&2
  exit 1
fi
node -e 'if (+process.versions.node.split(".")[0] < 24) process.exit(1)'
test -r test/research-native.test.js
dest=/opt/team-codex-native
if [ "$action" = --install ]; then
  if [ -e "$dest" ] || [ -L "$dest" ]; then
    echo "$dest already exists. Use --test to verify the new bundle before a planned upgrade." >&2
    exit 1
  fi
  sudo apt-get install --no-install-recommends python3 python-is-python3 python3-numpy python3-scipy \
    python3-pandas python3-networkx python3-matplotlib fonts-dejavu-core util-linux
fi
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
archive=${2:-}
if [ -z "$archive" ]; then
  npm pack --ignore-scripts --silent --pack-destination "$stage" @openai/codex@0.179.0-linux-x64
  archive=$stage/openai-codex-0.179.0-linux-x64.tgz
fi
expected=d30846a4ec4cf6176887936b204af7cf2125c06869958194856a4cc5d08e4810
actual=$(sha256sum < "$archive")
test "${actual%% *}" = "$expected" || { echo "Unexpected native package digest" >&2; exit 1; }
tar -xzf "$archive" -C "$stage"
bundle=$stage/package/vendor/x86_64-unknown-linux-musl
TEAM_CODEX_TEST_CLI="$bundle/bin/codex" node --test test/research-native.test.js
if [ "$action" = --install ]; then
  for item in bin/codex bin/codex-code-mode-host codex-resources/bwrap codex-path/rg; do
    sudo install -D -o root -g root -m 0755 "$bundle/$item" "$dest/$item"
  done
  echo "Set TEAM_CODEX_BINARY=$dest/bin/codex in the private lab configuration."
fi
