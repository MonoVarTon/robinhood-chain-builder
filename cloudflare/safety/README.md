# 369 Scan · standalone address reader

This worker serves `/safety/`, its CSS and JavaScript, a JSON POST at `/safety/check` and the historical example at `/sample-report/369`. No wallet, checkout or API key is involved. Only optional aggregate counts use a separate D1 binding called COUNTS (metrics.sql). The browser stores one comparison baseline only on request. Delete it using Delete baseline or clear site data. Monitoring checks every five minutes in a visible tab and stops on error or close. The public address and block are read through the selected network provider. The edge rate limiter is local to each running isolate. Provider and platform logs are outside this reader.

Run from cloudflare with Node 26 and the lockfile dependencies installed.

```sh
npm ci
npm run typecheck
npm test
node scripts/build-safety.mjs ../safety.mjs
node tests/safety-counts.mjs ../safety.mjs
python tests/safety-ui.py
```

The last test needs Playwright for Python and Chromium. It intercepts all network calls. Deploy the ES module separately from the existing scanner. Use routes `scan.369aether.net/safety/*` and `scan.369aether.net/sample-report/369*`. The trailing wildcard lets query strings reach the reader. Its path allowlist rejects additional suffixes. Smoke-test the sample both with and without `?ref=discord` (200) and the suffixes `0` and `/extra` (404). Initialize the dedicated COUNTS database from metrics.sql. Use separate databases for staging and production. The module exposes no payment endpoints.

## Interpretation

The reader matches the 23-byte [EIP-7702](https://eips.ethereum.org/EIPS/eip-7702) marker and reads three [EIP-1967](https://eips.ethereum.org/EIPS/eip-1967) slots for ordinary runtime bytes. A nonzero padded address alone cannot prove permissions. The snapshot uses a single RPC provider and is not a proof of finality. The historical digest in the sample belongs to our own token. A matching digest does not establish safety.

## Scope and attribution

The reader checks up to two targets. A separate target's own storage does not necessarily represent delegatecall execution. Read-only calls report the contract's responses. Simple byte patterns can be coincidental. No roles, source verification, sellability or liquidity guarantees are inferred. The position lookup on our own token is for the specific historical position only.

Counting requires opt-in and accepts predefined categories only. These are event counts, not unique visitors or purchases. A referral code does not verify a visitor's identity. Monitoring uses browser timers and does not operate when the page is closed.

## 2026-12-18 · Reader rules 3

The optional Sourcify check shares the chain and public address (including up to two resolved runtime targets) with the registry. It runs on manual and monitoring scans only when selected. The reader compares the SHA-256 digest of registry on-chain bytes against the pinned RPC runtime. It preserves the registry distinction between exact and partial matches. A missing record, mismatch, malformed response or service failure never proves safety. There is no local recompilation.

For enumerable access controls the report shows the count and checks the first reported member with hasRole. The admin identifier is zero. Minter and pauser identifiers come from the contract's own getters. Unsupported reads remain unknown. This is a bounded sample. It cannot establish who can actually mint, upgrade or restrict transfers. A pending owner may never assume control.

Changing source consent stops monitoring and preserves the report. Save a fresh baseline when switching from rules 2 to 3. Source status is excluded from change alerts because the registry can change independently. The scan address, role counts and member addresses are never sent to the aggregate counter.

Release checks cover the browser opt-in, malformed and oversized registry responses, network mismatches, and unconfirmed members. A UI regression where toggling consent hid the previous report was fixed. The existing paid service is outside this release.
