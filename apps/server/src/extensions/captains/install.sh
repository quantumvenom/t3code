#!/bin/sh
# Run in Ubuntu as the owner of the existing Hermes gateway.
set -eu
umask 077
cd "$(dirname "$0")"
dest="$HOME/.local/share/t3-captains"
python=$("$HOME/.local/bin/hermes" --print-runtime-command | python3 -c 'import json, sys; print(json.load(sys.stdin)[0])')
test -x "$python"
"$python" -I -B bridge.py --install
install -d -m 700 "$dest"
units="$HOME/.config/systemd/user"
mkdir -p "$units"
for unit in t3-captains.service t3-captains.timer; do
  if [ -e "$units/$unit" ] && ! grep -qx '# Managed by T3 Captains' "$units/$unit"; then
    echo "Unrelated systemd unit $unit" >&2
    exit 1
  fi
done
cat > "$units/t3-captains.service" <<'UNIT'
# Managed by T3 Captains
[Unit]
Description=Run due local Hermes Captain assignments
ConditionPathExistsGlob=%h/.hermes/captains/*/automations.json

[Service]
Type=oneshot
UMask=0077
WorkingDirectory=%h
ExecStart=%h/.local/share/t3-captains/python -I -B %h/.local/share/t3-captains/bridge.py --tick
TimeoutStartSec=50
UNIT
cat > "$units/t3-captains.timer" <<'UNIT'
# Managed by T3 Captains
[Unit]
Description=Check local Hermes Captain schedules

[Timer]
OnCalendar=*-*-* *:*:00
AccuracySec=1s

[Install]
WantedBy=timers.target
UNIT
systemctl --user daemon-reload
install -m 600 bridge.py "$dest/bridge.py.new"
mv "$dest/bridge.py.new" "$dest/bridge.py"
ln -sfn "$python" "$dest/python"
printf '%s\n' '{"action":"list"}' | "$dest/python" -I -B "$dest/bridge.py" | python3 -c 'import json,sys; print("Gateway active:",json.load(sys.stdin)["online"])'
