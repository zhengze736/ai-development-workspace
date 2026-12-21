import type { BrowserStep } from '../shared/journey'

// Runs in an isolated Chromium world without Node or a preload bridge.
// Step strings are JSON data only. There is no code, expression or selector input.
export function operate(step: BrowserStep | null) {
  const norm = (s: string | null | undefined) => (s || '').replace(/\s+/g, ' ').trim()
  const body = norm(document.body?.innerText)
  const visible = (el: Element) => {
    const style = getComputedStyle(el)
    return (
      el.getClientRects().length > 0 &&
      style.visibility !== 'hidden' &&
      style.display !== 'none' &&
      !el.closest('[hidden],[inert]') &&
      Number(style.opacity) > 0
    )
  }
  if (!step)
    return body || [...document.querySelectorAll('img,canvas,video,input,svg')].some(visible)
      ? 'ok'
      : '页面没有可见内容'
  const { action, target, value } = step
  const title = norm(target)
  if (action === '看到' || action === '看不到')
    return body.includes(title) === (action === '看到')
      ? 'ok'
      : action === '看到'
        ? '没有找到期望文字'
        : '仍显示应隐藏的文字'
  const input = action === '填写' || action === '值为'
  const query =
    action === '选择'
      ? 'select'
      : input
        ? 'input,textarea'
        : action === '点击'
          ? 'button,a[href],[role=button],[role=tab],[role=option],[role=menuitem],input[type=checkbox],input[type=radio],input[type=submit],[role=checkbox],[role=radio],summary'
          : 'input[type=checkbox],input[type=radio],[role=checkbox],[role=radio],[role=tab]'
  const items = [...document.querySelectorAll<HTMLElement>(query)].filter(visible).filter((el) => {
    const form = el as HTMLInputElement
    const labels = [...(form.labels || [])].map((label) => {
      const copy = label.cloneNode(true) as HTMLElement
      copy
        .querySelectorAll('input,button,select,textarea,[aria-hidden=true],script,style')
        .forEach((node) => node.remove())
      return norm(copy.textContent)
    })
    const byId = (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean)
    if (byId.length) labels.push(norm(byId.map((id) => document.getElementById(id)?.textContent).join(' ')))
    const values = [...labels, el.getAttribute('aria-label'), el.title, form.placeholder]
    if (!input && action !== '选择')
      values.push(el.tagName === 'INPUT' && form.type === 'submit' ? form.value : el.innerText)
    return values.some((v) => norm(v) === title)
  })
  if (items.length !== 1) return items.length ? '存在多个同名控件，请使用唯一名称' : '未找到可见控件'
  const el = items[0] as HTMLInputElement
  if (['password', 'file', 'hidden'].includes(el.type)) return '不支持敏感控件'
  if (action === '值为') return el.value === value ? 'ok' : '控件值不符合预期'
  if (action === '已选中' || action === '未选中') {
    const checked =
      el.checked === true ||
      el.getAttribute('aria-checked') === 'true' ||
      el.getAttribute('aria-selected') === 'true'
    return (action === '已选中') === checked ? 'ok' : '选中状态不符合预期'
  }
  if (el.matches(':disabled,[aria-disabled=true]') || el.readOnly) return '控件禁用或只读'
  el.scrollIntoView({ block: 'nearest' })
  if (action === '点击') {
    el.click()
    return 'ok'
  }
  let next = value || ''
  if (action === '选择') {
    const opts = [...(el as unknown as HTMLSelectElement).options].filter(
      (o) => norm(o.text) === norm(value) && !o.disabled,
    )
    if (opts.length !== 1) return '未找到唯一可用选项'
    next = opts[0].value
  }
  const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set
  if (!set) return '此控件无法输入'
  el.focus()
  set.call(el, next)
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
  return 'ok'
}
