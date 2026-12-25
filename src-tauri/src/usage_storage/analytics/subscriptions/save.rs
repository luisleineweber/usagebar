//! One save from the UI. All of its records are stored, or none.

use super::{
    BillingCycle, Charge, Evidence, Money, Plan, PriceEntry, Subscription, iso_date, write_plan,
    write_price, write_subscription,
};
use crate::usage_storage::{Error, Store};
use jiff::civil::Date;
use serde::Deserialize;

/// The amount is still user text. Only `Money::parse` converts it.
#[derive(Debug, Deserialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum ChargeInput {
    Known {
        amount: String,
        currency: String,
        cycle: BillingCycle,
    },
    Unknown,
    Unsupported,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PriceInput {
    #[serde(with = "iso_date")]
    pub effective_date: Date,
    pub charge: ChargeInput,
    pub evidence: Evidence,
}

impl PriceInput {
    fn entry(&self) -> Result<PriceEntry, Error> {
        Ok(PriceEntry {
            effective_date: self.effective_date,
            charge: match &self.charge {
                ChargeInput::Known {
                    amount,
                    currency,
                    cycle,
                } => Charge::Known {
                    price: Money::parse(amount, currency)?,
                    cycle: *cycle,
                },
                ChargeInput::Unknown => Charge::Unknown,
                ChargeInput::Unsupported => Charge::Unsupported,
            },
            evidence: self.evidence.clone(),
        })
    }
}

/// `SaveRequest` in src/lib/subscription-contract.ts.
#[derive(Debug, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum SaveRequest {
    Subscription {
        plan: Plan,
        price: Option<PriceInput>,
        subscription: Subscription,
    },
    Plan {
        plan: Plan,
        price: Option<PriceInput>,
    },
    Price {
        plan_id: String,
        price: PriceInput,
    },
}

impl Store {
    pub fn save(&mut self, request: &SaveRequest) -> Result<(), Error> {
        let tx = self.0.transaction()?;
        match request {
            SaveRequest::Subscription { plan, price, .. } | SaveRequest::Plan { plan, price } => {
                write_plan(&tx, plan)?;
                if let Some(price) = price {
                    write_price(&tx, &plan.id, &price.entry()?)?;
                }
            }
            SaveRequest::Price { plan_id, price } => write_price(&tx, plan_id, &price.entry()?)?,
        }
        if let SaveRequest::Subscription {
            plan, subscription, ..
        } = request
        {
            if subscription.plan_id != plan.id {
                return Err(Error::Invalid("subscription belongs to another plan"));
            }
            write_subscription(&tx, subscription)?;
        }
        tx.commit()?;
        Ok(())
    }
}
