#!/usr/bin/env bash
set -euo pipefail
umask 022

test "$(id -u)" -eq 0
os_version="$( . /etc/os-release && printf '%s:%s' "$ID" "$VERSION_ID" )"
case "$os_version" in
  ubuntu:24.04|debian:13) ;;
  *) printf 'Unsupported server OS: %s\n' "$os_version" >&2; exit 1 ;;
esac

app_revision="${1:?Provide the full Git commit SHA to deploy.}"
[[ "$app_revision" =~ ^[0-9a-f]{40}$ ]]
exec 9>/run/lock/portfolio-agent-deploy.lock
flock -n 9

# The netcup image has no localhost entry. Without it Caddy resolves its
# admin listener through systemd-resolved, which can be restarting during
# an unattended upgrade; then Caddy exits and does not come back by itself.
if ! grep -Eq '^[[:space:]]*127\.0\.0\.1[[:space:]].*\blocalhost\b' /etc/hosts; then
  printf '127.0.0.1 localhost\n' >> /etc/hosts
fi
if ! grep -Eq '^[[:space:]]*::1[[:space:]].*\blocalhost\b' /etc/hosts; then
  printf '::1 localhost ip6-localhost ip6-loopback\n' >> /etc/hosts
fi

apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y ca-certificates caddy curl git xz-utils

case "$(dpkg --print-architecture)" in
  amd64) node_arch=x64 ;;
  arm64) node_arch=arm64 ;;
  *) printf 'Unsupported Node.js architecture\n' >&2; exit 1 ;;
esac
node_version=v24.24.0
node_dist="node-$node_version-linux-$node_arch.tar.xz"
node_url="https://nodejs.org/dist/$node_version"
node_dir="/opt/node-$node_version"
if [ ! -x "$node_dir/bin/node" ]; then
  node_tmp="$(mktemp -d)"
  trap 'rm -rf "$node_tmp"' EXIT
  curl -fsSL "$node_url/SHASUMS256.txt" -o "$node_tmp/SHASUMS256.txt"
  curl -fsSL "$node_url/$node_dist" -o "$node_tmp/$node_dist"
  (
    cd "$node_tmp"
    awk -v file="$node_dist" '$2 == file { print }' SHASUMS256.txt | sha256sum --check
  )
  install -d -m 0755 "$node_dir"
  tar --extract --xz --file="$node_tmp/$node_dist" --directory="$node_dir" --strip-components=1 --no-same-owner
fi

if [ -e /usr/local/bin/node ] && [ "$(readlink -f /usr/local/bin/node)" != "$node_dir/bin/node" ]; then
  /usr/local/bin/node -e 'if (+process.versions.node.split(".")[0] < 24) process.exit(1)'
else
  ln -sfn "$node_dir/bin/node" /usr/local/bin/node
fi

getent passwd portfolio-agent >/dev/null || useradd --system --user-group --home-dir /var/lib/portfolio-agent --shell /usr/sbin/nologin portfolio-agent
install -d -o portfolio-agent -g portfolio-agent -m 0700 /var/lib/portfolio-agent
install -d -o root -g portfolio-agent -m 0750 /etc/portfolio-agent

release="/opt/portfolio-agent-$app_revision"
if [ ! -f "$release/dist/server/server.js" ]; then
  build_dir="$(mktemp -d /opt/portfolio-agent-build.XXXXXX)"
  chown portfolio-agent:portfolio-agent "$build_dir"
  runuser -u portfolio-agent -- git clone --quiet https://github.com/alexander812/portfolio-agent.git "$build_dir"
  (
    cd "$build_dir"
    runuser -u portfolio-agent -- git checkout --quiet --detach "$app_revision"
    runuser -u portfolio-agent -- env PATH="$node_dir/bin:/usr/bin:/bin" npm ci --no-audit --no-fund
    runuser -u portfolio-agent -- env PATH="$node_dir/bin:/usr/bin:/bin" npm run build
  )
  chown -R root:root "$build_dir"
  chmod 0755 "$build_dir"
  mv -T "$build_dir" "$release"
fi

if [ -e /opt/portfolio-agent ] && [ ! -L /opt/portfolio-agent ]; then
  printf '/opt/portfolio-agent exists as a directory; inspect it before switching releases.\n' >&2
  exit 1
fi
ln -sfn "$release" /opt/portfolio-agent

if [ ! -e /etc/portfolio-agent/agent.env ]; then
  (
    umask 077
    cat >/etc/portfolio-agent/agent.env <<'ENV'
PORT=3100
RESUME_PATH=/etc/portfolio-agent/resume.md
ALEXANDER_EMAIL=a.s.smirnoff@gmail.com
ALEXANDER_TELEGRAM=https://t.me/cflorum_portfolio_bot
ENV
  )
fi
install -m 0644 "$release/deploy/portfolio-agent.service" /etc/systemd/system/portfolio-agent.service
install -m 0644 "$release/deploy/portfolio-agent.conf" /etc/tmpfiles.d/portfolio-agent.conf
install -d -m 0755 /etc/systemd/system/caddy.service.d
install -m 0644 "$release/deploy/caddy-resilience.conf" /etc/systemd/system/caddy.service.d/10-resilience.conf
systemd-tmpfiles --create /etc/tmpfiles.d/portfolio-agent.conf
systemctl daemon-reload
systemctl enable portfolio-agent
systemctl restart portfolio-agent
curl -fsS --retry 5 --retry-connrefused http://127.0.0.1:3100/healthz
printf '\n'

install -d -m 0755 /etc/caddy/portfolio-agent
install -m 0644 "$release/deploy/Caddyfile" /etc/caddy/portfolio-agent/Caddyfile
caddy_import='import /etc/caddy/portfolio-agent/Caddyfile'
if ! grep -Fxq "$caddy_import" /etc/caddy/Caddyfile; then
  cfg_tmp="$(mktemp /etc/caddy/Caddyfile.XXXXXX)"
  cat /etc/caddy/Caddyfile >"$cfg_tmp"
  printf '\n%s\n' "$caddy_import" >>"$cfg_tmp"
  caddy validate --config "$cfg_tmp" --adapter caddyfile
  install -m 0644 "$cfg_tmp" /etc/caddy/Caddyfile
  rm -f "$cfg_tmp"
else
  caddy validate --config /etc/caddy/Caddyfile
fi
systemctl enable --now caddy
systemctl reload caddy
