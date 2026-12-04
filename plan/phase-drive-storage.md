# Drive storage: disk or an S3 bucket (round 5, W5)

Owner (2026-12-04): "I want an option to use S3 as drive space, because storing it on the volume is
not the safest place. If a server crashes, files could get lost."

The 2026-12-03 Drive entry in `progress.md` lists S3 storage and encryption format v2 as evaluated
(per-file keys, chunked AES-GCM, HMAC object names, BlobStore S3 backend with local cache), waiting
on four owner decisions. This round ships the S3 backend only, with today's at-rest format. Format v2
is still open.

## What shipped

- **`s3BlobStore`** (`src/lib/server/drive-files/s3-store.ts`): a `StagingBlobStore` over a small
  `ObjectStore` port. `awsObjectStore` is the AWS SDK v3 adapter (`@aws-sdk/client-s3`, already a
  dependency for SES inbound), and `memoryObjectStore` is used in tests. Objects are the same sealed
  envelope as on disk (`SEAL_MAGIC | iv | ciphertext | tag`, with additional data bound to the
  plaintext sha256). The copy job therefore sends disk bytes across unchanged, and the bucket only
  ever holds ciphertext.
- **Opaque object names:** `<prefix>/drive/<hex(AES-256-ECB(nameKey, sha256))>`, where `nameKey` is
  HKDF(TENANT_MASTER_KEY, "eigenEnterprise drive s3 object name v1"). Names are deterministic, so
  dedupe and lookups need no index. They are reversible with the key, so the blob sweep can list
  names back to shas. The bucket shows no file names and no content hashes. ECB is sound here
  because the input is a uniformly random 32-byte hash.
- **Staging stays local:** an upload in flight is staged on disk under the one-off key (unchanged).
  On commit it is streamed into the bucket (`BlobSink`, one pipeline from the staging file).
- **`routedBlobStore`:** while S3 is on, writes go to S3 only. Reads go to the bucket first, then
  the disk. Remove, list and the sweep cover both.
- **Backend selection** (`storage-config.ts` `driveBlobStoreFrom`): the backend is chosen on every
  call from the `drive_storage` row (migration **0235**). No row, or `local`, means the disk. This
  is the explicit default, not a fallback. Saving S3 switches every slot on its next call, with no
  restart.
- **Secret:** the secret access key is sealed (AES-256-GCM envelope) under
  HKDF(TENANT_MASTER_KEY, "eigenEnterprise drive s3 secret v1") in `drive_storage.secret_sealed`. No
  read returns it, sealed or not. Tool inputs are redacted by the registry, because
  `secret_access_key` matches `*_key`.
- **Copy job** (`copyLocalBlobsToS3`): copies every disk blob into the bucket as stored. It is
  idempotent and resumable: blobs already in the bucket are skipped. Progress is saved per blob in
  `drive_storage.copy_*`. Nothing is removed from disk. A plain (not yet sealed) blob is never sent
  in the clear: it counts as failed and is named.
- **Registry tools** (Drive manifest 0.4.0, `release.json` 1.1.0): `drive.storage_get`,
  `drive.storage_test` (put/get/delete round trip), `drive.storage_set_s3`,
  `drive.storage_migrate_start` and `drive.storage_migrate_status`.
- **Settings → Drive storage** (`/settings/drive-storage`, `company.manage`): a client of the same
  admin service. Its three form actions map to the tools in `ui-parity.ts`. Text is in en and de.
- **Wiring:** the live Drive service, the source writer, the blob sweep and the company export
  (Drive blobs) all use the routed store.

## Decisions (orchestrator, round 5)

1. The backend is opt-in and works with any S3-compatible service: AWS S3, or Hetzner, R2 and MinIO
   through an endpoint (https only), with an optional prefix and path-style addressing. The company
   configures the bucket, region, endpoint, access key id and secret.
2. Local disk is the default. "No S3 configured" means local.
3. Objects keep today's at-rest encryption. Encryption format v2 is not part of this round.
4. A failed bucket write fails the upload. Nothing is written to disk instead
   (`routedBlobStore.put/stage` call only the bucket).
5. Saving tests first: `drive.storage_set_s3` runs the round trip, and a failing test saves nothing.
6. **Secret store:** the secret is sealed in Postgres under a TENANT_MASTER_KEY-derived key, the
   same root as the Drive blob key. It is not kept in ee's secret store, because ee refuses to
   reveal secrets of system workloads, and Drive needs the key in-process on every call.
7. **Who:** owner and admins (`company.manage`). Saving S3, testing and starting the copy are a
   person's own act (`requireHuman`, D11), like `drive.app_run`. The agent can read settings and
   status but cannot point the company's files at a bucket. Both writes are approval-gated, and
   `set_s3` has approvalRisk `external`.
8. **Copy runner:** the copy runs in-process, started by the tool. If the process dies, its state
   stays `running` in the row. Starting again resumes the job, which skips what was copied.

## Limits (known, not done)

- **No switch back:** there is no tool to go from S3 back to local, and no bucket-to-disk copy.
  The settings can be changed (another bucket), but blobs already in the old bucket are not moved.
- **Side stores stay on disk:** brand social media, profile pictures and the company logo still use
  `diskBlobStore`. Only Drive's own store (files and revisions) uses S3.
- **Single PUT:** each object is one PutObject (max 5 GB). There is no multipart upload. Drive's
  upload limit is far below 5 GB. W2 owns upload chunking and limits.
- **Disk copies stay:** after the copy, blobs stay on disk until a later cleanup step that removes
  disk copies already verified in the bucket. Reads prefer the bucket.
- **Sweep race:** `removeIfOlderThan` on S3 is head-then-delete, with no atomic rename. A put landing
  inside that window loses its object until it is written again. The sweep's grace period makes
  this very unlikely.
- **Backups:** ee's snapshot backups still cover the disk only. Bucket durability and versioning are
  the provider's job, and the company should enable bucket versioning.
- **Copy failures:** a copy stopped by the first bucket error says so in `copy_error`. Starting again
  continues from there.
- **Cost of a read:** every read costs a HEAD (bucket first, then disk) while S3 is on.
