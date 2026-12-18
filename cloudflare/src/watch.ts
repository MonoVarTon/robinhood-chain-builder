import type {PaymentEnv,D1Statement} from './payment-api.js';
import {walletOf,monitorGrants} from './commerce.js';
import {networks,classify,decodeSlot} from './safety.js';

type Network=keyof typeof networks;
type Job={id:string;network:Network;contract:string;baseline:string|null;changes:string;due:number};
const send=(body:unknown,status=200)=>Response.json(body,{status,headers:{'cache-control':'private, no-store'}});
const fail=(error:string,status:number)=>send({error},status);
async function rows<T>(query:D1Statement){
  return (await (query as unknown as {all():Promise<{results:T[]}>}).all()).results;
}
const active="i.status='confirmed' AND i.fulfillment_status IN ('ready','delivered')";
const authorized=`EXISTS(SELECT 1 FROM invoices i WHERE i.invoice_id=w.invoice_id AND i.benefit_wallet=w.wallet AND ${active})`;

export async function watchApi(request:Request,env:PaymentEnv):Promise<Response>{
  const wallet=await walletOf(env,request);
  if(!wallet)return fail('Sign in again.',401);
  const db=env.PAYMENTS!;
  if(request.method!=='GET'){
    if(!['POST','DELETE'].includes(request.method))return fail('Method unavailable.',405);
    if(!request.headers.get('content-type')?.startsWith('application/json'))return fail('JSON required.',415);
    const raw=await request.text();
    if(raw.length>1024)return fail('Request too large.',413);
    let body;
    try{body=JSON.parse(raw)}catch{return fail('Invalid JSON.',400)}
    if(request.method==='DELETE'){
      if(typeof body?.id!=='string'||!/^[a-f0-9-]{36}$/.test(body.id))return fail('Invalid watch ID.',400);
      await db.prepare('DELETE FROM commercial_watch WHERE id=? AND wallet=?').bind(body.id,wallet).run();
    }else{
      const {scanId,network,contract}=body??{};
      if(typeof contract!=='string'||!/^0x[a-fA-F0-9]{40}$/.test(contract)||!['mainnet','testnet'].includes(network)||typeof scanId!=='string')return fail('Invalid watch request.',400);
      const grant=(await monitorGrants(env,request)).find(x=>x.scanId===scanId);
      if(!grant)return fail('An active monitoring grant is required.',403);
      // All reports in a month share their invoice. Reserve capacity inside the write.
      await db.prepare("DELETE FROM commercial_watch WHERE wallet=? AND until<=strftime('%Y-%m-%dT%H:%M:%fZ','now')").bind(wallet).run();
      const added=await db.prepare(`INSERT OR IGNORE INTO commercial_watch(id,wallet,invoice_id,network,contract,until)
        SELECT ?,c.wallet,i.invoice_id,?,?,? FROM commercial_scans c JOIN reports r USING(scan_id)
        JOIN invoices i ON i.benefit_wallet=c.wallet JOIN commercial_terms t USING(invoice_id)
        WHERE c.wallet=? AND c.scan_id=? AND ${active}
        AND ((i.scan_id=c.scan_id AND i.report_hash=r.report_hash) OR (i.product='pro-month' AND i.invoice_id=c.grant_ref))
        AND julianday(?)>julianday('now')
        AND julianday(?)=julianday(t.started_at,CASE WHEN i.product='pro-month' THEN '+30 days' WHEN i.quoted_usd_cents IN (499,470) THEN '+1 day' ELSE '+7 days' END)
        AND ?=CASE WHEN i.product='pro-month' OR i.quoted_usd_cents IN (199,220) THEN 10 WHEN i.quoted_usd_cents IN (249,270) THEN 5 ELSE 1 END
        AND (SELECT COUNT(*) FROM commercial_watch w WHERE w.invoice_id=i.invoice_id)<?
        ORDER BY t.started_at DESC LIMIT 1`).bind(crypto.randomUUID(),network,contract.toLowerCase(),grant.monitorUntil,wallet,scanId,grant.monitorUntil,grant.monitorUntil,grant.monitorSlots,grant.monitorSlots).run();
      if(!added.meta?.changes)return fail('Already monitored or no free slots.',409);
    }
  }
  const data=await rows<{changes:string}>(db.prepare(`SELECT id,network,contract,until,updated,status,changes FROM commercial_watch w
    WHERE wallet=? AND julianday(until)>julianday('now') AND ${authorized} ORDER BY until DESC LIMIT 100`).bind(wallet));
  return send({watches:data.map(row=>({...row,changes:JSON.parse(row.changes)}))});
}

const slots={
  implementation:'0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc',
  admin:'0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103',
  beacon:'0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50'
};
type State={block:string;hash:string;fields:Record<string,string>};
async function observe(job:Job):Promise<State>{
  const [chain,url]=networks[job.network];
  const signal=AbortSignal.timeout(15000);
  async function rpc(method:string,params:unknown[]){
    const response=await fetch(url,{method:'POST',signal,redirect:'manual',headers:{'content-type':'application/json'},body:JSON.stringify({id:1,method,params,jsonrpc:'2.0'})});
    if(!response.ok)throw Error();
    const data=await response.json() as {id:number;jsonrpc:string;error?:unknown;result:any};
    if(data.id!==1||data.jsonrpc!=='2.0'||data.error)throw Error();
    return data.result;
  }
  if(await rpc('eth_chainId',[])!==chain)throw Error();
  const head=await rpc('eth_getBlockByNumber',['latest',false]);
  if(!/^0x[0-9a-f]{1,16}$/i.test(head?.number)||!/^0x[0-9a-f]{64}$/i.test(head?.hash))throw Error();
  const block=head.number;
  const code=await rpc('eth_getCode',[job.contract,block]);
  const kind=classify(code).kind;
  const bytes=Uint8Array.from((code as string).slice(2).match(/../g)??[],s=>parseInt(s,16));
  const fields:Record<string,string>={kind,code:Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('')};
  if(kind==='runtime'){
    await Promise.all(Object.entries(slots).map(async([label,key])=>{
      const value=decodeSlot(await rpc('eth_getStorageAt',[job.contract,key,block]));
      if(value.status==='unknown')throw Error();
      fields[label]=value.address??'zero';
    }));
    const owner=decodeSlot(await rpc('eth_call',[{to:job.contract,data:'0x8da5cb5b',gas:'0x30d40'},block]).catch(()=>null));
    if(owner.status!=='unknown')fields.owner=owner.address??'zero';
  }
  const after=await rpc('eth_getBlockByNumber',[block,false]);
  if(after?.number!==block||after.hash!==head.hash)throw Error();
  return {block,hash:head.hash,fields};
}
export async function runWatches(env:PaymentEnv){
  const db=env.PAYMENTS;
  if(!db)return;
  await db.prepare("DELETE FROM commercial_watch WHERE id IN (SELECT id FROM commercial_watch WHERE until<=strftime('%Y-%m-%dT%H:%M:%fZ','now') LIMIT 100)").run();
  const jobs=await rows<Job>(db.prepare(`SELECT id,network,contract,baseline,changes,due FROM commercial_watch w
    WHERE due<=unixepoch() AND julianday(until)>julianday('now') AND ${authorized} ORDER BY due,id LIMIT 3`));
  await Promise.allSettled(jobs.map(async job=>{
    const lease=Math.floor(Date.now()/1000)+300;
    const claim=await db.prepare('UPDATE commercial_watch SET due=? WHERE id=? AND due=?').bind(lease,job.id,job.due).run();
    if(!claim.meta?.changes)return;
    try{
      const next=await observe(job);
      const old:State|null=job.baseline?JSON.parse(job.baseline):null;
      if(old&&(BigInt(old.block)>BigInt(next.block)||(old.block===next.block&&old.hash!==next.hash)))throw Error();
      const changes:string[]=[];
      if(old)for(const [key,value] of Object.entries(next.fields)){
        if(old.fields[key]!==undefined&&old.fields[key]!==value)changes.push(key+' · '+old.fields[key]+' → '+value);
      }
      if(changes.length&&old?.block===next.block)throw Error();
      const now=new Date().toISOString();
      const history=changes.length?JSON.stringify(changes.map(x=>now+' '+x)):job.changes;
      await db.prepare('UPDATE commercial_watch SET updated=?,baseline=?,changes=?,status=? WHERE id=? AND due=?')
        .bind(now,JSON.stringify(next),history,changes.length?'changed':next.fields.kind==='runtime'&&!next.fields.owner?'partial':'stable',job.id,lease).run();
    }catch{
      await db.prepare("UPDATE commercial_watch SET status='unknown',updated=? WHERE id=? AND due=?").bind(new Date().toISOString(),job.id,lease).run();
    }
  }));
}
