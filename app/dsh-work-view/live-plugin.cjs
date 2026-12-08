// Loaded by the native DSH web profile. Calls stay inside the signed-in tool
// instance and pass through DSH's normal policy and tool execution pipeline.
const fs=require('node:fs');
const path=require('node:path');
const {createServer}=require('node:http');
const {randomBytes,randomUUID}=require('node:crypto');
const {pathToFileURL}=require('node:url');
exports.name='fish-live-host';
exports.inject=['loader'];
exports.apply=function apply(ctx,{harness,home,work}){
  const owners=new WeakMap(),sessions=new Map(),token=randomBytes(32).toString('hex');
  const endpoint=path.join(work,'desktop-host.json');
  const moduleBase=path.resolve(__dirname,'../..');
  const pluginModule=path.join(moduleBase,fs.existsSync(path.join(moduleBase,'src/work/dsh-plugins.ts'))?'src/work/dsh-plugins.ts':'build/work/dsh-plugins.js');
  const library=import(pathToFileURL(pluginModule).href);
  // Cordis's service-read hook preserves the supplying fiber of each native
  // registration. No package-name conventions, package modifications or
  // model-provided tool-to-package claims are needed.
  ctx.on('internal/get',(caller,property,error,next)=>{
    const service=next();
    if(property!=='tools'||!service)return service;
    return new Proxy(service,{get(target,key){
      if(key!=='register')return Reflect.get(target,key,target);
      return definition=>{
        const undo=target.register(definition);
        owners.set(definition,caller.fiber);
        return undo;
      };
    }});
  });
  function owner(name,agent,allowed){
    const tool=agent.ctx.tools.get(name,agent);
    const fiber=tool&&owners.get(tool);
    if(!fiber)return;
    const id=ctx.loader.locate(fiber);
    const row=id&&[...ctx.loader.entries()].find(e=>e.id===id);
    if(!row||row.disabled||row.fiber?.state!==2||!allowed.has(row.options.id))return;
    const pkg=row.options.name;
    if(typeof pkg!=='string'||(pkg.startsWith('@deepseek-ai/')&&pkg!=='@deepseek-ai/dsh-mcp-client'))return;
    return tool;
  }
  const close=async id=>{
    const work=sessions.get(id);if(!work)return;
    sessions.delete(id);work.abort.abort();await work.agent.dispose();
  };
  async function dispatch(payload,signal){
    const {DshPlugins,pluginSessionDenial,validPluginSelection}=await library;
    if(payload.method==='open'){
      if(!/^[a-zA-Z0-9-]{1,100}$/.test(payload.job)||!validPluginSelection(payload.packages)||!payload.packages.length)throw Error('invalid desktop work');
      const plugins=new DshPlugins(harness,home);await plugins.refresh();
      if(plugins.selectionVersion(payload.packages)!==payload.version)throw Error('desktop plugin selection changed');
      const selected=plugins.runtimeRegistration(payload.packages);
      const cwd=path.join(work,'workspace','jobs',payload.job);
      const resolved=await fs.promises.realpath(cwd),base=await fs.promises.realpath(path.join(work,'workspace'));
      if(path.relative(base,resolved)!==path.join('jobs',payload.job))throw Error('work directory unavailable');
      const registry=ctx.get('agents');
      if(payload.sessionId!=null&&(typeof payload.sessionId!=='string'||!/^\w[\w-]{0,99}$/.test(payload.sessionId)))throw Error('invalid desktop session');
      // Only the tab actually selected at the time of the summons can lend
      // session-local capabilities. A cold tab has no such live identity.
      const current=payload.sessionId&&registry.get(payload.sessionId);
      const agent=current?{agent:current,dispose:async()=>{}}:await registry.create({sessionId:randomUUID(),meta:{cwd:resolved,origin:'subagent'}});
      const scoped=agent.agent.ctx;
      try{
        const schema=scoped.tools.schemas(agent.agent).filter(s=>owner(s.name,agent.agent,selected.entryIds));
        if(!schema.length){await agent.dispose();return {tools:[]};}
        const id=randomUUID(),record={agent,selected,borrowed:current?payload.sessionId:undefined,readonly:payload.readonly!==false,abort:new AbortController(),definitions:new Map(),seen:new Set(),at:Date.now()};
        const remoteEntries=new Set();
        for(const tool of schema){
          const definition=scoped.tools.get(tool.name,agent.agent);record.definitions.set(tool.name,definition);
          const fiber=owners.get(definition),source=ctx.loader.locate(fiber);
          const row=[...ctx.loader.entries()].find(e=>e.id===source);
          const effects=row?.fiber?.getEffects()??[];
          // A tools-only provider already lives here. Avoid a second login or
          // MCP transport. Mixed providers keep their SDK skill/event services.
          if(row&&(row.options.name==='@deepseek-ai/dsh-mcp-client'||effects.length&&effects.every(e=>e.label==='tools.register()')))remoteEntries.add(row.options.id);
        }
        sessions.set(id,record);
        return {id,remoteEntries:[...remoteEntries],tools:schema.map(s=>({...s,readOnly:selected.readOnlyTools.has(s.name)||scoped.tools.get(s.name,agent.agent)?.annotations?.readOnlyHint===true}))};
      }catch(e){await agent.dispose();throw e;}
    }
    const session=sessions.get(payload.id);if(!session)throw Error('desktop work closed');
    if(payload.method==='close'){await close(payload.id);return {};}
    if(payload.method==='keep'){session.at=Date.now();return {};}
    if(payload.method!=='call')throw Error('unknown desktop operation');
    if(pluginSessionDenial(session.selected.binding))throw Error('desktop plugin selection changed');
    if(session.borrowed&&ctx.get('agents').get(session.borrowed)!==session.agent.agent)throw Error('desktop session ended');
    const scope=session.agent.agent.ctx,name=payload.name,definition=owner(name,session.agent.agent,session.selected.entryIds);
    if(!definition||definition!==session.definitions.get(name))throw Error('desktop plugin no longer active');
    if(session.readonly&&!session.selected.readOnlyTools.has(name)&&definition.annotations?.readOnlyHint!==true)throw Error('extension did not declare read-only');
    if(typeof payload.callId!=='string'||payload.callId.length>200||!payload.callId.length||session.seen.has(payload.callId))throw Error('duplicate or invalid desktop call');
    session.seen.add(payload.callId);session.at=Date.now();
    const result=await scope.tools.execute({agent:session.agent.agent,name,callId:payload.callId,arguments:payload.args,
      signal:AbortSignal.any([signal,session.abort.signal])});
    // A plugin may intentionally hide fields of its canonical value in render().
    // Only what DSH itself would show its model crosses this boundary.
    return {isError:result.isError,content:result.content};
  }
  const server=createServer(async(req,res)=>{
    const abort=new AbortController();res.once('close',()=>{if(!res.writableEnded)abort.abort();});
    res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');
    if(req.method!=='POST'||req.url!=='/plugin'||req.headers.origin||req.headers.authorization!=='Bearer '+token){res.writeHead(403);res.end('{}');return;}
    try{
      let body='';for await(const chunk of req){body+=chunk;if(body.length>131072)throw Error('desktop request too large');}
      const value=await dispatch(JSON.parse(body),abort.signal);
      res.end(JSON.stringify({value}));
    }catch{res.writeHead(409);res.end('{"error":"DSH 桌面插件会话不可用或操作未获准。"}');}
  });
  ctx.effect(async()=>{
    await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
    const state={pid:process.pid,port:server.address().port,token,home:path.resolve(home)};
    const temp=endpoint+'.'+process.pid+'.tmp';fs.writeFileSync(temp,JSON.stringify(state),{mode:0o600});fs.renameSync(temp,endpoint);
    const prune=setInterval(()=>{for(const [id,session] of sessions)if(Date.now()-session.at>15*60000)void close(id).catch(()=>{});},60000).unref();
    return async()=>{
      clearInterval(prune);
      try{if(JSON.parse(fs.readFileSync(endpoint,'utf8')).token===token)fs.unlinkSync(endpoint);}catch{}
      server.close();server.closeAllConnections();await Promise.allSettled([...sessions.keys()].map(close));
    };
  },'fish.desktop.tools');
  ctx.provide('fishLiveRegistry',{});
};
