// Exercise the same exported class shipped to Workers, without network access.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const {WatchClock}=await import(pathToFileURL(resolve(process.argv[2])).href);
const db=new DatabaseSync(':memory:');
db.exec(readFileSync('migrations/0006_watch.sql','utf8'));
db.exec("CREATE TABLE invoices(invoice_id,benefit_wallet,status,fulfillment_status);INSERT INTO invoices VALUES ('i','w','confirmed','ready')");
let fail=false,alarm=null,completed=false;
const storage={get:async()=>completed,put:async(_,v)=>{completed=v},setAlarm:async n=>{alarm=n},getAlarm:async()=>alarm};
const env={PAYMENTS:{prepare(sql){
 if(fail)throw Error('transient outage');
 const stmt=db.prepare(sql);let a=[];
 return {bind(...args){a=args;return this},run:async()=>({meta:stmt.run(...a)}),first:async()=>stmt.get(...a),all:async()=>({results:stmt.all(...a)})};
}}};
const clock=new WatchClock({storage},env);
async function fire(){alarm=null;await clock.alarm()}
globalThis.fetch=async()=>{throw Error('offline')};
await clock.fetch();assert.ok(alarm);await fire();assert.equal(alarm,null);
for(let i=0;i<10;i++)db.prepare("INSERT INTO commercial_watch(id,wallet,invoice_id,network,contract,until) VALUES (?,'w','i','mainnet',?,'2099-01-01')").run('job'+i,'0x'+String(i).padStart(40,'0'));
await clock.fetch();fail=true;await assert.rejects(fire,/transient/);fail=false;
for(const n of [3,6,9,10]){
 await fire();
 assert.equal(db.prepare("SELECT count(*) n FROM commercial_watch WHERE status='unknown'").get().n,n);
 assert.ok(alarm>Date.now());
}
db.exec("UPDATE invoices SET status='reorged'");await fire();assert.equal(alarm,null);
db.exec("UPDATE commercial_watch SET until='2000-01-01'");await fire();
assert.equal(db.prepare('SELECT count(*) n FROM commercial_watch').get().n,0);
console.log('Clock passed: idle, retry, 10 jobs, offline provider, revocation and expiry');
