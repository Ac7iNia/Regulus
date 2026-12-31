use crate::radical::Real;
use num_bigint::BigInt;
use num_rational::BigRational;
use num_traits::Zero;

/// Exact complex scalars over supported real coefficient fields, containing Q(i).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Complex {
    pub re: Real,
    pub im: Real,
}

pub(crate) fn rational(text: &str) -> Result<BigRational, String> {
    let text = text.trim();
    crate::check_scalar_size(text.len())?;
    let integer = |value: &str| {
        value
            .parse::<BigInt>()
            .map_err(|_| "unsupported: expected integer, fraction or decimal".to_string())
    };
    if let Some((a, b)) = text.split_once('/') {
        let denominator = integer(b)?;
        if denominator.is_zero() {
            return Err("undefined: zero denominator".into());
        }
        Ok(BigRational::new(integer(a)?, denominator))
    } else if let Some((a, b)) = text.split_once('.') {
        if b.is_empty() || !b.bytes().all(|c| c.is_ascii_digit()) {
            return Err("unsupported: invalid decimal".into());
        }
        let negative = a.starts_with('-');
        let whole = if a.is_empty() || a == "-" || a == "+" {
            BigInt::zero()
        } else {
            integer(a)?
        };
        let denominator = BigInt::from(10u8).pow(b.len() as u32);
        let numerator = whole * &denominator + if negative { -integer(b)? } else { integer(b)? };
        Ok(BigRational::new(numerator, denominator))
    } else {
        Ok(BigRational::from_integer(integer(text)?))
    }
}

impl Complex {
    pub(crate) fn checked(self) -> Result<Self, String> {
        Ok(Self {
            re: self.re.checked()?,
            im: self.im.checked()?,
        })
    }

    pub fn parse(re: &str, im: &str) -> Result<Self, String> {
        Ok(Self {
            re: Real::parse(re)?,
            im: Real::parse(im)?,
        })
    }
    pub fn zero() -> Self {
        Self {
            re: Real::zero(),
            im: Real::zero(),
        }
    }
    pub fn one() -> Self {
        Self {
            re: Real::one(),
            im: Real::zero(),
        }
    }
    pub fn is_zero(&self) -> bool {
        self.re.is_zero() && self.im.is_zero()
    }
    pub fn conjugate(&self) -> Self {
        Self {
            re: self.re.clone(),
            im: self.im.neg(),
        }
    }
    pub fn add(&self, b: &Self) -> Self {
        Self {
            re: self.re.add(&b.re),
            im: self.im.add(&b.im),
        }
    }
    pub fn sub(&self, b: &Self) -> Self {
        Self {
            re: self.re.sub(&b.re),
            im: self.im.sub(&b.im),
        }
    }
    pub fn mul(&self, b: &Self) -> Self {
        if self.im.is_zero() && b.im.is_zero() {
            return Self {
                re: self.re.mul(&b.re),
                im: Real::zero(),
            };
        }
        Self {
            re: self.re.mul(&b.re).sub(&self.im.mul(&b.im)),
            im: self.re.mul(&b.im).add(&self.im.mul(&b.re)),
        }
    }
    pub fn div(&self, b: &Self) -> Result<Self, String> {
        if b.is_zero() {
            return Err("undefined: division by zero".into());
        }
        // In particular, avoid squaring and then inverting a sum of face
        // radicals when dividing homogeneous real coordinates by W.
        if b.im.is_zero() {
            return Ok(Self {
                re: self.re.div(&b.re)?,
                im: if self.im.is_zero() {
                    Real::zero()
                } else {
                    self.im.div(&b.re)?
                },
            });
        }
        let norm = b.re.mul(&b.re).add(&b.im.mul(&b.im));
        let numerator = self.mul(&b.conjugate());
        Ok(Self {
            re: numerator.re.div(&norm)?,
            im: numerator.im.div(&norm)?,
        })
    }
}
