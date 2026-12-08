const fs = require('node:fs/promises');
const path = require('node:path');

const activeStates = new Set(['queued', 'running', 'waiting', 'paused', 'interrupted']);
const localId = value => typeof value === 'string' && /^[\w.-]+$/.test(value) && value !== '.' && value !== '..';
const label = (value, length = 360) => typeof value === 'string' ? value
  .replace(/[\x00-\x1f]/g, ' ').replace(/\bsk-[\w-]+|\bBearer\s+[\w.=-]+/gi,'[隐去]')
  .replace(/((?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|cookie|authorization)\s*["']?\s*[:=]\s*["']?)[^\s"',;]+/gi,'$1[隐去]')
  .replace(/(https?:\/\/[^\s?#]+)[?#][^\s]+/gi,'$1').trim().slice(0,length) : '';

async function optional(file) {
  try { return JSON.parse(await fs.readFile(file,'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
function targetOf(args) {
  if (!args || typeof args !== 'object') return '';
  const file = args.file_path ?? args.path;
  if (typeof file === 'string') return label(path.win32.basename(file),110);
  if (typeof args.url === 'string') {
    try { return label(new URL(args.url).hostname); } catch { return ''; }
  }
  return label(args.bvid ?? args.postId ?? args.code ?? args.query ?? args.queries?.[0],110);
}
function argumentsOf(value) {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return null; }
}

function stepsFrom(log, results, sites) {
  const rows = [], calls = new Map();
  for (const line of log.split('\n')) {
    if (!line.trim()) continue;
    let event;
    try { event = JSON.parse(line); } catch { continue; } // The worker may be appending its last line.
    const d = event.data || {};
    if (event.type === 'house/worksite') {
      // Before the study received its own computer, `computer` referred to the office.
      const place = label(d.siteLabel,60) || (d.site === 'computer' ? '办公室电脑桌' : sites[d.site]?.label) || label(d.site,60);
      rows.push({at:event.at, name:d.state === 'arrived' ? '到达工位' : '工位记录', target:place, outcome:d.state === 'arrived' ? 'succeeded' : ''});
    }
    if (event.type === 'tool/call') {
      const args = argumentsOf(d.arguments);
      const app = d.name === 'companion_app' && args?.name;
      const row = {at:event.at, name:label(app || d.name,90), target:targetOf(app ? args.args : args), outcome:'pending'};
      rows.push(row);
      if (typeof d.callId === 'string') calls.set(event.origin + '/' + d.callId,{row,app:!!app});
    }
    if (event.type === 'tool/result') {
      for (const block of d.message?.content ?? []) {
        const call = calls.get(event.origin + '/' + block.toolCallId);
        if (block.type === 'tool-result' && call) {
          const native = results.nativeResult({...block,meta:block.meta ?? d.meta});
          // Successful transport can carry a pending or rejected application receipt.
          const receipt = call.app && native.ok && Array.isArray(block.content)
            ? block.content.map(part=>argumentsOf(part.text)).find(part=>typeof part?.receiptId === 'string') : null;
          call.row.outcome = results.operationResult(receipt || native).outcome;
        }
      }
    }
    if (event.type === 'application/complete') {
      rows.push({at:event.at,name:'应用工作回执',target:Number.isInteger(d.steps) ? d.steps+' 个步骤' : '',outcome:d.state === 'completed' ? 'succeeded' : 'unknown'});
    }
  }
  return rows;
}

function createLedger(folder) {
  let lastIndex, lastLog;
  const indexFile = path.join(folder,'index.json');
  return async function snapshot(id) {
    let info;
    try { info = await fs.stat(indexFile); }
    catch (error) { if (error.code === 'ENOENT') return {status:'missing',jobs:[],detail:null}; throw error; }
    const stamp = info.mtimeMs + ':' + info.size;
    if (lastIndex?.stamp !== stamp) {
      const index = JSON.parse(await fs.readFile(indexFile,'utf8'));
      if (!Array.isArray(index.jobs)) throw Error('工作索引格式错误');
      lastIndex = {stamp,jobs:index.jobs};
    }
    const recent = lastIndex.jobs.filter(j => localId(j.id)).slice().sort((a,b) => {
      const latest = j => j.revisions?.at(-1)?.finishedAt || j.revisions?.at(-1)?.at || j.finishedAt || j.at || '';
      const priority = j => ['running','queued'].includes(j.state) ? 2 : activeStates.has(j.state) ? 1 : 0;
      return priority(b) - priority(a) || latest(b).localeCompare(latest(a));
    });
    const health = await optional(path.join(folder,'health.json'));
    const age = Date.now() - Date.parse(health?.updatedAt);
    const status = health && !health.closing && age >= 0 && age < 15000 ? 'online' : 'offline';
    const jobs = recent.map(j => ({id:j.id,title:label(j.title,90),state:label(j.state,35),at:j.at,active:activeStates.has(j.state)}));
    const job = id == null ? recent[0] : recent.find(j => j.id === id);
    if (!job) return {status,jobs,detail:null};
    const dir = path.join(folder,'jobs',job.id);
    const revision = job.revisions?.at(-1);
    const contractFile = revision && localId(revision.origin) ? path.join(dir,'revisions',revision.origin,'contract.json') : null;
    const [contract, logInfo] = await Promise.all([
      contractFile ? optional(contractFile) : null,
      fs.stat(path.join(dir,'events.jsonl')).catch(error => { if (error.code !== 'ENOENT') throw error; return null; })
    ]);
    const logStamp = job.id + ':' + logInfo?.size + ':' + logInfo?.mtimeMs;
    if (lastLog?.stamp !== logStamp) {
      const source = logInfo ? await fs.readFile(path.join(dir,'events.jsonl'),'utf8') : '';
      const [results,{homeSites}] = await Promise.all([import('../../build/work/operation-result.js'),import('../../build/character/home-sites.js')]);
      lastLog = {stamp:logStamp, steps:stepsFrom(source,results,homeSites)};
    }
    const steps = lastLog.steps;
    const checks = new Map((contract?.checks ?? []).map(c => [c.requirement,c]));
    const plan = (contract?.requirements ?? []).map(req => {
      const check = checks.get(req.id);
      return {description:label(req.description),state:label(check?.state) || 'pending',reason:label(check?.reason),evidence:check?.evidence?.length || 0};
    });
    const workspace = job.workspace || path.join(folder,'workspace');
    const detail = {id:job.id,goal:label(job.goal,750),phase:label(job.phase),summary:label(job.summary,1400),
      workspace:label(workspace,500),sharedWorkspace:!job.workspace,steps,plan,
      artifacts:(job.artifacts || []).map(v=>label(v,300)).filter(Boolean), at:job.at, finishedAt:job.finishedAt,
      revisions:job.revisions?.length || 1, channel:job.personal ? '自主活动' : /^qq:/.test(job.conversation) ? 'QQ' : '本机'};
    return {status,jobs,detail};
  };
}
module.exports = {createLedger, stepsFrom};
