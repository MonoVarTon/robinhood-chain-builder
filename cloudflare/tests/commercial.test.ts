import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
const env={ASSETS:{fetch:async()=>new Response('asset')}};
const req=(p:string,body:object,origin='https://example.test')=>new Request('https://example.test'+p,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)});
test('sales switch pauses invoicing but keeps the verification route',async()=>{
 assert.equal((await worker.fetch(req('/api/invoices',{}),env)).status,503);
 assert.equal((await worker.fetch(req('/api/payments/verify',{}),env)).status,503);
 assert.equal((await worker.fetch(req('/api/commerce/unlock',{}),env)).status,401);
 assert.equal((await worker.fetch(req('/api/holder/challenge',{},'https://foreign.test'),env)).status,403);
});
test('cannot generate a new private snapshot without a signed wallet',async()=>{
 const body={contractAddress:'0x'+'ab'.repeat(20),network:'mainnet',readOnlyAcknowledged:true,block:'50',hash:'0x'+'b'.repeat(64)};
 assert.equal((await worker.fetch(req('/api/scan',body),env)).status,401);
 assert.equal((await worker.fetch(req('/api/scan',{...body,hash:'bad'}),env)).status,400);
});
