//! Directed dyadic intervals for one selected real embedding and all its
//! positive square roots. All endpoints in one pass have denominator 2^p.
//! This is an optional enclosure, never a replacement for exact equality.
use super::{BigInt, One, Real, ToPrimitive, Value, Zero, Q};
use num_integer::Integer;

pub(crate) const INTERVAL_BITS: usize = 1024;
const MAX_WORK: usize = 2048;
// The public precision remains capped at 1024 bits. An algebraic
// coordinate map may consume another whole coefficient's worth of bits.
const ALGEBRAIC_WORK: usize = MAX_WORK + 8192;
const MAX_MAGNITUDE: u64 = 16384;

struct Span {
    lo: BigInt,
    hi: BigInt,
}

impl Span {
    // The rounding boundary between f64::MAX and infinity is 2^1024 - 2^970.
    // Never decide at a tie or from one rounded floating-point endpoint.
    fn outside_display(&self, p: usize) -> bool {
        if self.lo.bits().max(self.hi.bits()) < 1024 + p as u64 {
            return false;
        }
        let edge = (BigInt::one() << (1024 + p)) - (BigInt::one() << (970 + p));
        self.lo > edge || self.hi < -edge
    }

    fn rational(q: &Q, p: usize) -> Self {
        let n = q.numer() << p;
        Self {
            lo: n.div_floor(q.denom()),
            hi: n.div_ceil(q.denom()),
        }
    }

    fn add_product(mut self, a: &Self, b: &Self, p: usize) -> Option<Self> {
        let endpoints = [&a.lo * &b.lo, &a.lo * &b.hi, &a.hi * &b.lo, &a.hi * &b.hi];
        // Arithmetic right shift rounds negative integers towards -infinity.
        self.lo += endpoints.iter().min()? >> p;
        self.hi -= (-endpoints.iter().max()?) >> p;
        (self.lo.bits().max(self.hi.bits()) <= MAX_MAGNITUDE).then_some(self)
    }

    fn sqrt(self, p: usize) -> Option<Self> {
        // The exact radicand was admitted as strictly positive by the tower.
        // A negative lower endpoint is possible while its interval is wide.
        if self.hi < BigInt::zero() {
            return None;
        }
        let lo = (self.lo.max(BigInt::zero()) << p).sqrt();
        let high = self.hi << p;
        let mut hi = high.sqrt();
        if &hi * &hi < high {
            hi += 1;
        }
        Some(Self { lo, hi })
    }

    fn endpoints(self, p: usize) -> (Q, Q) {
        let d = BigInt::one() << p;
        (Q::new(self.lo, d.clone()), Q::new(self.hi, d))
    }
}

// Coefficient blocks are ordered by radical mask, then by powers of alpha.
// Evaluate the stored reduced element, so quotients never divide by an
// interval containing zero and unused dependencies do not inflate the range.
fn evaluate(x: &[Q], roots: &[Span], alpha: Option<&Span>, p: usize) -> Option<Span> {
    if let Some((root, lower)) = roots.split_last() {
        let (a, b) = x.split_at(x.len() / 2);
        let u = evaluate(a, lower, alpha, p)?;
        if b.iter().all(Zero::is_zero) {
            return Some(u);
        }
        return u.add_product(&evaluate(b, lower, alpha, p)?, root, p);
    }
    let mut c = x.iter().rev().skip_while(|v| v.is_zero());
    let Some(first) = c.next() else {
        return Some(Span {
            lo: 0.into(),
            hi: 0.into(),
        });
    };
    let mut v = Span::rational(first, p);
    for q in c {
        v = Span::rational(q, p).add_product(&v, alpha?, p)?;
    }
    Some(v)
}

impl Value {
    fn work_limit(&self) -> usize {
        if self.field.generator.is_some() {
            ALGEBRAIC_WORK
        } else {
            MAX_WORK
        }
    }
    fn span(&self, p: usize) -> Option<Span> {
        let field = &self.field;
        if self
            .coefficients
            .iter()
            .chain(field.roots.iter().flatten())
            .any(|q| q.numer().bits().max(q.denom().bits()) > MAX_MAGNITUDE)
        {
            return None;
        }
        let alpha = if let Some(g) = &field.generator {
            if g.bits() > 4 * crate::MAX_SCALAR as u64 {
                return None;
            }
            let (lo, hi) = g.refine(p)?;
            Some(Span {
                lo: Span::rational(&lo, p).lo,
                hi: Span::rational(&hi, p).hi,
            })
        } else {
            None
        };
        let mut roots = Vec::with_capacity(field.roots.len());
        for radicand in &field.roots {
            roots.push(evaluate(radicand, &roots, alpha.as_ref(), p)?.sqrt(p)?);
        }
        evaluate(&self.coefficients, &roots, alpha.as_ref(), p)
    }
}

impl Real {
    // Bounds in units of 2^-96, including the actual width after cancellation.
    // A wide enclosure can only make the optional full-rank proof inconclusive.
    pub(crate) fn matrix_interval(&self) -> Option<(BigInt, BigInt)> {
        let s = self.0.as_ref().ok()?.span(96)?;
        Some((s.lo, s.hi))
    }

    pub(super) fn outside_display(&self) -> bool {
        self.0.as_ref().is_ok_and(|v| {
            v.coefficients
                .iter()
                .any(|x| x.numer().bits() >= x.denom().bits() + 1023)
                && v.span(96).is_some_and(|s| s.outside_display(96))
        })
    }

    pub(crate) fn enclosure(&self, bits: usize) -> Option<(Q, Q, usize)> {
        let v = self.0.as_ref().ok()?;
        if !(1..=INTERVAL_BITS).contains(&bits) {
            return None;
        }
        let mut p = bits + 16;
        loop {
            let span = v.span(p)?;
            let width = &span.hi - &span.lo;
            if width <= BigInt::one() << (p - bits) {
                let (lo, hi) = span.endpoints(p);
                return Some((lo, hi, p));
            }
            if p == v.work_limit() {
                return None;
            }
            // The current width measures cancellation in units of 2^-p.
            p = (p * 2)
                .max(bits + width.bits() as usize + 8)
                .min(v.work_limit());
        }
    }

    // Only run after the ordinary display path has exhausted its budget.
    // Agreement is a rounding check on a display value, never a predicate.
    pub(super) fn refined_display(&self) -> Option<f64> {
        let v = self.0.as_ref().ok()?;
        if v.coefficients.len() == 1 {
            return None;
        }
        let mut p = 512;
        loop {
            let span = v.span(p)?;
            if span.outside_display(p) {
                return None;
            }
            let (lo, hi) = span.endpoints(p);
            let (a, b) = (lo.to_f64()?, hi.to_f64()?);
            if a.is_finite() && a.to_bits() == b.to_bits() {
                return Some(a);
            }
            if p == v.work_limit() {
                return None;
            }
            p = (2 * p).min(v.work_limit());
        }
    }
}
