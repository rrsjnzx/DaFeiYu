import {existsSync,readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

// Application code is versioned. A Windows installation keeps the same
// profile across upgrades. Existing project installs keep their original layout.
export const applicationRoot=resolve(fileURLToPath(new URL('../..',import.meta.url)));
export function profileRoot(){return resolve(process.env.DAFEIYU_HOME||applicationRoot);}
export function assertLiveProfile(root:string){
  if(existsSync(join(root,'private/restored-archive.json')))throw Error('memory_restored_archive_read_only');
}
export function isInstalledReleaseTag(tag:string){
  return /^\d+\.\d+\.\d+(?:-(?:rc|preview)\.\d+)?-[a-f0-9]{12}$/.test(tag);
}
export function isVersionElectronOrigin(origin:string){
  const parts=origin.split('/');
  return parts.length===3&&parts[0]==='versions'&&isInstalledReleaseTag(parts[1])&&parts[2]==='electron';
}
export function electronBinary(){
  const locator=join(applicationRoot,'electron-origin.txt');
  if(existsSync(locator)){
    const home=readFileSync(locator,'utf8').trim();
    if(!/^components\/electron-[a-f0-9]{64}$/.test(home)&&!isVersionElectronOrigin(home))throw Error('invalid_installed_electron_path');
    const binary=resolve(applicationRoot,'../..',home,'electron.exe');
    if(existsSync(binary))return binary;
    throw Error('installed_electron_missing');
  }
  const packaged=join(applicationRoot,'electron','electron.exe');
  if(existsSync(packaged))return packaged;
  const project=join(applicationRoot,'build','native','desktop-engine','electron.exe');
  return existsSync(project)?project:join(applicationRoot,'node_modules','electron','dist','electron.exe');
}
