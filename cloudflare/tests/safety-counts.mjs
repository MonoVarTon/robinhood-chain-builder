import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const {default:worker}=await import(pathToFileURL(resolve(process.argv[2])).href);
const db=new DatabaseSync(':memory:');
db.exec(readFileSync(new URL('../safety/metrics.sql',import.meta.url),'utf8'));
db.exec("INSERT INTO totals VALUES(date('now','-30 days'),'tg','visit',2)");
const env={COUNTS:{prepare:sql=>({bind:(...args)=>()=>db.prepare(sql).run(...args),run:()=>db.prepare(sql).run()}),batch:async jobs=>jobs.map(j=>typeof j==='function'?j():j.run())}};
const origin='https://local.test', valid={source:'x',event:'visit'};
async function send(data=valid,custom={}){
 const body=JSON.stringify(data);
 let pending;
 const res=await worker.fetch(new Request(origin+'/safety/count',{method:'POST',body,headers:{origin,'content-length':String(body.length),'content-type':'application/json',...custom}}),env,{waitUntil:p=>pending=p});
 await pending;
 return res.status;
}
for(const fields of [{...valid,address:'secret'},{...valid,event:'bad'},{...valid,source:'bad'}])assert.equal(await send(fields),400);
for(const h of [{origin:'https://other.test'},{dnt:'1'},{'sec-gpc':'1'}])assert.equal(await send(valid,h),400);
for(let i=0;i<30;i++)assert.equal(await send(),204);
assert.equal(await send(),429);
assert.deepEqual(db.prepare('SELECT n FROM totals').all().map(r=>r.n),[30]);
console.log('Counts, privacy, retention and budget passed');
