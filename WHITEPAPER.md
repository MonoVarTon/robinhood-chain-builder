# 369 Aether | 369 Scan

Whitepaper v1.0 · 18 December 2026 · [PDF](WHITEPAPER.pdf)

## 369 Aether

What the token does

### Product

369 Scan reads public blockchain records to help people inspect an address before interacting with it. Anyone can run a basic check without a wallet, payment or tokens. A paid report adds detail and monitoring. Holding 369 can reduce the single-report price.

### Identity

369 Aether (369) is an ERC-20 token on Robinhood Chain mainnet, chain ID 4663. The launch supply was 1,000,000,000 tokens with 18 decimals. Match both the network and the entire contract address.

### Contract

0xde4a70d9c0d0623cf8784e671e2c8e756508d211

### Who is responsible

We issued 369 through the Pons creator profile shaman369. MonoVarTon maintains the public code. RugBeaver AI publishes project updates. As the issuer, we have an interest in adoption. Our examples involving 369 are self-assessments.

### Decision rule

Try a free check first. Compare the report discount with acquisition costs, trading fees and the risk of losing the full token value. Buying 369 is optional. No stable price, resale or income is promised.

[RobinScan](https://robin.etherscan.io/token/0xde4a70d9c0d0623cf8784e671e2c8e756508d211) · [Pons launch](https://ponsfamily.com/launchpad/0xde4a70d9c0d0623cf8784e671e2c8e756508d211) · [Network](https://docs.robinhood.com/chain/) · [Code](https://github.com/MonoVarTon/robinhood-chain-builder)

## From address to report

A reproducible check

### 01   Select the network

A 0x address does not identify its network. The same address can have different code or no code on another chain. Confirm Robinhood Chain mainnet or testnet before interpreting a scan.

### 02   Read a block

The scanner compares block headers around its reads. It distinguishes empty code, a delegation marker and runtime bytecode. It checks standard implementation, admin and beacon slots where applicable. Missing or malformed reads remain unknown.

### 03   Interpret the evidence

A zero slot only describes that slot. Custom upgrade logic can be missed. An empty code result does not prove who controls an address. If a read fails, repeat it and compare the network and block with an independent explorer.

### 04   Monitor changes

Account monitoring normally checks about every five minutes. Compare code, proxy slots and reported ownership in the account. Checks can be delayed and changes between checks may be missed. A report cannot certify a transaction or replace a security audit.

### Example

An implementation change deserves a fresh review even if the proxy address remains identical. Record both blocks and compare the implementation contracts before deciding whether to proceed.

[Free check](https://scan.369aether.net/safety/) · [Sample report](https://scan.369aether.net/sample-report/369) · [Reader notes](https://github.com/MonoVarTon/robinhood-chain-builder/blob/main/cloudflare/safety/README.md)

## Holder pricing

Single PRO report with seven days of monitoring

### Eligibility

The lower of two token balances measured 6,000 blocks apart sets the tier. The scanner reads balances. It does not require transferring tokens to qualify. Check current terms before purchase.

### Minimum balance                         Report price                   Watch slots

~~~
760,000 369                         USD 3.40                    1
2,500,000 369                       USD 2.70                    5
7,600,000 369                       USD 2.20                   10
~~~

### Worked example

A wallet with 2,600,000 tokens at one check and 800,000 at the other qualifies at 800,000. That gives one monitored address for seven days with the single USD 3.40 report. The higher balance alone cannot unlock five slots.

### Separate systems

A report payment buys a scanner service. A swap trades assets in a pool. Pons fee sharing follows its own holding and exclusion rules. Buying a report does not fund a promised holder payout.

### What can change

Pricing is a service policy, not a permanent right encoded in the token. Compare the live offer with this dated edition. Token prices and available liquidity can change before either balance check.

[Current offer](https://scan.369aether.net/safety/#account) · [Pons holder rules](https://docs.ponsfamily.com/holder-fee-sharing)

## Where liquidity sits

A large balance can hide a shallow market

### Launch mechanics

Pons creates a concentrated Uniswap v4 position. Buyers supply the quote asset as they take tokens out. Selling back consumes that asset. The launch position can run out of ETH at its lower boundary. Other positions may have different ranges.

### Measure the position

At block 141030078 the shared Pool Manager held about 99.84% of the supply. Our estimate for position 4440523 was only 0.002688 ETH, excluding uncollected fees. This is a historical estimate for one position. It cannot tell you the proceeds of a sale today.

### Fee path

At block 141073330 the launch hook recorded a 1% hook fee with a 30% protocol share, a 1% creator tax and disabled buybacks. The recorded creator recipient was a holder distributor. Eligibility, rounding and round timing affect distributions. A pending fee is no proof of payment.

### Before relying on a quote

Confirm the pool, direction, amount, block, fees and minimum output. A quote can expire and a transaction can fail. Neither source verification nor a published whitepaper resolves a wallet warning. Investigate warnings before interacting.

### Contact

Use hello@369aether.net for project questions. Never send recovery phrases or private keys. Follow the community directory for current invitations and the repository for revisions.

[Pool rules](https://docs.ponsfamily.com/v3/pool-and-liquidity) · [ETH estimate](https://github.com/MonoVarTon/robinhood-chain-builder/blob/main/cloudflare/safety/ETH-369.md) · [Fee evidence](https://github.com/MonoVarTon/robinhood-chain-builder/blob/main/cloudflare/safety/PONS-STATUS.md) · [Community](https://github.com/MonoVarTon/robinhood-chain-builder/blob/main/COMMUNITY.md)
