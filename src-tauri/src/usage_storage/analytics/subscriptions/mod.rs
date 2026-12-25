//! Local subscription records, cost and value reports, and plan simulation.
//! Reads stored history and caller-supplied rows. No probes and no price lookups.

mod billing;
mod money;
mod report;
mod save;
mod simulation;
#[cfg(test)]
mod tests;

use super::super::{Error, Format, ProviderInstanceRef, Source, Store, scope};
pub use billing::{BillingCycle, CycleUnit};
use jiff::{civil::Date, tz::TimeZone};
pub use money::{Amount, ExchangeRate, Money};
pub use report::*;
use rusqlite::{Connection, OptionalExtension, params};
pub use save::{ChargeInput, PriceInput, SaveRequest};
use serde::{Deserialize, Serialize};
pub use simulation::*;

/// Plan limits and prices need a named origin. Manual input is its own evidence;
/// a provider or published value also needs a reference such as a pricing page URL.
/// Never store credentials in the reference.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Evidence {
    pub source: Source,
    pub reference: Option<String>,
    pub observed_at_ms: i64,
}

impl Evidence {
    fn validate(&self) -> Result<(), Error> {
        let referenced = self
            .reference
            .as_deref()
            .is_some_and(|r| !r.trim().is_empty());
        match self.source {
            Source::Manual => (),
            Source::Provider if referenced => (),
            _ => return Err(Error::Invalid("unsourced plan data")),
        }
        if self.observed_at_ms < 0 {
            return Err(Error::Invalid("negative observation time"));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum LimitValue {
    Known { limit: f64, format: Format },
    Unlimited,
    Unknown,
    Unsupported,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanLimit {
    /// Same stable window ID as the stored quota history.
    pub window_id: String,
    pub period_duration_ms: Option<i64>,
    pub value: LimitValue,
    pub evidence: Evidence,
}

/// User-defined plan of one provider. Subscriptions and alternatives share this type.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub id: String,
    pub provider_id: String,
    pub name: String,
    pub limits: Vec<PlanLimit>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum Charge {
    /// A known zero is a free plan, not missing data.
    Known {
        price: Money,
        cycle: BillingCycle,
    },
    Unknown,
    /// The plan has no recurring price, such as pay as you go.
    Unsupported,
}

/// One price history entry. Applies from its effective date until the next one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PriceEntry {
    #[serde(with = "iso_date")]
    pub effective_date: Date,
    pub charge: Charge,
    pub evidence: Evidence,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Subscription {
    pub id: String,
    pub instance: ProviderInstanceRef,
    pub plan_id: String,
    #[serde(with = "iso_date")]
    pub start_date: Date,
    /// First day without the subscription.
    #[serde(default, with = "optional_iso_date")]
    pub end_date: Option<Date>,
    /// Any known renewal, past or future.
    #[serde(default, with = "optional_iso_date")]
    pub renewal_date: Option<Date>,
    /// IANA name. Decides on which local day a renewal falls.
    pub time_zone: String,
}

impl Subscription {
    fn zone(&self) -> Result<TimeZone, Error> {
        TimeZone::get(&self.time_zone).map_err(|_| Error::Invalid("unknown time zone"))
    }
}

pub(crate) mod iso_date {
    use jiff::civil::Date;
    use serde::{Deserialize, Deserializer, Serializer, de::Error};

    pub fn serialize<S: Serializer>(date: &Date, to: S) -> Result<S::Ok, S::Error> {
        to.collect_str(date)
    }
    pub fn deserialize<'de, D: Deserializer<'de>>(from: D) -> Result<Date, D::Error> {
        String::deserialize(from)?.parse().map_err(D::Error::custom)
    }
}

mod optional_iso_date {
    use jiff::civil::Date;
    use serde::{Deserialize, Deserializer, Serialize, Serializer, de::Error};

    pub fn serialize<S: Serializer>(date: &Option<Date>, to: S) -> Result<S::Ok, S::Error> {
        date.map(|d| d.to_string()).serialize(to)
    }
    pub fn deserialize<'de, D: Deserializer<'de>>(from: D) -> Result<Option<Date>, D::Error> {
        Option::<String>::deserialize(from)?
            .map(|text| text.parse().map_err(D::Error::custom))
            .transpose()
    }
}

fn required(text: &str) -> Result<(), Error> {
    if text.trim().is_empty() {
        return Err(Error::Invalid("empty subscription field"));
    }
    Ok(())
}

fn stored_date(text: &str) -> Result<Date, Error> {
    text.parse()
        .map_err(|_| Error::Invalid("invalid stored date"))
}

impl Store {
    /// Create or update a plan. Its provider is fixed. Record prices separately.
    pub fn save_plan(&mut self, plan: &Plan) -> Result<(), Error> {
        write_plan(&self.0, plan)
    }

    /// All plans of a provider, including alternatives the user is not subscribed to.
    pub fn plans(&self, provider: &str) -> Result<Vec<Plan>, Error> {
        let mut plans = self.all_plans()?;
        plans.retain(|plan| plan.provider_id == provider.trim());
        Ok(plans)
    }

    pub fn all_plans(&self) -> Result<Vec<Plan>, Error> {
        let mut stmt = self.0.prepare(
            "SELECT id, provider, name, limits FROM subscription_plan ORDER BY name, id",
        )?;
        let mut rows = stmt.query([])?;
        let mut plans = Vec::new();
        while let Some(row) = rows.next()? {
            plans.push(read_plan(row)?);
        }
        Ok(plans)
    }

    fn plan(&self, id: &str) -> Result<Plan, Error> {
        read_plan_by_id(&self.0, id)
    }

    /// Append to the price history. A later observation for the same effective date
    /// corrects or reconfirms the earlier one, which stays stored.
    pub fn record_price(&mut self, plan_id: &str, entry: &PriceEntry) -> Result<(), Error> {
        write_price(&self.0, plan_id, entry)
    }

    /// Full price history, ordered by effective date and then by observation.
    pub fn prices(&self, plan_id: &str) -> Result<Vec<PriceEntry>, Error> {
        let mut stmt = self.0.prepare(
            "SELECT price FROM subscription_price WHERE plan_id=?
             ORDER BY effective_date, observed_ms",
        )?;
        let mut rows = stmt.query([plan_id])?;
        let mut prices = Vec::new();
        while let Some(row) = rows.next()? {
            prices.push(serde_json::from_str(&row.get::<_, String>(0)?)?);
        }
        Ok(prices)
    }

    /// Create or correct a subscription. To change plans, end it and create another,
    /// so past costs keep the old plan. One account has one subscription at a time.
    pub fn save_subscription(&mut self, value: &Subscription) -> Result<(), Error> {
        let tx = self.0.transaction()?;
        write_subscription(&tx, value)?;
        tx.commit()?;
        Ok(())
    }

    /// Current and past subscriptions of one account.
    pub fn subscriptions(
        &self,
        instance: &ProviderInstanceRef,
    ) -> Result<Vec<Subscription>, Error> {
        let (provider, account) = scope(instance)?;
        let mut stmt = self.0.prepare(
            "SELECT id, plan_id, start_date, end_date, renewal_date, time_zone, provider, instance
             FROM subscription WHERE provider=? AND instance=? ORDER BY start_date",
        )?;
        let mut rows = stmt.query([provider, account])?;
        let mut found = Vec::new();
        while let Some(row) = rows.next()? {
            found.push(read_subscription(row)?);
        }
        Ok(found)
    }

    /// Every subscription of every account.
    pub fn all_subscriptions(&self) -> Result<Vec<Subscription>, Error> {
        let mut stmt = self.0.prepare(
            "SELECT id, plan_id, start_date, end_date, renewal_date, time_zone, provider, instance
             FROM subscription ORDER BY provider, instance, start_date",
        )?;
        let mut rows = stmt.query([])?;
        let mut found = Vec::new();
        while let Some(row) = rows.next()? {
            found.push(read_subscription(row)?);
        }
        Ok(found)
    }

    pub(crate) fn subscription(&self, id: &str) -> Result<Subscription, Error> {
        let mut stmt = self.0.prepare(
            "SELECT id, plan_id, start_date, end_date, renewal_date, time_zone, provider, instance
             FROM subscription WHERE id=?",
        )?;
        let mut rows = stmt.query([id])?;
        read_subscription(rows.next()?.ok_or(Error::Invalid("unknown subscription"))?)
    }
}

// Writers take a connection, so that one transaction can hold several of them.

fn write_plan(db: &Connection, plan: &Plan) -> Result<(), Error> {
    for text in [&plan.id, &plan.provider_id, &plan.name] {
        required(text)?;
    }
    for (index, limit) in plan.limits.iter().enumerate() {
        required(&limit.window_id)?;
        limit.evidence.validate()?;
        if limit.period_duration_ms.is_some_and(|ms| ms <= 0)
            || matches!(limit.value, LimitValue::Known { limit, .. }
                if !limit.is_finite() || limit <= 0.)
            || plan.limits[..index]
                .iter()
                .any(|other| other.window_id == limit.window_id)
        {
            return Err(Error::Invalid("invalid plan limit"));
        }
    }
    let changed = db.execute(
        "INSERT INTO subscription_plan(id, provider, name, limits) VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, limits=excluded.limits
         WHERE provider=excluded.provider",
        params![
            plan.id,
            plan.provider_id.trim(),
            plan.name,
            serde_json::to_string(&plan.limits)?
        ],
    )?;
    if changed == 0 {
        return Err(Error::Invalid("plan belongs to another provider"));
    }
    Ok(())
}

fn read_plan_by_id(db: &Connection, id: &str) -> Result<Plan, Error> {
    let mut stmt =
        db.prepare("SELECT id, provider, name, limits FROM subscription_plan WHERE id=?")?;
    let mut rows = stmt.query([id])?;
    read_plan(rows.next()?.ok_or(Error::Invalid("unknown plan"))?)
}

fn write_price(db: &Connection, plan_id: &str, entry: &PriceEntry) -> Result<(), Error> {
    entry.evidence.validate()?;
    if let Charge::Known { price, cycle } = &entry.charge {
        price.validate()?;
        if cycle.count == 0 {
            return Err(Error::Invalid("empty billing cycle"));
        }
    }
    read_plan_by_id(db, plan_id)?;
    let json = serde_json::to_string(entry)?;
    let key = params![
        plan_id,
        entry.effective_date.to_string(),
        entry.evidence.observed_at_ms,
        json
    ];
    let inserted = db.execute(
        "INSERT INTO subscription_price(plan_id, effective_date, observed_ms, price)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(plan_id, effective_date, observed_ms) DO NOTHING",
        key,
    )?;
    if inserted == 0 {
        let same: bool = db.query_row(
            "SELECT price=?4 FROM subscription_price
             WHERE plan_id=?1 AND effective_date=?2 AND observed_ms=?3",
            key,
            |row| row.get(0),
        )?;
        if !same {
            return Err(Error::Invalid("conflicting price observation"));
        }
    }
    Ok(())
}

fn write_subscription(db: &Connection, value: &Subscription) -> Result<(), Error> {
    required(&value.id)?;
    value.zone()?;
    let (provider, account) = scope(&value.instance)?;
    if value.end_date.is_some_and(|end| end <= value.start_date) {
        return Err(Error::Invalid("reversed subscription dates"));
    }
    if read_plan_by_id(db, &value.plan_id)?.provider_id != provider {
        return Err(Error::Invalid("plan belongs to another provider"));
    }
    let previous: Option<(String, String, String)> = db
        .query_row(
            "SELECT provider, instance, plan_id FROM subscription WHERE id=?",
            [&value.id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()?;
    if previous.is_some_and(|(p, i, plan)| {
        (p.as_str(), i.as_str(), &plan) != (provider, account, &value.plan_id)
    }) {
        return Err(Error::Invalid("subscription scope is fixed"));
    }
    let start = value.start_date.to_string();
    let end = value.end_date.map(|d| d.to_string());
    let overlaps: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM subscription
         WHERE provider=?1 AND instance=?2 AND id<>?3
         AND (end_date IS NULL OR end_date>?4) AND (?5 IS NULL OR start_date<?5))",
        params![provider, account, value.id, start, end],
        |row| row.get(0),
    )?;
    if overlaps {
        return Err(Error::Invalid("overlapping subscriptions"));
    }
    db.execute(
        "INSERT INTO subscription(id, provider, instance, plan_id, start_date,
            end_date, renewal_date, time_zone) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET start_date=excluded.start_date,
            end_date=excluded.end_date, renewal_date=excluded.renewal_date,
            time_zone=excluded.time_zone",
        params![
            value.id,
            provider,
            account,
            value.plan_id,
            start,
            end,
            value.renewal_date.map(|d| d.to_string()),
            value.time_zone
        ],
    )?;
    Ok(())
}

fn read_plan(row: &rusqlite::Row) -> Result<Plan, Error> {
    Ok(Plan {
        id: row.get(0)?,
        provider_id: row.get(1)?,
        name: row.get(2)?,
        limits: serde_json::from_str(&row.get::<_, String>(3)?)?,
    })
}

fn read_subscription(row: &rusqlite::Row) -> Result<Subscription, Error> {
    let optional = |text: Option<String>| text.as_deref().map(stored_date).transpose();
    let instance: String = row.get(7)?;
    Ok(Subscription {
        id: row.get(0)?,
        plan_id: row.get(1)?,
        start_date: stored_date(&row.get::<_, String>(2)?)?,
        end_date: optional(row.get(3)?)?,
        renewal_date: optional(row.get(4)?)?,
        time_zone: row.get(5)?,
        instance: ProviderInstanceRef {
            provider_id: row.get(6)?,
            instance_id: (!instance.is_empty()).then_some(instance),
        },
    })
}
