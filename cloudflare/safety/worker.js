import {handleScan} from '../src/safety.ts';
import html from './index.html';
import css from './design.txt';
import pro from './pro.txt';
import client from './client.txt';
const counts=new Map();
let windowEnd=0, total=0;
function withinBudget(req){
  const now=Date.now();
  if(now>=windowEnd){counts.clear(); total=0; windowEnd=now+60000}
  const ip=req.headers.get('cf-connecting-ip')||'local';
  const n=counts.get(ip)||0;
  if(n>=30||total>=600)return false;
  counts.set(ip,n+1);total++;return true;
}
export default {async fetch(req,env,ctx) {
  const path=new URL(req.url).pathname;
  const headers={'strict-transport-security':'max-age=86400','cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer',
    'content-security-policy':"default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self' https://rpc.walletconnect.com https://rpc.walletconnect.org https://relay.walletconnect.com https://relay.walletconnect.org wss://relay.walletconnect.com wss://relay.walletconnect.org https://pulse.walletconnect.org https://api.web3modal.com https://keys.walletconnect.com https://rpc.mainnet.chain.robinhood.com; img-src 'self' data:; frame-src https://verify.walletconnect.com https://verify.walletconnect.org; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
    'x-robots-tag':['/safety/','/sample-report/369'].includes(path)?'index, follow':'noindex, nofollow'};
  if(req.method==='POST'&&path==='/safety/count'){
    const deny=()=>new Response(null,{status:400,headers});
    if(!env?.COUNTS||req.headers.get('origin')!==new URL(req.url).origin||req.headers.get('content-type')!=='application/json'||Number(req.headers.get('content-length')||999)>100)return deny();
    const item=await req.json().catch(()=>null);
    if(!item||Object.keys(item).length!==2||!['x','tg','discord','github','pons','reddit','dev','direct'].includes(item.source)
       ||!['visit','start','sample','ok','partial','error','second','baseline','pons','optin','wallet','proof','trial','prepare','invoice','paid','pass','reopen','monitor'].includes(item.event))return deny();
    if(req.headers.get('dnt')==='1'||req.headers.get('sec-gpc')==='1')return deny();
    if(!withinBudget(req))return new Response(null,{status:429,headers});
    ctx.waitUntil(env.COUNTS.batch([
      env.COUNTS.prepare("INSERT INTO totals(day,source,event,n) VALUES(date('now'),?,?,1) ON CONFLICT(day,source,event) DO UPDATE SET n=n+1").bind(item.source,item.event),
      env.COUNTS.prepare("DELETE FROM totals WHERE day<date('now','-29 days')")
    ]));
    return new Response(null,{status:204,headers});
  }
  if(req.method==='POST'&&path==='/safety/check'){
    const r=await handleScan(req);
    return new Response(r.body,{status:r.status,headers:{...headers,'content-type':'application/json'}});
  }
  // Never send visitors to an expired Discord invite.
  const displayHtml=Date.now()<Date.parse('2027-01-16T15:00:00Z')?html:html.replace('https://discord.gg/tFbqsHgPJ','https://t.me/rugbeaverai').replace('Discord ↗<span>Ask in scan-help','Discord ↗<span>Request an invite via Telegram');
  const sampleHtml=displayHtml.replace('<title>369 Scan · Robinhood Chain address check</title>','<title>369 Aether sample report · Robinhood Chain | 369 Scan</title>')
    .replace(/<meta name="description"[^>]*>/,'<meta name="description" content="Explore a historical 369 Aether contract snapshot, proxy slots and liquidity estimates on Robinhood Chain. Compare with a fresh scan.">');
  const pages=new Map([['/safety/',[displayHtml,'text/html']],['/sample-report/369',[sampleHtml,'text/html']],
    ['/safety/app.js',[client+'\n'+pro,'application/javascript']],['/safety/app.css',[css,'text/css']]]);
  const page=pages.get(path);
  if(!page||!['GET','HEAD'].includes(req.method))return new Response(null,{status:404,headers});
  return new Response(req.method==='HEAD'?null:page[0],{headers:{...headers,'content-type':page[1]+'; charset=utf-8'}});
}};
