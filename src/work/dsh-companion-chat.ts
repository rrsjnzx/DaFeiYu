import {join} from 'node:path';
import {EmotionTrial} from '../chat/emotion-trial.ts';
import {characterMemory} from '../chat/character-memory.ts';
import {WorkClient} from './work-client.ts';
import type {DshScreen} from '../chat/character-service.ts';
import type {WorkReportCard} from './report-card.ts';
import type {DshWork} from './dsh-work.ts';
import {submittedFiles} from './dsh-attachments.ts';
import {readFileSync} from 'node:fs';
function replyFields(output:{reply:string;stickerId?:string;report?:WorkReportCard}){
  return {reply:output.reply,...(output.report?{report:output.report}:{}),...(output.stickerId?{stickerId:output.stickerId}:{})};
}

// A separate delivery surface needs its own turn file, never its own personality.
// The resident's normal CharacterService owns inference; shared SQLite owns memory.
export class DshCompanionChat {
  private trial?:EmotionTrial;
  private focus?:string;
  private screen?:DshScreen;
  private root:string;private key:string;private work:DshWork;
  constructor(root:string,key:string,work:DshWork){this.root=root;this.key=key;this.work=work;}

  private conversation(){
    if(this.trial)return this.trial;
    const folder=join(this.root,'private/emotion-dialog');
    const connection=new WorkClient(this.root,'local');
    const run=connection.character;
    connection.character=(request,signal,onState)=>run({...request,...(this.focus?{dshFocus:this.focus}:{}),...(this.screen?{dshScreen:this.screen}:{})},signal,onState);
    // The work owner already lives here. Direct dispatch preserves the live
    // desktop-session binding for this request without putting it in memory.
    connection.act=(tool,origin,input,conversation,_personal,signal)=>this.work.act(tool,origin,input,conversation,false,signal);
    this.trial=new EmotionTrial(join(this.root,'private/dsh-work/companion-dialog'),this.key,undefined,{
      memoryFolder:folder,workConnection:connection,store:characterMemory(this.root,'local'),dshSide:true
    });
    return this.trial;
  }
  async receive(id:string,text:string,focus?:string,screen?:DshScreen) {
    const trial=this.conversation();
    const earlier=trial.snapshot().turns.find(t=>t.id===id);
    if(earlier&&earlier.input!==text.trim())throw Error('character_request_identity_changed');
    if(earlier?.output?.reply)return {id,...replyFields(earlier.output)};
    if(trial.busy)throw Error('trial_busy');
    this.focus=focus;this.screen=screen;
    try {
      const files=submittedFiles(this.work.folder,id);
      const images=files.filter(f=>f.kind==='image').map(f=>this.work.personal.capture(readFileSync(f.path),'dsh-owner-message:'+id).id);
      const result=await trial.send(id,text,undefined,[...new Set(images)]);
      const turn=result.turns.find(row=>row.id===id);
      if(!turn?.output?.reply)throw Error(turn?.error??'character_response_interrupted');
      return {id:turn.id,...replyFields(turn.output)};
    } finally {this.focus=undefined;this.screen=undefined;}
  }
  history(){
    return this.conversation().snapshot().turns.slice(-30).map(({id,input,output,state})=>({id,text:input,...(output?replyFields(output):{}),state}));
  }
  async notices(ids?:string[]){
    const trial=this.conversation();
    const notices=this.work.notices(trial.conversationId).filter(n=>n.conversation===trial.conversationId);
    if(ids){
      await trial.work?.refresh?.();
      trial.observe(notices.filter(n=>ids.includes(n.id)&&!n.observedAt).map(n=>n.id));
    }
    return notices.map(n=>({id:n.id,...replyFields(n.output),observed:!!n.observedAt}));
  }
  async close(){await this.trial?.close();}
}
