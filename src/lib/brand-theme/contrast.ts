/**
 * The brand theme format lives in the SDK (contracts/sdk/official/brand-theme.ts): the Brand module
 * uses it as `eigen-sdk/official/brand-theme`, the core through this file. One source (brand on the SDK, 2026-12-11).
 */
export { AA_TEXT, AA_UI, type Rgba, type ThemeLayer, type ContrastPair, parseColor, composite, relativeLuminance, contrastRatio, resolveSurface, pairContrast, THEME_CONTRAST_PAIRS, type ContrastResult, auditContrast, enforceContrast } from '../../../contracts/sdk/official/brand-theme'
