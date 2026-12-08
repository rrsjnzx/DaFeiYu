import {request as httpRequest} from 'node:http';
import {request as httpsRequest} from 'node:https';
import {lookup} from 'node:dns/promises';
import {isIP} from 'node:net';
import {fileURLToPath} from 'node:url';
import ipaddr from 'ipaddr.js';

const BYTE_LIMIT=8*1024*1024;
export function publicAddress(address:string){
  try{let ip=ipaddr.parse(address);if(ip.kind()==='ipv6'&&(ip as ipaddr.IPv6).isIPv4MappedAddress())ip=(ip as ipaddr.IPv6).toIPv4Address();return ip.range()==='unicast';}catch{return false;}
}
export function documentUrl(input:string){
  const u=new URL(input);
  if(!['http:','https:'].includes(u.protocol)||u.username||u.password)throw Error('document_url_not_public_http');
  const host=u.hostname.replace(/^\[|\]$/g,'');
  if(isIP(host)&&!publicAddress(host))throw Error('document_url_private');
  return u;
}

// Anonymous binary companion to DSH's text provider. Pin public DNS answers;
// redirects stay on the same origin, and no browser cookies or auth are used.
export async function readPublicDocument(input:string,signal?:AbortSignal){
  const abort=AbortSignal.any([...(signal?[signal]:[]),AbortSignal.timeout(30000)]);
  let url=documentUrl(input);
  for(let hop=0;hop<=5;hop++){
    abort.throwIfAborted();
    const hostname=url.hostname.replace(/^\[|\]$/g,''),family=isIP(hostname);
    // Hostnames use A records, avoiding translated private destinations through
    // a DNS64 prefix. Public IPv6 literals remain supported.
    const addresses=family?[{address:hostname,family}]:await lookup(hostname,{all:true,family:4});
    if(!addresses.length||addresses.some(v=>!publicAddress(v.address)))throw Error('document_url_private');
    const address=addresses[0];
    const response=await new Promise<import('node:http').IncomingMessage>((ok,no)=>{
      const request=(url.protocol==='https:'?httpsRequest:httpRequest)(url,{signal:abort,headers:{'User-Agent':'da-fei-yu/0.5.0','Accept':'application/pdf,image/png,image/jpeg,image/webp,image/gif','Accept-Encoding':'identity'},
        lookup:(_host,options,callback)=>{if(options.all)(callback as any)(null,[address]);else (callback as any)(null,address.address,address.family);}},ok);
      request.once('error',no);request.end();
    });
    const status=response.statusCode??0;
    if([301,302,303,307,308].includes(status)){
      response.destroy();
      if(!response.headers.location||hop===5)throw Error('document_redirect_limit');
      const next=documentUrl(new URL(response.headers.location,url).href);
      if(next.origin!==url.origin)throw Error('document_cross_origin_redirect: '+next.href);
      url=next;continue;
    }
    if(status<200||status>=300){response.destroy();throw Error('http_'+status);}
    const mediaType=String(response.headers['content-type']??'').split(';')[0].toLowerCase();
    if(!['application/pdf','image/png','image/jpeg','image/webp','image/gif'].includes(mediaType)){response.destroy();throw Error('document_unsupported_content: '+mediaType);}
    if(response.headers['content-encoding']&&response.headers['content-encoding']!=='identity'){response.destroy();throw Error('document_unsupported_encoding');}
    if(Number(response.headers['content-length'])>BYTE_LIMIT){response.destroy();throw Error('document_too_large');}
    const chunks:Buffer[]=[];let bytes=0;
    for await(const chunk of response){bytes+=chunk.length;if(bytes>BYTE_LIMIT){response.destroy();throw Error('document_too_large');}chunks.push(chunk);}
    abort.throwIfAborted();
    return {url:url.href,statusCode:status,mediaType,bytes:Buffer.concat(chunks)};
  }
  throw Error('document_redirect_limit');
}

export async function pdfText(bytes:Uint8Array,pages?:number[],signal?:AbortSignal){
  const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
  signal?.throwIfAborted();
  const task=getDocument({data:new Uint8Array(bytes),useSystemFonts:false,stopAtErrors:true,
    standardFontDataUrl:fileURLToPath(new URL('./standard_fonts/',import.meta.resolve('pdfjs-dist/package.json'))).replaceAll('\\','/')});
  const abort=()=>{void task.destroy().catch(()=>{});};signal?.addEventListener('abort',abort,{once:true});
  try{
    const doc=await task.promise;
    const selected=pages??Array.from({length:Math.min(doc.numPages,8)},(_,n)=>n+1);
    if(!selected.length||selected.length>8||selected.some(p=>!Number.isInteger(p)||p<1||p>doc.numPages))throw Error('pdf_pages_invalid: choose 1–8 page numbers within '+doc.numPages);
    const result:{page:number;text:string;truncated:boolean}[]=[];
    for(const page of [...new Set(selected)]){
      signal?.throwIfAborted();const p=await doc.getPage(page),content=await p.getTextContent();
      const text=content.items.map(item=>'str' in item?item.str+(item.hasEOL?'\n':' '):'').join('');p.cleanup();
      result.push({page,text:text.slice(0,12000),truncated:text.length>12000});
    }
    if(result.every(p=>!p.text.trim()))throw Error('pdf_no_text_layer: image-only PDF requires a visual page reader');
    return {pageCount:doc.numPages,pages:result,unreadPages:doc.numPages-result.length};
  }finally{signal?.removeEventListener('abort',abort);await task.destroy();}
}
