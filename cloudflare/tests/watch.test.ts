import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {runWatches,watchApi} from '../src/watch.js';
import type {PaymentEnv} from '../src/payment-api.js';

function fixture(price=499){
  const db=new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE holder_proofs(wallet_address,expires_at,proof_hash);
    CREATE TABLE invoices(invoice_id,benefit_wallet,product,quoted_usd_cents INTEGER,status,fulfillment_status,scan_id,report_hash);
    CREATE TABLE commercial_scans(scan_id,wallet,grant_ref,created_at);
    CREATE TABLE commercial_terms(invoice_id,started_at);
    CREATE TABLE reports(scan_id,contract,network,report_hash);
    INSERT INTO reports VALUES('s','test','mainnet','h');
  `);
  const schema=readFileSync(new URL('../migrations/0006_watch.sql',import.meta.url),'utf8');
  db.exec(schema);db.exec(schema);
  for(const key of ['a','b'])db.prepare('INSERT INTO holder_proofs VALUES(?,?,?)').run('0x'+key.repeat(40),new Date(Date.now()+60000).toISOString(),createHash('sha256').update('account:https://example.test:'+key.repeat(64)).digest('hex'));
  const wallet='0x'+'a'.repeat(40);
  db.prepare("INSERT INTO invoices VALUES('i',?,'pro-single',?,'confirmed','ready','s','h')").run(wallet,price);
  db.prepare("INSERT INTO commercial_scans VALUES('s',?,NULL,'2026')").run(wallet);
  db.prepare("INSERT INTO commercial_terms VALUES('i',?)").run(new Date().toISOString());
  const env:PaymentEnv={PAYMENTS:{prepare(sql:string){
    const stmt=db.prepare(sql);let args:any[]=[];
    return {bind(...values:unknown[]){args=values;return this},
      async first<T>(){return (stmt.get(...args) as T)??null},
      async all(){return {results:stmt.all(...args)}},
      async run(){return {success:true,meta:{changes:Number(stmt.run(...args).changes)}}}};
  }}};
  const api=(method:string,key='a',body?:unknown)=>watchApi(new Request('https://example.test/api/commerce/watch',{method,headers:{authorization:'Bearer '+key.repeat(64),'content-type':'application/json'},body:JSON.stringify(body)}),env);
  const add=(i:number,key='a')=>api('POST',key,{scanId:'s',contract:'0x'+i.toString(16).padStart(40,'0'),network:'mainnet'});
  const list=async(key='a')=>((await (await api('GET',key)).json()) as {watches:any[]}).watches;
  return {env,db,api,add,list};
}

for(const [price,slots] of [[499,1],[299,1],[249,5],[199,10],[470,1],[340,1],[270,5],[220,10]])test('monitor limit '+price,async()=>{
  const {api,add,list,db}=fixture(price);
  assert.equal((await api('GET','x')).status,401);
  assert.equal((await add(1,'b')).status,403);
  for(let i=1;i<=slots;i++)assert.equal((await add(i)).status,200);
  assert.equal((await add(slots+1)).status,409);
  assert.deepEqual(await list('b'),[]);
  const {id}= (await list())[0];
  await api('DELETE','b',{id});assert.equal((await list()).length,slots);
  await api('DELETE','a',{id});assert.equal((await list()).length,slots-1);
  db.exec("UPDATE invoices SET status='expired'");
  assert.equal((await add(1)).status,403);assert.deepEqual(await list(),[]);
  db.close();
});

test('watch updates from matching blocks, preserves changes on RPC failure and stops at expiry',async t=>{
  const {env,db,list,add}=fixture();
  let block=1,down=false,calls=0;
  t.mock.method(globalThis,'fetch',async(_url:unknown,init:RequestInit)=>{
    calls++;
    if(down)throw Error();
    const {method}=JSON.parse(String(init.body));
    const result=method==='eth_chainId'?'0x1237':method==='eth_getBlockByNumber'?{number:'0x'+block,hash:'0x'+'f'.repeat(64)}:method==='eth_getCode'?'0x6000':method==='eth_call'?'0x'+String(block).padStart(64,'0'):'0x'+'0'.repeat(64);
    return Response.json({jsonrpc:'2.0',id:1,result});
  });
  await add(1);await runWatches(env);
  assert.equal((await list())[0].status,'stable');
  block++;db.exec('UPDATE commercial_watch SET due=0');await runWatches(env);
  const row=(await list())[0];assert.equal(row.status,'changed');assert.match(row.changes[0],/owner/);
  down=true;db.exec('UPDATE commercial_watch SET due=0');await runWatches(env);
  const last=(await list())[0];assert.equal(last.status,'unknown');assert.deepEqual(last.changes,row.changes);
  const before=calls;db.exec("UPDATE commercial_watch SET until='2020-01-01',due=0");await runWatches(env);
  assert.equal(calls,before);assert.deepEqual(await list(),[]);db.close();
});
