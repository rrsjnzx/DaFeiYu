const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {execFileSync} = require('node:child_process');

// DPAPI uses the current Windows account. The child receives the material over
// stdin, never in its command line, environment, status file or error output.
function crypt(bytes, operation) {
  const method = operation === 'seal' ? 'Protect' : 'Unprotect';
  const script = `$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$v=[Convert]::FromBase64String([Console]::In.ReadToEnd());[Console]::Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${method}($v,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)))`;
  try {
    const executable = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
    const result = execFileSync(executable, ['-NoProfile','-NonInteractive','-Command',script],
      {input:bytes.toString('base64'),windowsHide:true,timeout:10000,stdio:['pipe','pipe','pipe']});
    return Buffer.from(result.toString('ascii'), 'base64');
  } catch { throw Error('bili_profile_protection_unavailable'); }
}
const filename = root => path.join(root, 'private/connections/bilibili.dpapi');
function read(root, legacyFile) {
  const file = filename(root);
  if (fs.existsSync(file)) return JSON.parse(crypt(fs.readFileSync(file), 'open').toString('utf8'));
  const previous = path.join(root, 'private/connections/bilibili.json');
  const source = fs.existsSync(previous) ? previous : legacyFile;
  if (!source || !fs.existsSync(source)) return null;
  return JSON.parse(fs.readFileSync(source, 'utf8').replace(/^\uFEFF/,''));
}
function save(root, identity, cookies, previous) {
  const account = String(identity?.mid ?? '');
  if (!identity?.isLogin || !/^[1-9]\d*$/.test(account) || cookies.dedeuserid !== account || !cookies.sessdata)
    throw Error('bili_identity_unverified');
  if (previous && previous.dedeuserid !== account) throw Error('account_mismatch');
  const file = filename(root), temp = file+'.'+randomUUID()+'.tmp';
  fs.mkdirSync(path.dirname(file), {recursive:true});
  const cipher = crypt(Buffer.from(JSON.stringify(cookies),'utf8'), 'seal');
  try { fs.writeFileSync(temp, cipher, {flag:'wx'}); fs.renameSync(temp, file); }
  finally { fs.rmSync(temp, {force:true}); }
}
module.exports = {read, save};
