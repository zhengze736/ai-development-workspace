import manifest from '../../package.json'
export const appVersion = manifest.version
import distribution from '../../distribution.json'
export const community = distribution.edition === 'community'
export const product = community ? 'AI Development Workspace Community' : 'AI Development Workspace Open'
export const repoDefault = distribution.repository
export const setupName = (version: string, publicEdition = community) =>
  'AI-Development-Workspace-' + (publicEdition ? 'Community-' : 'Open-') + 'Setup-' + version + '.exe'
export type Update = {
  repository: string
  version: string
  newer: boolean
  file: string
  size: number
  digest?: string
  url: string
  assetUrl?: string
}
export type Candidate = {
  token: string
  version: string
  name: string
  size: number
  digest: string
  signature: string
  source: 'local' | 'github'
  repository?: string
}
export type ReleaseState = {
  checkAtLaunch: boolean
  latest?: Update
  pending?: Candidate
  lastCheck?: number
  error?: string
}
export type ReleaseCommands = {
  releaseState: [undefined, ReleaseState]
  checkAtLaunch: [boolean, void]
  localUpdate: [undefined, Candidate | null]
  fetchUpdate: [undefined, Candidate]
  installUpdate: [string, void]
  repository: [undefined, string]
  setRepository: [string, string]
  checkUpdate: [undefined, Update]
  viewRelease: [undefined, void]
  checkInstaller: [undefined, string]
}
