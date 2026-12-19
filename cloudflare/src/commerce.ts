import type {PaymentEnv,D1Database} from './payment-api.js';

const send=(value:unknown,status=200)=>Response.json(value,{status,headers:{'cache-control':'private, no-store','x-content-type-options':'nosniff'}});
const fail=(error:string,status:number)=>send({error},status);
const paid="i.status='confirmed' AND i.fulfillment_status IN ('ready','delivered')";
const day=86400000;
async function digest(text:string){
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),x=>x.toString(16).padStart(2,'0')).join('');
}
export async function walletOf(env:PaymentEnv,request:Request):Promise<string|null>{
  const proof=request.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if(!env.PAYMENTS||!proof)return null;
  const row=await env.PAYMENTS.prepare('SELECT wallet_address,expires_at FROM holder_proofs WHERE proof_hash=?').bind(await digest('account:'+new URL(request.url).origin+':'+proof)).first<{wallet_address:string;expires_at:string}>();
  return row&&/^0x[a-f0-9]{40}$/.test(row.wallet_address)&&Date.parse(row.expires_at)>Date.now()?row.wallet_address:null;
}
export async function registerScan(env:PaymentEnv,request:Request,scanId:string):Promise<void>{
  const wallet=await walletOf(env,request);
  if(!wallet)throw Error('Sign in again');
  const result=await env.PAYMENTS!.prepare('INSERT INTO commercial_scans(scan_id,wallet,created_at) SELECT scan_id,?,created_at FROM reports WHERE scan_id=?').bind(wallet,scanId).run();
  if(result.meta?.changes!==1)throw Error('Unable to bind report');
  await env.PAYMENTS!.prepare("DELETE FROM commercial_scans WHERE scan_id IN (SELECT c.scan_id FROM commercial_scans c LEFT JOIN reports r USING(scan_id) WHERE r.scan_id IS NULL AND c.grant_ref IS NULL AND c.created_at<datetime('now','-7 days') LIMIT 50)").run();
}
type Plan={invoiceId:string;subscriptionUntil:string;remaining:number};
async function month(db:D1Database,wallet:string){
  return db.prepare(`SELECT i.invoice_id invoiceId,strftime('%Y-%m-%dT%H:%M:%fZ',t.started_at,'+30 days') subscriptionUntil,
     99-(SELECT count(*) FROM commercial_scans WHERE grant_ref=i.invoice_id) remaining
     FROM invoices i JOIN commercial_terms t USING(invoice_id)
     WHERE i.benefit_wallet=? AND i.product='pro-month' AND ${paid} AND julianday(t.started_at,'+30 days')>julianday('now')
     ORDER BY t.started_at DESC LIMIT 1`).bind(wallet).first<Plan>();
}
type Entry={scanId:string;snapshotBlock:string;network:'mainnet'|'testnet';contract:string;createdAt:string;grantRef:string|null;product:string|null;price:number;started:string|null};
function describe({scanId,snapshotBlock,contract,network,createdAt,grantRef,product,price,started}:Entry){
  const access=started?(product==='pro-month'?'month':'single'):grantRef==='trial'?'trial':null;
  const days=access==='month'?30:(price===470||price===499)?1:7;
  const monitorSlots=!started?0:access==='month'||(price===220||price===199)?10:(price===270||price===249)?5:1;
  return {scanId,snapshotBlock,contract,network,createdAt,access,monitorSlots,
    monitorUntil:started?new Date(Date.parse(started)+days*day).toISOString():null};
}
const history=`SELECT c.scan_id scanId,r.snapshot_block snapshotBlock,r.network,r.contract,c.created_at createdAt,c.grant_ref grantRef,
  i.product,i.quoted_usd_cents price,t.started_at started FROM commercial_scans c JOIN reports r USING(scan_id)
  LEFT JOIN invoices i ON i.invoice_id=(
    SELECT i.invoice_id FROM invoices i JOIN commercial_terms tm USING(invoice_id)
    WHERE i.benefit_wallet=c.wallet AND ${paid} AND (
      (i.scan_id=c.scan_id AND i.report_hash=r.report_hash)
      OR (i.product='pro-month' AND i.invoice_id=c.grant_ref))
    ORDER BY tm.started_at DESC LIMIT 1)
  LEFT JOIN commercial_terms t ON t.invoice_id=i.invoice_id WHERE c.wallet=?`;
async function list<T>(db:D1Database,sql:string,wallet:string,...params:number[]){
  const query=db.prepare(sql).bind(wallet,...params) as unknown as {all():Promise<{results:T[]}>};
  return (await query.all()).results;
}
export async function monitorGrants(env:PaymentEnv,request:Request){
  const wallet=await walletOf(env,request);
  if(!wallet)return [];
  const data=await list<Entry>(env.PAYMENTS!,history+' AND t.started_at IS NOT NULL ORDER BY t.started_at DESC LIMIT 100',wallet);
  return data.map(describe).flatMap(x=>x.monitorUntil&&Date.parse(x.monitorUntil)>Date.now()?[{...x,monitorUntil:x.monitorUntil}]:[]);
}
export async function commerce(request:Request,env:PaymentEnv):Promise<Response>{
  const wallet=await walletOf(env,request);
  if(!wallet)return fail('Sign in again to access this account.',401);
  const db=env.PAYMENTS!;
  const path=new URL(request.url).pathname;
  if(request.method==='GET'&&path==='/api/commerce/account'){
    const rawPage=new URL(request.url).searchParams.get('page')??'0';
    if(!/^(0|[1-9][0-9]{0,8})$/.test(rawPage))return fail('Invalid account page.',400);
    const page=Number(rawPage);
    const [trial,sub,invoices,reports]=await Promise.all([
      db.prepare("SELECT scan_id FROM commercial_scans WHERE wallet=? AND grant_ref='trial'").bind(wallet).first<{scan_id:string}>(),
      month(db,wallet),
      list(db,`SELECT invoice_id invoiceId,scan_id scanId,asset,status,created_at createdAt,expires_at expiresAt,
        quoted_usd_cents priceUsdCents,substr(product,5) plan,fulfillment_status fulfillmentStatus,
        (SELECT s.status FROM commercial_support s WHERE s.invoice_id=invoices.invoice_id) supportStatus FROM invoices
        WHERE benefit_wallet=? AND product IN ('pro-single','pro-month') ORDER BY created_at DESC,invoice_id DESC LIMIT 101 OFFSET ?`,wallet,page*100),
      list<Entry>(db,history+' ORDER BY c.created_at DESC,c.scan_id DESC LIMIT 101 OFFSET ?',wallet,page*100)
    ]);
    return send({wallet,trialAvailable:!trial,trialScanId:trial?.scan_id??null,subscriptionUntil:sub?.subscriptionUntil??null,
      subscriptionRemaining:sub?.remaining??0,page,hasMore:invoices.length>100||reports.length>100,
      invoices:invoices.slice(0,100),reports:reports.slice(0,100).map(describe)});
  }
  if(request.method!=='POST')return fail('Not found.',404);
  const raw=await request.text();
  if(raw.length>1024)return fail('Request too large.',413);
  let input;
  try{input=JSON.parse(raw)}catch{return fail('Invalid JSON.',400)}
  if(path==='/api/commerce/support'&&typeof input?.invoiceId==='string'){
    const id=input.invoiceId;
    await db.prepare("INSERT OR IGNORE INTO commercial_support(invoice_id,created_at) SELECT invoice_id,? FROM invoices WHERE invoice_id=? AND benefit_wallet=? AND product IN ('pro-single','pro-month')").bind(new Date().toISOString(),id,wallet).run();
    const ticket=await db.prepare('SELECT s.status FROM commercial_support s JOIN invoices i USING(invoice_id) WHERE s.invoice_id=? AND i.benefit_wallet=?').bind(id,wallet).first();
    return ticket?send(ticket):fail('Invoice unavailable.',404);
  }
  if(path==='/api/commerce/recover'&&typeof input?.invoiceId==='string'){
    const accessToken=crypto.randomUUID();
    const row=await db.prepare(`UPDATE invoices SET access_token_hash=? WHERE invoice_id=? AND benefit_wallet=?
      AND product IN ('pro-single','pro-month') RETURNING scan_id`).bind(await digest(accessToken),input.invoiceId,wallet).first<{scan_id:string}>();
    return row?send({invoiceId:input.invoiceId,scanId:row.scan_id,accessToken}):fail('Invoice unavailable.',404);
  }
  if(path!=='/api/commerce/unlock'||typeof input?.scanId!=='string')return fail('Invalid report request.',400);
  const scanId=input.scanId;
  const row=await db.prepare('SELECT r.* FROM reports r JOIN commercial_scans c USING(scan_id) WHERE c.wallet=? AND c.scan_id=?')
    .bind(wallet,scanId).first<{report_hash:string;json_report:string;markdown_report:string}>();
  if(!row)return fail('Report unavailable.',404);
  if(await digest(row.json_report+'\n'+row.markdown_report)!==row.report_hash)return fail('Report integrity failure.',500);
  const report=JSON.parse(row.json_report);
  const read=()=>db.prepare(history+' AND c.scan_id=?').bind(wallet,scanId).first<Entry>();
  let item=await read();
  if(!item)return fail('Report unavailable.',404);
  if(!describe(item).access){
    const sub=await month(db,wallet);
    const pass=!!sub&&sub.remaining>0;
    const trial=!pass&&!item.grantRef&&!await db.prepare("SELECT 1 FROM commercial_scans WHERE wallet=? AND grant_ref='trial'").bind(wallet).first();
    if(item.grantRef||(!pass&&!trial)){
      if(input.use!==undefined)return fail('That entitlement is unavailable. Check your account.',409);
      return fail('A paid report or active pass is required.',402);
    }
    if(input.use!==(pass?'month':'trial'))return fail('Confirm the available entitlement before opening this report.',409);
    if(pass){
      await db.prepare(`UPDATE commercial_scans SET grant_ref=? WHERE wallet=? AND scan_id=? AND grant_ref IS NULL
        AND (SELECT count(*) FROM commercial_scans WHERE grant_ref=?)<99
        AND EXISTS (SELECT 1 FROM invoices i JOIN commercial_terms t USING(invoice_id)
          WHERE i.invoice_id=? AND i.benefit_wallet=? AND ${paid} AND julianday(t.started_at,'+30 days')>julianday('now'))`)
        .bind(sub.invoiceId,wallet,scanId,sub.invoiceId,sub.invoiceId,wallet).run();
    }else{
      await db.prepare("UPDATE OR IGNORE commercial_scans SET grant_ref='trial' WHERE wallet=? AND scan_id=? AND grant_ref IS NULL").bind(wallet,scanId).run();
    }
    item=await read();
    if(!item||!describe(item).access)return fail('Entitlement changed. Check your account.',409);
  }
  if(!item||!describe(item).access)return fail('A paid report or active pass is required.',402);
  return send({...describe(item),report,markdown:row.markdown_report});
}
