import type { Input, Script } from './model'

export type BrowserStep = {
  action: '点击' | '填写' | '选择' | '看到' | '看不到' | '已选中' | '未选中' | '值为'
  target: string
  value?: string
}
export type JourneyDraft = {
  token: string
  request: string
  baseline: string
  stack: string
  scope: string[]
  entries: string[]
  build?: Script
  test?: Script
  root: 'dist' | 'build' | 'site' | '.'
  criteria: string[]
  scenario: string
  resources: string[]
  protectedFiles: string[]
}
export type JourneySelection = {
  token: string
  criteria: string[]
  scenario: string
  scope: string[]
  repair: boolean
  manual: boolean
  runTests: boolean
  approval?: string
  recall?: Input['recall']
}
export type Journey = Pick<
  JourneyDraft,
  'scope' | 'root' | 'baseline' | 'entries' | 'build' | 'test' | 'protectedFiles'
> & {
  steps: BrowserStep[]
  limit: 0 | 2
  manual: boolean
  confirmed: number
}
export type Proposal = { criteria: string[]; scenario: string; question: string }
export type JourneyCommands = {
  journeyPlan: [Input, JourneyDraft]
  journeySuggest: [string, Proposal]
  journeyDiscard: [string, void]
  journeyStart: [JourneySelection, string]
  journeyPreview: [string, void]
}
