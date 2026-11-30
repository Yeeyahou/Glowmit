#!/bin/sh
set -eu

source_uri=$1
checksum=$2
root=/opt/glowmit
release="$root/releases/$checksum"

exec 9>"$root/deploy.lock"
flock -w 60 9
staging=$(mktemp -d "$root/releases/.incoming.XXXXXX")
trap 'rm -rf "$staging"' EXIT

if [ ! -d "$release" ]; then
  aws s3 cp "$source_uri" "$staging/app.tar.gz" --only-show-errors
  printf '%s  %s\n' "$checksum" "$staging/app.tar.gz" | sha256sum -c
  install -d -m 0755 "$staging/app"
  tar -xzf "$staging/app.tar.gz" -C "$staging/app" --no-same-owner --no-same-permissions
  /usr/bin/node-22 --check "$staging/app/server.mjs"
  mv "$staging/app" "$release"
fi

previous=$(readlink "$root/current" || true)
activate() {
  ln -s "$1" "$staging/current"
  mv -Tf "$staging/current" "$root/current"
}

activate "$release"
if systemctl restart glowmit &&
    curl -fsS --retry 8 --retry-delay 1 --retry-all-errors --max-time 5 http://127.0.0.1/ >"$staging/home.html" &&
    grep -q '<title>Glowmit</title>' "$staging/home.html"; then
  printf 'Glowmit is serving release %s\n' "$checksum"
  exit 0
fi

journalctl -u glowmit -n 20 --no-pager >&2
if [ -n "$previous" ]; then
  activate "$previous"
  systemctl restart glowmit
else
  systemctl stop glowmit
  rm -f "$root/current"
fi
exit 1
