const path = require('node:path');
const {spawn} = require('node:child_process');

let pending;
exports.open = (profile, window) => {
  if (pending) return pending;
  window.setEnabled(false);
  const launcher = path.join(__dirname, 'Start-Source.ps1');
  const shell = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  pending = new Promise((resolve, reject) => {
    const child = spawn(shell, ['-NoProfile', '-STA', '-File', launcher, 'settings'], {
      windowsHide: true, stdio: 'ignore', env: {...process.env, DAFEIYU_HOME: profile, DAFEIYU_SETTINGS_RELOAD: '1'}
    });
    child.once('error', reject);
    child.once('exit', code => resolve(code === 42));
  }).finally(() => { pending = undefined; if (!window.isDestroyed()) window.setEnabled(true); });
  return pending;
};
