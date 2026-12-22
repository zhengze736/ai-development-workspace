export type PreviousSource = 'desktop' | 'codex'
export type ProfileOverview = {
  directory: string
  backup: string
  sources: {
    source: PreviousSource
    name: string
    original: boolean
    projects: number
    tasks: number
    issue?: string
  }[]
  projects: number
  tasks: number
  lastMerge?: { at: number; projects: number; tasks: number; skipped: number; source: PreviousSource }
}
export type MergePlan = {
  source: PreviousSource
  token: string
  projects: string[]
  tasks: number
  duplicateProjects: number
  duplicateTasks: number
  skipped: number
  issues: string[]
}
export type ProfileCommands = {
  profileOverview: [undefined, ProfileOverview]
  profilePreview: [PreviousSource, MergePlan]
  profileMerge: [{ source: PreviousSource; token: string }, MergePlan]
  profileBackup: [undefined, string]
  openProfile: ['data' | 'backups', void]
}
