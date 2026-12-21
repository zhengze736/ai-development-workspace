import { parse } from '@babel/parser'
import { parse as parseVue, NodeTypes, type ElementNode, type TemplateChildNode } from '@vue/compiler-dom'
import { posix } from 'node:path'
import type { Sample } from '../shared/experience'

// Parse source as data only. Never load a project module, run a build, or copy business values.
type FileInfo = { file: string; hash: string; components: Declaration[]; uses: Reference[] }
type Declaration = { name: string; defaultExport: boolean; props: string[]; line: number }
type Reference = { from: string; name: string; line: number; props: string[] }
type Binding = { from: string; name: string }
const named = (v: string) => /^[A-Z][A-Za-z0-9_$]{1,79}$/.test(v)
const props = (a: string[]) =>
  [...new Set(a)]
    .filter(
      (x) =>
        /^[a-zA-Z][\w-]{0,49}$/.test(x) &&
        !['key', 'ref', 'class', 'className', 'style', 'children'].includes(x) &&
        !/secret|token|password|apiKey|credential/i.test(x),
    )
    .slice(0, 12)
const cleanPart = (s: string) => s.replace(/(^|[-_])([a-z])/g, (_all, _sep, c: string) => c.toUpperCase())
function symbol(file: string) {
  const v = posix.basename(file).replace(/\.[^.]+$/, '')
  return cleanPart(v === 'index' ? posix.basename(posix.dirname(file)) : v)
}
type Ast = {
  type?: string
  name?: string
  key?: { name?: string }
  id?: { name?: string }
  properties?: Ast[]
  members?: Ast[]
  params?: Ast[]
  typeName?: { name?: string }
  typeAnnotation?: Ast
  typeParameters?: { params?: Ast[] }
  callee?: { name?: string }
  arguments?: Ast[]
  elements?: { value?: string }[]
  value?: Ast
}
function keys(type?: Ast): string[] {
  if (!type) return []
  return (type.members || type.properties || []).flatMap((x) => (x.key?.name ? [x.key.name] : []))
}
function walk(node: unknown, visit: (node: Ast) => void, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 80) return
  if ('type' in node) visit(node as Ast)
  for (const [k, child] of Object.entries(node))
    if (
      ![
        'loc',
        'extra',
        'comments',
        'leadingComments',
        'trailingComments',
        'innerComments',
        'tokens',
      ].includes(k)
    )
      walk(child, visit, depth + 1)
}
function reactView(node: unknown) {
  let found = false
  walk(node, (n) => {
    if (n.type === 'JSXElement' || n.type === 'JSXFragment') found = true
  })
  return found
}
function analyzeScript(source: string, file: string, vue: boolean, offset: number) {
  const tree = parse(source, {
    sourceType: 'module',
    plugins: [
      'typescript',
      ...(!vue || /lang=["']tsx["']/.test(source) ? ['jsx' as const] : []),
      'decorators-legacy',
    ],
  })
  const bindings = new Map<string, Binding>(),
    shapes = new Map<string, string[]>(),
    local = new Map<string, Declaration>()
  const declarations: Declaration[] = [],
    vueProps: string[] = []
  const aliases: { name: string; as: string }[] = []
  const uses: Reference[] = []
  for (const item of tree.program.body) {
    const node = item.type === 'ExportNamedDeclaration' ? item.declaration : item
    if (node?.type === 'TSInterfaceDeclaration') shapes.set(node.id.name, keys(node.body as unknown as Ast))
    if (node?.type === 'TSTypeAliasDeclaration')
      shapes.set(node.id.name, keys(node.typeAnnotation as unknown as Ast))
    if (item.type === 'ImportDeclaration' && item.importKind !== 'type') {
      const from = item.source.value
      if (!/^(?:\.{1,2}|@|~)\//.test(from) || from.length > 240) continue
      for (const s of item.specifiers) {
        if (s.type === 'ImportDefaultSpecifier') bindings.set(s.local.name, { from, name: 'default' })
        if (s.type === 'ImportSpecifier' && s.imported.type === 'Identifier' && s.importKind !== 'type')
          bindings.set(s.local.name, { from, name: s.imported.name })
      }
    }
  }
  function typeProps(n?: Ast) {
    return n?.typeName?.name ? shapes.get(n.typeName.name) || [] : keys(n)
  }
  function inspect(name: string, raw: unknown, isDefault: boolean, isExported: boolean, line: number) {
    const node = raw as Ast | undefined
    if (!node || !named(name) || !reactView(node)) return
    const arg = node.params?.[0] || node.arguments?.[0]?.params?.[0]
    const found = props([...keys(arg), ...typeProps(arg?.typeAnnotation?.typeAnnotation)])
    const d = { name, defaultExport: isDefault, props: found, line }
    local.set(name, d)
    if (isExported) declarations.push(d)
  }
  for (const item of tree.program.body) {
    const isDefault = item.type === 'ExportDefaultDeclaration'
    const exported = isDefault || item.type === 'ExportNamedDeclaration'
    const node = exported ? item.declaration : item
    if (!vue) {
      if (node?.type === 'FunctionDeclaration' || node?.type === 'ClassDeclaration')
        inspect(node.id?.name || symbol(file), node, isDefault, exported, node.loc?.start.line || 1)
      else if (node?.type === 'VariableDeclaration') {
        for (const decl of node.declarations)
          if (decl.id.type === 'Identifier')
            inspect(decl.id.name, decl.init, false, exported, decl.loc?.start.line || 1)
      } else if (isDefault && node?.type === 'Identifier') aliases.push({ name: node.name, as: 'default' })
      else if (isDefault) inspect(symbol(file), node, true, true, item.loc?.start.line || 1)
      if (item.type === 'ExportNamedDeclaration' && !item.source)
        for (const s of item.specifiers)
          if (s.type === 'ExportSpecifier' && s.exported.type === 'Identifier')
            aliases.push({ name: s.local.name, as: s.exported.name })
    }
  }
  for (const a of aliases) {
    const d = local.get(a.name)
    if (d)
      declarations.push({ ...d, defaultExport: a.as === 'default', name: a.as === 'default' ? a.name : a.as })
  }
  walk(tree.program, (node) => {
    if (vue && node.type === 'CallExpression' && node.callee?.name === 'defineProps') {
      const arg = node.arguments?.[0]
      vueProps.push(
        ...typeProps(node.typeParameters?.params?.[0]),
        ...keys(arg),
        ...(arg?.elements || []).map((v) => v?.value || ''),
      )
    }
    if (vue && node.type === 'ObjectProperty' && node.key?.name === 'props')
      vueProps.push(...keys(node.value), ...(node.value?.elements || []).map((v) => v?.value || ''))
    if (node.type === 'JSXOpeningElement') {
      const jsx = node as unknown as {
        name: { name?: string }
        attributes: { name?: { name?: string } }[]
        loc: { start: { line: number } }
      }
      const binding = bindings.get(jsx.name.name || '')
      if (binding)
        uses.push({
          ...binding,
          line: offset + jsx.loc.start.line,
          props: props(jsx.attributes.map((a) => a.name?.name || '')),
        })
    }
  })
  return { bindings, declarations, vueProps, uses }
}
export function analyzeComponentFile(file: string, text: string, hash: string): FileInfo {
  if (!file.toLowerCase().endsWith('.vue')) {
    const { declarations, uses } = analyzeScript(text, file, false, 0)
    return { file, hash, components: declarations, uses }
  }
  const vue = parseVue(text, { parseMode: 'sfc' })
  const parts = vue.children.filter((n): n is ElementNode => n.type === NodeTypes.ELEMENT)
  const bindings = new Map<string, Binding>(),
    fields: string[] = [],
    uses: Reference[] = []
  for (const script of parts.filter((n) => n.tag === 'script')) {
    if (script.props.some((p) => p.name === 'src')) continue
    const result = analyzeScript(
      script.children.map((c) => c.loc.source).join(''),
      file,
      true,
      script.loc.start.line - 1,
    )
    result.bindings.forEach((v, k) => bindings.set(k, v))
    uses.push(...result.uses)
    fields.push(...result.vueProps)
  }
  function visit(n: TemplateChildNode) {
    if (n.type !== NodeTypes.ELEMENT) return
    const b = bindings.get(n.tag) || bindings.get(cleanPart(n.tag))
    if (b)
      uses.push({
        ...b,
        line: n.loc.start.line,
        props: props(
          n.props.map((p) =>
            p.type === NodeTypes.ATTRIBUTE
              ? p.name
              : p.name === 'bind' && p.arg?.type === NodeTypes.SIMPLE_EXPRESSION && p.arg.isStatic
                ? p.arg.content
                : '',
          ),
        ),
      })
    n.children.forEach(visit)
  }
  const template = parts.find((n) => n.tag === 'template')
  template?.children.forEach(visit)
  const name = symbol(file)
  const components =
    named(name) && (template || parts.some((n) => n.tag === 'script'))
      ? [{ name, props: props(fields), line: 1, defaultExport: true }]
      : []
  return { file, hash, components, uses }
}
function resolveFile(file: string, path: string, files: Map<string, FileInfo>) {
  const rel = path.replace(/\?.*$/, '')
  const base = posix.normalize(
    rel.startsWith('.') ? posix.join(posix.dirname(file), rel) : 'src/' + rel.slice(2),
  )
  if (base.startsWith('../') || base.startsWith('/') || base.includes('\\')) return
  const choices = [
    base,
    ...['.vue', '.tsx', '.jsx', '.js', '.ts'].flatMap((ext) => [base + ext, base + '/index' + ext]),
  ].filter((key) => files.has(key))
  return choices.length === 1 ? choices[0] : undefined
}
export function componentSamples(list: FileInfo[]) {
  const files = new Map(list.map((item) => [item.file, item]))
  const uses = new Map<string, (Reference & { file: string })[]>()
  for (const file of list)
    for (const call of file.uses) {
      const src = resolveFile(file.file, call.from, files)
      if (!src || file.file === src) continue
      const target = src + '#' + call.name
      const found = uses.get(target) || []
      if (found.length < 12) found.push({ ...call, file: file.file })
      uses.set(target, found)
    }
  const output: { sample: Sample; file: string; line: number; hash: string }[] = []
  const seen = new Set<string>()
  for (const item of list)
    for (const comp of item.components) {
      const key = item.file + '#' + (comp.defaultExport ? 'default' : comp.name)
      if (seen.has(key)) continue
      const refs = uses.get(key) || []
      if (
        !refs.length &&
        !/(?:^|\/)(?:components?|widgets?|shared|ui|controls|blocks|library|lib)(?:\/|$)/i.test(item.file)
      )
        continue
      if (/(?:^|\/)(?:pages?|views?|routes?)\/[^/]+\.[^.]+$/i.test(item.file) && !refs.length) continue
      seen.add(key)
      const framework = item.file.endsWith('.vue') ? 'Vue' : 'React'
      const properties = props([...(refs[0]?.props || []), ...comp.props])
      const spec = refs[0]?.from || './' + posix.basename(item.file)
      const derived = symbol(item.file)
      const tag =
        comp.defaultExport && /^(Components?|Index|Default|App)$/.test(comp.name) && named(derived)
          ? derived
          : comp.name
      const statement =
        'import ' + (comp.defaultExport ? tag : '{ ' + tag + ' }') + ' from ' + JSON.stringify(spec)
      const params = properties
        .slice(0, 6)
        .map((p) => {
          const key = p.replace(/-([a-z])/g, (_, x: string) => x.toUpperCase())
          return framework === 'Vue' ? ' :' + p + '="values.' + key + '"' : ' ' + p + '={values.' + key + '}'
        })
        .join('')
      const example = '<' + tag + params + ' />'
      const code =
        framework === 'Vue'
          ? '<script setup>\n' +
            statement +
            '\ndefineProps({ values: { type: Object, required: true } })\n</script>\n<template>\n  ' +
            example +
            '\n</template>'
          : statement + '\n\nexport function Example({ values }) {\n  return ' + example + '\n}'
      output.push({
        file: item.file,
        line: comp.line,
        hash: item.hash,
        sample: {
          framework,
          exportName: tag,
          modulePath: spec,
          defaultExport: comp.defaultExport,
          props: properties,
          uses: refs.map(({ file, line }) => ({ file, line })),
          code,
        },
      })
    }
  return output.sort((a, b) => b.sample.uses.length - a.sample.uses.length || a.file.localeCompare(b.file))
}
