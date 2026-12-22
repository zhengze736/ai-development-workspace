export type InstallRecord = {
  state: 'current' | 'different' | 'none' | 'multiple' | 'unavailable'
  version?: string
  machine?: boolean
}
export type UpgradeRecord = {
  from?: string
  current: string
  started: number
  expected?: string
  result: 'fresh' | 'upgraded' | 'unchanged' | 'incomplete'
}
export type UpgradeCommands = {
  installRecord: [undefined, { registration: InstallRecord; history?: UpgradeRecord }]
  repairRegistration: [{ approved: boolean; observed: string }, InstallRecord]
}
