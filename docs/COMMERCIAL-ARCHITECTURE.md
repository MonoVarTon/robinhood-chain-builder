> For current terms see [pricing and monitoring](../cloudflare/safety/PRICING.md). Earlier price examples below are historical.

# 369 Scan commercial architecture

Design and acceptance contract for the commercial rollout. The route inventory describes repository revision `aa71323`. A completed design, an HTTP success, and a working paid entitlement are three different milestones. Record rollout evidence separately for each release. This document grants no access to wallets, production data or social accounts.

## One journey, separate authorities

| Entry or action | Route or system | Owner and access boundary | Result to verify |
| --- | --- | --- | --- |
| Discover | X and Telegram → `/safety/?ref=x` and `?ref=tg`, Discord → `/sample-report/369?ref=discord` | Mercury uses authorized publishing integrations. Architect checks referral paths. | Each published message has its own receipt. The historical sample remains labeled. |
| Return or go direct | `/`, `/safety/`, `/scan`, `/scan.html`, `/privacy` | Main Worker owns root, legacy checkout and privacy. Safety Worker owns the reader. | Unify the entry and preserve old recovery links. Keep only approved referral values. Never forward arbitrary checkout parameters. |
| Assess | `POST /safety/check` | Safety Worker reads public chain data, optional registry only with consent. | Free risk evidence, block, network and explicit unknowns. No transaction required. |
| Request a report | `POST /api/scan` | Main Worker stores the report, returns a bounded summary and scan ID. | Identify the contract, chain, report block and scope before charging. A separately generated report can have a later block than the live preview. |
| Connect and prove | `GET /api/wallet-connect-config`, `POST /api/holder/challenge`, `POST /api/holder/verify` | Wallet signs a single-use ownership challenge. Main Worker verifies proof. | Refresh on account or network change. A balance reading by itself never authorizes a benefit. |
| Try PRO | Proposed server-side trial claim | Main Worker and payment ledger | Atomically claim once per verified wallet. Retry the same claim without creating a second grant. No invoice or transfer for the trial. |
| Choose | `GET /api/status`, `GET /api/tokens/369`, optional Pons link | Main Worker quotes terms. Pons is an external venue. | Explain standard and holder paths, eligibility, final amount and expiry. No automatic token purchase or approval. |
| Pay | `POST /api/invoices`, `GET /api/invoices/:invoiceId`, `POST /api/payments/verify` | Main Worker owns the payment ledger. The wallet user authorizes each transfer. | Freeze the receiver, chain, asset, amount, price terms and report hash. Retry with the same intent. Recheck settlement before delivery. |
| Deliver and restore | `GET /api/reports/:scanId`, legacy `/scan` | Main Worker requires authorized report access. | Match invoice and report integrity. Restore the same report after refresh. Lost credentials require independent ownership proof. |
| Return | Local baseline and visible-tab monitor, then proposed history and subscriptions | Reader for local data, authenticated service for private history | Preserve a readable copy, honor retention and cancellation, never silently charge again. |
| Learn | `POST /safety/count` and separate ledger totals | Reader writes allowlisted anonymous aggregates to COUNTS. Settlement is measured by the server. | Optional analytics must never control access. |

At the baseline, root and `/scan` both resolve to the earlier checkout. A unified experience can share a domain while retaining separate deployments. Keep the existing path owners or explicitly test their replacement. Match sample URLs with their query string at the edge and validate the exact pathname in the Worker. An unknown suffix must return 404. Do not expose an alternate origin as an entitlement bypass.

## Responsibilities

- Mercury owns channel-specific copy, disclosure of our token affiliation, approved delivery, duplicate checks and receipts. Each new feature needs a live working destination before an announcement. Publish on Reddit or DEV only with a permitted integration or authorized publishing path and appropriate community rules. Do not imply guaranteed returns, liquidity or universal safety.
- The architect traces the promise from each message through actual UI, server decision, recovery and next visit. Record any broken handoff, old price, stale claim or unsupported channel. Escalate money and access discrepancies before new customer acquisition.
- The release lead maintains the code, deployments, data migration, incident log and rollback. Sentinel independently reviews the release candidate and post-release evidence, including the limits of its own checks.
- Only an authorized operator handles unresolved settlements. The public client has no operator credentials. Never grant access or promise refunds solely from a public transaction ID.

## Commercial terms to validate

The proposed launch prices are USD 4.99 standard and USD 2.99 at 760,000 369, before network costs. Display the exact cent amounts. The percentage is rounded. The earlier product used different amounts and thresholds. Preserve existing quotes at their original terms, including idempotent retries. Both the verified balance and the server’s required historical checks must satisfy the applicable rules. Show a waiting state if the current balance meets the threshold but historical proof is still missing.

Keep critical warnings public. Describe precisely what a paid report adds. Enforce paid fields on the server across every endpoint. A wallet can be created by anyone, so a once-per-wallet trial cannot guarantee once per human. Rate-limit abuse without binding eligibility to an IP address. Evidence and severity cannot depend on token ownership.

## Recovery and degraded modes

| Condition | Required behavior |
| --- | --- |
| Network, registry or quote unavailable | Present unresolved evidence, preserve prior report, disable unsupported benefit or new payment. Never interpret missing data as a clean scan. |
| Ledger or operator process unavailable | Stop new checkout if delivery or required exception handling is unavailable. Keep safe reads and verified recovery available. |
| Quote expires, transfer delayed, conflicting receipt or uncertain result | Check the original invoice. Show an explicit pending or review state, never recommend paying twice. Only acknowledge a review case after persistence succeeds. |
| Browser closes after payment | Restore the pending invoice locally when permitted, then verify server state. A public wallet or hash alone cannot replace a credential. |
| Downgrade or rollback | Roll back the affected component independently. Preserve additive schema, invoices, reports and previously issued entitlements. Repeat recovery tests against the restored version. |

## Measurement

The baseline reader accepts referral classes `x`, `tg`, `discord`, `github`, `pons`, `reddit`, and `direct`. Unrecognized inputs fall back to direct. Supporting DEV attribution requires an explicit allowlist update and test. The baseline counts visits, sample views, manual starts, outcomes, second scans, baseline saves, opt-ins and Pons exits. Honor opt-in, DNT and GPC. Retain only daily counts for the documented rolling window. A Pons exit does not confirm a token purchase.

Track future commercial steps as separate aggregates. Count new trial grants once per claim, issued invoices once per invoice, confirmed revenue once per verified settlement, and first delivery once per report entitlement. Measure failed delivery and restoration separately. Compare compatible cohorts only. Never join social profiles to wallet records. Keep credentials, addresses, signatures, transaction hashes and private report content out of referrals and public metrics. Separate scan sales, creator fees and any independently verified holder distributions.

## Acceptance checklist

These boxes are release gates. Mark them in the release log with the build, date, test evidence and any residual risk.

### P0

- [ ] Verify each marketing URL, root, historical example, live reader, legal pages and old recovery path on desktop and mobile.
- [ ] Exercise wallet connect, decline, disconnect, wrong chain, changed account, replayed proof and expiry.
- [ ] Verify below, exact and above 760,000 tokens using base units, missing history, and changed balance before invoice creation.
- [ ] Test first, repeated, parallel and interrupted trial claims. A failed report must remain recoverable.
- [ ] Test standard and holder totals, frozen legacy prices, non-stacking benefits, expiry and idempotency.
- [ ] Test incorrect receiver, asset, chain, amount, receipt status, duplicate transaction, delayed finality, missing credential, browser restart and restored report integrity.
- [ ] Confirm the token-specific fee recipient and distribution mechanism before describing any holder income. Exclude unverified claims from copy.

### P1

- [ ] Private report history and export, isolation between accounts, recovery, deletion and retention controls.
- [ ] Expanded safety evidence with scope labels, reproducible blocks and explicit limitations for role, pool and transfer checks.
- [ ] Monitoring and subscription terms, consent, expiry, cancellation and notification failure handling. A visible-tab timer cannot provide background delivery.

### Release sequence

1. Test with isolated storage, fixture accounts and simulated settlement. Verify build identity and rollback compatibility.
2. Obtain Sentinel’s decision for the actual artifact. Scope production bindings to the intended component.
3. Verify deployed paths, content, controls, negative responses, earlier report compatibility and opt-out. Record any real payment test separately from simulations. Never claim a live settlement based on a fixture.
4. Review the production evidence with Sentinel. Mercury can announce only confirmed capabilities. Record receipts and check the return journey.

## Implementation checkpoint · b13e1b7c

This dated-in-sequence checkpoint supersedes the baseline route plan above. Deployment evidence reported by the release lead covers the main build b13e1b7c, 156 passing tests, two wallets in the sandbox and production UI checks at three widths. The implementation notes below describe the commercial branch. Deployment of each later change requires its own evidence. **New sales were paused at this checkpoint pending Sentinel review.** No real customer payment, background alarm or automatic renewal is implied.

### Actual handoffs

- The commercial entry point in `cloudflare/safety/combined.js` redirects root and `/scan` to `/safety/`. The combined handler also normalizes `/scan/`, `/scan.html` and `/safety`. Use the recovery control inside the unified reader for browser-stored legacy purchases. The old checkout is no longer the recovery destination. Verify the effective route at the edge as well as the bundled code.
- Free public checks can run without a connection. The PRO workflow supports injected wallets and a WalletConnect option. Separate wallet approval for a signing challenge from transfer approval. The authenticated report request includes the observed block and hash. A stale or mismatched snapshot requires a fresh check. Historical examples cannot serve as fresh evidence.
- A signed customer can request `GET /api/commerce/account` for their own history. `POST /api/commerce/unlock` handles access, explicit trial or pass use, and reopening. One verified wallet can claim one trial in the ledger. A 30-day pass covers the initial report plus up to 99 additional reports. A paid confirmation starts the access clock. A trial has no paid monitoring entitlement.
- Standard single reports cost $4.99 with one address for 24 hours. The holder schedule is $2.99 at 760,000 tokens, $2.49 at 2,500,000 and $1.99 at 7,600,000. These single purchases carry one, five and ten slots respectively for seven days. The independent $14.99 pass has ten slots over 30 days and requires a new purchase for renewal. The lower eligible balance over two checks 6,000 blocks apart controls the holder tier. These are configured terms, not proof that checkout is open.
- `POST /api/commerce/recover` rotates access for a matching commercial invoice after authenticated ownership verification. `POST /api/commerce/support` records or retrieves a review case. Neither action sends money. Recovery for legacy orders continues to depend on the original credential. Do not promise universal lost-key restoration.
- The paid watch interface uses `GET`, `POST` and `DELETE /api/commerce/watch`. The invoice limits capacity across its reports. Check current settlement on every listing and background read. Delete expired entries in batches. Keep the latest confirmed differences on RPC failure and label missing evidence. Dashboard observations differ from push notifications.

### Scheduler and telemetry

The account cron limit required a switch in design to a private Durable Object alarm named WatchClock. The coordinator wakes for permitted watches. Each batch handles up to three due records, with leases for overlapping runs. A five-minute delay is a scheduling target, not a delivery guarantee. Before enabling sales verify the deployed binding, migration, successful wake, subsequent autonomous execution, expiry, cancellation and an idle queue. A configured binding alone does not demonstrate an active alarm. The free comparison tool uses a separate visible-tab timer.

Additional consent-based event names in the commercial UI include `wallet`, `proof`, `prepare`, `trial`, `pass`, `invoice`, `paid`, `reopen` and `monitor`. These are browser observations. In particular, a reopen can follow first payment, and a pass event can mean spending a credit. Use server-side settlement and fulfillment records for revenue. Keep D1 aggregate counts separate from private ledger data.

### Release evidence and remaining checks

- [x] Combined reader entry and legacy recovery control implemented. Sandbox two-wallet exercise and three production viewport checks reported.
- [x] Trial, holder tiers, purchase recovery, private library and timed watch API implemented in the commercial branch.
- [x] [Pons recipient verification](../cloudflare/safety/PONS-STATUS.md) recorded separately from scanner sales.
- [ ] Confirm WatchClock behavior under live scheduling constraints and repeat a production status check after Sentinel clearance.
- [ ] Reconcile actual settlement, retrieval and exceptions before claiming live conversion. A paused checkout should show the pause before any payment request.
- [ ] Reopen the exact X, Telegram and Discord referral URLs after each route migration. Test historical-to-live, wallet cancellation, return navigation, no consent and recovery. Confirm both redirect and analytics allowlists before assigning a new DEV source. Record channel receipts separately. A published liquidity walkthrough does not establish a paid launch.
