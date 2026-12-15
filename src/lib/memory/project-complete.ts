/**
 * The project page's "Complete project" button (wish d1882bb6): always there on
 * an own, not-yet-completed project; filled (the prominent look) once every
 * step is done, so finishing feels like an achievement.
 */
export type CompletableProject = {
  status: 'active' | 'someday' | 'completed' | 'dismissed'
  openTaskCount: number
  taskCount: number
}

export function canCompleteProject(p: CompletableProject, editable: boolean): boolean {
  return editable && p.status !== 'completed'
}

export function completeIsProminent(p: CompletableProject): boolean {
  return p.status !== 'completed' && p.taskCount > 0 && p.openTaskCount === 0
}
