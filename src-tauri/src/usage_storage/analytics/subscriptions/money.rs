//! Exact money arithmetic. Floats appear only in the final display value.

use super::super::super::Error;
use serde::{Deserialize, Serialize};

const OVERFLOW: Error = Error::Invalid("amount out of range");

/// Reduced fraction with a positive denominator.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Ratio {
    num: i128,
    den: i128,
}

impl Ratio {
    pub(super) const ZERO: Self = Self { num: 0, den: 1 };

    pub(super) fn new(num: i128, den: i128) -> Result<Self, Error> {
        if den <= 0 {
            return Err(OVERFLOW);
        }
        let (mut a, mut b) = (num.unsigned_abs(), den.unsigned_abs());
        while b != 0 {
            (a, b) = (b, a % b);
        }
        let divisor = i128::try_from(a).map_err(|_| OVERFLOW)?;
        Ok(Self {
            num: num / divisor,
            den: den / divisor,
        })
    }

    pub(super) fn add(self, other: Self) -> Result<Self, Error> {
        let left = self.num.checked_mul(other.den);
        let right = other.num.checked_mul(self.den);
        let num = left.zip(right).and_then(|(a, b)| a.checked_add(b));
        Self::new(
            num.ok_or(OVERFLOW)?,
            self.den.checked_mul(other.den).ok_or(OVERFLOW)?,
        )
    }

    pub(super) fn sub(self, other: Self) -> Result<Self, Error> {
        self.add(Self {
            num: -other.num,
            den: other.den,
        })
    }

    pub(super) fn mul(self, num: i128, den: i128) -> Result<Self, Error> {
        // Cancel across the factors first to keep intermediates small.
        let a = Self::new(self.num, den)?;
        let b = Self::new(num, self.den)?;
        Self::new(
            a.num.checked_mul(b.num).ok_or(OVERFLOW)?,
            a.den.checked_mul(b.den).ok_or(OVERFLOW)?,
        )
    }

    pub(super) fn is_zero(self) -> bool {
        self.num == 0
    }

    pub(super) fn to_f64(self) -> f64 {
        self.num as f64 / self.den as f64
    }

    /// Nearest integer, halves away from zero.
    fn round(self) -> Result<i64, Error> {
        let whole = self.num / self.den;
        let rest = (self.num % self.den).abs();
        let up = rest >= self.den - rest;
        let step = if up { self.num.signum() } else { 0 };
        i64::try_from(whole + step).map_err(|_| OVERFLOW)
    }
}

/// Parse a plain non-negative decimal without going through a float.
fn decimal(text: &str, max_digits: u32) -> Result<Ratio, Error> {
    const BAD: Error = Error::Invalid("invalid decimal amount");
    let (whole, fraction) = text.split_once('.').unwrap_or((text, "0"));
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    if !digits(whole) || !digits(fraction) {
        return Err(BAD);
    }
    let fraction = fraction.trim_end_matches('0');
    if fraction.len() > max_digits as usize {
        return Err(Error::Invalid("too many decimal places"));
    }
    let num = format!("{whole}{fraction}").parse().map_err(|_| BAD)?;
    Ratio::new(num, 10_i128.pow(fraction.len() as u32))
}

fn valid_currency(code: &str) -> bool {
    code.len() == 3 && code.bytes().all(|b| b.is_ascii_uppercase())
}

/// ISO 4217 minor unit digits. Unlisted codes use two.
fn minor_digits(currency: &str) -> u32 {
    match currency {
        "BIF" | "CLP" | "DJF" | "GNF" | "ISK" | "JPY" | "KMF" | "KRW" | "PYG" | "RWF" | "UGX"
        | "UYI" | "VND" | "VUV" | "XAF" | "XOF" | "XPF" => 0,
        "BHD" | "IQD" | "JOD" | "KWD" | "LYD" | "OMR" | "TND" => 3,
        "CLF" | "UYW" => 4,
        _ => 2,
    }
}

/// Exact amount in ISO 4217 minor units, such as cents.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Money {
    pub amount_minor: i64,
    pub currency: String,
}

impl Money {
    /// Parse user input such as `19.99`. Rejects signs, separators and excess digits.
    pub fn parse(amount: &str, currency: &str) -> Result<Self, Error> {
        if !valid_currency(currency) {
            return Err(Error::Invalid("invalid currency"));
        }
        let digits = minor_digits(currency);
        let minor = decimal(amount.trim(), digits)?.mul(10_i128.pow(digits), 1)?;
        Ok(Self {
            amount_minor: minor.round()?,
            currency: currency.to_owned(),
        })
    }

    pub(super) fn validate(&self) -> Result<(), Error> {
        if self.amount_minor < 0 || !valid_currency(&self.currency) {
            return Err(Error::Invalid("invalid price amount"));
        }
        Ok(())
    }

    /// Amount in major units.
    pub(super) fn exact(&self) -> Result<Exact, Error> {
        Ok(Exact {
            major: Ratio::new(
                self.amount_minor.into(),
                10_i128.pow(minor_digits(&self.currency)),
            )?,
            currency: self.currency.clone(),
        })
    }
}

/// Unrounded intermediate amount in major units.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Exact {
    pub(super) major: Ratio,
    pub(super) currency: String,
}

impl Exact {
    /// Analytics reports dollars as floats. Convert the finished total once, to micro-dollars.
    pub(super) fn usd(value: f64) -> Result<Self, Error> {
        let micros = (value * 1e6).round();
        if !(0. ..=1e18).contains(&micros) {
            return Err(Error::Invalid("invalid usage cost"));
        }
        Ok(Self {
            major: Ratio::new(micros as i128, 1_000_000)?,
            currency: "USD".into(),
        })
    }

    pub(super) fn times(&self, num: i128, den: i128) -> Result<Self, Error> {
        Ok(Self {
            major: self.major.mul(num, den)?,
            currency: self.currency.clone(),
        })
    }

    pub(super) fn amount(&self) -> Result<Amount, Error> {
        let scale = 10_i128.pow(minor_digits(&self.currency));
        Ok(Amount {
            amount_minor: self.major.mul(scale, 1)?.round()?,
            value: self.major.to_f64(),
            currency: self.currency.clone(),
        })
    }

    /// `None` when no caller-supplied rate exists. Inverse rates are not derived.
    pub(super) fn convert(
        &self,
        currency: &str,
        rates: &[ExchangeRate],
    ) -> Result<Option<Self>, Error> {
        if self.currency == currency {
            return Ok(Some(self.clone()));
        }
        let Some(rate) = rates
            .iter()
            .find(|r| r.from == self.currency && r.to == currency)
        else {
            return Ok(None);
        };
        let factor = rate.factor()?;
        Ok(Some(Self {
            major: self.major.mul(factor.num, factor.den)?,
            currency: currency.to_owned(),
        }))
    }
}

/// Calculated amount. `amountMinor` is rounded for display, `value` keeps sub-cent
/// precision in major units. Never feed either back into further sums.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Amount {
    pub amount_minor: i64,
    pub value: f64,
    pub currency: String,
}

/// Units of `to` per one unit of `from`. The caller names where the rate came from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExchangeRate {
    pub from: String,
    pub to: String,
    pub rate: String,
    pub source: String,
    pub as_of_ms: i64,
}

impl ExchangeRate {
    fn factor(&self) -> Result<Ratio, Error> {
        decimal(self.rate.trim(), 12)
    }

    pub(super) fn validate(&self) -> Result<(), Error> {
        if !valid_currency(&self.from)
            || !valid_currency(&self.to)
            || self.from == self.to
            || self.source.trim().is_empty()
            || self.factor()?.is_zero()
        {
            return Err(Error::Invalid("invalid exchange rate"));
        }
        Ok(())
    }
}
