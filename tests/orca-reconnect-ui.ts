import { openApp, profile, noOverflow } from './app'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
const live = process.env.ADW_ORCA_READ === '1'
const root = profile('verify')
const { app, win, button, resize, checkA11y, errors, screenshot } = await openApp(root, true)
const nav = (text: string) => win.locator('aside').getByRole('button', { name: text, exact: true })
const ms = () => Date.now()
const state = () => win.evaluate(() => window.workspace.call('state'))
console.log('Orca test', live ? 'real local projects, no binding' : 'isolated uninstalled', root)
try {
  const before = await state()
  const start = ms()
  await nav('Orca 协作').click()
  if (live) {
    await win.locator('.orca-grid').waitFor({ timeout: 65000 })
    const loadTime = ms() - start
    const n = await win.locator('.orca-tree').count()
    await button('刷新清单').waitFor({ timeout: 58000 })
    const ready = ms() - start
    const stamp = await win
      .locator('main')
      .getByText(/个本机 Git 项目/)
      .first()
      .innerText()
    const returns: number[] = []
    for (let i = 0; i < 3; i++) {
      await nav('项目').click()
      await win.evaluate(() => {
        const target = [...document.querySelectorAll('aside button')].find(
          (x) => x.textContent?.trim() === 'Orca 协作',
        )!
        target.addEventListener(
          'click',
          () => {
            const start = performance.now()
            const watcher = new MutationObserver(() => {
              if (document.querySelector('.orca-grid')) {
                document.documentElement.dataset.orcaTime = String(performance.now() - start)
                watcher.disconnect()
              }
            })
            watcher.observe(document.body, { childList: true, subtree: true })
          },
          { once: true },
        )
      })
      await nav('Orca 协作').click()
      await win.locator('.orca-grid').waitFor({ timeout: 2500 })
      assert.equal(await win.locator('.orca-tree').count(), n)
      assert.equal(
        await win
          .locator('main')
          .getByText(/个本机 Git 项目/)
          .first()
          .innerText(),
        stamp,
      )
      assert.equal(await win.getByText(/正在连接本机 Orca/).count(), 0)
      const elapsed = await win.evaluate(() => Number(document.documentElement.dataset.orcaTime))
      assert.ok(elapsed >= 0 && elapsed < 1500)
      returns.push(elapsed)
      console.log('return after click', i + 1, elapsed.toFixed(1), 'ms')
    }
    await resize(990, 720)
    await noOverflow(win)
    assert.deepEqual(await checkA11y('orca-return'), [])
    const refresh = ms()
    await button('刷新清单').click()
    await button('刷新清单').waitFor({ timeout: 65000 })
    await win.locator('.orca-grid').waitFor()
    assert.equal(await win.getByText('暂时无法连接 Orca', { exact: true }).count(), 0)
    console.log(
      'real local read',
      n,
      'trees. First page ms',
      loadTime,
      'all tasks ms',
      ready,
      'forced refresh ms',
      ms() - refresh,
    )
    writeFileSync(
      join(root, 'timing.json'),
      JSON.stringify({ trees: n, returns, workspaceMs: loadTime, allMs: ready, refreshedMs: ms() - refresh }),
    )
  } else {
    await win.getByText('尚未检测到 Orca', { exact: true }).waitFor()
    await button('一键连接').click()
    await win.getByText('尚未检测到 Orca', { exact: true }).waitFor()
    await noOverflow(win)
    assert.deepEqual(await checkA11y('orca-missing'), [])
    await screenshot('orca-missing')
  }
  const end = await state()
  assert.equal(before.projects.length, end.projects.length)
  assert.equal(before.tasks.length, end.tasks.length)
  assert.deepEqual(errors, [])
  console.log('PASS no task dispatch or project registration')
} finally {
  await app.close()
}
