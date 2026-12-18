import { recoverMessageAddress } from 'viem';

export type HolderD1 = {
  prepare(query: string): {
    bind(...values: unknown[]): {
      first<T = Record<string, unknown>>(): Promise<T | null>;
      run(): Promise<{ success: boolean; meta?: { changes?: number } }>;
    };
  };
};

export type HolderEnv = {
  PAYMENTS?: HolderD1;
  ROBINHOOD_MAINNET_RPC?: string;
};

export const HOLDER_TOKEN = {
  address: '0xde4a70d9c0d0623cf8784e671e2c8e756508d211',
  chainId: 4663,
  decimals: 18,
  freeScanThreshold: 0n,
  discountThreshold: 760_000n * 10n ** 18n,
} as const;

export function holderBenefitsForBalance(rawBalance: bigint) {
  return {
    freeScanEligible: rawBalance >= HOLDER_TOKEN.freeScanThreshold,
    discountEligible: rawBalance >= HOLDER_TOKEN.discountThreshold,
  };
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const CHALLENGE_ID = /^[0-9a-f-]{36}$/i;
const SIGNATURE = /^0x[0-9a-f]{130}$/i;
const DEFAULT_RPC = 'https://robinhood.rpc.pinax.network/';
const PROOF_TTL_MS = 5 * 60 * 1000;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
  });
}
function normalizeAddress(value: string): string { return value.toLowerCase(); }
function encodeAddressArgument(value: string): string { return value.slice(2).toLowerCase().padStart(64, '0'); }
function randomHex(bytes = 32): string {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return [...data].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
const HOLDER_LAG_BLOCKS = 6000n;
async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
async function rpc(env: HolderEnv, method: string, params: unknown[]): Promise<unknown> {
  const response = await fetch(env.ROBINHOOD_MAINNET_RPC ?? DEFAULT_RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error('Robinhood Chain mainnet RPC is unavailable.');
  const payload = await response.json() as { result?: unknown; error?: unknown };
  if (payload.error || payload.result === undefined) throw new Error('Robinhood Chain mainnet RPC returned an invalid response.');
  return payload.result;
}

export async function readHolderBalance(wallet: string, env: HolderEnv, blockTag = 'latest'): Promise<{ raw: string; formatted: string }> {
  const chain = await rpc(env, 'eth_chainId', []);
  if (typeof chain !== 'string' || BigInt(chain) !== BigInt(HOLDER_TOKEN.chainId)) throw new Error('Configured holder RPC is not Robinhood Chain mainnet.');
  const data = `0x70a08231${encodeAddressArgument(wallet)}`;
  const result = await rpc(env, 'eth_call', [{ to: HOLDER_TOKEN.address, data }, blockTag]);
  if (typeof result !== 'string' || !/^0x[0-9a-f]{64}$/i.test(result)) throw new Error('Token balance response was invalid.');
  const raw = BigInt(result);
  const scale = 10n ** BigInt(HOLDER_TOKEN.decimals);
  const whole = raw / scale;
  const fraction = (raw % scale).toString().padStart(HOLDER_TOKEN.decimals, '0').replace(/0+$/, '');
  return { raw: raw.toString(), formatted: fraction ? `${whole}.${fraction}` : whole.toString() };
}

export async function createHolderChallenge(request: Request, env: HolderEnv): Promise<Response> {
  if (!env.PAYMENTS) return json({ error: 'Holder verification is unavailable because its durable ledger is not configured.' }, 503);
  if (!request.headers.get('content-type')?.toLowerCase().includes('application/json')) return json({ error: 'Content-Type must be application/json.' }, 415);
  const raw = await request.text();
  if (raw.length > 1024) return json({ error: 'Request body is too large.' }, 413);
  let body: { wallet?: unknown };
  try { body = JSON.parse(raw) as typeof body; } catch { return json({ error: 'Invalid JSON.' }, 400); }
  if (typeof body.wallet !== 'string' || !ADDRESS.test(body.wallet)) return json({ error: 'Provide a valid public EVM wallet address.' }, 400);

  const wallet = normalizeAddress(body.wallet);
  const now = Date.now();
  const expires = now + PROOF_TTL_MS;
  const challengeId = crypto.randomUUID();
  const nonce = randomHex();
  const origin = new URL(request.url).origin;
  const message = [
    'Robinhood Chain Builder holder verification',
    `Origin: ${origin}`,
    `Wallet: ${wallet}`,
    `Nonce: ${nonce}`,
    `Issued At: ${new Date(now).toISOString()}`,
    `Expiration Time: ${new Date(expires).toISOString()}`,
    'Purpose: Verify 369 Aether holder eligibility and sign in to access your private reports, claim your trial, and recover invoices for five minutes. This signature does not authorize a transaction.',
  ].join('\n');
  const expiredCutoff = new Date(now - 60_000).toISOString();
  await env.PAYMENTS.prepare('DELETE FROM holder_challenges WHERE expires_at < ?').bind(expiredCutoff).run().catch(() => {});
  await env.PAYMENTS.prepare('DELETE FROM holder_proofs WHERE expires_at < ?').bind(expiredCutoff).run().catch(() => {});
  await env.PAYMENTS.prepare('INSERT INTO holder_challenges (challenge_id, wallet_address, message, expires_at, consumed_at, created_at) VALUES (?, ?, ?, ?, NULL, ?)')
    .bind(challengeId, wallet, message, new Date(expires).toISOString(), new Date(now).toISOString()).run();
  return json({ challengeId, wallet, message, expiresAt: new Date(expires).toISOString(), tokenContract: HOLDER_TOKEN.address, chainId: HOLDER_TOKEN.chainId });
}

export async function verifyHolderSignature(request: Request, env: HolderEnv): Promise<Response> {
  if (!env.PAYMENTS) return json({ error: 'Holder verification is unavailable because its durable ledger is not configured.' }, 503);
  if (!request.headers.get('content-type')?.toLowerCase().includes('application/json')) return json({ error: 'Content-Type must be application/json.' }, 415);
  const raw = await request.text();
  if (raw.length > 2048) return json({ error: 'Request body is too large.' }, 413);
  let body: { challengeId?: unknown; signature?: unknown };
  try { body = JSON.parse(raw) as typeof body; } catch { return json({ error: 'Invalid JSON.' }, 400); }
  if (typeof body.challengeId !== 'string' || !CHALLENGE_ID.test(body.challengeId) || typeof body.signature !== 'string' || !SIGNATURE.test(body.signature)) return json({ error: 'A valid challengeId and 65-byte wallet signature are required.' }, 400);

  const challenge = await env.PAYMENTS.prepare('SELECT challenge_id, wallet_address, message, expires_at, consumed_at FROM holder_challenges WHERE challenge_id = ?')
    .bind(body.challengeId).first<{ challenge_id: string; wallet_address: string; message: string; expires_at: string; consumed_at: string | null }>();
  if (!challenge || !challenge.message.includes("Origin: "+new URL(request.url).origin+"\n") || !challenge.message.includes("recover invoices") || challenge.consumed_at || Date.now() >= Date.parse(challenge.expires_at)) return json({ error: 'Holder challenge is missing, expired, or already used. Request a new signature challenge.' }, 409);

  let recovered: string;
  try { recovered = await recoverMessageAddress({ message: challenge.message, signature: body.signature as `0x${string}` }); }
  catch { return json({ error: 'Wallet signature could not be recovered.' }, 400); }
  if (normalizeAddress(recovered) !== normalizeAddress(challenge.wallet_address)) return json({ error: 'Signature address does not match the requested wallet.' }, 403);

  let balance: { raw: string; formatted: string };
  try { balance = await readHolderBalance(challenge.wallet_address, env); }
  catch (error) { return json({ error: error instanceof Error ? error.message : 'Mainnet token balance could not be verified.' }, 502); }

  const now = new Date();
  const consumed = await env.PAYMENTS.prepare('UPDATE holder_challenges SET consumed_at = ? WHERE challenge_id = ? AND consumed_at IS NULL AND expires_at > ?')
    .bind(now.toISOString(), challenge.challenge_id, now.toISOString()).run();
  if (consumed.meta?.changes !== 1) return json({ error: 'Holder challenge was already consumed or expired. Request a new challenge.' }, 409);

  const proofToken = randomHex();
  const proofExpiry = new Date(now.getTime() + PROOF_TTL_MS).toISOString();
  await env.PAYMENTS.prepare('INSERT INTO holder_proofs (proof_hash, wallet_address, expires_at, created_at) VALUES (?, ?, ?, ?)')
    .bind(await sha256('account:'+new URL(request.url).origin+':'+proofToken), normalizeAddress(challenge.wallet_address), proofExpiry, now.toISOString()).run();
  const rawBalance = BigInt(balance.raw);
  const eligibility = holderBenefitsForBalance(rawBalance);
  const tier = await verifiedTier(env, challenge.wallet_address, rawBalance).catch(()=>null);
  return json({
    verified: true,
    wallet: normalizeAddress(challenge.wallet_address),
    balance: balance.formatted,
    proofToken,
    proofExpiresAt: proofExpiry,
    benefits: {
      freeScanEligible: eligibility.freeScanEligible,
      freeScanThreshold: '0',
      discountThreshold: '760000',
      ...(tier ?? tierOf(0n)),
      historyAvailable: tier !== null,
      fullReportUsdCents: 470,
      freeScanNote: 'One PRO trial per verified wallet, subject to previous use.',
      stackingAllowed: false,
    },
  });
}


export function tierOf(balance: bigint) {
  const whole=balance/(10n**18n);
  const [tier,discountedReportUsdCents,discountPercent,monitorDays,monitorSlots] =
    whole>=7600000n ? ['sentinel',220,53.19,7,10] as const :
    whole>=2500000n ? ['guardian',270,42.55,7,5] as const :
    whole>=760000n ? ['holder',340,27.66,7,1] as const :
    ['standard',470,0,1,1] as const;
  return {tier,discountedReportUsdCents,discountPercent,monitorDays,monitorSlots,discountEligible:discountPercent>0};
}
export async function verifiedTier(env:HolderEnv,wallet:string,current?:bigint) {
  const amount=current??BigInt((await readHolderBalance(wallet,env)).raw);
  if(amount<HOLDER_TOKEN.discountThreshold)return tierOf(0n);
  const head=BigInt(String(await rpc(env,'eth_blockNumber',[])));
  if(head<HOLDER_LAG_BLOCKS)throw Error('History unavailable');
  const at=async(n:bigint)=>BigInt((await readHolderBalance(wallet,env,'0x'+n.toString(16))).raw);
  const [latest,earlier]=await Promise.all([at(head),at(head-HOLDER_LAG_BLOCKS)]);
  return tierOf([amount,latest,earlier].reduce((a,b)=>a<b?a:b));
}
