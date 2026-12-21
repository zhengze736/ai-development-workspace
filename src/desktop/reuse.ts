import { parse } from '@babel/parser'
import { parse as vueParse, NodeTypes, type ElementNode, type TemplateChildNode } from '@vue/compiler-dom'
import type { Resource, Check } from '../shared/model'
import { widgetId } from '../shared/model'
import { widgets, widgetModules, type Requirement } from '../shared/assets'
import { field } from './files'
import type { Snapshot } from './snapshot'

export function validateRequirements(raw: Requirement[] | undefined, resources: Resource[]) {
  if (raw === undefined) return []
  if (!Array.isArray(raw) || raw.length > 8) throw Error('一次最多指定 8 个必用组件。')
  const seen = new Set<string>()
  return raw.map((v) => {
    const r = resources.find((r) => r.id === v?.resourceId && r.kind === 'components')
    const component = field(v?.component, 80, '组件导出名')
    const source = field(v?.module, 140, '模块名')
    if (
      !r ||
      !/^[A-Z][A-Za-z0-9_$]*$/.test(component) ||
      !/^(?:@[\w.-]+\/)?[\w-]+(?:[./-][\w-]+)*$/.test(source)
    )
      throw Error('请选用对应组件库，并填写有效的包名与组件导出名。')
    if (r.id === widgetId && (!widgetModules.includes(source) || !Object.hasOwn(widgets, component)))
      throw Error('请核对公共组件的包名与导出名。')
    const key = source + '/' + component
    if (seen.has(key)) throw Error('请勿重复指定同一个组件。')
    seen.add(key)
    return { resourceId: r.id, component, module: source }
  })
}
type Evidence = { module: string; component: string; line: number; file: string }
function imports(code: string, jsx: boolean, ts: boolean) {
  const tree = parse(code, {
    sourceType: 'module',
    plugins: [...(jsx ? ['jsx' as const] : []), ...(ts ? ['typescript' as const] : [])],
  })
  const bindings = new Map<string, { module: string; component: string }>()
  for (const item of tree.program.body) {
    if (item.type !== 'ImportDeclaration' || item.importKind === 'type') continue
    for (const spec of item.specifiers) {
      if (
        spec.type !== 'ImportSpecifier' ||
        spec.importKind === 'type' ||
        spec.imported.type !== 'Identifier'
      )
        continue
      bindings.set(spec.local.name, { module: item.source.value, component: spec.imported.name })
    }
  }
  return { bindings, tree }
}
function componentUses(file: string, text: string) {
  const evidence: Evidence[] = []
  if (file.endsWith('.vue')) {
    const root = vueParse(text, { parseMode: 'sfc' })
    const parts = root.children.filter((n): n is ElementNode => n.type === NodeTypes.ELEMENT)
    const setup = parts.find((n) => n.tag === 'script' && n.props.some((p) => p.name === 'setup'))
    const template = parts.find((n) => n.tag === 'template')
    if (!setup || !template || template.props.some((p) => p.name === 'src' || p.name === 'lang'))
      return evidence
    const { bindings } = imports(setup.children.map((c) => c.loc.source).join(''), false, true)
    function visit(n: TemplateChildNode) {
      if (n.type !== NodeTypes.ELEMENT) return
      for (const [alias, ref] of bindings) {
        if (!/^[A-Z]/.test(alias)) continue
        if (n.tag === alias || n.tag === alias.replace(/\B([A-Z])/g, '-$1').toLowerCase())
          evidence.push({ ...ref, line: n.loc.start.line, file })
      }
      n.children.forEach(visit)
    }
    template.children.forEach(visit)
    return evidence
  }
  const { tree, bindings } = imports(text, true, /\.[cm]?tsx?$/.test(file))
  if (!bindings.size) return evidence
  const visit = (node: unknown): void => {
    if (!node || typeof node !== 'object') return
    const record = node as {
      type?: string
      name?: { type: string; name: string }
      loc?: { start: { line: number } }
    }
    if (
      record.type === 'JSXOpeningElement' &&
      record.name?.type === 'JSXIdentifier' &&
      /^[A-Z]/.test(record.name.name)
    ) {
      const ref = bindings.get(record.name.name)
      if (ref && record.loc) evidence.push({ ...ref, line: record.loc.start.line, file })
    }
    for (const [k, child] of Object.entries(node))
      if (!['loc', 'extra', 'comments', 'leadingComments', 'trailingComments', 'innerComments'].includes(k))
        visit(child)
  }
  visit(tree.program)
  return evidence
}
export function reuseChecks(
  required: Requirement[] | undefined,
  snapshot: Snapshot,
  paths: string[],
): Check[] {
  if (!required?.length) return []
  const found: Evidence[] = []
  let skipped = 0,
    parsed = 0
  for (const file of new Set(paths)) {
    if (
      !/\.(?:[cm]?[jt]sx?|vue)$/.test(file) ||
      /(?:^|\/)(?:__tests__|tests?|fixtures?|stories|examples?|docs|mocks?|demo)(?:\/|$)|\.(?:test|spec|stories|story|demo|mock|d)\.[^.]+$/i.test(
        file,
      )
    )
      continue
    const f = snapshot.files.get(file)
    if (!f) continue
    if (!f.text || parsed >= 300) {
      skipped++
      continue
    }
    try {
      parsed++
      found.push(...componentUses(file, f.text).slice(0, 500))
    } catch {
      skipped++
    }
  }
  return required.map((rule) => {
    const matches = found.filter((x) => x.module === rule.module && x.component === rule.component)
    const list = matches.slice(0, 5).map((m) => m.file + ':' + m.line)
    return {
      kind: 'reuse',
      resourceId: rule.resourceId,
      name: '组件引用 · ' + rule.component,
      status: matches.length ? 'pass' : 'missing',
      detail:
        rule.module +
        ' · ' +
        (matches.length
          ? '改动文件中找到具名导入和标签 ' + list.join('、') + '。仍需核验运行效果。'
          : '改动文件中未找到同文件的具名导入和组件标签。支持 JSX 与 Vue script setup。') +
        (skipped ? ' 有 ' + skipped + ' 个文件未能解析。' : ''),
    }
  })
}
