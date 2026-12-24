use super::Error;
use jiff::{Timestamp, ToSpan, civil::Date, tz::TimeZone};
use std::ops::Range;

#[derive(Clone, Copy)]
pub enum Period {
    Today,
    Yesterday,
    CurrentWeek,
    PreviousWeek,
    CurrentMonth,
    PreviousMonth,
    Last7,
    Last30,
    Last90,
    Custom { first: Date, last: Date },
}

pub fn bounds(period: Period, now_ms: i64, zone: &TimeZone) -> Result<Range<i64>, Error> {
    let calculate = || -> Result<_, jiff::Error> {
        let today = Timestamp::from_millisecond(now_ms)?
            .to_zoned(zone.clone())
            .date();
        let monday =
            today.checked_sub(i64::from(today.weekday().to_monday_zero_offset()).days())?;
        let month = today.first_of_month();
        let midnight = |date: Date| {
            date.at(0, 0, 0, 0)
                .to_zoned(zone.clone())
                .map(|z| z.timestamp().as_millisecond())
        };
        let (first, end) = match period {
            Period::Today => (today, now_ms),
            Period::Yesterday => (today.yesterday()?, midnight(today)?),
            Period::CurrentWeek => (monday, now_ms),
            Period::PreviousWeek => (monday.checked_sub(7.days())?, midnight(monday)?),
            Period::CurrentMonth => (month, now_ms),
            Period::PreviousMonth => (month.yesterday()?.first_of_month(), midnight(month)?),
            Period::Last7 => (today.checked_sub(6.days())?, now_ms),
            Period::Last30 => (today.checked_sub(29.days())?, now_ms),
            Period::Last90 => (today.checked_sub(89.days())?, now_ms),
            Period::Custom { first, last } => (first, midnight(last.tomorrow()?)?),
        };
        Ok(midnight(first)?..end)
    };
    let range = calculate().map_err(|_| Error::Invalid("calendar out of range"))?;
    if range.start > range.end || matches!(period,Period::Custom{first,last} if first>last) {
        return Err(Error::Invalid("reversed calendar range"));
    }
    Ok(range)
}
