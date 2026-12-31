import { build as bundle } from 'esbuild'
import { build as vite } from 'vite'
import { mkdir, copyFile, readdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { PLUGIN_WS_URL } from '../shared/protocol'
// Обновление одной страницы не должно перезапускать открытый development-плагин.
if (!process.argv.includes('--controller-only')) {
  const dir = 'dist/plugin/'
  await mkdir(dir, { recursive: true })
  const manifest = {
    name: 'Gesture Controls',
    id: '1589046788126573921',
    api: '1.0.0',
    editorType: ['figma'],
    documentAccess: 'dynamic-page',
    main: 'code.js',
    ui: 'ui.html',
    networkAccess: { allowedDomains: ['none'], devAllowedDomains: [PLUGIN_WS_URL] },
  }
  const js = async (file: string, target: string) =>
    (
      await bundle({
        entryPoints: [file],
        target,
        format: 'iife',
        bundle: true,
        write: false,
        charset: 'utf8',
        legalComments: 'none',
        minify: true,
      })
    ).outputFiles[0].text
  const ui = await js('plugin/ui/index.ts', 'es2020')
  const css = await readFile('plugin/ui/style.css', 'utf8')
  const html = (await readFile('plugin/ui/index.html', 'utf8'))
    .replace('<!--STYLE-->', () => '<style>' + css + '</style>')
    .replace('<!--SCRIPT-->', () => '<script>' + ui + '</script>')
  if (!html.includes(ui) || !html.includes(css)) throw Error('Проверь вставку скриптов и стилей в панель')
  await writeFile(dir + 'ui.html', html)
  await writeFile(dir + 'code.js', await js('plugin/main/index.ts', 'es2017'))
  await writeFile(dir + 'manifest.json', JSON.stringify(manifest, null, 2) + '\n')
}
await vite({ root: 'controller', build: { outDir: '../dist/controller', emptyOutDir: true } })
const out = 'dist/controller/'
const wasm = 'node_modules/@mediapipe/tasks-vision/wasm/'
await mkdir(out + 'wasm', { recursive: true })
for (const name of await readdir(wasm))
  if (name.startsWith('vision_wasm_')) await copyFile(wasm + name, out + 'wasm/' + name)
if (
  createHash('sha256')
    .update(await readFile('assets/model.task'))
    .digest('hex') !== 'fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1'
)
  throw Error('Повреждена модель assets/model.task')
await copyFile('assets/model.task', out + 'model.task')
