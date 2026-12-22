//! Calendar arithmetic for billing cycles.

use super::super::super::Error;
use super::money::Exact;
use jiff::{ToSpan, civil::Date, tz::TimeZone};
use serde::{Deserialize, Serialize};

const RANGE: Error = Error::Invalid("calendar out of range");

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CycleUnit {
    Day,
    Week,
    Month,
    Year,
}

/// One charge every `count` units.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BillingCycle {
    pub unit: CycleUnit,
    pub count: u16,
}

impl BillingCycle {
    /// Months or days between charges.
    fn step(self) -> (bool, i64) {
        let count = i64::from(self.count);
        match self.unit {
            CycleUnit::Day => (false, count),
            CycleUnit::Week => (false, count * 7),
            CycleUnit::Month => (true, count),
            CycleUnit::Year => (true, count * 12),
        }
    }

    /// Day and week cycles use the mean Gregorian year of 365.2425 days.
    pub(super) fn monthly(self, price: &Exact) -> Result<Exact, Error> {
        match self.step() {
            (true, months) => price.times(1, months.into()),
            (false, days) => price.times(3_652_425, 120_000 * i128::from(days)),
        }
    }

    /// Always counted from the anchor, so January 31 renews on March 31 after February.
    fn date(self, anchor: Date, index: i64) -> Result<Date, Error> {
        let (monthly, step) = self.step();
        let amount = step.checked_mul(index).ok_or(RANGE)?;
        let span = if monthly {
            jiff::Span::new().try_months(amount)
        } else {
            jiff::Span::new().try_days(amount)
        };
        anchor
            .checked_add(span.map_err(|_| RANGE)?)
            .map_err(|_| RANGE)
    }

    /// First cycle date on or after `day`, before or after the anchor.
    pub(super) fn next(self, anchor: Date, day: Date) -> Result<Date, Error> {
        let (monthly, step) = self.step();
        let distance = if monthly {
            (i64::from(day.year()) - i64::from(anchor.year())) * 12 + i64::from(day.month())
                - i64::from(anchor.month())
        } else {
            i64::from(anchor.until(day).map_err(|_| RANGE)?.get_days())
        };
        let mut index = distance.div_euclid(step);
        let mut date = self.date(anchor, index)?;
        while date < day {
            index += 1;
            date = self.date(anchor, index)?;
        }
        Ok(date)
    }

    /// A renewal on February 28 of a subscription started on the 31st keeps the 31st.
    pub(super) fn anchor(self, start: Date, renewal: Date) -> Result<Date, Error> {
        Ok(if self.next(start, renewal)? == renewal {
            start
        } else {
            renewal
        })
    }
}

pub(super) fn midnight(date: Date, zone: &TimeZone) -> Result<i64, Error> {
    date.at(0, 0, 0, 0)
        .to_zoned(zone.clone())
        .map(|z| z.timestamp().as_millisecond())
        .map_err(|_| RANGE)
}

pub(super) fn tomorrow(date: Date) -> Result<Date, Error> {
    date.checked_add(1.day()).map_err(|_| RANGE)
}
