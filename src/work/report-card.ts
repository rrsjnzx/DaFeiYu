import {TASK_REPORT_MAX_CHARS} from '../text-limits.ts';

// Only owner-facing results enter this attachment. Tool traces stay in the job ledger.
export type WorkReportCard={title:string;status:string;body:string;files:string[]};
export function reportPages(speech:string,card:WorkReportCard){
  const lines=[speech,'', '【'+card.title+' · '+card.status+'】',card.body,...card.files].filter((value,i)=>value||i===1);
  const pages:string[]=[];
  let page='';
  for(const line of lines){
    if(page && page.length+1+line.length>TASK_REPORT_MAX_CHARS){pages.push(page.trimEnd());page='';}
    if(page)page+='\n';
    for(const char of line){
      if(page.length+char.length>TASK_REPORT_MAX_CHARS){pages.push(page);page='';}
      page+=char;
    }
  }
  if(page.trim())pages.push(page.trimEnd());
  return pages;
}
