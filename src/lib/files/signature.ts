/**
 * A file's format from its own signature (magic bytes). The source is the SDK
 * (contracts/sdk/official/file-signature.ts, brand on the SDK 2026-12-11), so the core and Brand share it.
 */
export { detectSignatureMime, SIGNATURE_MIMES, type SignatureMime } from '../../../contracts/sdk/official/file-signature'
