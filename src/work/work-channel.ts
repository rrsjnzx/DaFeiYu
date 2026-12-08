import {OWNER_QQ} from '../connections/qq-bindings.ts';
import type {ConversationChannel} from '../chat/conversation-channel.ts';
import {validateSpaceTool} from './personal-workspace.ts';

// Both character actions and work requests use the same destination contract.
// A channel name alone is not a QQ conversation identity.
export const workConversation=(channel:ConversationChannel,local='local')=>channel==='qq'?'qq:'+OWNER_QQ:local;

export function validateWorkCall(channel:ConversationChannel,args:unknown[]){
  const [tool,origin,input,conversation]=args;
  if(typeof origin!=='string'||!/^[a-zA-Z0-9-]{1,120}$/.test(origin)||typeof input!=='string'||input.length>40000||typeof conversation!=='string'||conversation.length>120||conversation.startsWith('qq:')!==(channel==='qq'))throw Error('work_request_invalid');
  const name=(tool as {name?:unknown})?.name;
  if(channel==='qq'&&(conversation!==workConversation(channel)||! /^(?:dsh|apps|work|space|life|memory|codex|usage|body)\./.test(String(name))))throw Error('work_channel_tool_invalid');
  if(name==='space.show_image')validateSpaceTool(tool);
}
