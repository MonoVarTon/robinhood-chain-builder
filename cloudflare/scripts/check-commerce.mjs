// Dedicated isolated sandbox only. No signing of transactions, no broadcasts.
import {generatePrivateKey,privateKeyToAccount} from 'viem/accounts';
const base='https://369-commercial-sandbox.shaman102418.workers.dev';
const address='0xde4a70d9c0d0623cf8784e671e2c8e756508d211';
const network='mainnet';
function check(ok,description){if(!ok)throw Error(description)}
async function call(path,body,proof,expected=200){
  const headers={'content-type':'application/json','origin':base};
  if(proof)headers.authorization='Bearer '+proof;
  if(path==='/api/invoices'){headers['idempotency-key']=crypto.randomUUID();headers['x-test-invoice']='isolated-no-payment';}
  const result=await fetch(base+path,{method:body?'POST':'GET',headers,body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(45000)});
  check(result.status===expected,path.split('/lg_')[0]+' HTTP '+result.status+' expected '+expected);
  return result.json();
}
async function login(){
  const wallet=privateKeyToAccount(generatePrivateKey());
  const challenge=await call('/api/holder/challenge',{wallet:wallet.address});
  check(challenge.message.includes('Origin: '+base+'\n')&&challenge.message.includes('Wallet: '+wallet.address.toLowerCase()+'\n')&&challenge.message.includes('recover invoices'),'Challenge mismatch');
  const signature=await wallet.signMessage({message:challenge.message});
  const proof=await call('/api/holder/verify',{signature,challengeId:challenge.challengeId});
  check(proof.verified&&proof.proofToken&&proof.wallet===wallet.address.toLowerCase(),'Login failed');
  return proof.proofToken;
}
async function main(){
  const status=await call('/api/status');
  check(status.fullReportPriceUsdCents===470,'Price mismatch');
  const user=await login();
  console.log('Sandbox status and wallet login passed');
  const snap=await call('/safety/check',{address,network});
  const scan=async()=>{
    const result=await call('/api/scan',{contractAddress:address,network,readOnlyAcknowledged:true,block:snap.block,hash:snap.hash},user);
    check(result.scanId&&result.blockHash===snap.hash,'Pinned scan mismatch');
    return result.scanId;
  };
  const first=await scan();
  await call('/api/commerce/unlock',{scanId:first},user,409);
  const trial=await call('/api/commerce/unlock',{scanId:first,use:'trial'},user);
  check(trial.access==='trial'&&trial.report&&trial.markdown,'Trial failed');
  const scanId=await scan();
  check(scanId!==first,'Expected independent scan');
  await call('/api/commerce/unlock',{scanId},user,402);
  console.log('Pinned scan, trial and paywall passed');
  const bill=await call('/api/invoices',{scanId,asset:'USDG',plan:'single',expectedCents:470},user,201);
  check(bill.accessToken&&bill.quotedUsdCents===470&&bill.asset==='USDG'&&bill.scanId===scanId,'Invoice mismatch');
  const query='/api/invoices/'+bill.invoiceId;
  const account=await call('/api/commerce/account',undefined,user);
  check(!account.trialAvailable&&account.invoices.some(x=>x.invoiceId===bill.invoiceId),'History mismatch');
  const restore={invoiceId:bill.invoiceId};
  check(!bill.recipient&&!bill.amountWei,'Unsafe sandbox invoice');
  check((await call('/api/commerce/support',restore,user)).status==='open','Review unavailable');
  await call('/api/payments/verify',{},user,403);
  const next=await call('/api/commerce/recover',restore,user);
  check(next.accessToken&&next.accessToken!==bill.accessToken,'Recovery failed');
  await call(query,undefined,bill.accessToken,404);
  await call(query,undefined,next.accessToken);
  const other=await login();
  await call('/api/commerce/support',restore,other,404);
  await call('/api/commerce/recover',restore,other,404);
  await call('/api/commerce/unlock',{scanId:first},other,404);
  await call('/api/commerce/unlock',{scanId},user,402);
  console.log('USDG test invoice, recovery, token rotation, account isolation and unpaid denial passed');
}
main().catch(e=>{console.error(String(e.message).split('\n')[0].replace(/(?:0x)?[a-f0-9-]{24,}/gi,'[private]').slice(0,112));process.exitCode=1});
