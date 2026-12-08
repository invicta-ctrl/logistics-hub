import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION = /^V(0|[1-9]\d*)\.(0|[1-9]\d*)(?:\.(0|[1-9]\d*))?$/;
const SHA = /^[a-f0-9]{40}$/;
const runtime = ['src/', 'public/', 'migrations/', 'index.html', 'staff/catalogue.html', 'package.json', 'package-lock.json', 'vite.config.ts', 'wrangler.jsonc', 'tsconfig.json', 'tsconfig.worker.json', 'tsconfig.sw.json'];
export const affectsRuntime = paths => paths.some(p => runtime.some(r => r.endsWith('/') ? p.startsWith(r) : p === r));
const fail = message => { throw new Error(message); };
const versionParts = v => v.slice(1).split('.').map(Number);
function newer(a,b) {
  const x=versionParts(a), y=versionParts(b);
  for(let i=0;i<3;i++){const d=(x[i]??0)-(y[i]??0);if(d)return d>0;}
  return false;
}
function sectionNotes(text, heading) {
  const lines=text.split(/\r?\n/);
  const start=lines.indexOf(heading);
  if(start<0)fail('Missing '+heading);
  const body=[];
  for(const line of lines.slice(start+1)){if(/^#{1,6} /.test(line))break;if(line.trim())body.push(line);}
  if(!body.every(line=>line.startsWith('- ')))fail('Invalid release notes section');
  return body.map(line=>line.slice(2));
}
export function validateMetadata({ metadata, record, changelog, sourceChanges, previous, eventChanges = [] }) {
  if(!metadata || !VERSION.test(metadata.version) || !SHA.test(metadata.sourceCommit))fail('Invalid version or product source commit');
  const expected='docs/road-to-v2/releases/'+metadata.version.toLowerCase()+'.md';
  if(metadata.record!==expected)fail('Noncanonical release record');
  const changes=metadata.changes;
  if(!Array.isArray(changes)||changes.length<2||changes.length>5||changes.some(n=>typeof n!=='string'||!n.trim()||n!==n.trim()||/[\r\n]/.test(n))||new Set(changes).size!==changes.length)fail('Invalid What’s New notes');
  if(!record.startsWith('# '+metadata.version+' — '))fail('Release record version mismatch');
  if(!record.split(/\r?\n/).includes('- **Product source commit:** '+String.fromCharCode(96)+metadata.sourceCommit+String.fromCharCode(96)))fail('Release record source mismatch');
  const headings=[...changelog.matchAll(/^## (V\d+\.\d+(?:\.\d+)?) — .+$/gm)];
  if(headings[0]?.[1]!==metadata.version)fail('Changelog latest version mismatch');
  if(!changelog.slice(headings[0].index,headings[1]?.index).includes('('+metadata.record+')'))fail('Changelog record link mismatch');
  const current=changelog.slice(headings[0].index,headings[1]?.index);
  for(const actual of [sectionNotes(record,"## What's new"),sectionNotes(current,"### What's new")]){
    if(JSON.stringify(actual)!==JSON.stringify(changes))fail('What’s New notes mismatch');
  }
  if(affectsRuntime(sourceChanges))fail('Recorded product source differs from candidate runtime');
  if(previous){
    if(!VERSION.test(previous.version))fail('Invalid prior product version');
    if(affectsRuntime(eventChanges)&&!newer(metadata.version,previous.version))fail('Runtime change requires a newer product version');
    if(metadata.version!==previous.version&&!newer(metadata.version,previous.version))fail('Product version regressed');
    if(metadata.version===previous.version&&(metadata.sourceCommit!==previous.sourceCommit||JSON.stringify(changes)!==JSON.stringify(previous.changes)))fail('Published version identity was rewritten');
  }
}
function git(args){
  const r=spawnSync('git',args,{encoding:'utf8',maxBuffer:16*1024*1024});
  if(r.status!==0)fail('Git evidence unavailable: '+args[0]);
  return r.stdout.trim();
}
const diff=(a,b)=>git(['diff','--name-only','--no-renames',a,b,'--']).split('\n').filter(Boolean);
export function resolveCiBase({ event, payload, head, gitExec = git }) {
  if(event==='pull_request')return payload?.pull_request?.base?.sha??null;
  if(event==='merge_group')return payload?.merge_group?.base_sha??null;
  if(event==='push'){
    const before=payload?.before??'';
    if(SHA.test(before)&&!/^0+$/.test(before))return before;
    if(/^0+$/.test(before)){
      const defaultBranch=payload?.repository?.default_branch||'main';
      for(const ref of ['origin/'+defaultBranch,defaultBranch]){
        try{
          const candidate=gitExec(['merge-base',ref,head]);
          if(SHA.test(candidate)&&!/^0+$/.test(candidate))return candidate;
        }catch{ /* try next ref */ }
      }
    }
    return null;
  }
  if(event==='workflow_dispatch')return gitExec(['rev-parse','HEAD^']);
  return null;
}
function main(){
  const metadata=JSON.parse(readFileSync('product-release.json','utf8'));
  if(!VERSION.test(metadata.version)||!SHA.test(metadata.sourceCommit)||metadata.record!=='docs/road-to-v2/releases/'+metadata.version.toLowerCase()+'.md')fail('Invalid release identity');
  const head=git(['rev-parse','HEAD']);
  git(['merge-base','--is-ancestor',metadata.sourceCommit,head]);
  let previous,eventChanges=[];
  if(process.argv[2]==='--ci'){
    const ev=JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH,'utf8'));
    const event=process.env.GITHUB_EVENT_NAME;
    const base=resolveCiBase({event,payload:ev,head});
    if(!SHA.test(base??'')||/^0+$/.test(base))fail('Missing CI comparison base');
    previous=JSON.parse(git(['show',base+':product-release.json']));
    eventChanges=diff(base,head);
  }else if(process.argv.length>2)fail('Use --ci or no arguments');
  validateMetadata({metadata,record:readFileSync(metadata.record,'utf8'),changelog:readFileSync('CHANGELOG.md','utf8'),sourceChanges:diff(metadata.sourceCommit,head),previous,eventChanges});
  console.log('PASS: product release identity, notes and runtime source are consistent');
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{main();}catch(e){console.error('Release metadata: '+e.message);process.exitCode=1;}
}
