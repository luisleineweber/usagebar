# Rust subscription engine

Use `usage_storage::analytics::subscriptions` on a worker. It stores plans, prices and subscriptions in the existing `quota-history.sqlite3` and evaluates them against analytics rows and stored quota cycles. It never probes a provider or looks up a price. UsageBar ships no plan prices.

The commands `get_subscriptions`, `save_subscription` and `compare_subscription_plan` use it. See [usage-data.md](usage-data.md). Reports cover the current month in the zone of each subscription. Prices and limits count as stale after 180 days. The host has no exchange rates and no producer that states full coverage, so `inactive` cannot occur yet and confidence stays low.

## Records

- `Plan` is a user-defined plan of one provider with optional limits. Alternatives are plans without a subscription. Every price and limit carries `Evidence`: source, reference and observation time. Only `manual` and `provider` are accepted, and `provider` needs a reference. Never put credentials, tokens or account labels in it.
- `record_price` appends to the price history. An entry applies from `effectiveDate` until the next one and carries its own billing cycle. A later observation for the same date corrects or reconfirms it. Older observations stay stored.
- `Subscription` links one provider instance to a plan. `endDate` is the first day without it. `renewalDate` is any known renewal. To change plans, end the subscription and create another, so past costs keep the old plan. Overlapping subscriptions for one instance are rejected. If a discount applies to one account only, give it its own plan.

`Store::save` stores plan, price and subscription of one form in one transaction. It passes the amount through `Money::parse`. It takes a plain decimal such as `19.99` and an ISO 4217 code, and rejects excess decimals.

## Money

Prices are integer minor units. Sums and shares are exact fractions, rounded once on output. `amountMinor` is rounded to the minor unit. `value` is an approximate number in major units, for display of sub-cent results. Do not add up either.

Day and week cycles convert to months with the mean Gregorian year of 365.2425 days. `periodCost` charges each day its share of that calendar month, so a full month costs exactly one monthly price. It spreads cost evenly and does not reproduce invoices.

Currencies never mix without an `ExchangeRate` from the caller, given as a decimal string with a source and date. Inverse rates are not derived. One rate applies to the whole period, and the report echoes it.

## Renewals

Renewals count from the anchor, not from the previous renewal. January 31 renews on February 29, then March 31. If `renewalDate` lies on the cycle of `startDate`, the start date is the anchor, so a clamped February date keeps the 31st. `atMs` is the start of the local day in the subscription time zone. The exact time is unknown.

## Reading a report

- `apiEquivalentCost` is the estimated list-price value from `costUsd`. The producer has already applied model and cache prices. It is not money saved. `apiEquivalentMultiplier` divides it by the subscription cost of the same days. `chargedCostUsd` is separate and never derived.
- `value` and `plan` match `SubscriptionValue` and `SubscriptionPlan` in `src/lib/domain.ts`. `value` is estimated only for one completed, fully subscribed calendar month. `plan` is null without a price entry, because no provenance exists.
- An unavailable metric names its reason. Known zero stays a value. A stale price keeps its value, but `price.state` is `stale` and confidence is low. The simulation withholds its price difference instead.
- Days with known zero usage are not active. This is stricter than `activeDays` in analytics, which counts days with rows.
- `inactive` requires fresh `provider` coverage of every subscribed day, no contradicting quota use and no suppressed rows. Missing rows, local coverage or stale data give `unknown`.
- Analytics drops a whole local row when a provider row overlaps part of it. If `overlappingLocalRows` is above zero, or coverage has gaps, `usageMayBeUnderstated` is true. Usage and multiplier are then lower bounds and costs per unit are upper bounds. Suppressed rows also set confidence to low. If `crossesBoundary` is true, a row contributed its whole amount from outside the period, so usage can also be too high.
- `utilization` averages completed quota cycles with evidence, using the last sample before each reset. Compare `completedCycles` with `possibleCycles` before relying on it.

## Plan simulation

`simulate_plan` replays stored provider quota samples against another plan of the same provider. It needs a limit for every window of either plan and every requested window, with the same unit and duration as the history. Percentages never compare, because each plan has its own denominator. A window needs three completed cycles and half of the possible ones.

If one window is unavailable or insufficient, so is the overall `impact`. The price difference stands on its own. `unresolvedCycles` counts cycles that exhausted the current plan without reaching the other limit. Demand beyond that point is unknown, so confidence is low. Each result lists its assumptions. It contains no recommendation, and a lower price without an estimated impact supports none.

## Existing settings

UsageBar has no subscription price setting to migrate. `modelPriceOverrides` in `src/lib/report-pricing.ts` holds API prices per million tokens for the usage report. It is not a plan price and must stay separate. These overrides exist only in the frontend, so `apiEquivalentCost` does not reflect them.

## Schema

Migration `002.sql` adds `subscription_plan`, `subscription_price` and `subscription`, and sets `user_version` to 2. It does not touch quota rows. A build that knows only version 1 refuses the upgraded file. `prune` leaves subscription records alone.

## Verification

Run `cargo test -j 2 --manifest-path src-tauri/Cargo.toml --lib usage_storage`.
