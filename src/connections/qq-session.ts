import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { resolve } from 'node:path';
import { writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { ConnectionError, object, parseJson } from './http.ts';
import { qqClientCommand,QqHostError, type QqHost } from './qq-desktop.ts';
import {readJson} from '../chat/state.ts';

// One explicitly bound QQ window per session. No polling, reconnect or retry is hidden here.
export function localQqSession(root: string, installation?: string) {
  let child: ChildProcessWithoutNullStreams | undefined, closed = false, busy = false;
  let pending: { resolve: (value: unknown) => void; reject: (error: Error) => void } | undefined;
  let ready: Promise<unknown> | undefined;
  const close = () => { closed = true; child?.kill(); pending?.reject(new ConnectionError('qq_session_closed')); pending = undefined; };
  const start = () => ready ??= new Promise((accept, reject) => {
    const cmd=qqClientCommand(['serve',resolve(root,'private/qq-owner.json')],installation);
    // Presenting a previously hidden, explicitly identified window requires a
    // read-only preflight, two numeric profile cards, and restoring its state.
    const presentation=readJson<{restoreWindow?:unknown}|null>(resolve(root,'private/qq-open-recent.json'),null)?.restoreWindow;
    child = spawn(cmd.executable,cmd.args,{windowsHide:true,stdio:['pipe','pipe','pipe']});
    const timeout = setTimeout(() => { reject(new ConnectionError('qq_bind_timeout')); close(); }, presentation?165_000:45_000);
    let bound = false;
    child.stderr.resume(); child.stdin.on('error',()=>{});
    child.on('error',()=>{clearTimeout(timeout);reject(new ConnectionError('qq_session_unavailable'));close();});
    child.on('close',()=>{clearTimeout(timeout);if(!bound)reject(new ConnectionError('qq_bind_failed'));close();});
    createInterface({input:child.stdout}).on('line',line=>{
      try {
        if(line.length>2_000_000)throw new ConnectionError('qq_response_limit');
        const result=object(parseJson(line));
        if(result.error)writeFileSync(resolve(root,'private',`qq-session-error-${randomUUID()}.json`),JSON.stringify(result));
        if(!bound){clearTimeout(timeout);if(result.status!=='ready')throw new ConnectionError(/^qq_[a-z0-9_]+$/.test(result.code)?result.code:'qq_bind_failed');bound=true;accept(result);return;}
        if(!pending)throw new ConnectionError('qq_unexpected_response');
        const reply=pending;pending=undefined;
        if(result.error)reply.reject(new QqHostError(/^qq_[a-z0-9_]+$/.test(result.code)?result.code:'qq_host_failed',result.sendInvoked===false));
        else reply.resolve(result);
      }catch(error){reject(error);pending?.reject(error instanceof Error?error:new ConnectionError('qq_session_failed'));close();}
    });
  });
  const host: QqHost = async (request,signal) => {
    if(closed||signal.aborted)throw new ConnectionError('qq_session_closed');
    if(busy)throw new ConnectionError('qq_connection_busy');
    busy=true;
    const abort=()=>close();signal.addEventListener('abort',abort,{once:true});
    try {
      await start();if(closed)throw new ConnectionError('qq_session_closed');
      return await new Promise((accept,reject)=>{
        // Fresh rows or a send can require both numeric profile cards to load.
        const timer=setTimeout(()=>{pending=undefined;reject(new ConnectionError('qq_session_timeout'));close();},20_000);
        pending={resolve:value=>{clearTimeout(timer);accept(value);},reject:error=>{clearTimeout(timer);reject(error);}};
        child!.stdin.write(JSON.stringify(request)+'\n');
      });
    } finally {busy=false;signal.removeEventListener('abort',abort);}
  };
  return {host,close};
}
