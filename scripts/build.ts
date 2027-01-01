import { build as bundle } from 'esbuild'
import { chmod, mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import { PLUGIN_WS_URL } from '../shared/protocol'
import { installationKey } from './local'

const dir = 'dist/plugin/'
await mkdir(dir, { recursive: true, mode: 0o700 })
await chmod(dir, 0o700)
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
async function js(file: string, target: string) {
  const build = await bundle({
    entryPoints: [file],
    target,
    format: 'iife',
    bundle: true,
    write: false,
    charset: 'utf8',
    legalComments: 'none',
    minify: true,
    define: file.includes('/ui/') ? { __INSTALLATION__: JSON.stringify(installationKey()) } : {},
  })
  return build.outputFiles![0].text
}
const ui = await js('plugin/ui/index.ts', 'es2020')
const main = await js('plugin/main/index.ts', 'es2017')
const css = await readFile('plugin/ui/style.css', 'utf8')
let tokens = ''
for (const name of ['open', 'pinch', 'point', 'fist', 'thumb', 'two']) {
  const data = await readFile('assets/gestures/' + name + '.png')
  tokens += '[data-pose="' + name + '"]{--hand:url(data:image/png;base64,' + data.toString('base64') + ')}'
}
const html = (await readFile('plugin/ui/index.html', 'utf8'))
  .replace('<!--STYLE-->', () => '<style>' + css + tokens + '</style>')
  .replace('<!--SCRIPT-->', () => '<script>' + ui + '</script>')
if (!html.includes(ui) || !html.includes(css) || ui.includes('</script>'))
  throw Error('Повреждена сборка панели')
for (const [file, data] of Object.entries({
  'code.js': main,
  'ui.html': html,
  'manifest.json': JSON.stringify(manifest, null, 2) + '\n',
})) {
  const path = dir + file
  if ((await readFile(path, 'utf8').catch(() => '')) === data) continue
  await writeFile(path + '.new', data, { mode: 0o600 })
  await rename(path + '.new', path)
}
