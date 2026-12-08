import {join} from 'node:path';
import {EmotionTrial} from './build/chat/emotion-trial.js';
import {characterMemory} from './build/chat/character-memory.js';
import {WorkClient} from './build/work/work-client.js';

export function profileMemory(root) {
  return characterMemory(root,'local');
}

export async function openConversation(root,key,store) {
  const folder=join(root,'private/emotion-dialog');
  const workConnection=new WorkClient(root,'local');
  if(key)await workConnection.refresh().catch(()=>{});
  return new EmotionTrial(join(folder,'sessions'),key,undefined,{memoryFolder:folder,store,workConnection});
}
