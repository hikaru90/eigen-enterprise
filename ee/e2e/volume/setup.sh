#!/bin/sh
# Inside the throwaway server, as root, after install.sh: put this ee on it, start the fake eCloud, record a fresh backup.
set -eu
D=/root/fake-cloud; mkdir -p $D
[ -f $D/tls.key ] || openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj /CN=cloud.vol.test -addext subjectAltName=DNS:cloud.vol.test -keyout $D/tls.key -out $D/tls.crt 2>/dev/null
cp $D/tls.crt /etc/fake-cloud.crt
grep -q cloud.vol.test /etc/hosts || echo '127.0.0.1 cloud.vol.test' >> /etc/hosts
mkdir -p /etc/systemd/system.conf.d; printf '[Manager]\nDefaultEnvironment=NODE_EXTRA_CA_CERTS=/etc/fake-cloud.crt\n' > /etc/systemd/system.conf.d/ca.conf
printf '[Service]\nExecStart=/opt/ee/runtimes/node-22/bin/node /root/fake-cloud.mjs\nRestart=always\n[Install]\nWantedBy=multi-user.target\n' > /etc/systemd/system/fake-cloud.service
mkdir -p /opt/ee/releases/dev && cp /root/ee.mjs /opt/ee/releases/dev/ee.mjs && ln -sfn /opt/ee/releases/dev/ee.mjs /opt/ee/ee.mjs
systemctl daemon-reexec; systemctl enable -q --now fake-cloud; systemctl restart ee
echo ok
