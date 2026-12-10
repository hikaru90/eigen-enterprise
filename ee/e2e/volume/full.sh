#!/bin/sh
# The whole path on a throwaway Debian 13 VM (Lima, on the Mac): install the published release, put this ee on it,
# encrypt, reinstall the published release over it (an ee without this feature), power cut, reboot.
# usage: cd ee && npm run bundle && sh e2e/volume/full.sh [release version]
set -eu
N=eevol; R=${1:-0.5.67}; HERE=$(cd "$(dirname "$0")" && pwd)
vm() { timeout "${T:-60}" limactl shell --workdir /tmp $N sudo "$@"; }
up() { sleep 35; for _ in 1 2 3 4 5 6 7 8; do T=15 vm true 2>/dev/null && return; sleep 5; done; echo 'NOT BACK'; exit 1; }
limactl delete -f $N >/dev/null 2>&1 || true
limactl start --name=$N --tty=false --vm-type=vz --cpus=4 --memory=4 --disk=40 --mount-none template:debian-13 >/dev/null 2>&1
B=https://github.com/hikaru90/eigen-enterprise/releases/download/v$R
INSTALL="sh /root/install.sh --from $B --node-ip 127.0.0.1 --console-host os.vol.localhost --contribute-hub off --connect-relay off"
T=900 vm sh -c "curl -fsSL $B/install.sh -o /root/install.sh && $INSTALL > /root/install.log 2>&1; echo install exit \$?"
for f in fake-cloud.mjs setup.sh lib.sh; do vm tee /root/$f < "$HERE/$f" >/dev/null; done
vm tee /root/ee.mjs < "$HERE/../../dist/ee.mjs" >/dev/null
T=300 vm sh -c 'sh /root/setup.sh; . /root/lib.sh; sleep 6; mark one; code | ee volume connect >/dev/null; backup_now; encrypt; wait_job; sleep 8; say encrypted; check'
T=900 vm sh -c "$INSTALL > /root/install2.log 2>&1; echo reinstall exit \$?; tail -2 /root/install2.log; grep -c 'volume unlock' /opt/ee/ee.mjs; . /root/lib.sh; sleep 8; say 'after reinstalling an ee without the feature'; mark two; check; sync"
vm sh -c 'nohup sh -c "sleep 2; echo b > /proc/sysrq-trigger" >/dev/null 2>&1 &' || true
up; T=90 vm sh -c '. /root/lib.sh; sleep 20; say "after a power cut"; check; journalctl -b -k --no-pager -o cat | grep -i "ext4\|dm-" | tail -4'
vm systemctl --no-block reboot; up
T=90 vm sh -c '. /root/lib.sh; sleep 20; say "after a reboot"; check'
