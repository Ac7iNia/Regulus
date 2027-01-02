//! Arithmetic at one isolated real root. The polynomial may be reducible:
//! equality and inversion concern only the component selected by the interval.
pub(crate) mod basis;
mod integer;
mod join;
mod value;
use crate::scalar::rational;
pub(crate) use integer::clear as clear_denominators;
use num_rational::BigRational as Q;
use num_traits::{One, Signed, ToPrimitive, Zero};
use std::{cell::RefCell, cmp::Ordering, sync::Arc};

type Poly = Vec<Q>;
pub(crate) const LIMIT: usize = 36;
pub(crate) const JOINED_DEGREE_LIMIT: usize = join::MAX_PRODUCT;
pub(crate) const EXTENDED_LIMIT: usize = 256;
pub(crate) const EXTENDED_JOIN_LIMIT: usize = EXTENDED_LIMIT;
pub(crate) const EXTENDED_PREFIX: &str = "extended;";
const INVALID: &str = "unsupported: invalid algebraic root certificate";

fn trim(p: &mut Poly) {
    while p.last().is_some_and(Zero::is_zero) {
        p.pop();
    }
}
fn product(a: &[Q], b: &[Q]) -> Poly {
    let mut p = vec![Q::zero(); a.len() + b.len()];
    for (i, x) in a.iter().enumerate().filter(|(_, x)| !x.is_zero()) {
        for (j, y) in b.iter().enumerate().filter(|(_, y)| !y.is_zero()) {
            p[i + j] += x * y;
        }
    }
    trim(&mut p);
    p
}
fn div_rem(mut f: Poly, g: &[Q]) -> (Poly, Poly) {
    debug_assert!(g.last().is_some_and(|c| !c.is_zero()));
    trim(&mut f);
    let mut q = vec![Q::zero(); (f.len() + 1).saturating_sub(g.len())];
    while f.len() >= g.len() {
        let i = f.len() - g.len();
        let top = f.pop().unwrap();
        q[i] = if g.last().unwrap().is_one() {
            top
        } else {
            top / g.last().unwrap()
        };
        for (j, c) in g[..g.len() - 1].iter().enumerate() {
            if !c.is_zero() {
                f[i + j] -= c * &q[i];
            }
        }
        trim(&mut f);
    }
    (q, f)
}
fn derivative(f: &[Q]) -> Poly {
    f.iter()
        .enumerate()
        .skip(1)
        .map(|(i, c)| c * Q::from_integer(i.into()))
        .collect()
}
fn at(p: &[Q], x: &Q) -> Q {
    p.iter().rev().fold(Q::zero(), |s, c| s * x + c)
}

// Positive t parametrizes the open interval (a/b,c/d) by (a+ct)/(b+dt).
// One sign change after clearing (b+dt)^n proves exactly one root
// there. Check both endpoints and global square-freeness separately.
fn single_variation(f: &[Q], lo: &Q, hi: &Q) -> bool {
    use integer::modular::{digit, gcd, M};
    use num_bigint::BigInt;

    let n = f.len() - 1;
    if n < 24 || f.iter().filter(|q| !q.is_zero()).take(4).count() < 4 {
        return false;
    }
    let Some((z, _)) = integer::clear(f) else {
        return false;
    };
    // Each transformed term has at most 2^n products. Charge the
    // largest row height and total bit work before growing the powers.
    let endpoints = [lo.numer(), lo.denom(), hi.numer(), hi.denom()];
    let size = endpoints.iter().map(|c| c.bits()).max().unwrap();
    let width = z.iter().map(BigInt::bits).max().unwrap() + n as u64 * (1 + size) + 9;
    if width > 65536 || width * n as u64 * n as u64 > 1 << 30 {
        return false;
    }
    // Degree is below p. The leading term of the derivative also
    // survives if the leading term of f does.
    let p = 65537;
    let a: M = z.iter().map(|c| digit(c, p)).collect();
    if a[n] == 0 {
        return false;
    }
    let b: M = (1..=n).map(|i| i as i64 * a[i] % p).collect();
    if gcd(a, b, p).len() != 1 {
        return false;
    }
    fn step(row: &mut Vec<BigInt>, a: &BigInt, b: &BigInt) {
        row.push(row.last().unwrap() * b);
        for i in (1..row.len() - 1).rev() {
            row[i] = &row[i] * a + &row[i - 1] * b;
        }
        row[0] *= a;
    }
    let mut row = vec![z[n].clone()];
    let mut power = vec![BigInt::one()];
    for c in z[..n].iter().rev() {
        step(&mut power, lo.denom(), hi.denom());
        step(&mut row, lo.numer(), hi.numer());
        if !c.is_zero() {
            for (r, v) in row.iter_mut().zip(&power) {
                *r += c * v;
            }
        }
    }
    if row[0].is_zero() || row[n].is_zero() {
        return false;
    }
    let mut prev = row[0].sign();
    let mut changes = 0;
    for c in row.iter().filter(|c| !c.is_zero()) {
        if c.sign() != prev {
            changes += 1;
            prev = c.sign();
        }
    }
    changes == 1
}

// Variation difference for the signed remainder sequence (f,g).
// With g=f' this counts roots. With g=f'q mod f it sums sign(q) at them.
fn query(f: &[Q], g: Poly, lo: &Q, hi: &Q) -> (i32, usize) {
    if let Some(sequence) = integer::Sturm::new(f, &g) {
        if let Some(count) = sequence.count(lo, hi) {
            return (count, sequence.last_size());
        }
    }
    fn change(prev: &mut Ordering, next: Q) -> i32 {
        if next.is_zero() {
            return 0;
        }
        let s = next.cmp(&Q::zero());
        let changed = *prev != s;
        *prev = s;
        i32::from(changed)
    }
    let (mut l, mut h) = (at(f, lo).cmp(&Q::zero()), at(f, hi).cmp(&Q::zero()));
    let (mut a, mut b, mut count) = (f.to_vec(), g, 0);
    while !b.is_empty() {
        count += change(&mut l, at(&b, lo)) - change(&mut h, at(&b, hi));
        let (_, mut r) = div_rem(a, &b);
        if let Some(c) = r.last() {
            let scale = -c.abs();
            for x in &mut r {
                *x /= &scale;
            }
        }
        a = b;
        b = r;
    }
    (count, a.len())
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Generator {
    f: Poly,
    lo: Q,
    hi: Q,
    extended: bool,
}
pub(crate) fn check_height(p: &[Q]) -> Result<(), String> {
    if p.iter()
        .any(|q| q.numer().bits().max(q.denom().bits()) > 8192)
    {
        return Err("unsupported-field: algebraic coefficient exceeds bit budget".into());
    }
    Ok(())
}
fn polynomial(s: &str, extended: bool) -> Result<Poly, String> {
    let limit = if extended { EXTENDED_LIMIT } else { LIMIT };
    if s.split(',').count() > limit + 1 {
        return Err(INVALID.into());
    }
    let mut p = s.split(',').map(rational).collect::<Result<Poly, _>>()?;
    if extended {
        check_height(&p)?;
    }
    trim(&mut p);
    Ok(p)
}
fn encoded(p: &[Q]) -> String {
    p.iter()
        .map(ToString::to_string)
        .collect::<Vec<_>>()
        .join(",")
}

// Extract G/D from the coordinate map only if this materially shortens
// it. For reduced fractions G=gcd(numerators) and D=lcm(denominators)
// are coprime. Checking the lifted integers separately keeps the same
// bounds on the re-opened root certificate, even for unrelated denominators.
fn primitive_map(p: &[Q]) -> Option<(Q, String)> {
    use num_integer::Integer;
    if p.len() < 4
        || p.iter()
            .all(|q| q.numer().bits().max(q.denom().bits()) <= 32)
        || check_height(p).is_err()
    {
        return None;
    }
    let width: u64 = p.iter().map(|v| v.numer().bits() + v.denom().bits()).sum();
    if width < 2048 {
        return None;
    }
    let (mut map, denominator) = integer::clear(p)?;
    let mut content = num_bigint::BigInt::zero();
    for v in p {
        content = content.gcd(v.numer());
        if content.is_one() {
            break;
        }
    }
    if content.is_zero() || content.is_one() && denominator.is_one() {
        return None;
    }
    let mut cost = content.bits() + denominator.bits();
    for v in &mut map {
        if !content.is_one() {
            *v /= &content;
        }
        cost += v.bits();
        // Keep a single literal unless the map at least halves or its
        // uncompressed representation approaches the scalar byte limit.
        if v.bits() > 8192 || cost * if width < 262144 { 2 } else { 1 } > width {
            return None;
        }
    }
    let coordinates = map
        .iter()
        .map(ToString::to_string)
        .collect::<Vec<_>>()
        .join(",");
    Some((Q::new_raw(content, denominator), coordinates))
}

// A missing cache entry differs from a cached, inconclusive factor search.
// Neither case gives evidence of irreducibility. The key includes the entire
// checked polynomial, its exact bracket and the extension mode.
type FactorAttempt = (Arc<Generator>, Option<Arc<Generator>>);

// An inverse valid on the entire quotient is independent of the isolated
// root. Share the bit budget across entries, including both parts of the key.
const INVERSE_BITS: u64 = 8 * 262_144;
struct CachedInverse {
    modulus: Poly,
    denominator: Poly,
    value: Poly,
    bits: u64,
}

// Repeated point, line and display requests commonly share one certificate.
// Keep bounded caches of verified embeddings, never of object values.
thread_local! {
    static RECENT:RefCell<Vec<(String,Arc<Generator>)>>=const{RefCell::new(Vec::new())};
    static DISPLAY_INTERVAL:RefCell<Option<(Arc<Generator>,Q,Q)>>=const{RefCell::new(None)};
    static MINIMAL: RefCell<Vec<FactorAttempt>>=const{RefCell::new(Vec::new())};
    static BRACKETS: RefCell<Vec<(Generator,usize,Q,Q)>>=const{RefCell::new(Vec::new())};
    static INVERSES: RefCell<Vec<CachedInverse>>=const{RefCell::new(Vec::new())};
}
impl Generator {
    fn minimal(self: &Arc<Self>) -> Option<Arc<Self>> {
        if let Some(result) = MINIMAL.with(|cache| {
            cache
                .borrow()
                .iter()
                .find(|(g, _)| g == self)
                .map(|(_, m)| m.clone())
        }) {
            return result;
        }
        // selected_factor uses deterministic, local work limits only.
        // A search with a different budget must not consult this cache.
        let result = self.default_factor_attempt();
        MINIMAL.with(|cache| {
            let mut cache = cache.borrow_mut();
            if cache.len() >= 24 {
                cache.remove(0);
            }
            cache.push((self.clone(), result.clone()));
        });
        result
    }

    fn default_factor_attempt(self: &Arc<Self>) -> Option<Arc<Self>> {
        let f = integer::selected_factor(&self.f, &self.lo, &self.hi)?;
        if self.extended {
            check_height(&f).ok()?;
        }
        let result = if f == self.f {
            self.clone()
        } else {
            Arc::new(Self {
                f,
                lo: self.lo.clone(),
                hi: self.hi.clone(),
                extended: self.extended,
            })
        };
        Some(result)
    }

    pub(crate) fn checked(key: &str) -> Result<Arc<Self>, String> {
        if let Some(g) = RECENT.with(|cache| {
            cache
                .borrow()
                .iter()
                .find(|(k, _)| k == key)
                .map(|(_, g)| g.clone())
        }) {
            return Ok(g);
        }
        let extended = key.starts_with(EXTENDED_PREFIX);
        let mut fields = key.strip_prefix(EXTENDED_PREFIX).unwrap_or(key).split(';');
        let mut f = polynomial(fields.next().ok_or(INVALID)?, extended)?;
        let mut lo = rational(fields.next().ok_or(INVALID)?)?;
        let mut hi = rational(fields.next().ok_or(INVALID)?)?;
        if fields.next().is_some() || f.len() < 2 || lo >= hi {
            return Err(INVALID.into());
        }
        let leading = f.last().unwrap().clone();
        for c in &mut f {
            *c /= &leading;
        }
        if extended {
            check_height(&f)?;
            if [&lo, &hi]
                .iter()
                .any(|q| q.numer().bits().max(q.denom().bits()) > 2048)
            {
                return Err(INVALID.into());
            }
            let wide = [&lo, &hi]
                .iter()
                .any(|q| q.numer().bits() > q.denom().bits() + 128);
            if wide || !single_variation(&f, &lo, &hi) {
                // Keep the original fraction-free count when the
                // variation bound or modular gcd is inconclusive.
                let sequence = integer::Sturm::new(&f, &derivative(&f))
                    .ok_or("unsupported-field: root isolation exceeds budget")?;
                if wide {
                    let radius = sequence.root_radius();
                    lo = lo.max(-&radius);
                    hi = hi.min(radius);
                }
                if lo >= hi || sequence.last_size() != 1 || sequence.count(&lo, &hi) != Some(1) {
                    return Err(INVALID.into());
                }
            }
        } else if at(&f, &lo).is_zero()
            || at(&f, &hi).is_zero()
            || query(&f, derivative(&f), &lo, &hi) != (1, 1)
        {
            // Constant last remainder certifies square-freeness.
            return Err(INVALID.into());
        }
        let g = Arc::new(Self {
            f,
            lo,
            hi,
            extended,
        });
        RECENT.with(|cache| {
            let mut recent = cache.borrow_mut();
            if recent.len() >= 12 {
                recent.remove(0);
            }
            recent.push((key.into(), g.clone()));
        });
        Ok(g)
    }
    pub fn parse(body: &str) -> Result<(Arc<Self>, Poly), String> {
        let (key, value) = body.rsplit_once(';').ok_or(INVALID)?;
        let g = Self::checked(key)?;
        let p = g.reduced(polynomial(value, g.extended)?);
        if g.extended {
            check_height(&p)?;
            // Only reduce a single-generator coordinate. Tower blocks are
            // indexed by the original width and use checked() directly.
            if let Some(base) = g.minimal().filter(|b| b.degree() < g.degree()) {
                let value = base.reduced(p);
                check_height(&value)?;
                return Ok((base, value));
            }
        }
        Ok((g, p))
    }
    pub(crate) fn extended(&self) -> bool {
        self.extended
    }
    fn prefix(&self) -> &'static str {
        if self.extended {
            EXTENDED_PREFIX
        } else {
            ""
        }
    }
    pub fn encode(&self, p: &[Q]) -> String {
        let p = &p[..p.iter().rposition(|c| !c.is_zero()).map_or(0, |i| i + 1)];
        let prefix = format!(
            "alg({}{};{};{};",
            self.prefix(),
            encoded(&self.f),
            self.lo,
            self.hi
        );
        if self.extended {
            if let Some((scale, map)) = primitive_map(p) {
                return format!("({scale}*{prefix}{map}))");
            }
        }
        format!("{prefix}{})", encoded(p))
    }
    pub(crate) fn encode_tower(&self, roots: &[Poly], value: &[Q]) -> String {
        let mut text = format!(
            "alg({}{};{};{}",
            self.prefix(),
            encoded(&self.f),
            self.lo,
            self.hi
        );
        for block in roots.iter().map(Vec::as_slice).chain([value]) {
            let len = block.iter().rposition(|c| !c.is_zero()).unwrap_or(0) + 1;
            text.push(';');
            text.push_str(&encoded(&block[..len]));
        }
        text.push(')');
        text
    }

    pub(crate) fn reduce_integer_product(
        &self,
        p: Vec<num_bigint::BigInt>,
        denominator: num_bigint::BigInt,
    ) -> Option<Poly> {
        let (f, leading) = integer::clear(&self.f)?;
        integer::reduce(&f, &leading, p, denominator)
    }
    pub fn degree(&self) -> usize {
        self.f.len() - 1
    }
    /// The isolating certificate guarantees a single simple root. The
    /// bisection here needs no sign guesses or floating-point conversion.
    pub(crate) fn refine(&self, steps: usize) -> Option<(Q, Q)> {
        if self.degree() == 2 && (steps > 256 || self.bits() > 1024) {
            return integer::quadratic_interval(&self.f, &self.lo, &self.hi, steps);
        }
        if !self.extended {
            return integer::bisect(&self.f, &self.lo, &self.hi, steps);
        }
        BRACKETS.with(|cache| {
            let mut cache = cache.borrow_mut();
            if let Some((_, depth, lo, hi)) = cache.iter_mut().find(|(g, ..)| g == self) {
                if *depth < steps && lo != hi {
                    (*lo, *hi) = integer::bisect(&self.f, lo, hi, steps - *depth)?;
                    *depth = steps;
                }
                return Some((lo.clone(), hi.clone()));
            }
            let (lo, hi) = integer::bisect(&self.f, &self.lo, &self.hi, steps)?;
            if cache.len() >= 8 {
                cache.remove(0);
            }
            cache.push((self.clone(), steps, lo.clone(), hi.clone()));
            Some((lo, hi))
        })
    }
    pub fn bits(&self) -> u64 {
        self.f
            .iter()
            .chain([&self.lo, &self.hi])
            .map(|x| x.numer().bits() + x.denom().bits())
            .sum()
    }
    pub fn same_root(&self, b: &Self) -> bool {
        if std::ptr::eq(self, b) || self == b {
            return true;
        }
        if self.f != b.f {
            return false;
        }
        let lo = (&self.lo).max(&b.lo);
        let hi = (&self.hi).min(&b.hi);
        lo < hi && at(&self.f, lo).is_positive() != at(&self.f, hi).is_positive()
    }
    fn reduced(&self, p: Poly) -> Poly {
        let mut r = div_rem(p, &self.f).1;
        r.resize(self.degree(), Q::zero());
        r
    }
    pub fn mul(&self, a: &[Q], b: &[Q]) -> Poly {
        integer::multiply(&self.f, a, b).unwrap_or_else(|| self.reduced(product(a, b)))
    }
    // Detect squares that are already explicit in the polynomial basis,
    // e.g. (1 + alpha)^2, without factoring the defining polynomial. A
    // miss is harmless: the tower can still represent the positive root.
    fn obvious_sqrt(&self, x: &[Q]) -> Option<Poly> {
        use crate::radical::rational_sqrt;
        let degree = x.iter().rposition(|c| !c.is_zero())?;
        let mut p = vec![Q::zero(); self.degree()];
        if degree == 0 {
            if let Some(r) = rational_sqrt(&x[0]) {
                p[0] = r;
            } else if self.degree() == 2 {
                // (2 alpha + f_1)^2 = f_1^2 - 4 f_0.
                let two = Q::from_integer(2.into());
                let disc = &self.f[1] * &self.f[1] - &two * &two * &self.f[0];
                let factor = rational_sqrt(&(&x[0] / disc))?;
                p[0] = &factor * &self.f[1];
                p[1] = factor * two;
            } else {
                return None;
            }
        } else {
            if degree % 2 != 0 {
                return None;
            }
            let n = degree / 2;
            p[n] = rational_sqrt(&x[degree])?;
            let scale = &p[n] + &p[n];
            for i in (0..n).rev() {
                let inner: Q = (i + 1..n).map(|j| &p[j] * &p[n + i - j]).sum();
                p[i] = (&x[n + i] - inner) / &scale;
            }
        }
        (self.mul(&p, &p) == x).then_some(p)
    }
    pub(crate) fn represented_sqrt(self: &Arc<Self>, x: &[Q]) -> Option<Poly> {
        if let Some(r) = self.obvious_sqrt(x) {
            return Some(r);
        }
        if self.degree() > 12 {
            return None;
        }
        let base = self.minimal()?;
        let value = base.reduced(x.to_vec());
        let constant = value[1..].iter().all(Zero::is_zero);
        // An odd-degree number field cannot contain a quadratic subfield.
        let mut result = base.obvious_sqrt(&value).or_else(|| {
            if constant && (base.degree() % 2 != 0 || base.degree() == 2) {
                return None;
            }
            integer::field_sqrt(&base, &value)
        })?;
        result.resize(self.degree(), Q::zero());
        Some(result)
    }
    pub fn inverse(&self, p: &[Q]) -> Poly {
        if self.extended && self.degree() >= 8 {
            let result = INVERSES.with(|cache| {
                let mut cache = cache.borrow_mut();
                if let Some(entry) = cache
                    .iter()
                    .rev()
                    .find(|e| e.modulus == self.f && e.denominator == p)
                {
                    return Some(entry.value.clone());
                }
                // A partial inverse from the component fallback below must
                // never enter this cache, even after a successful division.
                let v = integer::integral_inverse(&self.f, p)?;
                let bits = self
                    .f
                    .iter()
                    .chain(p)
                    .chain(&v)
                    .map(|x| x.numer().bits() + x.denom().bits())
                    .sum::<u64>();
                if bits <= INVERSE_BITS {
                    let mut total = bits + cache.iter().map(|e| e.bits).sum::<u64>();
                    while cache.len() >= 8 || total > INVERSE_BITS {
                        total -= cache.remove(0).bits;
                    }
                    cache.push(CachedInverse {
                        modulus: self.f.clone(),
                        denominator: p.to_vec(),
                        value: v.clone(),
                        bits,
                    });
                }
                Some(v)
            });
            if let Some(v) = result {
                return v;
            }
        }
        // Extended Euclid gives u*p = d mod f. If d is nonconstant, remove
        // the other components and repeat modulo f/d. Since f is square-free
        // and p(alpha) != 0, this retains alpha and the new gcd is constant.
        let mut modulus = self.f.clone();
        loop {
            let (mut a, mut b) = (modulus.clone(), div_rem(p.to_vec(), &modulus).1);
            let (mut u, mut v) = (vec![], vec![Q::one()]);
            while !b.is_empty() {
                let (q, r) = div_rem(a, &b);
                let qv = product(&q, &v);
                u.resize(u.len().max(qv.len()), Q::zero());
                for (x, y) in u.iter_mut().zip(qv) {
                    *x -= y;
                }
                trim(&mut u);
                a = b;
                b = r;
                (u, v) = (v, u);
            }
            if a.len() == 1 {
                for x in &mut u {
                    *x /= &a[0];
                }
                return self.reduced(u);
            }
            debug_assert!(a.len() < modulus.len());
            modulus = div_rem(modulus, &a).0;
        }
    }
    // Bound each coefficient just once for a + b sqrt(c), c > 0.
    pub fn radical_sign(&self, a: &[Q], b: &[Q], c: &[Q]) -> Option<Ordering> {
        let range = |p: &[Q]| integer::bounds(p, &self.lo, &self.hi);
        let (a, b) = (range(a)?, range(b)?);
        let (sa, sb) = (a.sign()?, b.sign()?);
        if sa == sb || sb == Ordering::Equal {
            return Some(sa);
        }
        if sa == Ordering::Equal {
            return Some(sb);
        }
        match integer::Bounds::norm_sign(a, b, range(c)?)? {
            Ordering::Greater => Some(sa),
            Ordering::Less => Some(sb),
            Ordering::Equal => None,
        }
    }
    pub fn sign(&self, p: &[Q]) -> Ordering {
        if let Some(sign) = interval_sign(p, &self.lo, &self.hi) {
            return sign;
        }
        // Cancellation in a primitive-element image can hide hundreds
        // of bits. Refine just the selected root before constructing a
        // signed remainder sequence with those large coefficients.
        if self.extended {
            for bits in [32, 96, 224, 480] {
                let Some((lo, hi)) = self.refine(bits) else {
                    break;
                };
                if let Some(s) = interval_sign(p, &lo, &hi) {
                    return s;
                }
            }
        }
        let (lo, hi) = bounds(p, &self.lo, &self.hi);
        if lo.is_positive() {
            return Ordering::Greater;
        }
        if hi.is_negative() {
            return Ordering::Less;
        }
        if lo == hi {
            return Ordering::Equal;
        }
        let g = div_rem(product(&derivative(&self.f), p), &self.f).1;
        query(&self.f, g, &self.lo, &self.hi).0.cmp(&0)
    }
    pub(crate) fn display_underflow(&self, p: &[Q]) -> Option<f64> {
        if !self.extended || !p.iter().any(|q| q.denom().bits() >= 1024) {
            return None;
        }
        integer::bounds(p, &self.lo, &self.hi)?.display_underflow()
    }
    pub fn approximate(self: &Arc<Self>, p: &[Q]) -> Option<f64> {
        if self.degree() == 2 && self.bits() > 1024 {
            let slope = p
                .get(1)
                .map_or(0, |c| c.numer().bits().saturating_sub(c.denom().bits()));
            let (lo, hi) = self.refine(128 + slope.min(8192) as usize)?;
            let (x, y) = (at(p, &lo).to_f64()?, at(p, &hi).to_f64()?);
            return (x.is_finite() && x.to_bits() == y.to_bits()).then_some(x);
        }
        // All coordinates and coefficients in one embedding share a root.
        // Reuse a fixed prefix of the certified bisection, independent of
        // which coefficient was requested first. Preserve the original
        // certificate and the 256-step budget for badly cancelled values.
        let (mut lo, mut hi) = DISPLAY_INTERVAL.with(|cache| {
            let mut slot = cache.borrow_mut();
            if let Some((g, lo, hi)) = slot.as_ref() {
                if Arc::ptr_eq(g, self) || g == self {
                    return (lo.clone(), hi.clone());
                }
            }
            if let Some((lo, hi)) = integer::bisect(&self.f, &self.lo, &self.hi, 64) {
                *slot = Some((self.clone(), lo.clone(), hi.clone()));
                return (lo, hi);
            }
            let (mut lo, mut hi) = (self.lo.clone(), self.hi.clone());
            let positive = at(&self.f, &lo).is_positive();
            for _ in 0..64 {
                let mid = (&lo + &hi) / Q::from_integer(2.into());
                let v = at(&self.f, &mid);
                if v.is_zero() {
                    lo = mid.clone();
                    hi = mid;
                    break;
                }
                if v.is_positive() == positive {
                    lo = mid;
                } else {
                    hi = mid;
                }
            }
            *slot = Some((self.clone(), lo.clone(), hi.clone()));
            (lo, hi)
        });
        if lo == hi {
            return at(p, &lo).to_f64().filter(|v| v.is_finite());
        }
        let mut positive = None;
        for depth in 64..=256 {
            let (x, y) = if let Some(range) = integer::bounds(p, &lo, &hi) {
                range.display()?
            } else {
                let (a, b) = bounds(p, &lo, &hi);
                (a.to_f64()?, b.to_f64()?)
            };
            if x.is_finite() && y.is_finite() && (x == y || y - x <= 2. * f64::EPSILON * x.abs()) {
                return Some(x + (y - x) * 0.5);
            }
            // A dense high-degree image can cancel hundreds of bits.
            // Bisect the remaining prefix with a shared integer
            // denominator instead of reducing a rational after every
            // Horner step. Accept only identical finite endpoint rounds.
            // Keep the original path when this enclosure is inconclusive.
            if depth == 64 && self.degree() >= 64 {
                if let Some((a, b)) = integer::bisect(&self.f, &lo, &hi, 256 - depth)
                    .and_then(|(l, h)| integer::bounds(p, &l, &h))
                    .and_then(|range| range.display())
                {
                    if a.is_finite() && a.to_bits() == b.to_bits() {
                        return Some(a);
                    }
                }
            }
            let left_positive = *positive.get_or_insert_with(|| at(&self.f, &lo).is_positive());
            let mid = (&lo + &hi) / Q::from_integer(2.into());
            let v = at(&self.f, &mid);
            if v.is_zero() {
                return at(p, &mid).to_f64().filter(|v| v.is_finite());
            }
            if v.is_positive() == left_positive {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        None
    }
}

// Horner interval arithmetic with a shared positive denominator. For
// short polynomials this avoids reducing four rational products at every
// step. Never conclude zero from an interval that merely contains zero.
fn interval_sign(p: &[Q], lo: &Q, hi: &Q) -> Option<Ordering> {
    integer::bounds(p, lo, hi)?.sign()
}
fn bounds(p: &[Q], lo: &Q, hi: &Q) -> (Q, Q) {
    p.iter().rev().fold((Q::zero(), Q::zero()), |(a, b), c| {
        // Either endpoint of the current interval may give the minimum
        // when the isolated root is negative. Include all four products.
        let l = if a.is_negative() { &a * hi } else { &a * lo };
        let r = if b.is_negative() { &b * hi } else { &b * lo };
        let u = if a.is_positive() { &a * hi } else { &a * lo };
        let v = if b.is_positive() { &b * hi } else { &b * lo };
        (l.min(r) + c, u.max(v) + c)
    })
}

#[cfg(test)]
mod interval_tests {
    use super::*;

    #[test]
    fn inverse_reuse_counts_total_height_and_only_full_modulus_units() {
        use num_bigint::BigInt;
        INVERSES.with(|c| c.borrow_mut().clear());
        let mut f = vec![Q::zero(); 65];
        f[0] = Q::from_integer((-2).into());
        f[64] = Q::one();
        let mut g = Generator {
            f,
            lo: Q::one(),
            hi: Q::from_integer(2.into()),
            extended: true,
        };
        // (T-1)(1+T+...+T^63) = 1 mod T^64-2. A single upper
        // bound per entry used to reject even one such reusable inverse.
        let d = BigInt::one() << 2100usize;
        let p = vec![Q::new(&d + 1, &d - 1); 64];
        let inv = g.inverse(&p);
        let mut unit = vec![Q::zero(); 64];
        unit[0] = Q::one();
        assert_eq!(g.mul(&p, &inv), unit);
        assert_eq!(INVERSES.with(|c| c.borrow().len()), 1);
        g.lo = Q::from_integer((-2).into());
        g.hi = -Q::one();
        assert_eq!(g.inverse(&p), inv);
        assert_eq!(INVERSES.with(|c| c.borrow().len()), 1);
        g.f[0] = Q::from_integer((-3).into());
        let inv3 = g.inverse(&p);
        assert_ne!(inv3, inv);
        assert_eq!(g.mul(&p, &inv3), unit);
        assert_eq!(INVERSES.with(|c| c.borrow().len()), 2);

        // At the selected negative root T-1 is nonzero, but is not a unit
        // on the full product. Such an inverse must remain local.
        let t_minus_one = vec![-Q::one(), Q::one()];
        g.f = product(&g.f, &t_minus_one);
        let local = g.inverse(&t_minus_one);
        let mut test = g.mul(&t_minus_one, &local);
        test[0] -= Q::one();
        assert_eq!(g.sign(&test), Ordering::Equal);
        assert_eq!(INVERSES.with(|c| c.borrow().len()), 2);

        g.f = div_rem(g.f, &t_minus_one).0;
        for k in 2..10 {
            let other = vec![Q::new(&d + k, &d - 1); 64];
            assert_eq!(g.mul(&other, &g.inverse(&other)), unit);
        }
        INVERSES.with(|c| {
            let entries = c.borrow();
            assert!(!entries.is_empty() && entries.len() < 8);
            assert!(entries.iter().map(|e| e.bits).sum::<u64>() <= INVERSE_BITS);
            assert!(entries.iter().all(|e| e.denominator != p));
        });
    }

    #[test]
    fn unresolved_factor_selection_is_cached_without_claiming_minimality() {
        // Every prime tried by selected_factor divides the discriminant.
        // Both real roots are nevertheless simple and individually isolated.
        let d = [
            2u32, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 257, 263, 269, 271,
        ]
        .into_iter()
        .map(num_bigint::BigInt::from)
        .product::<num_bigint::BigInt>();
        let f = format!("extended;-{},0,1", &d * &d);
        let hi = &d + 1;
        let positive = format!("{f};0;{hi}");
        let negative = format!("{f};-{hi};0");
        let (g, x) = Generator::parse(&format!("{positive};0,1")).unwrap();
        assert!(MINIMAL.with(|c| c.borrow().iter().any(|(key, _)| key == &g)));
        assert!(g.minimal().is_none());
        assert_eq!(g.sign(&x), Ordering::Greater);
        let (h, y) = Generator::parse(&format!("{negative};0,1")).unwrap();
        assert!(h.minimal().is_none());
        assert_eq!(h.sign(&y), Ordering::Less);
        assert!(MINIMAL.with(|c| c.borrow().iter().any(|(key, _)| key == &h)));
        assert!(Generator::parse(&format!("{f};-{hi};{hi};0,1")).is_err());
        assert!(Generator::parse(&format!("{positive};1/0")).is_err());
        let (reopened, zero) = Generator::parse(&format!("{positive};-{d},1")).unwrap();
        assert_eq!(reopened.sign(&zero), Ordering::Equal);
    }

    #[test]
    fn integer_intervals_agree_with_reduced_rationals() {
        for (l, h) in [(-5, -1), (-1, 1), (0, 4), (1, 3)] {
            let lo = Q::new(l.into(), 3.into());
            let hi = Q::new(h.into(), 2.into());
            for i in 0..81 {
                let p: Vec<_> = (0..4u32)
                    .map(|k| Q::new((i / 3i32.pow(k) % 3 - 1).into(), (k + 2).into()))
                    .collect();
                let (a, b) = bounds(&p, &lo, &hi);
                let expected = if a.is_positive() {
                    Some(Ordering::Greater)
                } else if b.is_negative() {
                    Some(Ordering::Less)
                } else if a.is_zero() && b.is_zero() {
                    Some(Ordering::Equal)
                } else {
                    None
                };
                assert_eq!(interval_sign(&p, &lo, &hi), expected);
            }
        }
    }

    #[test]
    fn negative_root_bounds_include_the_upper_endpoint_product() {
        let (g, p) = Generator::parse("101,0,0,0,0,100;-2;-1;-4,1,2,-4,-2").unwrap();
        let (a, b) = bounds(&p, &g.lo, &g.hi);
        for x in [&g.lo, &g.hi] {
            let y = at(&p, x);
            assert!(a <= y && y <= b);
        }
        assert_eq!(g.sign(&p), Ordering::Less);
        assert!(g.approximate(&p).unwrap() < 0.);
    }

    #[test]
    fn display_interval_never_changes_the_selected_root() {
        let (a, p) = Generator::parse("-2,0,1;1;2;0,1").unwrap();
        let (b, q) = Generator::parse("-2,0,1;-2;-1;0,1").unwrap();
        for _ in 0..3 {
            assert!((a.approximate(&p).unwrap() - 2f64.sqrt()).abs() < 1e-15);
            assert!((b.approximate(&q).unwrap() + 2f64.sqrt()).abs() < 1e-15);
        }
        let (c, r) = Generator::parse("-1,1;0;2;-1,1").unwrap();
        assert_eq!(c.approximate(&r), Some(0.));
    }
}
