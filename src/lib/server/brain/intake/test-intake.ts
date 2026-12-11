/**
 * The in-memory intake for reporter specs lives in the official-module test kernel
 * (contracts/sdk/official/test-kernel.ts memoryBrainIntake), so core and module specs use one double.
 */
export { memoryBrainIntake as memoryIntake } from '../../../../../contracts/sdk/official/test-kernel'
