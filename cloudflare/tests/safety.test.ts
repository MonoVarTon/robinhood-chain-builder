import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inspectControls,snapshot, classify, decodeSlot,handleScan} from '../src/safety.js';
const addr='0x'+'ab'.repeat(20);
const zero='0x'+'0'.repeat(64);
const marker='0xef0100'+addr.slice(2);
test('only a complete delegation designator exposes a target',()=>{
  assert.deepEqual(classify(marker),{kind:'delegation',target:addr});
  for(const code of [marker+'00',marker.slice(0,-2)])assert.equal(classify(code).kind,'unrecognized');
  for(const bad of ['0x1',null,'0xgg'])assert.throws(()=>classify(bad));
});
test('a malformed storage response never reads as zero or as an address',()=>{
  for(const value of [undefined,'0x0','0x','0x'+'a'.repeat(64),null,42])assert.equal(decodeSlot(value).status,'unknown');
  assert.equal(decodeSlot(zero).status,'not_detected');
});
for(const network of ['mainnet','testnet'] as const)for(const kind of ['empty','delegation','runtime','proxy','partial','reorg','wrong']){
  test(network+' '+kind, async()=>{
    let reads=0,blocks=0;
    const result=snapshot(addr,network,async(method,params)=>{
      if(method==='eth_chainId')return kind==='wrong'?'0x1':network==='mainnet'?'0x1237':'0xb626';
      if(method==='eth_blockNumber')return '0x56';
      if(method==='eth_getBlockByNumber'){
        assert.deepEqual(params,['0x56',false]);blocks++;
        return {number:'0x56',hash:'0x'+(kind==='reorg'&&blocks===2?'d':'a').repeat(64),timestamp:'0x123'};
      }
      assert.equal(params.at(-1),'0x56');
      if(method==='eth_getCode')return kind==='empty'?'0x':kind==='delegation'?marker:'0x6000';
      if(method==='eth_call')return null;
      assert.equal(method,'eth_getStorageAt');reads++;
      if(kind==='partial'&&reads===2)throw Error('timeout');
      return kind==='proxy'&&reads===1?'0x'+'0'.repeat(24)+addr.slice(2):zero;
    });
    if(['reorg','wrong'].includes(kind)){await assert.rejects(result,/snapshot changed|network mismatch/);return}
    const r=await result;
    assert.equal(blocks,2);
    assert.equal(r.kind,['empty','delegation'].includes(kind)?kind:'runtime');
    assert.equal(reads,r.kind==='runtime'?3:0);
    if(kind==='proxy')assert.equal(r.checks[0].address,addr);
    if(kind==='partial')assert.deepEqual(r.checks.map(x=>x.status),['not_detected','unknown','not_detected']);
    if(kind==='runtime')assert.ok(r.checks.every(x=>x.status==='not_detected'));
  });
}
test('reject invalid inputs and de-identify provider errors',async t=>{
  t.mock.method(globalThis,'fetch',async()=>{throw Error('sensitive')});
  const post=(body:string)=>handleScan(new Request('https://example.test/safety/check',{method:'POST',body,headers:{'content-type':'application/json'}}));
  assert.equal((await post('{}')).status,400);
  assert.equal((await post('x'.repeat(1100))).status,413);
  assert.equal((await post(JSON.stringify({address:addr,network:'invalid'}))).status,400);
  const r=await post(JSON.stringify({address:addr,network:'mainnet'}));
  assert.equal(r.status,502);assert.doesNotMatch(await r.text(),/sensitive/);
});

test('beacon resolves to code, stops at a cycle, reads token calls at one block',async()=>{
  const b='0x'+'bc'.repeat(20),impl='0x'+'cd'.repeat(20);
  const r=await inspectControls(addr,'0x42',async (m,p)=>{
    assert.equal(p.at(-1),'0x42');
    if(m==='eth_getCode')return '0x6000';
    if(m==='eth_getStorageAt')return '0x'+'0'.repeat(24)+addr.slice(2);
    const f=p[0] as {data:string};
    if(f.data==='0x5c60da1b')return '0x'+'0'.repeat(24)+impl.slice(2);
    if(f.data==='0x5c975abb')return '0x'+'0'.repeat(63)+'2';
    return zero;
  },true,[decodeSlot(zero),decodeSlot(zero),{status:'confirmed',address:b}],'0x6340c10f19');
  assert.equal(r.path[0].address,impl);assert.equal(r.path[1].kind,'cycle');
  assert.equal(r.paused,null);assert.equal(r.supply,'0');assert.equal(r.pool,null);
  assert.deepEqual(r.observations,['mint']);
});
test('unavailable token calls cannot prove zero balance or no owner',async()=>{
 const r=await inspectControls('0xde4a70d9c0d0623cf8784e671e2c8e756508d211','0x2',async()=>{throw Error()},true,[],'0x60');
 assert.equal(r.owner.status,'unknown');assert.equal(r.pool?.balance,null);assert.equal(r.supply,null);
 assert.equal(r.pool?.position.status,'unknown');
});
