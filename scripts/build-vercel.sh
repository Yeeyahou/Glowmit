#!/usr/bin/env bash
set -euo pipefail

output=.vercel/output
handler=$output/functions/api/history.func
mkdir -p "$output/static" "$handler/public" "$handler/server"
cp -R public/. "$output/static/"
cp server.mjs package.json "$handler/"
cp server/*.mjs "$handler/server/"
cp public/{authors,primary,repository}.js "$handler/public/"

# The build image has Git. The function needs its own client and HTTPS helper.
target=$handler/server/vercel-git
mkdir -p "$target/lib"
install -m 755 "$(command -v git)" "$target/git"
install -m 755 "$(git --exec-path)/git-remote-https" "$target/git-remote-https"
install -m 644 /etc/pki/tls/certs/ca-bundle.crt "$target/ca-bundle.crt"

# ldd includes transitive dependencies. Use the runtime's own glibc and loader.
libraries=$(ldd "$target/git" "$target/git-remote-https")
while read -r soname arrow library _; do
  [[ "$arrow" == '=>' ]] || continue
  case "$soname" in
    libc.so.*|libdl.so.*|libm.so.*|libpthread.so.*|libresolv.so.*|librt.so.*) continue ;;
  esac
  install -m 755 "$library" "$target/lib/$soname"
done <<< "$libraries"

cat > "$handler/.vc-config.json" <<'JSON'
{
  "runtime": "nodejs24.x",
  "handler": "server.mjs",
  "launcherType": "Nodejs",
  "maxDuration": 180,
  "supportsResponseStreaming": true,
  "environment": { "GLOWMIT_BUNDLED_GIT": "1" }
}
JSON
ln -sfn history.func "$output/functions/api/author.func"

cat > "$output/config.json" <<'JSON'
{
  "version": 3,
  "routes": [
    {
      "src": "/(.*)",
      "headers": {
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "strict-origin-when-cross-origin",
        "Content-Security-Policy": "default-src 'self'; base-uri 'none'; object-src 'none'; img-src 'self' https://avatars.githubusercontent.com https://github.com"
      },
      "continue": true
    },
    { "src": "/$", "dest": "/index.html" },
    { "handle": "filesystem" }
  ]
}
JSON
