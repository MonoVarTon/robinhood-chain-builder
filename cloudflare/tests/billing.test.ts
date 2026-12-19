import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {DatabaseSync, type SQLInputValue} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {commerce,monitorGrants,registerScan} from '../src/commerce.js';
import {tierOf} from '../src/holder-entitlement.js';
import {createInvoice,type PaymentEnv} from '../src/payment-api.js';

const sha=(s:string)=>createHash('sha256').update(s).digest('hex');
const auth='a'.repeat(64);
const who='0x'+'1'.repeat(40);
const scan='scan_'+crypto.randomUUID();
const next='scan_'+crypto.randomUUID();
const sql=(name:string)=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec(sql('payment-schema.sql'));
 for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())db.exec(sql('migrations/'+f));
 const env:PaymentEnv={PAYMENTS:{prepare(query){
   const stmt=db.prepare(query);
   let args:SQLInputValue[]=[];
   return {
     bind(...values){args=values as SQLInputValue[];return this},
     async first<T>(){return (stmt.get(...args)??null) as T|null},
     async run(){return {success:true,meta:{changes:Number(stmt.run(...args).changes)}}},
     async all(){return {results:stmt.all(...args)}}
   }
 }}};
 const req=(path:string,data?:unknown,key=auth)=>new Request('https://scan.369aether.net/api/commerce/'+path,{method:data?'POST':'GET',headers:{'authorization':'Bearer '+key,'idempotency-key':crypto.randomUUID()},body:JSON.stringify(data)});
 db.prepare("INSERT INTO holder_proofs VALUES (?,?,'2099-01-01','2026-12-18')").run(sha("account:https://scan.369aether.net:"+auth),who);
 db.prepare("INSERT INTO holder_proofs VALUES (?,?,'2099-01-01','2026-12-18')").run(sha('account:https://scan.369aether.net:'+'b'.repeat(64)),'0x'+'2'.repeat(40));
 const add=async(id:string)=>{
   db.prepare("INSERT INTO reports VALUES (?,?,'mainnet','contract','1','{}','text','2026-12-18')").run(id,sha('{}\ntext'));
   await registerScan(env,req('account'),id);
 };
 return {db,env,req,add};
}
test('signed claims are atomic, private and retained, no free monitor',async t=>{
 const {db,env,req,add}=fixture();t.after(()=>db.close());
 await add(scan);await add(next);
 assert.equal((await commerce(new Request('https://other.invalid/api/commerce/account',{headers:{authorization:'Bearer '+auth}}),env)).status,401);
 const unlock=(scanId:string,key=auth)=>commerce(req('unlock',{scanId},key),env);
 assert.equal((await unlock(scan,'b'.repeat(64))).status,404);
 assert.equal((await unlock(scan)).status,409);
 assert.equal((await commerce(req('unlock',{scanId:scan,use:'month'}),env)).status,409);
 const pair=await Promise.all([scan,next].map(scanId=>commerce(req('unlock',{scanId,use:'trial'}),env)));
 assert.deepEqual(pair.map(r=>r.status).sort(),[200,409]);
 const account=await (await commerce(req('account'),env)).json() as any;
 assert.equal(account.trialAvailable,false);
 assert.equal((await unlock(account.trialScanId)).status,200);
 assert.deepEqual(await monitorGrants(env,req('account')),[]);
 db.exec("UPDATE reports SET markdown_report='tampered'");
 assert.equal((await unlock(scan)).status,500);
});
test('30 day pass, recovery, capacity and revocation',async t=>{
 const {db,env,req,add}=fixture();t.after(()=>db.close());
 await add(scan);await add(next);
 const issue=()=>createInvoice(req('issue',{scanId:scan,expectedCents:1970,asset:'USDG',plan:'month'}),env);
 const r=await issue();assert.equal(r.status,201);
 const {invoiceId,accessToken}=await r.json() as any;
 assert.equal((await issue()).status,409);
 assert.equal((await commerce(req('recover',{invoiceId},'b'.repeat(64)),env)).status,404);
 const replacement=await (await commerce(req('recover',{invoiceId}),env)).json() as any;
 assert.notEqual(accessToken,replacement.accessToken);
 assert.equal(db.prepare('SELECT access_token_hash FROM invoices').get()?.access_token_hash,sha(replacement.accessToken));
 db.exec("UPDATE invoices SET status='confirmed',fulfillment_status='ready'");
 const unlock=()=>commerce(req('unlock',{scanId:next}),env);
 assert.equal((await unlock()).status,409);
 assert.equal((await commerce(req('unlock',{scanId:next,use:'trial'}),env)).status,409);
 assert.equal((await commerce(req('unlock',{scanId:next,use:'month'}),env)).status,200);
 assert.equal((await unlock()).status,200);
 const account=await (await commerce(req('account'),env)).json() as any;
 assert.equal(account.subscriptionRemaining,98);
 assert.equal(account.trialAvailable,true);
 assert.equal(account.reports.length,2);
 assert.ok(account.reports.every((r:{snapshotBlock:string})=>r.snapshotBlock==='1'));
 assert.equal((await monitorGrants(env,req('account'))).length,2);
 db.exec("UPDATE invoices SET status='reorged'");
 assert.equal((await unlock()).status,402);
 assert.deepEqual(await monitorGrants(env,req('account')),[]);
});
test('all price breakpoints use integer quantities',()=>{
 for(const [balance,price] of [[759999,470],[760000,340],[2500000,270],[7600000,220]]){
   assert.equal(tierOf(BigInt(balance)*10n**18n).discountedReportUsdCents,price);
 }
});

test('cap is 100 including first, no implicit fallback, timestamps frozen on reconfirmation',async t=>{
 const {db,env,req,add}=fixture();t.after(()=>db.close());
 const ids=Array.from({length:101},()=> 'scan_'+crypto.randomUUID());
 for(const id of ids)await add(id);
 const issue=()=>createInvoice(req('issue',{scanId:ids[0],expectedCents:1970,asset:'USDG',plan:'month'}),env);
 const issued=await Promise.all([issue(),issue()]);
 assert.equal(issued.filter(x=>x.status===201).length,1);
 assert.equal(db.prepare('SELECT count(*) AS n FROM invoices').get()?.n,1);
 db.exec("UPDATE invoices SET status='confirmed',fulfillment_status='ready'");
 const started=()=>db.prepare('SELECT started_at FROM commercial_terms').get()?.started_at;
 const original=started();
 db.exec("UPDATE invoices SET status='confirmed',updated_at='2099-01-01'");
 assert.equal(started(),original);
 const unlock=(scanId:string,use?:string)=>commerce(req('unlock',{scanId,use}),env);
 assert.equal((await unlock(ids[0])).status,200);
 for(const id of ids.slice(1,99))assert.equal((await unlock(id,'month')).status,200);
 const last=await Promise.all(ids.slice(99).map(id=>unlock(id,'month')));
 assert.deepEqual(last.map(x=>x.status).sort(),[200,409]);
 const denied=ids[99+last.findIndex(x=>x.status===409)];
 assert.equal((await unlock(denied,'month')).status,409);
 const status=await (await commerce(req('account'),env)).json() as any;
 assert.equal(status.subscriptionRemaining,0);
 assert.equal(status.trialAvailable,true);
 db.exec("UPDATE commercial_terms SET started_at='2000-01-01'");
 const expired=await (await commerce(req('account'),env)).json() as any;
 assert.equal(expired.subscriptionUntil,null);
 assert.deepEqual(await monitorGrants(env,req('account')),[]);
 assert.equal((await unlock(ids[1])).status,200);
 assert.equal((await unlock(denied,'month')).status,409);
 assert.equal((await unlock(denied,'trial')).status,200);
 db.exec("UPDATE invoices SET status='reorged'");
 assert.equal((await unlock(ids[0])).status,402);
 assert.equal((await unlock(ids[1])).status,402);
 assert.equal((await unlock(denied)).status,200);
});
test('account pages retain older invoices and scans even with identical timestamps',async t=>{
 const {db,env,req,add}=fixture();t.after(()=>db.close());
 const page=async(n:number)=>await (await commerce(req('account?page='+n),env)).json() as any;
 for(let n=0;n<=100;n++){
   const id='scan_'+crypto.randomUUID();
   await add(id);
   const bill=await createInvoice(req('issue',{scanId:id,expectedCents:1970,asset:'USDG',plan:'month'}),env);
   assert.equal(bill.status,201);
   db.exec("UPDATE invoices SET status='expired', created_at='2026-01-01' WHERE status='created'");
   if(n===99)assert.equal((await page(0)).hasMore,false);
 }
 const a=await page(0),b=await page(1);
 assert.equal(a.invoices[0].supportStatus,null);
 assert.equal((await commerce(req('support',{invoiceId:a.invoices[0].invoiceId}),env)).status,200);
 assert.equal((await page(0)).invoices[0].supportStatus,'open');
 assert.equal((await page(0)).invoices[1].supportStatus,null);
 assert.equal(a.page,0);assert.equal(a.hasMore,true);
 assert.equal(b.page,1);assert.equal(b.hasMore,false);
 for(const table of ['reports','invoices']){
   assert.equal(a[table].length,100);assert.equal(b[table].length,1);
   assert.equal(new Set([...a[table],...b[table]].map(r=>r.scanId)).size,101);
 }
 assert.equal((await commerce(req('account?page=-1'),env)).status,400);
 assert.equal((await commerce(req('account?page=1.5'),env)).status,400);
});
