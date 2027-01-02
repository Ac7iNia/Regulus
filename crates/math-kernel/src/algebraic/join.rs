//! A separating linear form for a bounded pair of isolated real roots.
//! Everything needed to reuse an embedding can be recovered from ordinary
//! alg(...) certificates. The cache is an optimization, never a premise.
use super::*;
use num_bigint::BigInt;
use num_integer::Integer;

#[path = "component.rs"]
mod component;
#[path = "dependency.rs"]
mod dependency;
#[path = "fibres.rs"]
mod fibres;
#[path = "frobenius.rs"]
mod frobenius;
#[path = "intersection.rs"]
mod intersection;
#[path = "pairs.rs"]
mod pairs;
#[path = "radical_sum.rs"]
pub(super) mod radical_sum;
#[path = "ratio.rs"]
mod ratio;
#[path = "shifted_product.rs"]
mod shifted_product;

// Ordinary pair budget, independent of the extended factorization limit.
pub(super) const MAX_PRODUCT: usize = 24;
const INPUT_BITS: u64 = 256;
const COMPOSITE_BITS: u64 = 768;
const IMAGE_BITS: u64 = 2048;
const WEIGHTS: usize = 6;
const LIMIT_MSG: &str = "unsupported-field: algebraic compositum exceeds budget";

#[derive(Clone)]
pub(crate) struct Join {
    pub field: Arc<Generator>,
    pub left: Poly,
    pub right: Poly,
}
impl Join {
    fn swap(self) -> Self {
        Self {
            field: self.field,
            left: self.right,
            right: self.left,
        }
    }
}
type Cached = (Arc<Generator>, Arc<Generator>, Arc<Join>);
thread_local! {
    static RECENT_PAIRS: RefCell<Vec<Cached>>=const{RefCell::new(Vec::new())};
}

fn integer(i: usize) -> Q {
    Q::from_integer(i.into())
}
fn choose(n: usize, k: usize) -> Q {
    let k = k.min(n - k);
    if n <= MAX_PRODUCT {
        return integer((1..=k).fold(1, |a, i| a * (n + 1 - i) / i));
    }
    // Central binomial coefficients outgrow usize on wasm32.
    Q::from_integer((1..=k).fold(BigInt::one(), |a, i| a * (n + 1 - i) / i))
}
fn small(p: &[Q], bits: u64) -> bool {
    p.iter()
        .all(|q| q.numer().bits().max(q.denom().bits()) <= bits)
}

// A sign change on the requested open bracket proves existence. For
// uniqueness it suffices to count one root on any enclosing interval.
// Short dyadic endpoints keep high-degree Sturm rows small. Clustered
// roots still get the full count at the original rational endpoints.
fn isolates(sturm: &integer::Sturm, f: &[Q], lo: &Q, hi: &Q) -> bool {
    if lo >= hi || sturm.last_size() != 1 {
        return false;
    }
    if f.len() > 129 && lo.denom().bits() + hi.denom().bits() > 96 {
        let unit = BigInt::one() << 20usize;
        let l = Q::new((lo.numer() * &unit).div_floor(lo.denom()), unit.clone());
        let h = Q::new((hi.numer() * &unit).div_ceil(hi.denom()), unit);
        if sturm.count(&l, &h) == Some(1) {
            if let Some((coefficients, _)) = integer::clear(f) {
                let sign = |q: &Q| {
                    let mut value = BigInt::zero();
                    let mut d = BigInt::one();
                    for c in coefficients.iter().rev() {
                        value *= q.numer();
                        if !c.is_zero() {
                            value += c * &d;
                        }
                        d *= q.denom();
                    }
                    value.signum()
                };
                return (sign(lo) * sign(hi)).is_negative();
            }
        }
    }
    sturm.count(lo, hi) == Some(1)
}

#[test]
fn enclosing_count_requires_a_sign_change_and_keeps_clustered_roots() {
    let a = Q::new(1.into(), 3.into());
    let delta = Q::new(1.into(), BigInt::one() << 80usize);
    let mut factor = vec![Q::zero(); 129];
    factor[0] = Q::one();
    factor[128] = Q::one();
    let f = product(&factor, &[-&a, Q::one()]);
    let chain = integer::Sturm::new(&f, &derivative(&f)).unwrap();
    let lo = &a - &delta;
    let hi = &a + &delta;
    let b = &hi + &delta;
    assert!(isolates(&chain, &f, &lo, &hi));
    assert!(!isolates(&chain, &f, &hi, &b));
    assert!(!isolates(&chain, &f, &a, &hi));
    let pair = product(&f, &[-&b, Q::one()]);
    let chain = integer::Sturm::new(&pair, &derivative(&pair)).unwrap();
    assert!(isolates(&chain, &pair, &lo, &hi));
    assert!(!isolates(&chain, &pair, &lo, &(b + delta)));
}

// For two centered monic equations, a scale k sends roots of f to
// roots of g only if g_i=k^(n-i) f_i. One nonzero coefficient gives
// at most two candidates. Verify every coefficient before using either.
fn matching_scales(f: &[Q], g: &[Q], bits: u64) -> Vec<Q> {
    let n = f.len() - 1;
    let Some(j) = f[..n].iter().rposition(|c| !c.is_zero()) else {
        return vec![];
    };
    let k = (n - j) as u32;
    let ratio = &g[j] / &f[j];
    if ratio.is_zero() || (ratio.is_negative() && k % 2 == 0) {
        return vec![];
    }
    let r = Q::new(ratio.numer().abs().nth_root(k), ratio.denom().nth_root(k));
    if r.pow(k as i32) != ratio.abs() || !small(std::slice::from_ref(&r), bits) {
        return vec![];
    }
    [r.clone(), -r]
        .into_iter()
        .filter(|scale| {
            let mut power = Q::one();
            (0..n).rev().all(|i| {
                power *= scale;
                &f[i] * &power == g[i]
            })
        })
        .collect()
}

// Newton sums include all complex roots of the square-free polynomial.
// The actual real pair is selected separately by rational isolation.
pub(super) fn sums(f: &[Q], n: usize) -> Poly {
    let m = f.len() - 1;
    let mut s = vec![integer(m)];
    for k in 1..=n {
        let mut v = Q::zero();
        for j in 1..=k.min(m) {
            v -= &f[m - j] * if j == k { integer(j) } else { s[k - j].clone() };
        }
        s.push(v);
    }
    s
}
pub(super) fn from_sums(s: &[Q]) -> Poly {
    let n = s.len() - 1;
    let mut f = vec![Q::zero(); n + 1];
    f[n] = Q::one();
    for k in 1..=n {
        let mut v = Q::zero();
        for j in 1..=k {
            v -= &s[j] * &f[n - k + j];
        }
        f[n - k] = v / integer(k);
    }
    f
}

fn separation_polynomial(n: usize, trace: impl Fn(usize) -> Q) -> Option<Poly> {
    let mut s = Vec::with_capacity(n);
    let mut f = vec![Q::zero(); n + 1];
    f[n] = Q::one();
    let mut height = 1;
    let mut step = n;
    for k in 1..=n {
        s.push(trace(k));
        // Newton identities fix this coefficient permanently. Products
        // and partial sums can be much taller than the reduced quotient.
        let mut v = Q::zero();
        for (power, coefficient) in s.iter().zip(&f[n - k + 1..]) {
            if !power.is_zero() && !coefficient.is_zero() {
                v -= power * coefficient;
            }
        }
        let q = v / integer(k);
        if q.is_zero() {
            continue;
        }
        height = height.max(q.numer().bits()).max(q.denom().bits());
        // The final support gcd divides every prefix gcd. Thus the
        // allowance per effective elimination row can only decrease.
        // Recheck earlier heights when a new term tightens the bound.
        step = step.gcd(&(n - k));
        if height > COMPOSITE_BITS || (n > 128 && height > (8192 * step / n) as u64) {
            return None;
        }
        f[n - k] = q;
    }
    Some(f)
}

#[test]
fn separation_height_matches_complete_reduced_coefficients() {
    let power = |bits: usize| Q::from_integer(BigInt::one() << (bits - 1));
    let replay = |n: usize, terms: &[(usize, Q)], accepted: bool| {
        let mut f = vec![Q::zero(); n + 1];
        f[n] = Q::one();
        for (i, q) in terms {
            f[*i] = q.clone();
        }
        let s = sums(&f, n);
        assert_eq!(from_sums(&s), f);
        let result = separation_polynomial(n, |k| s[k].clone());
        assert_eq!(result, accepted.then_some(f));
    };
    for n in [127, 128] {
        replay(n, &[(1, power(768))], true);
        replay(n, &[(1, power(769))], false);
    }
    // A power sum or numerator before division by k can exceed the
    // limit even when the final reduced coefficient fits exactly.
    for q in [power(63), power(63).recip()] {
        replay(129, &[(65, q.clone()), (0, Q::one())], true);
        replay(129, &[(1, q)], true);
    }
    replay(129, &[(1, power(64).recip())], false);
    replay(144, &[(132, power(682))], true);
    replay(144, &[(132, power(683))], false);
    // A later coprime index tightens the budget for an earlier row.
    replay(144, &[(132, power(60)), (1, Q::one())], false);
}

#[test]
fn proven_height_failure_stops_before_the_remaining_traces() {
    let last = std::cell::Cell::new(0);
    let result = separation_polynomial(132, |k| {
        last.set(k);
        if k == 1 {
            Q::from_integer(BigInt::one() << 62usize)
        } else {
            Q::zero()
        }
    });
    assert!(result.is_none());
    assert!(last.get() < 132);
}

fn weighted(s: &[Q], weight: usize) -> Poly {
    let mut power = Q::one();
    s.iter()
        .map(|v| {
            let x = v * &power;
            power *= integer(weight);
            x
        })
        .collect()
}
fn moment(l: &[Q], r: &[Q], k: usize) -> Q {
    (0..=k)
        .filter(|&j| !l[j].is_zero() && !r[k - j].is_zero())
        .map(|j| choose(k, j) * &l[j] * &r[k - j])
        .sum()
}

// The diagonal accounts for the known pairs (x,x), whose separating
// coordinate would be (1+w)x. It cannot represent distinct conjugates.
fn diagonal(s: &[Q], w: usize, k: usize, shift: usize) -> Q {
    &s[k + shift] * integer(w + 1).pow(k as i32)
}

fn isolate(a: &Generator, b: &Generator, f: Poly, weight: usize) -> Option<Generator> {
    let sequence = integer::Sturm::new(&f, &derivative(&f))?;
    if sequence.last_size() != 1 {
        return None;
    }
    let (mut l, mut h) = (a.lo.clone(), a.hi.clone());
    let (mut u, mut v) = (b.lo.clone(), b.hi.clone());
    let c = integer(weight);
    // Bounds always strictly enclose the intended root, including when an
    // input root happens to be the exact midpoint of an interval.
    for _ in 0..=64 {
        let lo = &l + &u * &c;
        let hi = &h + &v * &c;
        if sequence.count(&lo, &hi) == Some(1) {
            return Some(Generator {
                f,
                lo,
                hi,
                extended: a.extended || b.extended,
            });
        }
        (l, h) = integer::bracket(&a.f, &l, &h, 8, true)?;
        (u, v) = integer::bracket(&b.f, &u, &v, 8, true)?;
    }
    None
}

impl Generator {
    fn join_limit(&self) -> usize {
        if self.extended {
            EXTENDED_JOIN_LIMIT
        } else {
            MAX_PRODUCT
        }
    }
    fn variable(&self) -> Poly {
        self.reduced(vec![Q::zero(), Q::one()])
    }
    pub(crate) fn compose(&self, source: &[Q], image: &[Q]) -> Poly {
        let mut value = vec![Q::zero(); self.degree()];
        if image.len() >= 2
            && image[1].is_one()
            && image[0].is_zero()
            && image[2..].iter().all(Zero::is_zero)
        {
            return self.reduced(source.to_vec());
        }
        for c in source.iter().rev().skip_while(|c| c.is_zero()) {
            value = self.mul(&value, image);
            value[0] += c;
        }
        value
    }

    // Given m[k]=sum_i y_i gamma_i^k, interpolate y on the distinct roots
    // of f. The polynomial part of f(X) sum m[k]/X^(k+1) takes the value
    // y_i f'(gamma_i) at gamma_i, by partial fractions.
    fn numerator(f: &[Q], m: &[Q]) -> Poly {
        let n = f.len() - 1;
        let mut p = vec![Q::zero(); n];
        for (k, v) in m.iter().enumerate() {
            for j in k + 1..=n {
                p[j - 1 - k] += &f[j] * v;
            }
        }
        p
    }
    fn interpolate(&self, m: &[Q]) -> Option<Poly> {
        let p = Self::numerator(&self.f, m);
        let n = self.degree();
        if n <= MAX_PRODUCT {
            return Some(self.mul(&p, &self.inverse(&derivative(&self.f))));
        }
        // For F(T)=H(U), U=T^d and numerator P(U), recover
        // P/F'=T*P/(d*U*H'). Square-freeness implies gcd(H,U*H')=1.
        let step = (1..n)
            .filter(|&i| !self.f[i].is_zero() || !p[i].is_zero())
            .fold(n, |d, i| d.gcd(&i));
        let f = self.f.iter().step_by(step).cloned().collect::<Poly>();
        let a = p.into_iter().step_by(step).collect::<Poly>();
        let derivative = if step == 1 {
            derivative(&f)
        } else {
            let b = f
                .iter()
                .enumerate()
                .map(|(i, c)| c * integer(step * i))
                .collect();
            div_rem(b, &f).1
        };
        let v = integer::integral_inverse(&f, &derivative)?;
        if !small(&v, 8192) {
            return None;
        }
        let q = integer::multiply(&f, &a, &v).unwrap_or_else(|| div_rem(product(&a, &v), &f).1);
        let mut image = vec![Q::zero(); n];
        for (i, c) in q.into_iter().enumerate() {
            image[step * i + usize::from(step > 1)] = c;
        }
        Some(image)
    }
    fn verifies(&self, image: &[Q], child: &Self) -> bool {
        // A sparse projection can have a high exponent. Reject a wrong
        // candidate using disjoint exact enclosures before composing the
        // entire child polynomial at that exponent. Overlap proves nothing.
        if self.degree() > 64 && image.iter().filter(|v| !v.is_zero()).count() <= 8 {
            if let (Some((l, h)), Some((u, v))) = (self.refine(64), child.refine(64)) {
                let mut test = image.to_vec();
                if let Some(constant) = test.first_mut() {
                    *constant -= &u;
                    if interval_sign(&test, &l, &h) == Some(Ordering::Less) {
                        return false;
                    }
                    test[0] += u - v;
                    if interval_sign(&test, &l, &h) == Some(Ordering::Greater) {
                        return false;
                    }
                }
            }
        }
        if self.sign(&self.compose(&child.f, image)) != Ordering::Equal {
            return false;
        }
        self.inside_bracket(image, child)
    }
    fn inside_bracket(&self, image: &[Q], child: &Self) -> bool {
        let mut v = image.to_vec();
        v[0] -= &child.lo;
        if self.sign(&v) != Ordering::Greater {
            return false;
        }
        v[0] += &child.lo - &child.hi;
        self.sign(&v) == Ordering::Less
    }

    // A translated or scaled coordinate may carry a high-degree certificate
    // even when it generates exactly the same field. Center the two monic
    // polynomials at their root means. If y = m x + b, coefficient j scales
    // by m^(n-j). Recover candidates, then certify equation AND interval.
    fn affine_image(&self, child: &Self) -> Option<Poly> {
        let n = self.degree();
        if n == 2 && self.f == child.f {
            let other = vec![-&self.f[1], -Q::one()];
            return self.verifies(&other, child).then_some(other);
        }
        if n < 2
            || n != child.degree()
            || !small(&self.f, INPUT_BITS)
            || !small(&child.f, INPUT_BITS)
        {
            return None;
        }
        let centered = |g: &Self| {
            let mean = -&g.f[n - 1] / integer(n);
            let mut q = g.f.clone();
            if !mean.is_zero() {
                for i in (0..n).rev() {
                    for j in i..n {
                        let delta = &mean * &q[j + 1];
                        q[j] += delta;
                    }
                }
            }
            (mean, q)
        };
        let (x, f) = centered(self);
        let (y, g) = centered(child);
        for scale in matching_scales(&f, &g, IMAGE_BITS) {
            let image = self.reduced(vec![&y - &scale * &x, scale]);
            if self.verifies(&image, child) {
                return Some(image);
            }
        }
        None
    }

    // Recognize, for example, a fourth root inside a twelfth-root chart.
    // A quadratic child may also be a non-monomial function of alpha.
    fn subfield(self: &Arc<Self>, child: &Self) -> Option<Poly> {
        let n = self.degree();
        if n <= child.degree()
            || n > MAX_PRODUCT
            || n % child.degree() != 0
            || !small(&self.f, COMPOSITE_BITS)
            || !small(&child.f, INPUT_BITS)
        {
            return None;
        }
        for k in 2..=n / child.degree() {
            let mut image = vec![Q::zero(); n];
            image[k] = Q::one();
            if self.compose(&child.f, &image).iter().all(Zero::is_zero) {
                if self.verifies(&image, child) {
                    return Some(image);
                }
                image[k] = -Q::one();
                if self.verifies(&image, child) {
                    return Some(image);
                }
            }
        }
        if child.degree() == 2 && n <= 12 {
            let mut disc = vec![Q::zero(); n];
            disc[0] = &child.f[1] * &child.f[1] - integer(4) * &child.f[0];
            let root = self.represented_sqrt(&disc)?;
            for sign in [integer(2), -integer(2)] {
                let mut image: Poly = root.iter().map(|x| x / &sign).collect();
                image[0] -= &child.f[1] / integer(2);
                if small(&image, IMAGE_BITS) && self.verifies(&image, child) {
                    return Some(image);
                }
            }
        }
        None
    }

    // Recover an earlier input alpha of gamma = c alpha + delta from the
    // monic polynomials alone. Power sums determine the missing moments of
    // delta recursively. Never accept a candidate on trace evidence alone.
    fn projection(&self, child: &Self) -> Option<Poly> {
        let n = self.degree();
        let d = child.degree();
        if n <= d
            || n % d != 0
            || n > self.join_limit()
            || !small(&self.f, COMPOSITE_BITS)
            || !small(&child.f, COMPOSITE_BITS)
        {
            return None;
        }
        let p = sums(&self.f, n);
        let q = sums(&child.f, n);
        if self.extended && n == d * (d - 1) {
            for weight in 2..=WEIGHTS {
                let z = weighted(&q, weight);
                let trace = |k, shift| moment(&q[shift..], &z, k) - diagonal(&q, weight, k, shift);
                if p.iter().enumerate().any(|(i, x)| *x != trace(i, 0)) {
                    continue;
                }
                let moments: Poly = (0..n).map(|k| trace(k, 1)).collect();
                let left = self.interpolate(&moments)?;
                let right = self
                    .variable()
                    .iter()
                    .zip(&left)
                    .map(|(x, y)| (x - y) / integer(weight))
                    .collect();
                for image in [left, right] {
                    if small(&image, IMAGE_BITS) && self.verifies(&image, child) {
                        return Some(image);
                    }
                }
            }
        }
        for weight in 1..=WEIGHTS {
            let a = weighted(&q, weight);
            let bd = n / d;
            let mut b = vec![integer(bd)];
            // Only bd moments determine a monic companion of degree bd.
            // Extend by its Newton recurrence, checking each new mixed
            // moment before spending work on the higher orders.
            for k in 1..=bd {
                let other: Q = (1..=k)
                    .filter(|&j| !a[j].is_zero() && !b[k - j].is_zero())
                    .map(|j| choose(k, j) * &a[j] * &b[k - j])
                    .sum();
                b.push((&p[k] - other) / integer(d));
            }
            let companion = from_sums(&b);
            if (bd + 1..n).any(|k| {
                let v: Q = (1..=bd).map(|j| &companion[bd - j] * &b[k - j]).sum();
                b.push(-v);
                moment(&a, &b, k) != p[k]
            }) {
                if self.extended {
                    if let Some(image) = self.relative_projection(child, &p, &companion, weight) {
                        return Some(image);
                    }
                }
                continue;
            }
            let y = weighted(&q[1..], weight);
            let m: Poly = (0..n).map(|k| moment(&y, &b, k)).collect();
            let image = self.interpolate(&m)?;
            if small(&image, IMAGE_BITS) && self.verifies(&image, child) {
                return Some(image);
            }
        }
        None
    }
    fn separated(a: &Arc<Self>, b: &Arc<Self>, relative: Option<&[Poly]>) -> Result<Join, String> {
        let distinct = relative.is_none() && (a.extended || b.extended) && a.f == b.f;
        let n = relative.map_or(a.degree() * (b.degree() - usize::from(distinct)), |r| {
            r.len() - 1
        });
        if n > a.join_limit().max(b.join_limit())
            || !small(&a.f, INPUT_BITS)
            || !small(&b.f, INPUT_BITS)
        {
            return Err(LIMIT_MSG.into());
        }
        let x = sums(&a.f, n);
        let y = sums(&b.f, n);
        for weight in (1 + usize::from(distinct))..=WEIGHTS {
            let z = weighted(&y, weight);
            let trace = |k, shift| match relative {
                Some(rows) => dependency::relative_moment(rows, weight, k, shift),
                None if distinct => moment(&x[shift..], &z, k) - diagonal(&x, weight, k, shift),
                None => moment(&x[shift..], &z, k),
            };
            let Some(f) = separation_polynomial(n, |k| trace(k, 0)) else {
                continue;
            };
            // A non-separating weight gives a repeated factor, for example
            // alpha + beta for two roots of the very same polynomial.
            let Some(field) = isolate(a, b, f, weight) else {
                continue;
            };
            let m: Poly = (0..n).map(|k| trace(k, 1)).collect();
            if let Some(pair) = field.selected_component(a, b, &m, weight) {
                return Ok(pair);
            }
            let left = field.interpolate(&m).ok_or(LIMIT_MSG)?;
            let right: Poly = field
                .variable()
                .iter()
                .zip(&left)
                .map(|(t, h)| (t - h) / integer(weight))
                .collect();
            if !small(&left, IMAGE_BITS) || !small(&right, IMAGE_BITS) {
                continue;
            }
            if field.verifies(&left, a) && field.verifies(&right, b) {
                return Ok(Join {
                    field: Arc::new(field),
                    left,
                    right,
                });
            }
        }
        Err(LIMIT_MSG.into())
    }

    // For coprime r,s use T=|xy|. If i=s*j=1 mod r then
    // (T^i/|x|)^r = (T^(rs))^j/|x^r|. This works after serialization too.
    fn power_image(&self, child: &Self) -> Option<Poly> {
        let (n, r) = (self.degree(), child.degree());
        if r < 2
            || n <= r
            || n % r != 0
            || [self, child].iter().any(|g| {
                g.f[0].is_zero()
                    || !small(&g.f[..1], COMPOSITE_BITS)
                    || g.f[1..g.degree()].iter().any(|x| !x.is_zero())
            })
        {
            return None;
        }
        let s = n / r;
        let j = (1..r).find(|j| j * s % r == 1)?;
        let ratio = self.f[0].abs().pow(j as i32) / child.f[0].abs();
        let scale = Q::new(
            ratio.denom().nth_root(r as u32),
            ratio.numer().nth_root(r as u32),
        );
        if scale.pow(r as i32) * ratio != Q::one() {
            return None;
        }
        let mut image = vec![Q::zero(); n];
        for c in [scale.clone(), -scale] {
            image[s * j] = c;
            if self.verifies(&image, child) {
                return Some(image);
            }
        }
        None
    }

    // If |x|^r=|y|^s=c, the positive real lcm(r,s)-th root of c
    // contains both embeddings. Keep the sign of each selected root.
    fn common_power(a: &Self, b: &Self) -> Option<Join> {
        let n = a.degree().lcm(&b.degree());
        let (x, y) = (a.f[0].abs(), b.f[0].abs());
        if !(a.extended || b.extended)
            || a.degree() < 2
            || x.is_zero()
            || y.is_zero()
            || n > b.degree().max(EXTENDED_JOIN_LIMIT)
            || !small(&[x.clone(), y.clone()], INPUT_BITS)
            || [a, b]
                .iter()
                .any(|g| g.f[1..g.degree()].iter().any(|v| !v.is_zero()))
        {
            return None;
        }
        let common = x == y;
        let c = if common {
            x
        } else if a.degree() * b.degree() == n {
            x.pow(b.degree() as i32) * y.pow(a.degree() as i32)
        } else {
            return None;
        };
        if !small(std::slice::from_ref(&c), COMPOSITE_BITS) {
            return None;
        }
        let mut f = vec![Q::zero(); n + 1];
        f[n] = Q::one();
        f[0] = -&c;
        let hi = Q::from_integer(BigInt::one() << (c.numer().bits() as usize).div_ceil(n));
        let field = Arc::new(Self {
            f,
            lo: Q::zero(),
            hi,
            extended: true,
        });
        if !common {
            return Some(Join {
                left: field.power_image(a)?,
                right: field.power_image(b)?,
                field,
            });
        }
        let image = |g: &Self| {
            let mut v = vec![Q::zero(); n];
            v[n / g.degree()] = if g.sign(&g.variable()) == Ordering::Less {
                -Q::one()
            } else {
                Q::one()
            };
            v
        };
        Some(Join {
            field,
            left: image(a),
            right: image(b),
        })
    }
    // A mixed join may reuse an ordinary root as the extended parent.
    // Check its entire certificate under the target admission rules.
    pub(crate) fn checked_as_extended(&self) -> Option<Arc<Self>> {
        Self::checked(&format!(
            "{EXTENDED_PREFIX}{};{};{}",
            encoded(&self.f),
            self.lo,
            self.hi
        ))
        .ok()
    }
    fn build(a: &Arc<Self>, b: &Arc<Self>) -> Result<Join, String> {
        if a.same_root(b) {
            return Ok(Join {
                field: a.clone(),
                left: a.variable(),
                right: a.variable(),
            });
        }
        if let Some(joint) = Self::common_power(a, b) {
            return Ok(joint);
        }
        if let Some(joint) = radical_sum::pair(a, b).or_else(|| radical_sum::dependent_pair(a, b)) {
            return Ok(joint);
        }
        if a.extended || b.extended {
            if let Some(left) = b
                .power_image(a)
                .or_else(|| b.ratio_projection(a))
                .or_else(|| shifted_product::projection(b, a))
                .or_else(|| b.component_projection(a))
                .or_else(|| b.intersection_projection(a))
                .or_else(|| b.sparse_image(a))
                .or_else(|| {
                    (b.degree() > a.degree())
                        .then(|| b.trace_image(a))
                        .flatten()
                })
            {
                return Ok(Join {
                    field: b.clone(),
                    left,
                    right: b.variable(),
                });
            }
            if a.degree() == b.degree() {
                if let Some(right) = a.sparse_image(b) {
                    return Ok(Join {
                        field: a.clone(),
                        left: a.variable(),
                        right,
                    });
                }
            }
        }
        if let Some(left) = b.pair_projection(a) {
            return Ok(Join {
                field: b.clone(),
                left,
                right: b.variable(),
            });
        }
        // A chart can describe several components. The images are still
        // images of the original X, so lift() applies to every coefficient
        // without changing the selected real embedding.
        if b.degree() <= MAX_PRODUCT {
            // A failed modular search does not invalidate the original
            // square-free chart. Exact embedding checks below still apply.
            let left = a.minimal().unwrap_or_else(|| a.clone());
            let right = b.minimal().unwrap_or_else(|| b.clone());
            if left.f != a.f || right.f != b.f {
                return Self::joined(&left, &right);
            }
        }
        if a.degree() == 1 {
            let mut left = vec![Q::zero(); b.degree()];
            left[0] = -&a.f[0];
            return Ok(Join {
                field: b.clone(),
                left,
                right: b.variable(),
            });
        }
        let x = a.variable();
        // Overlapping certificates for the same root need not use the
        // same polynomial. Test in the smaller presentation first.
        if a.lo < b.hi && b.lo < a.hi && a.f != b.f && a.verifies(&x, b) {
            return Ok(Join {
                field: a.clone(),
                left: x.clone(),
                right: x,
            });
        }
        if let Some(right) = a
            .affine_image(b)
            .or_else(|| a.cyclic_cubic_image(b))
            .or_else(|| a.reciprocal_image(b))
        {
            return Ok(Join {
                field: a.clone(),
                left: x,
                right,
            });
        }
        if a.f == b.f {
            if let Some(joint) = a.conjugate_pair(b) {
                return Ok(joint);
            }
        }
        if let Some(left) = b.projection(a).or_else(|| b.subfield(a)).or_else(|| {
            (a.extended || b.extended)
                .then(|| b.hidden_projection(a))
                .flatten()
        }) {
            return Ok(Join {
                field: b.clone(),
                left,
                right: b.variable(),
            });
        }
        if a.extended || b.extended {
            if let Some(joint) = Self::intersection_pair(a, b).or_else(|| Self::shared_pair(a, b)) {
                return Ok(joint);
            }
            if a.f != b.f
                && [a, b]
                    .iter()
                    .any(|v| v.f[1..v.degree()].iter().any(|q| !q.is_zero()))
            {
                if let Some(left) = b.fractional_image(a) {
                    return Ok(Join {
                        field: b.clone(),
                        left,
                        right: b.variable(),
                    });
                }
                if a.degree() == b.degree() {
                    if let Some(right) = a.fractional_image(b) {
                        return Ok(Join {
                            field: a.clone(),
                            left: x,
                            right,
                        });
                    }
                }
            }
        }
        if a.extended || b.extended {
            if let Some(pair) = Self::fibre_pair(a, b).or_else(|| Self::local_pair(a, b)) {
                return Ok(pair);
            }
        }
        if a.extended || b.extended {
            if let Some(pair) = shifted_product::pair(a, b) {
                return Ok(pair);
            }
        }
        if let Some(pair) = Self::ratio_pair(a, b) {
            return Ok(pair.selected_ratio_component(a, b));
        }
        Self::separated(a, b, None)
    }
    pub(crate) fn joined(a: &Arc<Self>, b: &Arc<Self>) -> Result<Join, String> {
        if (a.degree(), &a.f, &a.lo, &a.hi) > (b.degree(), &b.f, &b.lo, &b.hi) {
            return Self::joined(b, a).map(Join::swap);
        }
        if let Some(c) = RECENT_PAIRS.with(|pairs| {
            pairs
                .borrow()
                .iter()
                .find(|(x, y, _)| x == a && y == b)
                .map(|(_, _, c)| c.as_ref().clone())
        }) {
            return Ok(c);
        }
        let result = Self::build(a, b)?;
        RECENT_PAIRS.with(|pairs| {
            let mut cache = pairs.borrow_mut();
            // A verified separating chart already provides both child
            // embeddings. Reuse them during closure and mixed arithmetic.
            if result.field.extended && result.field.degree() > b.degree() {
                for (child, map) in [(a, &result.left), (b, &result.right)] {
                    cache.push((
                        child.clone(),
                        result.field.clone(),
                        Arc::new(Join {
                            field: result.field.clone(),
                            left: map.clone(),
                            right: result.field.variable(),
                        }),
                    ));
                }
            }
            cache.push((a.clone(), b.clone(), Arc::new(result.clone())));
            let remove = cache.len().saturating_sub(24);
            cache.drain(..remove);
        });
        Ok(result)
    }
}
