import {randomBytes,createHash} from 'node:crypto';
import {copyFileSync,existsSync,mkdirSync,readFileSync,readdirSync,realpathSync} from 'node:fs';
import {basename,dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readJson,saveJson} from '../src/chat/state.ts';
import type {SpireConnection} from '../src/work/spire-installation.ts';

// Bind a slot already selected in the game's modded profile picker. Never select or edit a save here.
const [gameDir,slot,explicitProfile]=process.argv.slice(2),id=Number(slot);
if(!gameDir||!process.env.APPDATA||!Number.isInteger(id)||id<1||id>3)throw Error('usage: install-spire-room.ts <Steam game directory> <selected independent slot> [profile.save]');
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..'),installed=realpathSync(gameDir);
if(!existsSync(join(installed,'SlayTheSpire2.exe')))throw Error('spire_game_missing');
const profiles=join(process.env.APPDATA,'SlayTheSpire2','steam');
const choices=readdirSync(profiles,{withFileTypes:true}).filter(e=>e.isDirectory()&&/^\d+$/.test(e.name))
  .map(e=>join(profiles,e.name,'modded','profile.save')).filter(f=>existsSync(f)&&readJson(f,{last_profile_id:0}).last_profile_id===id);
const allowed=explicitProfile?choices.filter(f=>realpathSync(f)===realpathSync(explicitProfile)):choices;
if(allowed.length!==1)throw Error('select_the_independent_modded_profile_in_game_first');
const modDir=join(installed,'mods','DaFeiYuSpire'),bin=join(root,'native','spire-room','bin');
const client=join(process.env.DAFEIYU_HOME||root,'private','character','spire','companion-bridge.json');
const old=readJson<SpireConnection>(client,{});
if(old.soloProfile&&(old.soloProfile.id!==id||old.soloProfile.file!==allowed[0]))throw Error('another_independent_profile_is_already_bound');
const token=old.token??randomBytes(32).toString('hex');
if(existsSync(modDir)&&readJson(join(modDir,'DaFeiYuSpire.json'),{id:''}).id!=='DaFeiYuSpire')throw Error('unexpected_mod_directory');
const files=['DaFeiYuSpire.dll','DaFeiYuSpire.json'];
const hash=(p:string)=>createHash('sha256').update(readFileSync(p)).digest('hex');
const hashes=files.map(f=>hash(join(bin,f)));
mkdirSync(modDir,{recursive:true});
for(const [i,file] of files.entries()){
  const target=join(modDir,file);
  if(!existsSync(target)||hash(target)!==hashes[i])copyFileSync(join(bin,file),target);
  if(hash(target)!==hashes[i])throw Error('mod_install_verification_failed');
}
saveJson(join(modDir,'bridge.config'),{token,soloProfile:id});
saveJson(client,{port:26334,token,soloProfile:{file:allowed[0],id}});
console.log(JSON.stringify({installed:basename(modDir),slot:id,hash:hashes[0]}));
