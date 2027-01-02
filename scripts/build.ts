import { build as bundle } from 'esbuild'
import { chmod, mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import { PLUGIN_WS_URL } from '../shared/protocol'

const dir = 'dist/plugin/'
await mkdir(dir, { recursive: true, mode: 0o700 })
await chmod(dir, 0o700)
const manifest = {
  name: 'Gestures Control',
  id: '1720936491830240355',
  api: '1.0.0',
  editorType: ['figma'],
  documentAccess: 'dynamic-page',
  main: 'code.js',
  ui: 'ui.html',
  networkAccess: {
    allowedDomains: [PLUGIN_WS_URL],
    reasoning:
      'Only the local Gesture Controls Camera helper on this Mac. Hand tracking, optional on-device speech and the overlay run locally. No remote services.',
  },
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
const icon = (await readFile('docs/assets/plugin-icon.png')).toString('base64')
const licenses = await Promise.all(
  ['ciphers', 'hashes', 'curves'].map((name) => readFile('node_modules/@noble/' + name + '/LICENSE', 'utf8')),
)
const credits = [
  'Solar icons by 480 Design via Box UI, CC BY 4.0. Color and orientation adapted.',
  'https://www.figma.com/community/file/1166831539721848736',
  'https://creativecommons.org/licenses/by/4.0/',
  ...new Set(licenses),
].join('\n')
const html = (await readFile('plugin/ui/index.html', 'utf8'))
  .replace(
    '<!--ICON-->',
    () => '<!--' + credits + '-->' + '<link rel="icon" href="data:image/png;base64,' + icon + '">',
  )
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
