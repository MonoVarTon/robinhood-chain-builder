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
    CREATE TABLE reports(scan_id,contract,network,report_hash,snapshot_block);
    INSERT INTO reports VALUES('s','test','mainnet','h','50');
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

test('one snapshot per network, contract fanout keeps wallet baselines and callbacks independent',async t=>{
  const {env,db,add,list}=fixture(270);
  const other='0x'+'b'.repeat(40);
  const a='0x'+'a'.repeat(40);
  const first='0x'+'1'.padStart(40,'0');
  const alerts:string[][]=[];
  let block=1,calls=0,changedHeader=false,revoke=false;
  t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    calls++;
    const {method,params}=JSON.parse(String(init.body));
    const testnet=url.includes('testnet');
    if(method==='eth_getBlockByNumber'&&params[0]!=='latest'&&revoke)db.exec("UPDATE invoices SET status='expired' WHERE invoice_id='j'");
    const result=method==='eth_chainId'?(testnet?'0xb626':'0x1237'):method==='eth_getBlockByNumber'?
      {number:'0x'+block,hash:'0x'+(changedHeader&&params[0]!=='latest'?'e':'f').repeat(64)}:
      method==='eth_getCode'?'0x6000':method==='eth_call'?'0x'+String(block).padStart(64,'0'):'0x'+'0'.repeat(64);
    return Response.json({jsonrpc:'2.0',id:1,result});
  });
  const check=async()=>{
    calls=0;alerts.length=0;
    db.exec('UPDATE commercial_watch SET due=0');
    await runWatches(env,async(...args)=>{alerts.push(args);throw Error('delivery unavailable')});
  };
  await add(1);await check();assert.equal(calls,8);assert.equal(alerts.length,0);
  db.prepare("INSERT INTO invoices VALUES('j',?,'pro-single',270,'confirmed','ready','t','h')").run(other);
  db.prepare("INSERT INTO commercial_watch(id,wallet,invoice_id,network,contract,until) SELECT 'b',?,'j',network,contract,until FROM commercial_watch").run(other);
  block++;await check();
  assert.equal(calls,8);assert.equal(alerts.length,1);
  assert.deepEqual(alerts[0],[a,'mainnet',first,(await list())[0].updated]);
  assert.equal((await list())[0].status,'changed');assert.equal((await list('b'))[0].status,'stable');
  await add(2);block++;await check();assert.equal(calls,13);assert.equal(alerts.length,2);
  assert.deepEqual(alerts.map(x=>x[0]).sort(),[a,other]);
  db.prepare("INSERT INTO commercial_watch(id,wallet,invoice_id,network,contract,until) SELECT 'test',wallet,invoice_id,'testnet',contract,until FROM commercial_watch WHERE id='b'").run();
  block++;changedHeader=true;await check();assert.equal(calls,21);assert.equal(alerts.length,0);
  assert.equal((await list())[0].status,'unknown');
  changedHeader=false;revoke=true;block++;await check();
  assert.equal(alerts.length,2);assert.ok(alerts.every(args=>args[0]===a));
  assert.deepEqual(await list('b'),[]);db.close();
});

test('100 watchers share one RPC snapshot per interval and retain independent history',async t=>{
  const {env,db,add}=fixture(470);
  await add(1);
  for(let n=1;n<100;n++){
    const wallet='0x'+n.toString(16).padStart(40,'0');
    db.prepare("INSERT INTO invoices VALUES(?,?,'pro-single',470,'confirmed','ready','s','h')").run('inv'+n,wallet);
    db.prepare("INSERT INTO commercial_watch(id,wallet,invoice_id,network,contract,until) SELECT ?,?,?,network,contract,until FROM commercial_watch LIMIT 1").run('sub'+n,wallet,'inv'+n);
  }
  let calls=0,block=1;
  t.mock.method(globalThis,'fetch',async(_url:string,init:RequestInit)=>{
    calls++;
    const {method}=JSON.parse(String(init.body));
    const result=method==='eth_chainId'?'0x1237':method==='eth_getBlockByNumber'?
      {number:'0x'+block,hash:'0x'+'a'.repeat(64)}:method==='eth_getCode'?'0x6000':
      method==='eth_call'?'0x'+String(block).padStart(64,'0'):'0x'+'0'.repeat(64);
    return Response.json({jsonrpc:'2.0',id:1,result});
  });
  await Promise.all([runWatches(env),runWatches(env)]);
  assert.equal(calls,8);
  assert.equal(db.prepare("SELECT count(*) n FROM commercial_watch WHERE status='stable'").get()?.n,100);
  db.exec("UPDATE commercial_watch SET due=0;UPDATE commercial_watch SET baseline=NULL WHERE id='sub1'");
  const notified:string[]=[];
  block++;calls=0;
  await runWatches(env,async wallet=>{notified.push(wallet)});
  assert.equal(calls,8);assert.equal(notified.length,99);assert.equal(new Set(notified).size,99);
  assert.equal(db.prepare("SELECT status FROM commercial_watch WHERE id='sub1'").get()?.status,'stable');
  db.close();
});
