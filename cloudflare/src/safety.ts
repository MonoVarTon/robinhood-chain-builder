import {depth} from './liquidity.js';
// Stateless onchain reader. Anonymous event totals live in a separate module.
export const networks = {
  mainnet: ['0x1237','https://robinhood.rpc.pinax.network/','https://robinhoodchain.blockscout.com'],
  testnet: ['0xb626','https://robinhood-testnet.drpc.org/','https://explorer.testnet.chain.robinhood.com']
} as const;
const slots = {
  implementation:'0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc',
  admin:'0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103',
  beacon:'0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50'
};
export function decodeSlot(raw: unknown) {
  if (typeof raw !== 'string' || !/^0x0{24}[a-f0-9]{40}$/i.test(raw)) return {status:'unknown'};
  if (/^0x0{64}$/i.test(raw)) return {status:'not_detected'};
  return {status:'confirmed', address:'0x'+raw.slice(-40).toLowerCase()};
}
export function classify(code: unknown) {
  if (typeof code !== 'string' || code.length>500002 || !/^0x(?:[a-f0-9]{2})*$/i.test(code)) throw Error('invalid code');
  if (code.length===2) return {kind:'empty'};
  if (/^0xef0100[0-9a-f]{40}$/i.test(code)) return {kind:'delegation',target:'0x'+code.slice(8).toLowerCase()};
  if (/^0xef01/i.test(code)) return {kind:'unrecognized'};
  return {kind:'runtime'};
}
type Rpc = (method:string, params:unknown[])=>Promise<unknown>;
function header(raw:unknown,tag:string) {
  const h=raw as {number:string;hash:string;timestamp:string};
  if (typeof h?.number!=='string'||h.number.toLowerCase()!==tag||typeof h.hash!=='string'||!/^0x[a-f0-9]{64}$/i.test(h.hash)
    ||typeof h.timestamp!=='string'||!/^0x[0-9a-f]{1,12}$/i.test(h.timestamp)) throw Error('invalid block');
  return {hash:h.hash.toLowerCase(),time:new Date(Number(BigInt(h.timestamp))*1000).toISOString()};
}
async function codeHash(code:string){
  const bytes=Uint8Array.from(code.slice(2).match(/../g)??[],v=>parseInt(v,16));
  return bytes.length?Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join(''):null;
}
const pool='0x8366a39cc670b4001a1121b8f6a443a643e40951';
const positionManager='0x58daec3116aae6d93017baaea7749052e8a04fa7';
const ownToken='0xde4a70d9c0d0623cf8784e671e2c8e756508d211';
export async function inspectControls(address:string,block:string,rpc:Rpc,main:boolean,checks:ReturnType<typeof decodeSlot>[],code:string) {
  // No arbitrary calldata from the caller. Decode one ABI word or report missing evidence.
  async function word(to:string,data:string){
    const v=await rpc('eth_call',[{to,data:'0x'+data,gas:'0x30d40'},block]).catch(()=>null);
    return typeof v==='string'&&/^0x[a-f0-9]{64}$/i.test(v)?v:null;
  }
  const own=main&&address.toLowerCase()===ownToken;
  const [owner,supply,decimals,paused,balance,position]=await Promise.all([
    word(address,'8da5cb5b'),word(address,'18160ddd'),word(address,'313ce567'),word(address,'5c975abb'),
    main?word(address,'70a08231'+pool.slice(2).padStart(64,'0')):null,
    own?word(positionManager,'6352211e'+(4440523).toString(16).padStart(64,'0')):null
  ]);
  const zeros='0'.repeat(64);
  const [pending,minter,pauser]=await Promise.all(['e30c3978','d5391393','e63ab1e9'].map(s=>word(address,s)));
  async function role(name:string,key:string|null){
    const unknown={name,count:null,first:null};
    if(!key)return unknown;
    const id=key.slice(2);
    const size=await word(address,'ca15c873'+id);
    if(!size)return unknown;
    const count=BigInt(size).toString();
    if(count==='0')return {name,count,first:null};
    const member=await word(address,'9010d07c'+id+zeros);
    const first=decodeSlot(member).address;
    if(!member||!first)return {name,count,first:null};
    const confirmed=await word(address,'91d14854'+id+member.slice(2));
    return {name,count,first:confirmed&&BigInt(confirmed)===1n?first:null};
  }
  const roles=await Promise.all([role('Default admin','0x'+zeros),role('Minter',minter),role('Pauser',pauser)]);
  const seen=new Set([address.toLowerCase()]);
  const path:{via:string,address:string|null,kind:string,digest?:string|null}[]=[];
  let next=checks[0]?.address;
  let beacon=checks[2]?.address;
  for(let hop=0;hop<2;hop++){
    let via='implementation';
    if(!next&&beacon){
      via='beacon '+beacon;
      next=decodeSlot(await word(beacon,'5c60da1b')).address;
      if(!next){path.push({via,address:null,kind:'unknown'});break}
    }
    if(!next)break;
    if(seen.has(next)){path.push({via,address:next,kind:'cycle'});break}
    seen.add(next);
    try{
      const runtime=await rpc('eth_getCode',[next,block]) as string;
      const kind=classify(runtime).kind;
      path.push({via,address:next,kind,digest:await codeHash(runtime)});
      if(kind!=='runtime'||hop===1)break;
      const target=next;
      const values=await Promise.all([slots.implementation,slots.beacon].map(async key=>
        decodeSlot(await rpc('eth_getStorageAt',[target,key,block]).catch(()=>null))));
      next=values[0].address;beacon=values[1].address;
      if(!next&&!beacon&&values.some(v=>v.status==='unknown'))path.push({via:'nested slots',address:null,kind:'unknown'});
    }catch{path.push({via,address:next??null,kind:'unknown'});break}
  }
  const observations=Object.entries({mint:'40c10f19',pause:'8456cb59',unpause:'3f4ba83a',blacklist:'f9f92be4',transferOwnership:'f2fde38b'})
    .filter(([,hex])=>code.toLowerCase().includes('63'+hex)).map(([name])=>name);
  return {roles,pending:decodeSlot(pending),owner:decodeSlot(owner),supply:supply?BigInt(supply).toString():null,
    decimals:decimals&&BigInt(decimals)<=255n?Number(BigInt(decimals)):null,
    paused:paused&&BigInt(paused)<=1n?Boolean(BigInt(paused)):null,path,observations,
    market:main&&supply&&BigInt(supply)>0n?await depth(address,block,rpc,BigInt(supply).toString(),decodeSlot(position).address):null,
    pool:main&&(own||supply&&BigInt(supply)>0n)?{address:pool,balance:balance?BigInt(balance).toString():null,position:decodeSlot(position)}:null};
}
export async function snapshot(address:string, network:keyof typeof networks, rpc:Rpc) {
  const [chain,,explorer]=networks[network];
  if (String(await rpc('eth_chainId',[])).toLowerCase()!==chain) throw Error('network mismatch');
  const tag=await rpc('eth_blockNumber',[]);
  if(typeof tag!=='string'||!/^0x(?:0|[1-9a-f][a-f0-9]{0,15})$/i.test(tag)) throw Error('invalid block number');
  const block=tag.toLowerCase();
  const readBlock=async()=>header(await rpc('eth_getBlockByNumber',[block,false]),block);
  const before=await readBlock();
  const code=await rpc('eth_getCode',[address,block]) as string;
  const type=classify(code);
  const digest=await codeHash(code);
  const checks=type.kind==='runtime'?await Promise.all(Object.entries(slots).map(async ([name,key])=>({
    name,key,...decodeSlot(await rpc('eth_getStorageAt',[address,key,block]).catch(()=>null))
  }))):[];
  const controls=type.kind==='runtime'?await inspectControls(address,block,rpc,network==='mainnet',checks,code):null;
  const after=await readBlock();
  if(before.hash!==after.hash||before.time!==after.time)throw Error('snapshot changed');
  return {...type,...before,address,network,explorer,chainId:Number(BigInt(chain)),block:String(BigInt(block)),digest,checks,controls,rules:4};
}
// Only a matching record for this chain, address and pinned runtime can yield a match.
export async function sourceStatus(chain:number,address:string,digest:string){
  try{
    const url='https://sourcify.dev/server/v2/contract/'+chain+'/'+address+'?fields=runtimeBytecode.onchainBytecode';
    const res=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(2600)});
    if((res.status!==200&&res.status!==404)||!res.body)return 'unavailable';
    const reader=res.body.getReader();
    let raw='';
    const decoder=new TextDecoder();
    for(;;){
      const part=await reader.read();
      if(part.done)break;
      raw+=decoder.decode(part.value,{stream:true});
      if(raw.length>180000){void reader.cancel();return 'unavailable'}
    }
    const info=JSON.parse(raw+decoder.decode());
    if(String(info.chainId)!==String(chain)||info.address?.toLowerCase()!==address.toLowerCase())return 'unavailable';
    if(res.status===404)return info.match===null?'no-record':'unavailable';
    if(!['exact_match','match'].includes(info.runtimeMatch))return 'unavailable';
    const bytes=info.runtimeBytecode?.onchainBytecode;
    if(typeof bytes!=='string'||!/^0x(?:[a-f0-9]{2})+$/i.test(bytes))return 'unavailable';
    return await codeHash(bytes)===digest?info.runtimeMatch:'different';
  }catch{return 'unavailable'}
}
const recent=new Map<string,number[]>();
export async function handleScan(req:Request) {
  const fail=(error:string,status:number)=>Response.json({error},{status});
  if(!/^application\/json(?:;|$)/i.test(req.headers.get('content-type')??''))return fail('Expected JSON.',415);
  if(req.headers.get('sec-fetch-site')==='cross-site')return fail('Open the scanner directly.',403);
  const id=req.headers.get('cf-connecting-ip')||'local';
  const now=Date.now(),times=(recent.get(id)??[]).filter(t=>t>now-60000);
  if(times.length>=10)return fail('Please wait one minute before retrying.',429);
  if(recent.size>=5000)recent.delete(recent.keys().next().value!);
  recent.set(id,[...times,now]);
  const reader=req.body?.getReader();
  if(!reader)return fail('Enter an address.',400);
  let raw='';
  const decoder=new TextDecoder();
  for(;;){
    const {done,value}=await reader.read();
    if(done)break;
    raw+=decoder.decode(value);
    if(raw.length>1024){void reader.cancel();return fail('Request too large.',413);}
  }
  let input;
  try{input=JSON.parse(raw)}catch{return fail('Invalid request.',400)}
  const address=typeof input?.address==='string'?input.address.trim():'';
  const network=input?.network;
  if(!/^0x[0-9a-fA-F]{40}$/.test(address))return fail('Enter 0x followed by 40 hexadecimal characters.',400);
  if(network!=='mainnet'&&network!=='testnet')return fail('Choose mainnet or testnet.',400);
  const net:keyof typeof networks=network;
  const timeout=AbortSignal.timeout(18000);
  const rpc:Rpc=async(method,params)=>{
    const res=await fetch(networks[net][1],{method:'POST',redirect:'manual',signal:AbortSignal.any([timeout,AbortSignal.timeout(5500)]),
      headers:{'content-type':'application/json','accept':'application/json'},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
    if(!res.ok)throw Error('provider unavailable');
    const data=await res.json() as {result:unknown;error?:unknown;id:number;jsonrpc:string};
    if(data.error||data.id!==1||data.jsonrpc!=='2.0')throw Error('invalid response');
    return data.result;
  };
  try{
    const report=await snapshot(address,net,rpc);
    if(input.source!==true||!report.controls||!report.digest)return Response.json(report);
    const entries=[{address,digest:report.digest},...report.controls.path.filter(h=>h.kind==='runtime'&&h.digest&&h.address)];
    const sources=await Promise.all(entries.map(async h=>({address:h.address,status:await sourceStatus(report.chainId,h.address!,h.digest!)})));
    return Response.json({...report,sources});
  }
  catch{return fail('Snapshot unavailable. The network, block or code could not be verified. Check the network and retry.',502)}
}
