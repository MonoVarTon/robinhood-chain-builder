# 369 Aether · trading fee route

On Robinhood Chain 4663 at [block 141073330](https://robinhoodchain.blockscout.com/block/141073330), 2026-12-18 11:01:48 UTC, the launch fee recipient matched the holder distributor. The block hash before and after these public reads was `0xe31b3b2b5004e79101cb1fd4d7cdc3a2061abbd8b281fff5514171205119d374`.

1. The [launch factory](https://docs.ponsfamily.com/v3/contracts) at `0x134216dE473810945cD63d6c874e7a5c42E64ced` returned `0xB496109611aAFb4F4B3792fff19F7bc80e5D65Cc` from `hookOf(369)`.
2. The hook's `launches` record for pool `0x94558a7c87432eb940e106f3b163beba9909ec35f184fa31673c05daf4341fc7` identified the token and assigned creator fees to [this distributor](https://robinhoodchain.blockscout.com/address/0xe004d5576f3156FB94Ce00CEC2189e4bBBC4CbB8).
3. The distributor factory `0xd4C760E573053c96ff7d59f1811D57656E53D679` returned the same recipient via `distributorOf(token)`. That recipient's `token()` returned `0xde4a70d9c0d0623cf8784e671e2c8e756508d211`.

The launch recorded a 100 bps hook fee, a 30% protocol share of that fee, a 100 bps creator tax and disabled buybacks. Under [Pons v3 fee rules](https://docs.ponsfamily.com/v3/fees), eligible ordinary swaps therefore route approximately 170 bps of the applicable quote-side base to the distributor in aggregate, subject to rounding. Opening buys are exempt. This figure cannot be interpreted as an individual rate of return.

[Holder rules](https://docs.ponsfamily.com/holder-fee-sharing) weight eligible balances by holding time. Exclusions apply and an address that exits entirely before the round closes receives no share that round. Small amounts may carry forward. The scanner's pricing thresholds do not control these rounds. Scan payments are separate.

The hook readouts for native ETH were 19,294,564,268,461 wei in pending fees, 19,294,564,268,462 wei in pending creator tax and zero pending buyback. The distributor’s escrow credit and native balance were both zero. Pending accruals establish neither a completed payout nor a future amount. No funds were moved.
