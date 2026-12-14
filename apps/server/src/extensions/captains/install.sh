#!/bin/sh
# Run in Ubuntu as the owner of the existing Hermes gateway.
set -eu
umask 077
cd "$(dirname "$0")"
dest="$HOME/.local/share/t3-captains"
python=$("$HOME/.local/bin/hermes" --print-runtime-command | python3 -c 'import json, sys; print(json.load(sys.stdin)[0])')
test -x "$python"
"$python" -I bridge.py --install
install -d -m 700 "$dest"
install -m 600 bridge.py "$dest/bridge.py"
ln -sfn "$python" "$dest/python"
printf '%s\n' '{"action":"list"}' | "$dest/python" -I "$dest/bridge.py" | python3 -c 'import json,sys; print("Gateway active:",json.load(sys.stdin)["online"])'
