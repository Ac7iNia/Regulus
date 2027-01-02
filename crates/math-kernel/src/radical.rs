//! Scalar expression parser and rational-square certification.
pub use crate::algebraic::basis::{
    intersection_certificate, CommonImage, IntersectionCertificate, JointEmbedding,
};
pub use crate::tower::Real;
use num_rational::BigRational as Q;
use num_traits::{Signed, ToPrimitive};
use std::cell::RefCell;

thread_local! {
    // ABI preflight, construction, display and the next dependent object
    // repeatedly parse the very same sum of radicals. Cache only successful
    // parses of bounded strings, never geometry or approximations.
    static RECENT_RADICALS: RefCell<Vec<(String, Real)>> = const { RefCell::new(Vec::new()) };
}
pub(crate) fn rational_sqrt(v: &Q) -> Option<Q> {
    if v.is_negative() {
        return None;
    }
    let (a, b) = (v.numer().sqrt(), v.denom().sqrt());
    (&a * &a == *v.numer() && &b * &b == *v.denom()).then(|| Q::new(a, b))
}
impl Real {
    pub fn parse(source: &str) -> Result<Self, String> {
        crate::check_scalar_size(source.len())?;
        match source {
            "0" => return Ok(Self::zero()),
            "1" => return Ok(Self::one()),
            _ => (),
        }
        // Normalized rationals emitted by the kernel come back repeatedly
        // for picking, dependent constructions and display. Avoid parsing
        // each as the expression numerator * inverse(denominator).
        let digits = |s: &str| !s.is_empty() && s.bytes().all(|c| c.is_ascii_digit());
        let unsigned = source.strip_prefix('-').unwrap_or(source);
        let ratio = match unsigned.split_once('/') {
            Some((a, b)) => digits(a) && digits(b),
            None => digits(unsigned),
        };
        // The complete source includes the defining polynomial AND root
        // interval. A hit still participates in the ABI common-field check.
        let cache = ratio && source.len() >= 16
            || source.len() >= 64 && (source.contains("sqrt(") || source.contains("alg("))
            || source.len() >= 19 && source.matches("sqrt(").nth(2).is_some();
        if cache {
            if let Some(value) = RECENT_RADICALS.with(|entries| {
                entries
                    .borrow()
                    .iter()
                    .rev()
                    .find(|e| e.0 == source)
                    .map(|e| e.1.clone())
            }) {
                return Ok(value);
            }
        }
        let parsed = if ratio {
            Self::from(super::scalar::rational(source)?)
        } else {
            Parser {
                source: source.as_bytes(),
                at: 0,
                depth: 0,
            }
            .complete()?
            .checked()?
        };
        if cache && parsed.cacheable() {
            RECENT_RADICALS.with(|entries| {
                let mut entries = entries.borrow_mut();
                if entries.len() == 32 {
                    entries.remove(0);
                }
                entries.push((source.to_owned(), parsed.clone()));
            });
        }
        Ok(parsed)
    }
}
struct Parser<'a> {
    source: &'a [u8],
    at: usize,
    depth: usize,
}
impl Parser<'_> {
    fn space(&mut self) {
        while self
            .source
            .get(self.at)
            .is_some_and(u8::is_ascii_whitespace)
        {
            self.at += 1;
        }
    }
    fn take(&mut self, c: u8) -> bool {
        self.space();
        if self.source.get(self.at) == Some(&c) {
            self.at += 1;
            true
        } else {
            false
        }
    }
    fn complete(mut self) -> Result<Real, String> {
        let r = self.sum()?;
        self.space();
        if self.at != self.source.len() {
            Err("unsupported: invalid exact scalar expression".into())
        } else {
            Ok(r)
        }
    }
    fn sum(&mut self) -> Result<Real, String> {
        let mut r = self.product()?;
        loop {
            if self.take(b'+') {
                r = r.add(&self.product()?);
            } else if self.take(b'-') {
                r = r.sub(&self.product()?);
            } else {
                return Ok(r);
            }
        }
    }
    fn product(&mut self) -> Result<Real, String> {
        let mut r = self.unary()?;
        loop {
            if self.take(b'*') {
                r = r.mul(&self.unary()?);
            } else if self.take(b'/') {
                r = r.div(&self.unary()?)?;
            } else {
                return Ok(r);
            }
        }
    }
    fn unary(&mut self) -> Result<Real, String> {
        let mut negative = false;
        let mut count = 0;
        loop {
            if self.take(b'+') {
            } else if self.take(b'-') {
                negative = !negative;
            } else {
                break;
            }
            count += 1;
            if count > 32 {
                return Err("unsupported: scalar unary nesting exceeds 32".into());
            }
        }
        let r = self.atom()?;
        if self.take(b'^') {
            let exponent = self
                .atom()?
                .rational()
                .filter(|v| v.is_integer())
                .and_then(|v| v.to_u32())
                .filter(|v| *v <= 12)
                .ok_or("unsupported: scalar power must be integer 0..12")?;
            // This parser evaluates scalars. Formal monomials have a separate
            // grammar. An unsupported base must not disappear under ^0.
            let r = r.checked()?;
            if exponent == 0 && r.is_zero() {
                return Err("undefined: zero to zero power".into());
            }
            let mut p = Real::one();
            for _ in 0..exponent {
                p = p.mul(&r);
            }
            Ok(if negative { p.neg() } else { p })
        } else {
            Ok(if negative { r.neg() } else { r })
        }
    }
    fn atom(&mut self) -> Result<Real, String> {
        self.depth += 1;
        if self.depth > 32 {
            return Err("unsupported: scalar nesting exceeds 32".into());
        }
        self.space();
        if let Some(body) = self.source[self.at..].strip_prefix(b"alg(") {
            let end = body
                .iter()
                .position(|&c| c == b')')
                .ok_or("unsupported: missing scalar parenthesis")?;
            self.at += 5 + end;
            self.depth -= 1;
            return Real::algebraic(
                std::str::from_utf8(&body[..end]).map_err(|_| "unsupported: invalid scalar")?,
            );
        }
        let root = self.source[self.at..].starts_with(b"sqrt");
        if root {
            self.at += 4;
        }
        let result = if root || self.take(b'(') {
            if root && !self.take(b'(') {
                return Err("unsupported: sqrt requires parentheses".into());
            }
            let r = self.sum()?;
            if !self.take(b')') {
                return Err("unsupported: missing scalar parenthesis".into());
            }
            if root {
                r.sqrt_checked()?
            } else {
                r
            }
        } else {
            let start = self.at;
            while self
                .source
                .get(self.at)
                .is_some_and(|c| c.is_ascii_digit() || *c == b'.')
            {
                self.at += 1;
            }
            let s = std::str::from_utf8(&self.source[start..self.at])
                .map_err(|_| "unsupported: invalid scalar")?;
            super::scalar::rational(s)?.into()
        };
        self.depth -= 1;
        Ok(result)
    }
}
