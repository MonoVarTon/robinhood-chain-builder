import {keccak256} from 'viem';

const state='0xf3334192d15450cdd385c8b70e03f9a6bd9e673b';
const quoter='0x8dc178efb8111bb0973dd9d722ebeff267c98f94';
const positions='0x58daec3116aae6d93017baaea7749052e8a04fa7';
const hook='b496109611aafb4f4b3792fff19f7bc80e5d65cc';
const launch='0x94558a7c87432eb940e106f3b163beba9909ec35f184fa31673c05daf4341fc7';
const locker='0xa147624fd91da5586ed01506ddf598888e7a4631';
const word=(n:bigint)=>n.toString(16).padStart(64,'0');
const uint=(s:string)=>BigInt('0x'+s);
const q96=1n<<96n;
const max128=1n<<128n;
type Rpc=(method:string,params:unknown[])=>Promise<unknown>;

export function poolKey(token:string){
  return word(0n)+token.slice(2).toLowerCase().padStart(64,'0')+word(0n)+word(200n)+hook.padStart(64,'0');
}
export function principal(price:bigint,liquidity:bigint){
  // Only for launch 4440523, with upper tick 202000, while inside the range.
  const upper=1927678248329847372080333878109930n;
  if(price<=0n||price>=upper||liquidity<0n||liquidity>=max128)return null;
  return (liquidity*q96*(upper-price)/(upper*price)).toString();
}
export async function depth(token:string,block:string,rpc:Rpc,supply:string|null,owner?:string){
  const key=poolKey(token),id=keccak256(('0x'+key) as `0x${string}`),pool=id.slice(2);
  async function read(to:string,data:string,n:number){
    try{
      const r=await rpc('eth_call',[{to,data:'0x'+data,gas:'0x16e360'},block]);
      if(typeof r==='string'&&r.length===2+n*64&&/^0x[0-9a-f]+$/i.test(r))return r.slice(2).toLowerCase().match(/.{64}/g);
    }catch{}
    return null;
  }
  const slot=await read(state,'c815641c'+pool,4);
  const price=slot?uint(slot[0]):null;
  if(price===0n)return {id,status:'uninitialized' as const};
  if(!slot||!price||price<4295128739n||price>=1461446703485210103287273052203988822378723970342n)return {id,status:'unknown' as const};
  const tick=BigInt.asIntN(256,uint(slot[1]));
  if(tick< -887272n||tick>887272n)return {id,status:'unknown' as const};
  const nft=word(4440523n);
  const total=BigInt(supply??0);
  const sizes=[100000n,10000n,1000n];
  const [active,info,units,quotes]=await Promise.all([
    read(state,'fa6793d5'+pool,1),
    id===launch?read(positions,'7ba03aad'+nft,6):null,
    id===launch?read(positions,'1efeed33'+nft,1):null,
    Promise.all(sizes.map(async divisor=>{
      const input=total/divisor;
      const base={divisor:Number(divisor),input:input.toString()};
      if(input===0n||input>=max128)return {...base,out:null};
      // ABI head: tuple offset, five key words, token1 -> native, amount, hook data offset.
      const r=await read(quoter,'aa9d21cb'+word(32n)+key+word(0n)+word(input)+word(256n)+word(0n),2);
      if(!r||uint(r[0])===0n||uint(r[0])>=max128||uint(r[1])===0n)return {...base,out:null};
      return {...base,out:uint(r[0]).toString()};
    }))
  ]);
  const live=active&&uint(active[0])<max128?uint(active[0]):null;
  const verified=info&&info.slice(0,5).join('')===key&&info[5].slice(0,62)===pool.slice(0,50)+'031510f27660';
  const L=verified&&units&&uint(units[0])<max128?uint(units[0]):null;
  const inRange=tick>=-887200n&&tick<202000n;
  return {status:'found' as const,id,tick:Number(tick),active:live?.toString()??null,quotes,
    position:verified?{liquidity:L?.toString()??null,inRange,locker:owner?owner===locker:null,
      eth:inRange&&L!==null&&live!==null&&L<=live?principal(price,L):null}:null};
}
