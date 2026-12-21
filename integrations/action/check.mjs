import {realpathSync,statSync,readFileSync,appendFileSync} from 'node:fs';
import {resolve,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
const hex=/^0x[a-f0-9]{40}$/i;
const validAddress=x=>typeof x==='string'&&hex.test(x);
export function compare(curr,prev){
 const validated=r=>{
  if(r?.version!=='v1'||r.rules!==4||!validAddress(r.address)||!['mainnet','testnet'].includes(r.network)||
   typeof r.block!=='string'||!/^(0|[1-9][0-9]{0,19})$/.test(r.block)||BigInt(r.block)>18446744073709551615n||
   typeof r.hash!=='string'||!/^0x[a-fA-F0-9]{64}$/.test(r.hash)||r.chainId!==(r.network==='mainnet'?4663:46630)||
   !['runtime','empty','delegation','unrecognized'].includes(r.kind)||!Array.isArray(r.checks)||
   (r.kind==='empty'?r.digest!==null:!(typeof r.digest==='string'&&/^[a-f0-9]{64}$/.test(r.digest))))throw Error('Bad response');
  const out={kind:r.kind,digest:r.digest};
  if(r.kind==='runtime')for(const name of ['admin','implementation','beacon']){
   const found=r.checks.filter(s=>s.name===name);
   const entry=found.length===1?found[0]:null;
   out[name]=entry?.status==='confirmed'&&validAddress(entry.address)?entry.address.toLowerCase():
    entry?.status==='not_detected'&&!entry.address?'zero':'unknown';
  }
  return out;
 };
 const fields=validated(curr);
 const old=prev?validated(prev):{};
 if(prev&&curr.block===prev.block&&JSON.stringify(fields)!==JSON.stringify(old))throw Error('Conflicting observations');
 if(prev&&(prev.network!==curr.network||prev.address.toLowerCase()!==curr.address.toLowerCase()||
  BigInt(prev.block)>BigInt(curr.block)||(prev.block===curr.block&&prev.hash!==curr.hash)))throw Error('Baseline mismatch');
 const rows=[];let changed=false,unknown=false;
 for(const k of new Set([...Object.keys(fields),...Object.keys(old)])){
  const a=old[k],b=fields[k];
  const missing=[a,b].some(v=>v==='unknown'||v==='unrecognized');
  if(missing)unknown=true;
  if(prev&&!missing&&a!==b)changed=true;
  rows.push(k+' | '+(a??'—')+' | '+(b??'—'));
 }
 return {status:unknown?'unknown':changed?'changed':prev?'unchanged':'observed',changed,rows};
}
async function run(){
 const {SCAN_NETWORK:network='mainnet',SCAN_ADDRESS:address,SCAN_BASELINE:file,SCAN_POLICY:policy='report',GITHUB_STEP_SUMMARY,GITHUB_OUTPUT}=process.env;
 if(!['report','change','strict'].includes(policy))throw Error('Invalid policy');
 let result={status:'unknown',changed:false,rows:[]};
 try{
  if(!validAddress(address)||!['mainnet','testnet'].includes(network))throw Error();
  let prev;
  if(file){
   const cwd=realpathSync(process.env.GITHUB_WORKSPACE||'.'),path=realpathSync(resolve(cwd,file));
   if(!path.startsWith(cwd+sep)||!statSync(path).isFile()||statSync(path).size>32768)throw Error();
   prev=JSON.parse(readFileSync(path,'utf8'));
  }
  const response=await fetch('https://scan.369aether.net/v1/scan',{method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),
   headers:{'content-type':'application/json','idempotency-key':randomUUID()},body:JSON.stringify({address,network})});
  if(!response.ok)throw Error();
  const r=await response.json();
  if(r.network!==network||r.address!==address.toLowerCase())throw Error();
  result=compare(r,prev);
 }catch{console.log('Snapshot or baseline unavailable. Review manually.')}
 const summary=['### 369 Scan · '+result.status,'','Field | Baseline | Current','---|---|---',...result.rows,'','No safety verdict. Review unknowns and permission changes.',''].join('\n');
 if(GITHUB_STEP_SUMMARY)appendFileSync(GITHUB_STEP_SUMMARY,summary);else console.log(summary);
 if(GITHUB_OUTPUT)appendFileSync(GITHUB_OUTPUT,'status='+result.status+'\n');
 if(policy!=='report'&&(result.changed||(policy==='strict'&&result.status!=='unchanged')))process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await run();
