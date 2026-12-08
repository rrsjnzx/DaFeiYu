const fs = require('node:fs');
const path = require('node:path');
const {createHash, randomUUID} = require('node:crypto');

// DSH 0.1.5-rc.2 hides its inventory trigger before the first definition runs.
// An explicit request can open its own panel and run its existing inventory refresh.
const version = '0.1.5-rc.2';
const upstream = '01e76267d931f8a4f22047443974364e6327002ae17a1803cf1807dc49b31b56';
const guard = 'if (all.length === 0) return null;';
const bridge = [
  '(0, react.useEffect)(() => {',
  '\t\t\t\tconst openPanel = event => { event.preventDefault(); setOpen(true); };',
  '\t\t\t\tdocument.addEventListener("fish:open-cordis", openPanel);',
  '\t\t\t\treturn () => document.removeEventListener("fish:open-cordis", openPanel);',
  '\t\t\t}, []);',
  '\t\t\tif (all.length === 0 && !open) return null;'
].join('\n');

function prepareCordisEntry(harness, restore = false) {
  const dir = path.join(harness, 'node_modules/@deepseek-ai/dsh-client-ui-cordis');
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const file = path.join(dir, 'lib/client.js');
  const original = fs.readFileSync(file, 'utf8');
  const clean = original.replace(bridge, guard);
  if (meta.name !== '@deepseek-ai/dsh-client-ui-cordis' || meta.version !== version ||
      createHash('sha256').update(clean).digest('hex') !== upstream) {
    throw Error('DSH 会话插件界面版本已变更，需复核插件面板兼容性。');
  }
  const next = restore ? clean : clean.replace(guard, bridge);
  if (next === original) return;
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temp, next, {flag:'wx', mode:fs.statSync(file).mode});
    fs.renameSync(temp, file);
  } finally { fs.rmSync(temp, {force:true}); }
}

module.exports = {prepareCordisEntry};
if (require.main === module) {
  if (!process.argv[2]) throw Error('需要 DSH harness 目录。');
  prepareCordisEntry(path.resolve(process.argv[2]), process.argv[3] === '--restore');
}
