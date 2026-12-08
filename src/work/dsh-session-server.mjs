// Local transport extension using public DSH APIs. Vendor packages stay untouched.
// SDK session/prompt creates new sessions only; explicitly resume persisted work.
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {pluginReadDenial,pluginSessionDenial} from './dsh-plugins.ts';
import {nativeResult,operationResult} from './operation-result.ts';
import {mountContentTools} from './dsh-content.mjs';
const require=createRequire(join(process.env.DSH_COMPANION_HARNESS,'package.json'));
const load=name=>import(pathToFileURL(require.resolve('@deepseek-ai/'+name)).href);
const [{JsonRpcLineTransport},{HarnessSdkJsonRpcServer},{createUserMessage},{admitEncodedImages},{defineTool}]=await Promise.all([
  load('dsh-sdk-protocol'),load('dsh-sdk-jsonrpc-server'),load('dsh-llm'),load('dsh-attachment'),load('dsh-tools')]);
export const name='companion-session-server';
export const inject=['agents','tools'];
export function apply(ctx){
  const transport=new JsonRpcLineTransport(process.stdin,process.stdout);
  const server=new HarnessSdkJsonRpcServer(ctx,transport,{maxTokensAsSuccess:false});
  let config,handle,sessionId,closing,gameOnly=false,selectedPlugins,pluginEntryIds,readOnlyWork,readOnlyTools,liveTools,desktopEntries,capabilities,handoffOnly=false;
  const close=()=>closing??=(async()=>{await handle?.dispose();await server.shutdown();})();
  // The owning work process may crash without sending shutdown. EOF must not
  // leave an orphan executor running beside the recovered session.
  process.stdin.once('end',()=>{const deadline=setTimeout(()=>process.exit(1),5000);void close().finally(()=>{clearTimeout(deadline);process.exit(1);});});
  transport.onRequest(async(method,params)=>{
    if(method==='initialize'){
      if(config)throw Error('dsh_already_initialized');
      await ctx.get('loader')?.await();
      const {companionTools,gameOnly:onlyGame,selectedPlugins:selection,pluginEntryIds:ids,readOnlyWork:onlyRead,pluginReadOnlyTools,liveTools:desktopTools,desktopEntries:delegated,...sdk}=params;
      selectedPlugins=selection;
      pluginEntryIds=new Set(ids);
      readOnlyWork=onlyRead===true;readOnlyTools=new Set(pluginReadOnlyTools);
      liveTools=desktopTools??[];desktopEntries=new Set(delegated);
      gameOnly=onlyGame===true;
      const result=await server.initialize(sdk);config=sdk;
      // Public result middleware keeps the native executor and host ledger on
      // the same facts. Receipt IDs travel with results instead of a full dump.
      ctx.on('tools/post-execute',async(exec,result,next)=>{
        const decision=await next();
        if(exec.name==='companion_app'||decision.kind!=='accept'||'value' in decision)return decision;
        const receiptId='native:'+exec.callId;
        const observed=nativeResult(result,exec.name),outcome=operationResult(observed);
        const content=decision.content??result.content;
        const header={type:'text',text:JSON.stringify({receiptId,outcome:outcome.outcome,retry:outcome.retry,...(outcome.error?{error:outcome.error}:{})})};
        if(!result.isError&&observed.ok===false)return {kind:'block',feedback:[header,...content]};
        return {...decision,content:[header,...content]};
      });
      if(companionTools)ctx.tools.register(defineTool({
        name:'companion_app',description:companionTools.description,
        parameters:{name:{type:'string',enum:companionTools.names,required:true},args:{type:'object',additionalProperties:true,required:true}},
        output:{schema:{type:'json'},render:(_args,value)=>[{type:'text',text:JSON.stringify(value)}]},
        isConcurrencySafe:()=>false,
        execute:(tool,exec)=>transport.request('companion/tool',{id:exec.callId,tool},exec.signal)
      }));
      return result;
    }
    if(method==='session/prompt'){
      if(!config||!params||typeof params.resume!=='boolean'||typeof params.sessionId!=='string'||(handle&&params.sessionId!==sessionId)||
        !/^[a-zA-Z0-9-]{1,100}$/.test(params.sessionId)||!Array.isArray(params.contentBlocks)||
        params.contentBlocks.length<1||params.contentBlocks.length>9||params.contentBlocks.some(b=>b.type==='text'?typeof b.text!=='string':b.type!=='image'||typeof b.data!=='string'||!['image/png','image/jpeg','image/webp','image/gif'].includes(b.mimeType)))throw Error('dsh_prompt_invalid');
      sessionId=params.sessionId;
      handoffOnly=params.handoffOnly===true;
      const {provider,model,reasoningEffort,maxTokens}=config;
      const agentOptions={provider,model,reasoningEffort,maxTokens};
      const setup=(scope,agent)=>{
        if(gameOnly)scope.tools.restrict({allow:['companion_app']});
        else mountContentTools(scope,defineTool,readOnlyWork?undefined:config.cwd);
        scope.tools.guard(()=>handoffOnly?'本轮只改交付文案。已有操作与回执均已保留。':undefined);
        for(const {readOnly,...schema} of liveTools){
          if(readOnly)readOnlyTools.add(schema.name);
          // Agent-local registrations shadow the independently loaded SDK
          // definition. Desktop policy, output rendering and account stay there.
          scope.tools.register({...schema,output:{schema:{type:'object',additionalProperties:true},render:(_args,r)=>r.content},
            execute:async(args,exec)=>{
              const r=await transport.request('companion/live-tool',{name:schema.name,args,id:exec.callId},exec.signal);
              if(r.isError)throw Error(r.content?.find(b=>b.type==='text')?.text??'桌面插件操作未完成');
              return {content:r.content};
            }});
        }
        capabilities=()=>({visibleTools:scope.tools.schemas().map(s=>s.name)});
        if(selectedPlugins){
          scope.tools.guard(()=>pluginSessionDenial(selectedPlugins));
          if(readOnlyWork)scope.tools.guard(exec=>pluginReadDenial(exec.name,readOnlyTools,scope.tools.get(exec.name,exec.agent)?.annotations?.readOnlyHint));
          scope.systemPrompt.context({name:'companion:bundles',order:60,
            text:'本次 DSH 已组合这些用户扩展层：'+JSON.stringify(selectedPlugins.bundles.map(p=>p.id))+'。包名用于安装管理；实际技能按技能目录的名称加载，工具按其运行时名称调用，服务和事件处理器自行生效。task.status 可以查看本次组合回执。'});
          capabilities=async()=>({
            visibleTools:scope.tools.schemas(agent).map(s=>s.name),liveTools:liveTools.map(t=>t.name),
            skills:(await scope.get('skills')?.list({cwd:config.cwd,scope:agent})??[]).filter(s=>s.invocation.modelInvocable).map(s=>s.name),
            entries:[...ctx.loader.entries()].filter(e=>pluginEntryIds.has(e.options.id)).map(e=>desktopEntries.has(e.options.id)
              ?{id:e.options.id,enabled:true,active:true,host:'desktop'}:{id:e.options.id,enabled:!e.disabled,active:e.fiber?.state===2}) // Cordis FiberState.ACTIVE
          });
        }
        if(params.resume)agent.inbox.clear();
      };
      handle??=params.resume?await ctx.agents.resume({resumeSessionId:params.sessionId,agentOptions,
        // Never replay an uncertain inbox left by a crash. Explicit new input only.
        setup}):
        await ctx.agents.create({sessionId:params.sessionId,meta:{cwd:config.cwd},agentOptions,setup});
      if(selectedPlugins&&pluginSessionDenial(selectedPlugins))throw Error('dsh_plugin_session_changed');
      transport.notify('companion/ready',{sessionId:params.sessionId,resumed:params.resume,...await capabilities?.()});
      const images=params.contentBlocks.filter(b=>b.type==='image');
      const refs=images.length?await admitEncodedImages(ctx.get('attachments'),images.map(b=>({data:b.data,mediaType:b.mimeType}))):[];
      let imageIndex=0;
      const content=params.contentBlocks.map(b=>b.type==='image'?{type:'image',attachment:refs[imageIndex++]}:b);
      const message=createUserMessage({content,source:{kind:'user'}});
      handle.agent.followup(message);
      return {messageId:message.id};
    }
    if(method==='shutdown'){
      await close();setImmediate(async()=>{await transport.flush();await ctx.root.fiber.dispose();process.exit(0);});return {};
    }
    throw Error('dsh_method_unknown');
  });
  ctx.effect(()=>{transport.start();return async()=>{await close();transport.close();};},'companion.sdk');
}
