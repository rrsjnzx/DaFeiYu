import {CHAT_REPLY_MAX_CHARS, REPLY_EXPRESSION_HEADROOM, TASK_REPORT_MAX_CHARS} from '../text-limits.ts';
import type {QqTransportKind} from './qq-bindings.ts';

export type OwnerMessage = { id:string; text:string; time:number; receivedAt:number; images?:string[]; imageIds?:string[]; replyIds?:string[] };
export type QqPurpose = 'chat' | 'task_report';
export interface OwnerDelivery {
  readonly ready:boolean;
  readonly transportId?:QqTransportKind;
  readonly supportsStickers?:boolean;
  readonly supportsWorkspaceImages?:boolean;
  sendOwner(text:string, purpose:QqPurpose, stickerId?:string,workspaceImageId?:string):Promise<number>;
  observeSent(id:number, text:string, stickerId?:string,workspaceImageId?:string):Promise<boolean>;
}

export function validateOwnerText(text:string, purpose:QqPurpose='chat') {
  const max=(purpose==='task_report'?TASK_REPORT_MAX_CHARS:CHAT_REPLY_MAX_CHARS)+REPLY_EXPRESSION_HEADROOM;
  if(typeof text!=='string'||!text.trim()||text.length>max||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text))throw Error('qq_protocol_send_invalid');
}
