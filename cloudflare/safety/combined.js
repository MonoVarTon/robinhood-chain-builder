import api from '../src/index.ts';
import reader from './worker.js';
import {runWatches} from '../src/watch.ts';
import privacy from './privacy.html';
// One account-local coordinator. It has no public route and stores no wallet data.
export class WatchClock {
  constructor(ctx,env){this.ctx=ctx;this.env=env}
  async fetch(){
    const storage=this.ctx.storage;
    if(await storage.getAlarm()===null)await storage.setAlarm(Date.now()+2000);
    return Response.json({completed:!!(await storage.get('completed'))});
  }
  async alarm(){
    const storage=this.ctx.storage;
    await runWatches(this.env);
    const next=await this.env.PAYMENTS.prepare("SELECT MIN(w.due) at_time FROM commercial_watch w JOIN invoices i ON i.invoice_id=w.invoice_id AND i.benefit_wallet=w.wallet WHERE julianday(w.until)>julianday('now') AND i.status='confirmed' AND i.fulfillment_status IN ('ready','delivered')").first();
    await storage.put('completed',true);
    if(next?.at_time!=null){
      const when=Math.min(Date.now()+300000,Math.max(Date.now()+15000,Number(next.at_time)*1000));
      const current=await storage.getAlarm();
      if(current===null||current>when)await storage.setAlarm(when);
    }
  }
}
const wake=env=>env.WATCH_CLOCK.get(env.WATCH_CLOCK.idFromName('monitor')).fetch('https://clock.internal/start');
export default {
  async fetch(req,env,ctx){
    const res=await route(req,env,ctx);
    if(new URL(req.url).hostname!=='scan.369aether.net')return res;
    const secured=new Response(res.body,res);
    secured.headers.set('Strict-Transport-Security','max-age=86400');
    return secured;
  }
};
async function route(req,env,ctx){
    const url=new URL(req.url), p=url.pathname;
    if(env.COMMERCIAL_SANDBOX==='true'){
      if(p==='/api/test-clock'&&req.method==='POST')return wake(env);
      if(p==='/api/payments/verify')return Response.json({error:'No sandbox transfers.'},{status:403});
      if(p==='/api/status')return api.fetch(req,{...env,SALES_ENABLED:'false'});
      if(p==='/api/invoices'&&req.headers.get('x-test-invoice')!=='isolated-no-payment')return new Response(null,{status:403});
      if(p==='/api/invoices'||p.startsWith('/api/invoices/')){
        const r=await api.fetch(req,env);
        const data=await r.json();
        delete data.recipient;
        delete data.tokenContract;
        delete data.amountWei;
        delete data.amountUnits;
        delete data.amount_wei;
        return Response.json(data,{status:r.status,headers:{'cache-control':'no-store'}});
      }
    }
    if(['/', '/scan','/scan/','/scan.html','/safety'].includes(p)){
      const dest=new URL('/safety/',url), ref=url.searchParams.get('ref');
      if(['x','tg','discord','github','pons','reddit','dev'].includes(ref))dest.searchParams.set('ref',ref);
      return new Response(null,{status:302,headers:{location:dest.href,'cache-control':'no-store','referrer-policy':'no-referrer'}});
    }
    if(p.startsWith('/safety/')||p.startsWith('/sample-report/'))return reader.fetch(req,env,ctx);
    if(p==='/privacy'||p==='/privacy.html')return new Response(privacy,{headers:{'content-type':'text/html; charset=utf-8','content-security-policy':"default-src 'none'; frame-ancestors 'none'"}});
    if(p==='/worker-app.js'||p.toLowerCase().includes('scan.html'))return new Response(null,{status:404});
    if(p==='/api/commerce/watch'&&req.method==='POST'&&!env.WATCH_CLOCK)return Response.json({error:'Monitoring offline.'},{status:503});
    const response=await api.fetch(req,env);
    if(p==='/api/commerce/watch'&&response.ok&&env.WATCH_CLOCK){
      const {watches}=await response.clone().json();
      if(watches.length){
        try{if(!(await wake(env)).ok)throw Error()}
        catch{return Response.json({watches,delayed:true},{headers:{'cache-control':'private, no-store'}})}
      }
    }
    return response;
  }
