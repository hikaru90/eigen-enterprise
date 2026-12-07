# Helpers for the throwaway server (root).
say() { printf '\n== %s\n' "$*"; }
mark() { # data that must survive: a row and a big file
  runuser -u postgres -- psql -q -d os -c "create table if not exists vol_mark(v text); insert into vol_mark values('$1')"
  [ -f /var/lib/private/ee-state/os/vol-mark.bin ] || head -c 300000000 /dev/urandom > /var/lib/private/ee-state/os/vol-mark.bin
  sha256sum /var/lib/private/ee-state/os/vol-mark.bin | cut -c1-64 > /root/mark.sha
}
check() {
  echo "rows: $(runuser -u postgres -- psql -At -d os -c 'select string_agg(v,$$,$$) from vol_mark')"
  [ "$(sha256sum /var/lib/private/ee-state/os/vol-mark.bin | cut -c1-64)" = "$(cat /root/mark.sha)" ] && echo 'file: same' || echo 'file: DIFFERENT'
  port=$(systemctl cat 'ee-os-[ab].service' | sed -n 's/^Environment="PORT=\(.*\)"/\1/p' | head -2 | while read p; do curl -fs -o /dev/null -m 5 127.0.0.1:$p/healthz && echo $p && break; done); echo "app answers on: ${port:-NOTHING}"
  echo "edge: $(systemctl is-active caddy) ee: $(systemctl is-active ee) pg: $(systemctl is-active postgresql@16-main)"
  findmnt -rno TARGET,SOURCE | grep -i ee-volume || echo 'no encrypted mounts'
  ls -d /var/lib/*.ee-plain /var/lib/private/*.ee-plain /etc/*.ee-plain /var/log/*.ee-plain 2>/dev/null || echo 'no plain copies'
  ls -la /var/lib/ee-volume.img 2>/dev/null || echo 'no image'
  systemctl --failed --no-legend
}
backup_now() { # a fresh backup on record (the gate itself is unit-tested)
  systemctl stop ee; t=$(date -u +%Y-%m-%dT%H:%M:%S.000Z)
  printf '{"version":1,"runs":[{"id":"t","trigger":"manual","author":"t","status":"succeeded","startedAt":"%s","endedAt":"%s","durationMs":1,"snapshotId":null,"bytesUploaded":null,"snapshotSize":null,"blobsUploaded":null,"blobsTotal":null,"pruned":null,"error":null}]}' $t $t > /var/lib/ee/backups.json
  systemctl start ee; sleep 6
}
code() { printf 'eec1.%s.%s' "$(printf https://cloud.vol.test:8444 | base64 -w0 | tr '+/' '-_' | tr -d =)" "$(head -c 32 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=\n')"; }
encrypt() { ee volume recovery | sed -n 's/.*"recoveryCode": "\(.*\)".*/\1/p' > /root/recovery; ee volume encrypt < /root/recovery >/tmp/enc.json || cat /tmp/enc.json; }
wait_job() { for i in $(seq 1 ${1:-120}); do s=$(sed -n 's/.*"status": "\(.*\)".*/\1/p' /etc/ee-volume/job.json); [ "$s" = running ] || break; sleep 2; done; sed -n '/"status"\|"step"\|"error"\|At"/p' /etc/ee-volume/job.json; }
