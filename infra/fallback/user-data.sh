#!/bin/bash
# Lightsail (Debian 12) bootstrap for the Svaad realtime service.
set -euxo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends chromium ca-certificates curl unzip
id svaad >/dev/null 2>&1 || useradd -m -s /bin/bash svaad
sudo -u svaad bash -c 'curl -fsSL https://bun.sh/install | bash'
mkdir -p /opt/svaad && chown svaad:svaad /opt/svaad
cat >/etc/systemd/system/svaad.service <<'UNIT'
[Unit]
Description=Svaad realtime service
After=network-online.target
Wants=network-online.target

[Service]
User=svaad
WorkingDirectory=/opt/svaad/current/services/realtime
Environment=HOST=0.0.0.0
EnvironmentFile=/etc/svaad.env
ExecStart=/home/svaad/.bun/bin/bun src/server.ts
Restart=always
RestartSec=2
AmbientCapabilities=CAP_NET_BIND_SERVICE
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable svaad
touch /var/lib/svaad-bootstrapped
