/**
 * The office formats (plan/phase-office-files.md): the facts live in the official-module SDK
 * (contracts/sdk/official/documents.ts), so Drive (a module) and the core's readers share one
 * definition (one OfficeNotSupportedError class for instanceof).
 */
export {
  hasOfficeSignature,
  isOfficeKind,
  OFFICE_KINDS,
  OFFICE_LABEL,
  OFFICE_MIME,
  OfficeNotSupportedError,
  READ_ONLY_OFFICE_KINDS,
  XLSM_MIME,
  type OfficeKind,
} from '../../../contracts/sdk/official/documents'
