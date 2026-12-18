import { commerce, registerScan, walletOf } from './commerce.js';
import { watchApi } from './watch.js';
import { reviewEvidence, type WorkerEvidence } from './ai-review.js';
import { createInvoice, getInvoice, getPaidReport, reconcileInvoice, saveReport, verifyPayment, type PaymentEnv } from './payment-api.js';
import { dispatcherSelectors, runDeepAnalysis, stripMetadataTail, type DeepAnalysis } from './deep-analysis.js';
import { buildAuditReport, type AuditReport } from './audit-report.js';
import { createHolderChallenge, readHolderBalance, verifyHolderSignature, type HolderEnv } from './holder-entitlement.js';

type Env = PaymentEnv & HolderEnv & {
  SALES_ENABLED?: string;
  SUPPORT_MODE?: string;
  ASSETS: { fetch(request: Request): Promise<Response> };
  AI_REVIEW_ENDPOINT?: string;
  AI_REVIEW_API_KEY?: string;
  AI_REVIEW_MODEL?: string;
  PAYMENT_OPERATOR_KEY?: string;
  BLOCKSCOUT_API_KEY?: string;
  REOWN_PROJECT_ID?: string;
};
type Network = 'mainnet' | 'testnet';
const NETWORKS: Record<Network, { chainId: string; rpc: string; explorer: string }> = {
  mainnet: { chainId: '0x1237', rpc: 'https://robinhood.rpc.pinax.network/', explorer: 'https://robinhoodchain.blockscout.com' },
  testnet: { chainId: '0xb626', rpc: 'https://robinhood-testnet.drpc.org', explorer: 'https://explorer.testnet.chain.robinhood.com' },
};
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const TOKEN_369 = {
  slug: '369',
  name: '369 Aether',
  symbol: '369',
  address: '0xde4a70d9c0d0623cf8784e671e2c8e756508d211',
  network: 'mainnet' as const,
  decimals: 18,
  website: 'https://scan.369aether.net/',
  ponsUrl: 'https://ponsfamily.com/launchpad/0xde4a70d9c0d0623cf8784e671e2c8e756508d211',
} as const;
const SLOTS = {
  implementation: '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc',
  admin: '0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103',
  beacon: '0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50',
} as const;
const SELECTORS: Record<string, string> = {
  pause: '8456cb59', unpause: '3f4ba83a', mint: '40c10f19', burn: '42966c68',
  upgradeTo: '3659cfe6', upgradeToAndCall: '4f1ef286', setImplementation: 'd784d426', // keccak256('setImplementation(address)')[:4]
};
const DISCLAIMER = 'Automated read-only evidence only. This is not a security audit, financial advice, or a safety guarantee. Absence of an observed signal does not prove absence of risk.';

function json(body: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...(extraHeaders ?? {}) } });
}
const RATE_LIMIT_BUCKETS = new Map<string, number[]>();
function checkRateLimit(request: Request, bucket: string, limit: number, windowMs = 60_000): Response | undefined {
  const ip = request.headers.get('cf-connecting-ip')?.trim() || request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  const cutoff = now - windowMs;
  const recent = (RATE_LIMIT_BUCKETS.get(key) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= limit) {
    const retryAfter = Math.max(1, Math.ceil((recent[0]! + windowMs - now) / 1000));
    return json({ error: 'Too many requests. Please wait before trying again.' }, 429, { 'retry-after': String(retryAfter) });
  }
  recent.push(now);
  if (RATE_LIMIT_BUCKETS.size > 5000) {
    const firstKey = RATE_LIMIT_BUCKETS.keys().next().value;
    if (firstKey !== undefined) RATE_LIMIT_BUCKETS.delete(firstKey);
  }
  RATE_LIMIT_BUCKETS.set(key, recent);
  return undefined;
}
function safeHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set('x-content-type-options', 'nosniff');
  headers.set('referrer-policy', 'no-referrer');
  headers.set('x-frame-options', 'DENY');
  headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=()');
  headers.set('content-security-policy', "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com https://fonts.reown.com; img-src 'self' data: blob: https://walletconnect.com https://walletconnect.org https://secure.walletconnect.com https://secure.walletconnect.org; connect-src 'self' https://rpc.mainnet.chain.robinhood.com https://rpc.walletconnect.com https://rpc.walletconnect.org https://relay.walletconnect.com https://relay.walletconnect.org wss://relay.walletconnect.com wss://relay.walletconnect.org https://pulse.walletconnect.com https://pulse.walletconnect.org https://api.web3modal.com https://api.web3modal.org https://keys.walletconnect.com https://keys.walletconnect.org https://notify.walletconnect.com https://notify.walletconnect.org https://echo.walletconnect.com https://echo.walletconnect.org; frame-src 'self' https://verify.walletconnect.com https://verify.walletconnect.org; form-action 'self'; frame-ancestors 'none'; base-uri 'self'");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
async function rpc(url: string, method: string, params: unknown[]): Promise<unknown> {
  const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': 'robinhood-chain-builder/worker' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error('Selected public RPC is unavailable.');
  const payload = await response.json() as { result?: unknown; error?: { message?: string } };
  if (payload.error) throw new Error(`Selected public RPC returned an error: ${String(payload.error.message ?? 'unknown').slice(0, 160)}`);
  if (payload.result === undefined) throw new Error('Selected public RPC did not return a valid response.');
  return payload.result;
}
const hexNumber = (value: unknown): bigint => {
  if (typeof value !== 'string' || !/^0x[0-9a-f]+$/i.test(value)) throw new Error('Invalid RPC numeric response.');
  return BigInt(value);
};
function normalizeAddress(value: string): string { return value.toLowerCase(); }
async function read369Balance(wallet: string, env: Env): Promise<{ raw: string; formatted: string }> {
  return readHolderBalance(wallet, env);
}
function digestCode(code: string): Promise<string> { const bytes = new Uint8Array((code.slice(2).match(/../g) ?? []).map((part) => Number.parseInt(part, 16))); return crypto.subtle.digest('SHA-256', bytes).then((digest) => `0x${[...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`); }
function configuredPriceCents(env: Env): number { const value = Number(env.LAUNCH_GATE_PRICE_USD_CENTS ?? '470'); return Number.isInteger(value) && value > 0 ? value : 470; }
function freeReport(report: Awaited<ReturnType<typeof inspect>>, scanId: string, priceUsdCents: number) {
  const freeEvidenceIds = new Set(['contract.bytecode', 'contract.bytecode-hash', 'storage.implementation', 'storage.admin', 'storage.beacon']);
  return {
    schemaVersion: 'worker-free-scan-1.0', generatedAt: report.generatedAt, network: report.network, contract: report.contract,
    snapshotBlock: report.snapshotBlock, evidence: report.evidence.filter((item) => freeEvidenceIds.has(item.id)),
    disclaimer: report.disclaimer, coverageLimitations: ['Free scan exposes a limited snapshot and selected proxy evidence.', 'The complete evidence set, bounded analysis, audit-style checks and downloadable JSON/Markdown report are available after payment verification.'],
    paidReport: { product: 'launch-gate-report', priceUsdCents, delivery: 'full-json-markdown-report-after-payment' }, scanId,
  };
}
async function inspect(address: string, network: Network, env: Env, block:bigint, hash:string) {
  const config = NETWORKS[network];
  const chainId = await rpc(config.rpc, 'eth_chainId', []) as string;
  if (chainId.toLowerCase() !== config.chainId) throw new Error('RPC network identity did not match the selected network.');
  const head = hexNumber(await rpc(config.rpc, 'eth_blockNumber', []));
  if(block>head || head-block>1800n)throw Error('Refresh the free scan.');
  const assertHeader=async()=>{
    const header=await rpc(config.rpc,'eth_getBlockByNumber',['0x'+block.toString(16),false]) as {hash:string;number:string};
    if(!header||header.hash?.toLowerCase()!==hash||hexNumber(header.number)!==block)throw Error('Block changed');
  };
  await assertHeader();
  const blockTag = `0x${block.toString(16)}`;
  const code = await rpc(config.rpc, 'eth_getCode', [address, blockTag]) as string;
  if (typeof code !== 'string' || !/^0x(?:[0-9a-f]{2})*$/i.test(code) || code.length > 500002) throw new Error('RPC returned invalid or oversized bytecode.');
  const deployed = code !== '0x';
  const slotResults = deployed ? await Promise.all(Object.entries(SLOTS).map(async ([name, slot]) => ({ name, value: await rpc(config.rpc, 'eth_getStorageAt', [address, slot, blockTag]).catch(() => undefined) as string | undefined }))) : [];
  const evidence: WorkerEvidence[] = [
    { id: 'contract.bytecode', category: 'snapshot', status: deployed ? 'confirmed' : 'not_detected', title: 'Contract bytecode', explanation: deployed ? 'Runtime bytecode exists at the pinned snapshot.' : 'No runtime bytecode was returned; this may be an EOA or undeployed address.', method: 'eth_getCode', confidence: 'high', blockNumber: block.toString(), sourceUrl: `${config.explorer}/address/${address}` },
    { id: 'contract.bytecode-hash', category: 'snapshot', status: deployed ? 'confirmed' : 'not_detected', title: 'Runtime bytecode digest', explanation: deployed ? 'SHA-256 identifies the observed runtime bytecode; full bytecode is not included.' : 'No bytecode digest is available.', method: 'SHA-256(eth_getCode)', confidence: 'high', rawValue: deployed ? await digestCode(code) : '0x', blockNumber: block.toString() },
  ];
  let pushedSelectors: Set<string>; try { pushedSelectors = dispatcherSelectors(code); } catch { pushedSelectors = new Set<string>(); }
  const lowerCode = stripMetadataTail(code).code.toLowerCase();
  for (const [name, selector] of Object.entries(SELECTORS)) {
    const found = deployed && (pushedSelectors.has(selector) || (pushedSelectors.size === 0 && lowerCode.includes(selector)));
    evidence.push({ id: `privileged.${name}`, category: 'privileged_function', status: found ? 'confirmed' : 'not_detected', title: `${name} selector`, explanation: found ? 'Known 4-byte selector appears in runtime bytecode; reachability is not established.' : 'Known selector was not found; equivalent custom logic may still exist.', method: 'bounded runtime selector scan', confidence: 'low', rawValue: `0x${selector}`, blockNumber: block.toString() });
  }
  for (const observation of slotResults) {
    const raw = observation.value;
    const decoded = raw && /^0x[0-9a-f]{64}$/i.test(raw) && !/^0x0{64}$/i.test(raw) ? normalizeAddress(`0x${raw.slice(-40)}`) : undefined;
    evidence.push({ id: `storage.${observation.name}`, category: 'storage', status: decoded ? 'confirmed' : raw ? 'not_detected' : 'unknown', title: `EIP-1967 ${observation.name} slot`, explanation: decoded ? 'An address was observed at the pinned block.' : 'No decodable address was observed, or RPC read failed.', method: 'eth_getStorageAt', confidence: decoded ? 'high' : 'medium', ...(raw ? { rawValue: raw } : {}), ...(decoded ? { address: decoded } : {}), blockNumber: block.toString() });
  }
  const deepAnalysis: DeepAnalysis = await runDeepAnalysis(address, network, block, code, (method, params) => rpc(config.rpc, method, params), { blockscoutApiKey: env.BLOCKSCOUT_API_KEY });
  evidence.push({ id: 'analysis.control-flow', category: 'control_flow', status: deepAnalysis.staticAnalysis.basicBlocks.length ? 'confirmed' : 'unknown', title: 'Runtime control-flow graph', explanation: `Disassembled ${deepAnalysis.staticAnalysis.instructionCount} instruction(s) into ${deepAnalysis.staticAnalysis.basicBlocks.length} basic block(s); dynamic jump targets remain explicit unknowns.`, method: 'bounded EVM disassembly and CFG construction', confidence: 'medium', rawValue: `${deepAnalysis.staticAnalysis.edges.length} edge(s); ${deepAnalysis.staticAnalysis.externalCalls.length} external call site(s)`, blockNumber: block.toString() });
  evidence.push({ id: 'analysis.simulation', category: 'simulation', status: deepAnalysis.simulation.status === 'completed' ? 'confirmed' : 'unknown', title: 'Read-only call simulation', explanation: deepAnalysis.simulation.ethCall.status === 'returned' ? 'An empty-calldata eth_call completed at the pinned block; this is not a state-changing exploit simulation.' : 'The bounded read-only simulation was inconclusive or unavailable.', method: 'eth_call and optional debug_traceCall', confidence: deepAnalysis.simulation.trace.status === 'available' ? 'medium' : 'low', rawValue: `eth_call=${deepAnalysis.simulation.ethCall.status}; trace=${deepAnalysis.simulation.trace.status}`, blockNumber: block.toString() });
  evidence.push({ id: 'analysis.holder-history', category: 'distribution', status: deepAnalysis.holderHistory.status === 'observed' ? 'confirmed' : 'unknown', title: 'Bounded holder/history window', explanation: `Observed ${deepAnalysis.holderHistory.transferEvents} Transfer event(s) across ${deepAnalysis.holderHistory.uniqueAddresses} normalized address(es) in a bounded window; this is not complete holder balance history.`, method: 'eth_getLogs Transfer topic window', confidence: 'low', rawValue: `${deepAnalysis.holderHistory.fromBlock}-${deepAnalysis.holderHistory.toBlock}`, blockNumber: block.toString() });
  evidence.push({ id: 'analysis.verified-metadata', category: 'metadata', status: deepAnalysis.metadata.status === 'verified' ? 'confirmed' : deepAnalysis.metadata.status === 'unverified' ? 'unknown' : 'not_detected', title: 'Explorer metadata and ABI', explanation: deepAnalysis.metadata.status === 'verified' ? `Explorer metadata exposed ${deepAnalysis.metadata.abiFunctions.length} ABI function(s); metadata remains untrusted evidence.` : 'Verified metadata/ABI was unavailable or could not be parsed.', method: 'Blockscout contract metadata endpoint', confidence: 'medium', rawValue: `${deepAnalysis.metadata.status}; ${deepAnalysis.metadata.sourceFiles.length} source file(s)`, blockNumber: block.toString() });
  await assertHeader();
  const aiReview = await reviewEvidence({}, network, block.toString(), evidence);
  const implementationAddress = slotResults.find((item) => item.name === 'implementation')?.value;
  const implementation = implementationAddress && /^0x[0-9a-f]{64}$/i.test(implementationAddress) && !/^0x0{64}$/i.test(implementationAddress) ? normalizeAddress(`0x${implementationAddress.slice(-40)}`) : undefined;
  const auditReport: AuditReport = buildAuditReport({ network, chainId: Number.parseInt(config.chainId, 16), contract: address, snapshotBlock: block.toString(), bytecode: code, bytecodeHash: deployed ? await digestCode(code) : undefined, evidence, deep: deepAnalysis, implementationAddress: implementation });
  return {
    schemaVersion: '369-pro-1', blockHash:hash, generatedAt: new Date().toISOString(), network, contract: address, snapshotBlock: block.toString(), evidence, aiReview, deepAnalysis, auditReport,
    disclaimer: DISCLAIMER,
    coverageLimitations: ['The deep-analysis layer is bounded: CFG resolves direct PUSH jump targets only; computed jumps and call target/value flow remain unknown.', 'Holder/history analysis samples a bounded Transfer-log window and is not complete balance or attribution analysis.', 'Metadata/ABI is explorer-provided untrusted evidence and does not prove source equivalence or reachability.', 'Simulation is read-only eth_call/optional trace; no state-changing transaction or exploit assertion is performed.', 'AI, when configured, receives bounded evidence and must cite exact evidence IDs; it cannot prove unobserved behavior.', 'Known selector absence is not proof that equivalent privileged behavior is absent.'],
  };
}
function sales(env:Env){
  return env.SALES_ENABLED==='true'&&env.SUPPORT_MODE==='cloudflare-d1'&&!!env.PAYMENTS&&'WATCH_CLOCK' in env&&env.LAUNCH_GATE_PRICE_USD_CENTS==='470'&&env.PAYMENT_RECEIVER?.toLowerCase()==='0x2a238308633acecdd8e4a8a8a64b802247c45321';
}
async function status(env: Env) {
  return { service: 'public-beta', scanner: 'active', payments: await ready(env) ? 'enabled-with-manual-refund-review' : 'paused', productScanLimit: null, fullReportPriceUsdCents: configuredPriceCents(env), platformAndPublicRpcQuotasApply: true };
}
async function ready(env:Env){
 if(!sales(env))return false;
 const row=await env.PAYMENTS!.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name IN ('commercial_support','commercial_confirm','commercial_terms','commercial_scans','commercial_watch','commercial_trial','invoices_allowed_asset_insert')").bind().first<{n:number}>().catch(()=>null);
 return row?.n===7;
}
async function handle(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if(request.method==='POST' && (request.headers.get('sec-fetch-site')==='cross-site'||(request.headers.has('origin')&&request.headers.get('origin')!==url.origin)))return json({error:'Open the scanner directly.'},403);
  if(url.pathname.startsWith('/api/commerce/')){
    const limited=checkRateLimit(request,'commerce',60); if(limited)return limited;
    if(url.pathname==='/api/commerce/watch')return watchApi(request,env);
    return commerce(request,env);
  }
  if(url.pathname==='/api/invoices'&&request.method==='POST'&&!await ready(env))return json({error:'New sales are paused. Recovery and verification remain available.'},503);
  if (request.method === 'POST' && url.pathname.startsWith('/api/operator/reconcile/')) return reconcileInvoice(request, env, url.pathname.split('/').pop() ?? '');
  if (url.pathname.startsWith('/api/operator') || url.pathname.startsWith('/operator') || url.pathname === '/checkout') return json({ error: 'Not found' }, 404);
  if (request.method === 'GET' && url.pathname === '/api/status') return json(await status(env));
  if (request.method === 'GET' && url.pathname === '/api/wallet-connect-config') {
    if (typeof env.REOWN_PROJECT_ID !== 'string' || !/^[a-f0-9]{32}$/i.test(env.REOWN_PROJECT_ID)) return json({ error: 'WalletConnect is not configured.' }, 503);
    return json({ projectId: env.REOWN_PROJECT_ID });
  }
  if (request.method === 'POST' && url.pathname === '/api/holder/challenge') { const limited = checkRateLimit(request, 'holder_challenge', 15); if (limited) return limited; return createHolderChallenge(request, env); }
  if (request.method === 'POST' && url.pathname === '/api/holder/verify') { const limited = checkRateLimit(request, 'holder_verify', 15); if (limited) return limited; return verifyHolderSignature(request, env); }
  if (request.method === 'GET' && url.pathname === '/api/tokens/369') {
    const tokenLimited = checkRateLimit(request, 'token369', 30); if (tokenLimited) return tokenLimited;
    const wallet = url.searchParams.get('wallet');
    if (wallet !== null && !ADDRESS.test(wallet)) return json({ error: 'Provide a valid public EVM wallet address.' }, 400);
    const response: Record<string, unknown> = { token: TOKEN_369, network: NETWORKS.mainnet, holderCheck: 'read-only balanceOf; wallet signature not verified' };
    if (wallet) response.balance = await read369Balance(normalizeAddress(wallet), env);
    return json(response);
  }
  if (request.method === 'POST' && url.pathname === '/api/invoices') { const limited = checkRateLimit(request, 'invoices', 20); if (limited) return limited; return createInvoice(request, env); }
  if (request.method === 'POST' && url.pathname === '/api/payments/verify') { const limited = checkRateLimit(request, 'verify', 60); if (limited) return limited; return verifyPayment(request, env); }
  if (request.method === 'GET' && url.pathname.startsWith('/api/invoices/')) return getInvoice(request, env, url.pathname.split('/').pop() ?? '');
  if (request.method === 'GET' && url.pathname.startsWith('/api/reports/')) return getPaidReport(request, env, url.pathname.split('/').pop() ?? '');
  if (request.method === 'POST' && url.pathname === '/api/scan') {
    const limited = checkRateLimit(request, 'scan', 10);
    if (limited) return limited;
    if (!request.headers.get('content-type')?.toLowerCase().includes('application/json')) return json({ error: 'Content-Type must be application/json.' }, 415);
    const raw = await request.text();
    if (raw.length > 2048) return json({ error: 'Request body is too large.' }, 413);
    let body: { block?:unknown; hash?:unknown; contractAddress?: unknown; network?: unknown; readOnlyAcknowledged?: unknown };
    try { body = JSON.parse(raw) as typeof body; } catch { return json({ error: 'Invalid JSON.' }, 400); }
    if (body.readOnlyAcknowledged !== true) return json({ error: 'Acknowledge the read-only evidence boundary.' }, 400);
    if (typeof body.contractAddress !== 'string' || !ADDRESS.test(body.contractAddress)) return json({ error: 'Provide a valid public EVM address.' }, 400);
    if (body.network !== 'mainnet' && body.network !== 'testnet') return json({ error: 'Choose mainnet or testnet.' }, 400);
    if(typeof body.block!=='string'||!/^\d{1,16}$/.test(body.block)||typeof body.hash!=='string'||!/^0x[a-f0-9]{64}$/.test(body.hash))return json({error:'Run a new free scan before PRO.'},400);
    if(!await walletOf(env,request))return json({error:'Sign in again.'},401);
    const network = body.network;
    const scanId = `scan_${crypto.randomUUID()}`;
    const report = await inspect(normalizeAddress(body.contractAddress), network, env, BigInt(body.block),body.hash);
    if(!report.evidence.some(e=>e.id==='contract.bytecode'&&e.status==='confirmed'))return json({error:'No runtime code. Trial preserved.'},422);
    const jsonReport = JSON.stringify(report, null, 2);
    const ai = report.aiReview;
    const aiMarkdown = `## AI interpretation (${ai.status})\n\n${ai.summary}${ai.observations.length ? `\n\n${ai.observations.map((item) => `- **${item.title}** — ${item.explanation} Evidence: ${item.evidenceRefs.join(', ')}. Next step: ${item.nextStep}`).join('\n')}` : ''}${ai.unknowns.length ? `\n\nUncertainties: ${ai.unknowns.join(' ')}` : ''}`;
    const audit = report.auditReport;
    const auditMarkdown = `## Audit-style scope\n\n- Analysis mode: ${audit.scope.analysisMode}\n- Chain ID: ${audit.scope.chainId}\n- Runtime bytecode hash: ${audit.bytecodeEvidence.runtimeBytecodeHash ?? 'not available'}\n- Runtime bytecode length: ${audit.bytecodeEvidence.bytecodeLength} bytes\n- Source version: ${report.deepAnalysis.metadata.compiler ?? 'not available'}\n\n### Checks\n\n${audit.checks.map((item) => `- **${item.title}** — ${item.status}; severity=${item.severity}; confidence=${item.confidence}; evidence=${item.evidenceRefs.join(', ') || 'none'}`).join('\n')}\n\n### Findings\n\n${audit.findings.length ? audit.findings.map((item) => `- **${item.title}** — ${item.severity}; ${item.confidence}. Path: ${item.exploitPath} Remediation: ${item.remediation}`).join('\n') : '- No automated finding was observed by the bounded detectors.'}\n\n### Review status\n\n- Automated: yes\n- Human review: not performed\n- Retest: not run\n- Audit grade: ${audit.reviewStatus.auditGrade}`;
    const markdownReport = `# 369 Scan PRO\n\n- Network: ${network}\n- Contract: ${report.contract}\n- Snapshot block: ${report.snapshotBlock}\n- Explorer: ${NETWORKS[network].explorer}/address/${report.contract}\n\n## Evidence\n\n${report.evidence.map((item) => `- **${item.title}** — ${item.status}: ${item.explanation}`).join('\n')}\n\n${auditMarkdown}\n\n${aiMarkdown}\n\n## Limitations\n\n${report.coverageLimitations.map((item) => `- ${item}`).join('\n')}\n\n## Disclaimer\n\n${DISCLAIMER}`;
    const reportHashBytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${jsonReport}\n${markdownReport}`));
    const reportHash = [...new Uint8Array(reportHashBytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    await saveReport(env, scanId, report, jsonReport, markdownReport, reportHash);
    await registerScan(env,request,scanId);
    return json({ ok: true, scanId, blockHash:report.blockHash, report: freeReport(report, scanId, configuredPriceCents(env)), access: 'free-summary', fullReport: 'payment-required' });
  }
  if (url.pathname.startsWith('/api/')) return json({ error: 'Not found' }, 404);
  if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'Method not allowed' }, 405);
  const assetPath = url.pathname === '/' || url.pathname === '/scan' ? '/scan.html' : url.pathname === '/privacy' ? '/privacy.html' : url.pathname;
  if (assetPath === '/operator' || assetPath.startsWith('/operator/') || assetPath === '/feedback' || assetPath.startsWith('/api/')) return json({ error: 'Not found' }, 404);
  return env.ASSETS.fetch(new Request(new URL(assetPath, url), request));
}
export default { async fetch(request: Request, env: Env): Promise<Response> { try { return safeHeaders(await handle(request, env)); } catch (error) { console.error('worker_error'); return safeHeaders(json({ error: 'Request failed. Try again shortly.' }, 502)); } } };
