# Phase — "Encrypt server data": a button for self-hosted servers

**Status:** direction approved by the owner 2026-12-07 ("es muss ein Knopf im Backend geben, Sachen zu verschlüsseln"; no full-disk encryption of Linux; the key for os.cerberusblue.com may be kept in eCloud). Reverses the 2026-11-27 decision that self-hosted servers are out of scope. Being built on branch `server-encryption` (eCloud: `server-keys`).

## 1. What the person sees

Settings → Encryption → **Encrypt server data** (owner only):

1. Paste the connection code from eCloud (/ops → Server keys → Connect a server).
2. The page shows a recovery code once; the person confirms that it is stored.
3. Click. The page shows the steps; the app is offline for the last copy.
4. Afterwards: "Encrypted since …".

`kernel.encryption_status` is the read as a registry tool. Connecting and starting stay a person's: both codes are secrets that must not pass through a model. The CLI has them as `ee volume connect | recovery | encrypt`.

## 2. How it works

- **One encrypted volume, Linux stays as it is.** A LUKS2 container in a sparse file (`/var/lib/ee-volume.img`), opened as `/dev/mapper/ee-volume`, ext4, mounted at `/var/lib/ee-volume`. The company's folders are bind-mounted from it onto their old paths, so nothing else in ee changes.
- **What moves:** `/var/lib/postgresql`, `/var/lib/private/ee-state` (Drive, agent, app state), `/var/lib/ee` (company repo, sealed secrets, releases), `/etc/ee` (the host key), `/var/log/postgresql`, `/var/log/journal`.
- **What does not:** the operating system, `/opt/ee` (program code), Caddy's certificates.
- **The key is in eCloud**, sealed with `VOLUME_MASTER_KEY`, never on the server's disk. `eevolume.service` fetches it at every boot (signed with the server's own Ed25519 key) and every service that needs the data waits for it. eCloud unreachable → it keeps trying, and the app stays offline until then.
- **The boot runs its own copy of ee and node** (`/opt/ee/volume`): an update or a rollback to an ee without this feature cannot lock the server out.
- **A second LUKS key slot** holds the recovery code, for the day eCloud is gone (`ee volume unlock --recovery` over SSH).
- **This connection is for the key only.** It is not `ee managed enroll`: releases, mail, AI and backups of the server stay its own.

## 3. The move (`eevolume-encrypt.service`)

| Phase | App | If it fails |
|---|---|---|
| check: space, no swap, a fresh backup, no update or restore running | online | nothing changed |
| create the volume, first copy | online | volume deleted |
| stop services, last copy, compare by checksum | offline | volume deleted, services started |
| `state: moving` written, old folders renamed to `*.ee-plain`, volume mounted **through the boot path** (key fetched again from eCloud) | offline | folders renamed back |
| services started with the edge still closed, health check | offline | folders renamed back |
| `state: encrypted`, edge open | online | no way back needed: the data is live on the volume |
| old folders overwritten and deleted (`eevolume-wipe.service`) | online | runs again at the next boot |

A power cut while `moving`: the next boot finds that state before any service starts and puts the old folders back.

## 4. What it protects against, and what it doesn't

- **Protects against:** a stolen or returned disk, snapshots and images at the hosting provider.
- **Does not protect against:** root on the running server, or someone who copies the disk and reaches eCloud as that server. For the second: eCloud hands the key only to the address the server connected from, records every handout, and the operator can block a server.
- **Old blocks:** the moved files are overwritten once. Files deleted earlier may still sit in free space of the old disk until that space is reused.

## 5. Before os.cerberusblue.com

The whole path runs on a throwaway Debian 13 server first: the move, a reboot, a reboot with eCloud down, a power cut while moving, a failed health check, the recovery code. Then a release, the eCloud redeploy, and the owner presses the button.
