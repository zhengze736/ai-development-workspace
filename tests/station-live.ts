import { openApp, profile, noOverflow } from './app'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
if (process.env.ADW_COMFY_LIVE !== '1') throw Error('需先启动本机 ComfyUI 并明确开启 ADW_COMFY_LIVE=1。')
const dir = profile('verify')
console.log('Live ComfyUI', dir)
const { app, win, button, screenshot, errors } = await openApp(dir, true)
try {
  await button('本机工具').click()
  const d = win.getByRole('dialog')
  const panel = d.locator('section[aria-label="ComfyUI"]')
  const port = Number(process.env.ADW_COMFY_PORT || 8188)
  await d.getByLabel('ComfyUI 本机端口').fill(String(port))
  if (process.env.ADW_COMFY_START === '1') {
    await panel.getByRole('button', { name: '按需启动' }).click()
    await panel.getByRole('button', { name: '停止本机服务' }).waitFor({ timeout: 70000 })
  } else await panel.getByRole('button', { name: '一键连接' }).click()
  await panel.getByRole('button', { name: '新建出图' }).waitFor({ timeout: 70000 })
  await noOverflow(win)
  await screenshot('comfy-connected')
  await panel.getByRole('button', { name: '新建出图' }).click()
  const models = d.getByLabel('出图模型')
  const model = await models.inputValue()
  assert.match(model, /\.safetensors$/i)
  const prompt =
    'A small isometric industrial harbor with loading cranes, clean graphic illustration, blue night, mint reflections, detailed, no text'
  await d.getByLabel('工具任务内容').fill(prompt)
  await d.locator('label.checkrow').click()
  await button('提交出图').click()
  for (let i = 0; i < 240; i++) {
    const info = await win.evaluate(() => window.workspace.call('appsStatus'))
    const row = info.history[0]
    if (row && ['verified', 'error', 'cancelled'].includes(row.state)) {
      console.log(row.state, row.detail, !!row.job, !!row.hash)
      assert.equal(row.state, 'verified')
      assert.ok(row.hash && row.job && row.file)
      const bytes = readFileSync(join(row.folder, row.file))
      assert.equal(bytes.readUInt32BE(16), 512)
      assert.equal(bytes.readUInt32BE(20), 512)
      await button('查看图片').click()
      await win.locator('dialog img.co-picture').waitFor()
      await screenshot('comfy-result')
      console.log('Real model verified', model, row.folder)
      break
    }
    if (i === 239) throw Error('本次出图未收到结果。')
    await win.waitForTimeout(1000)
  }
  if (process.env.ADW_COMFY_START === '1') {
    await d.getByRole('button', { name: '软件连接' }).click()
    await panel.getByRole('button', { name: '停止本机服务' }).click()
    await panel.getByRole('button', { name: '按需启动' }).waitFor()
  }
  assert.deepEqual(errors, [])
} finally {
  await app.close()
}
