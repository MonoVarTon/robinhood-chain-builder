# 369 Scan · Robinhood Chain Builder

[Free address check](https://scan.369aether.net/safety/) · [Historical 369 example](https://scan.369aether.net/sample-report/369) · [Community guide](COMMUNITY.md) · [Whitepaper](WHITEPAPER.md) · [PDF](WHITEPAPER.pdf)

The standalone address check reads a public address on Robinhood Chain mainnet or testnet. It compares the block header before and after the read and distinguishes missing code, an EIP-7702 delegation marker and runtime bytes. For runtime code it reads the implementation, admin and beacon slots. A zero value only describes that slot. A failed or malformed read stays unknown. No wallet or payment is required. Use **Check live ETH / 369 liquidity** for three read-only quotes and an estimate of the launch position’s ETH. See the [reader build and tests](cloudflare/safety/README.md).

**Evidence-based Contract Launch Gate beta for Robinhood Chain**

Robinhood Chain Builder is an independent, read-only evidence workflow for builders who want a reproducible snapshot of a public EVM contract before deployment or upgrade.

Live beta: **[scan.369aether.net](https://scan.369aether.net/)**

> This project is independent and is not an official Robinhood product, partnership, endorsement, or affiliation.

## What it does

The production Cloudflare Worker can:

- validate the selected network and chain ID;
- pin observations to a block snapshot;
- confirm whether runtime bytecode exists;
- calculate a runtime bytecode digest;
- inspect selected EIP-1967 implementation, admin, and beacon slots;
- expose bounded evidence with `confirmed`, `not_detected`, and `unknown` states;
- preserve method, confidence, evidence references, and limitations;
- provide a free evidence summary and an optional paid expanded report flow using native ETH or the verified USDG asset on Robinhood Chain.

The report is designed to answer **what was observed at a specific block**, not to promise that a contract is safe.

## What it does not claim

This is not an automated smart-contract audit, exploit detector, rug-pull detector, safety guarantee, or formal verification system. A `not_detected` result is not proof that a behavior is absent. The current beta does not prove exploitability, complete reachability, absence of custom privileged logic, or economic safety.

## Product surface

- **Free summary:** block-pinned network, bytecode, digest, selected proxy observations, confidence, and limitations.
- **Expanded Launch Gate report:** additional bounded evidence and report delivery after payment verification.
- **Holder entitlement flow:** optional wallet-based verification for the configured 369 utility benefit; no seed phrase or private key is requested.
- **Future scope:** deeper stateful scenarios, monitoring, and Event Radar remain separate roadmap items and are not represented as completed production capabilities here.

## Repository map

- `cloudflare/` — current production Worker, static beta UI, payment verification, holder entitlement, tests, migrations, and asset build.
- `cloudflare/src/` — Worker routes, evidence collection, bounded analysis, payment API, report generation, and optional evidence-bound review.
- `cloudflare/public/` — crawler-visible landing/scan pages, privacy page, CSS, client bundle, robots, sitemap, and public assets.
- `cloudflare/tests/` — Worker, payment-security, holder-entitlement, deep-analysis, and AI-review regression tests.
- `src/` — local research/alpha foundation retained for development and experimental workflows; it is not the production Worker entrypoint.
- `docs/`, `research/`, `security/` — selected technical documentation and research. Internal deployment notes, credentials, generated state, and private operational artifacts are intentionally excluded from the public release.

## Production network facts

- Network: Robinhood Chain mainnet
- Chain ID: `4663` (`0x1237`)
- Native gas asset: ETH
- Official RPC: `https://rpc.mainnet.chain.robinhood.com`
- Explorer: `https://robinhoodchain.blockscout.com/`
- Verified USDG payment contract used by the beta: `0x5fc5360d0400a0fd4f2af552add042d716f1d168`

Always verify current network and payment configuration from the deployed application and official network documentation before integrating.

## 369 Aether on Robinhood Chain

We built [369 Scan](https://scan.369aether.net/) and launched [369 Aether (369)](https://ponsfamily.com/launchpad/0xde4a70d9c0d0623cf8784e671e2c8e756508d211). Basic scans are free. One signed wallet can claim one free PRO report. A single PRO report is $4.70, or $3.40 / $2.70 / $2.20 with at least 760,000 / 2,500,000 / 7,600,000 tokens respectively. Eligibility uses two balance checks 6,000 blocks apart. The $19.70 prepaid pass covers up to 100 reports in 30 days with no automatic renewal. Gas and a displayed unique payment adjustment apply. Check [live availability](https://scan.369aether.net/api/status) before purchasing. See [prices and monitoring](cloudflare/safety/PRICING.md), [commercial architecture](docs/COMMERCIAL-ARCHITECTURE.md) and [Pons fee routing](cloudflare/safety/PONS-STATUS.md). Holding 369 never changes findings.

### Why does one address hold over 99% of this token?

At Robinhood Chain block 140313810, the [Uniswap v4 PoolManager](https://robinhoodchain.blockscout.com/address/0x8366a39CC670B4001A1121B8F6A443A643e40951) held about 998.41 million of the billion tokens. A holder list alone cannot tell you who controls a liquidity position. Here is how to check this example.

1. Inspect the [launch transaction](https://robinhoodchain.blockscout.com/tx/0xba832bd8ae0cf401aa07150776b599ea84dfc3245adcf109fdbdcc597dac7a7f). Follow the mint to the factory, the liquidity deposit and the opening swap. The pool pairs native ETH with 369. Its ID is `0x94558a7c87432eb940e106f3b163beba9909ec35f184fa31673c05daf4341fc7`.
2. Look up position 4440523 on the [position manager](https://robinhoodchain.blockscout.com/address/0x58daec3116aae6D93017bAAea7749052E8a04fA7). At this snapshot, `ownerOf(4440523)` returned the [Pons locker](https://docs.ponsfamily.com/v3/pool-and-liquidity). This does not measure the amount of ETH available to sellers.
3. To check where trading fees go, compare the [hook's current fee recipient](https://docs.ponsfamily.com/v3/reading-state) with `distributorOf(token)` on the [distributor factory](https://docs.ponsfamily.com/v3/contracts). Both returned `0xe004d5576f3156FB94Ce00CEC2189e4bBBC4CbB8`. [Pons holder fee sharing](https://docs.ponsfamily.com/holder-fee-sharing) is separate from scan payments. Payouts depend on trading activity and eligibility. No payout is guaranteed.

These are manual checks of our own launch. Use the example below to independently check the token's runtime code.

## Check a contract at a recent Robinhood Chain block

What did the RPC return for this contract at a particular block? This read-only example uses our own 369 Aether token and PowerShell 7.2 or later. It requires no wallet or signature.

```powershell
#requires -Version 7.2
function Read-ScanRpc([string]$Method, [array]$Arguments) {
    $body = @{ jsonrpc = '2.0'; id = 1; method = $Method; params = $Arguments } | ConvertTo-Json -Depth 5
    $reply = Invoke-RestMethod -Uri 'https://rpc.mainnet.chain.robinhood.com' -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 10 -ErrorAction Stop
    if ($reply.error -or $null -eq $reply.result) { throw "RPC failed for $Method" }
    return $reply.result
}

$token = '0xde4a70d9c0d0623cf8784e671e2c8e756508d211'
if ((Read-ScanRpc 'eth_chainId' @()) -ne '0x1237') { throw 'Unexpected chain' }
$block = Read-ScanRpc 'eth_blockNumber' @()
if ($block -notmatch '^0x[0-9a-f]+$') { throw 'Invalid block number' }
$code = Read-ScanRpc 'eth_getCode' @($token, $block)
if ($code -notmatch '^0x([a-f0-9]{2})+$') { throw 'Invalid or empty code' }
$bytes = [Convert]::FromHexString($code.Substring(2))
$digest = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant()
[pscustomobject]@{ Block = $block; Contract = $token; Bytes = $bytes.Length; SHA256 = $digest } | Format-List
```

Save the block number with the digest. To compare providers, repeat the same read on chain 4663 at that exact block while both providers retain its state. The latest block can change during a reorg. A matching SHA-256 covers only the returned runtime bytes. It cannot establish who can upgrade a proxy, change permissions or move liquidity.

## Reproduce a historical snapshot

This example uses our own 369 Aether token. It reproduces one observation and does not assess contract safety.

1. Use a Robinhood Chain mainnet RPC with historical state for this block. If your provider has pruned it, try the recent-block example above instead of comparing a different block to this digest. Check that `eth_chainId` returns `0x1237` (4663).
2. Call `eth_getCode` with `["0xde4a70d9c0d0623cf8784e671e2c8e756508d211", "0x85b7098"]` for block 140210328. Stop on an RPC error or empty code.
3. Remove the `0x` prefix, decode the hex to bytes and calculate SHA-256 over the bytes. The expected digest is `26435589301706b0d67c1478eb1437130672ce6409309f2922528bf37a8fa5b9`.

## Local development

The production Worker lives in `cloudflare/` and uses Wrangler. From the repository root:

```powershell
cd cloudflare
npm ci --ignore-scripts --no-audit --no-fund
npm run build:assets
npm run typecheck
npm test
node --check public/worker-app.js
```

The root project contains a separate local alpha foundation. Its scripts and reports must not be confused with the deployed Cloudflare Worker.

## Responsible use

Do not submit private keys, seed phrases, access tokens, invoice IDs, private report URLs, or personal data. Do not use scan output as a substitute for an independent audit or legal/financial advice. Use public contracts and treat explorer metadata as untrusted until corroborated by on-chain evidence.

## Search topics

`Robinhood Chain` · `Robinhood Chain Builder` · `EVM contract analysis` · `read-only blockchain evidence` · `smart contract launch gate` · `proxy detection` · `EIP-1967` · `Blockscout` · `Cloudflare Workers` · `Web3 security tooling`

## License

No open-source license has been granted yet. The repository is published for transparency, technical review, and ecosystem discovery; reuse and redistribution require permission until a license is added.

## Disclaimer

Robinhood Chain Builder is an independent beta tool. It is not provided by Robinhood Markets, Inc., Robinhood Chain, Arbitrum, Blockscout, MetaMask, or any affiliated entity unless explicitly stated in writing by that entity.
