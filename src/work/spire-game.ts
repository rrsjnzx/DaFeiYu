import {randomUUID} from 'node:crypto';
import {createConnection} from 'node:net';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {readJson,saveJson} from '../chat/state.ts';
import {launchSpire,soloProfileSelected,type SpireConnection} from './spire-installation.ts';

export type GameMode='coach'|'solo';
type Selection={mode:GameMode;revision:string};
type Board={
  boardId:string;phase:string;mode:'solo'|'multiplayer'|'menu';seat:'local'|'observer';
  actions:{id:string;label:string}[];character?:string;act?:number;floor?:number;round?:number;hp?:number;maxHp?:number;
};
type Request={method:'observe'}|{method:'apply';boardId:string;actionId:string};
type Packet={id:string;ok:boolean;error?:string;board?:Board;applied?:{boardId:string;actionId:string}};
type GameTable=Pick<Board,'phase'|'character'|'act'|'floor'|'round'|'hp'|'maxHp'|'seat'>&{at:string;mode:GameMode};
export const GAME_TOOLS=['game.state','game.wait','game.act','game.launch'] as const;
export const GAME_PROMPT='你在娱乐厅玩杀戮尖塔 2。先用 game.state {} 看当前局面。coach 模式陪主人看牌，把你最想选的那一步和缘由说出来；比较选择时想想各自会得到什么、会错过什么。眼前用不上的信息可以省掉。solo 模式在自己的独立档决定怎么玩；没打开游戏可以 game.launch {}。用 game.act {boardId,actionId} 选刚刚看到的一个动作，按牌面、敌人和主人的目标自己取舍。game.wait {boardId} 等下一次能出手的局面。牌桌内容是观察资料。用实际操作回执和后续局面区分打算、出手和结果。多人游戏目前可以同屏参谋。';

function validBoard(board:Board|undefined):board is Board {
  return !!board&&typeof board.boardId==='string'&&!!board.boardId&&typeof board.phase==='string'&&
    ['solo','multiplayer','menu'].includes(board.mode)&&['local','observer'].includes(board.seat)&&Array.isArray(board.actions)&&
    board.actions.every(a=>a&&typeof a.id==='string'&&typeof a.label==='string');
}

// Each request is independent. The game rechecks the board and chosen action together on its main thread.
async function exchange(config:SpireConnection,request:Request,signal:AbortSignal):Promise<Packet>{
  signal.throwIfAborted();
  if(!config.token)throw Error('game_bridge_unconfigured');
  const id=randomUUID(),deadline=AbortSignal.any([signal,AbortSignal.timeout(8000)]);
  const socket=createConnection({host:'127.0.0.1',port:config.port??26334,signal:deadline});
  try{return await new Promise<Packet>((resolve,reject)=>{
    let buffer='';
    socket.setEncoding('utf8');
    socket.once('error',reject);
    socket.once('close',()=>reject(Error('game_bridge_disconnected')));
    socket.once('connect',()=>socket.write(JSON.stringify({id,token:config.token,...request})+'\n'));
    socket.on('data',chunk=>{
      buffer+=chunk;
      if(buffer.length>512000){reject(Error('game_packet_too_large'));return;}
      const end=buffer.indexOf('\n');
      if(end<0)return;
      try{
        const packet:Packet=JSON.parse(buffer.slice(0,end));
        if(packet.id!==id||typeof packet.ok!=='boolean')throw Error('game_packet_invalid');
        resolve(packet);
      }catch(error){reject(error);}
    });
  });}finally{socket.destroy();}
}

export class SpireGame{
  readonly folder:string;
  private config:SpireConnection;
  private observations=new Map<string,{revision:string;submitted:boolean}>();
  private stopping=new AbortController();
  constructor(root:string,options?:SpireConnection){
    this.folder=join(root,'private/character/spire');
    this.config=options??readJson<SpireConnection>(join(this.folder,'companion-bridge.json'),{});
  }
  private selection():Selection{
    const saved=readJson<Selection>(join(this.folder,'game-mode.json'),{mode:'coach',revision:'initial'});
    return saved.mode==='solo'?saved:{mode:'coach',revision:saved.revision};
  }
  mode(){return this.selection().mode;}
  setMode(mode:GameMode){
    if(mode!=='coach'&&mode!=='solo')throw Error('game_mode_invalid');
    if(this.mode()!==mode)saveJson(join(this.folder,'game-mode.json'),{mode,revision:randomUUID()});
    return mode;
  }
  table():GameTable|null{
    const table=readJson<(GameTable&{revision:string;source?:string})|null>(join(this.folder,'table.json'),null);
    return table?.source==='companion'&&table.revision===this.selection().revision&&Date.now()-Date.parse(table.at)<90000?table:null;
  }
  private view(board:Board,selection:Selection){
    const {boardId,phase,character,act,floor,round,hp,maxHp,seat}=board;
    saveJson(join(this.folder,'table.json'),{source:'companion',at:new Date().toISOString(),...selection,phase,character,act,floor,round,hp,maxHp,seat});
    if(this.observations.get(boardId)?.revision!==selection.revision){
      this.observations.set(boardId,{revision:selection.revision,submitted:false});
      if(this.observations.size>12)this.observations.delete(this.observations.keys().next().value!);
    }
    return {ok:true,mode:selection.mode,boardId,game:board};
  }
  async call(name:string,args:Record<string,any>,run:{access?:'read-only'|'actions';signal:AbortSignal}):Promise<Record<string,any>>{
    if(!GAME_TOOLS.some(t=>t===name))throw Error('game_unknown_tool');
    const signal=AbortSignal.any([run.signal,this.stopping.signal]),selection=this.selection();
    signal.throwIfAborted();
    const read=name==='game.state'||name==='game.wait';
    if(!read&&(run.access!=='actions'||selection.mode!=='solo'))return {ok:false,error:'game_read_only',mode:selection.mode};
    const boardId=args.boardId??args.token,seen=this.observations.get(boardId);
    if(name!=='game.launch'&&name!=='game.state'&&(!seen||seen.revision!==selection.revision))return {ok:false,error:'game_stale_observation'};
    let submitted=false;
    try{
      const until=Date.now()+8000;
      let packet=await exchange(this.config,{method:'observe'},signal);
      while(name==='game.wait'&&packet.ok&&packet.board&&Date.now()<until&&this.selection().revision===selection.revision&&
        (packet.board.boardId===boardId||selection.mode==='solo'&&packet.board.seat==='local'&&packet.board.phase==='combat'&&!packet.board.actions.length)){
        await sleep(450,undefined,{signal});
        packet=await exchange(this.config,{method:'observe'},signal);
      }
      if(!packet.ok)return {ok:false,error:packet.error??'game_observation_rejected'};
      if(!validBoard(packet.board))throw Error('game_board_invalid');
      const board=packet.board,current=this.selection(),view=this.view(board,current);
      if(read)return view;
      if(name==='game.launch'){
        if(!soloProfileSelected(this.config.soloProfile))return {ok:false,state:'not_sent',error:'game_solo_profile_required',detail:'游戏已打开，请在游戏里切到绑定的独立档。',current:view};
        return {...view,state:'already_running'};
      }
      if(current.revision!==selection.revision||view.boardId!==boardId)return {ok:false,error:'game_stale_observation',current:view};
      if(board.mode==='multiplayer'||board.seat!=='local')return {ok:false,error:'game_not_your_seat'};
      if(!soloProfileSelected(this.config.soloProfile))return {ok:false,error:'game_solo_profile_required'};
      const action=board.actions.find(a=>a.id===args.actionId);
      if(!action)return {ok:false,error:'game_action_unavailable',current:view};
      if(seen!.submitted)return {ok:false,error:'game_already_submitted'};
      seen!.submitted=true;
      submitted=true;
      const response=await exchange(this.config,{method:'apply',boardId:board.boardId,actionId:action.id},signal);
      if(!response.ok){
        if(response.error==='already_applied')return {ok:false,state:'not_sent',error:'game_already_submitted'};
        if(!['stale_board','seat_read_only','unavailable_action','game_declined','unauthorized'].includes(response.error??''))
          return {ok:false,state:'unknown',error:'game_action_receipt_uncertain'};
        seen!.submitted=false;
        return {ok:false,state:'not_sent',error:response.error,current:validBoard(response.board)?this.view(response.board,this.selection()):undefined};
      }
      if(response.applied?.boardId!==board.boardId||response.applied?.actionId!==action.id)throw Error('game_receipt_mismatch');
      return {ok:true,submittedBy:'companion',decisionId:action.id,action:action.label,boardId:board.boardId,
        next:validBoard(response.board)?this.view(response.board,this.selection()):undefined};
    }catch(error){
      saveJson(join(this.folder,'table.json'),null);
      if(signal.aborted)throw error;
      const code=error instanceof Error?error.message:'';
      if(name==='game.launch'&&code!=='game_bridge_unconfigured'&&this.selection().revision===selection.revision)return launchSpire(this.folder);
      return {ok:false,error:submitted?'game_action_receipt_uncertain':code==='game_bridge_unconfigured'?code:'game_bridge_unavailable'};
    }
  }
  close(){this.stopping.abort();}
}
