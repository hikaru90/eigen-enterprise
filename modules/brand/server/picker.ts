import { loadPickerIndex, pickerIndexSourceFromEnv, type PickerTree } from '../taxonomy/load-index'

/**
 * The brand-picker index this server serves (BRAND_PICKER_INDEX: built | fixture). Fails loud.
 * Read from the process environment, as brand.picker_choose does (selection/picker-tool.ts).
 */
export function pickerTree(): PickerTree {
  return loadPickerIndex(pickerIndexSourceFromEnv(process.env.BRAND_PICKER_INDEX))
}
