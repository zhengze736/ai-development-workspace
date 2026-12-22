import type { Project } from './model'
export type OrcaLink = {
  repo: string
  tree: string
  root: string
  mainRoot: string
  branch: string
  scope: string
  issue?: number
  instance: string
  policy: string
}
export type OrcaTree = {
  key: string
  repoId: string
  repo: string
  mainRoot: string
  path: string
  branch: string
  main: boolean
  status: string
  issue?: number
  pr?: number
  scopes: { folder: string; label: string }[]
  warning: string
}
export type OrcaTask = {
  key: string
  run: string
  id: string
  title: string
  status: string
  treeKey?: string
}
export type OrcaView = {
  at: number
  projects: { id: string; name: string }[]
  trees: OrcaTree[]
  tasks: OrcaTask[]
  notices: string[]
  runs: number
}
export type OrcaCommands = {
  orcaList: ['enter' | 'refresh' | undefined, OrcaView]
  orcaTasks: [number, OrcaView]
  orcaAttach: [{ key: string; scope: string }, Project]
}
