//! Two quadratic covers of a common subfield. A rational involution
//! X -> q/X can have two simple poles in its invariant X+q/X. A single
//! inverse coordinate followed by polynomial composition misses these.
use super::*;

struct Cover {
    pole: Q,
    q: Q,
    h: Poly,
    unit: Q,
}

// The d(d-1) ordered ratios x_i/x_j form a reciprocal resolvent. A
// symmetric value can descend under T -> 1/T but then reopening it with
// either original root loses ratio_projection. Conservatively retain any
// chart of that shape, even if its provenance is unknown.
fn possible_ordered_ratios(f: &[Q]) -> bool {
    let n = f.len() - 1;
    if n <= MAX_PRODUCT || n > EXTENDED_JOIN_LIMIT || !f[0].is_one() {
        return false;
    }
    let mut d = 2;
    while d * (d - 1) < n {
        d += 1;
    }
    d * (d - 1) == n && f.iter().eq(f.iter().rev())
}

impl Cover {
    // If U=T+1/T and U^m=c with |c|>2^m, no T is on the unit circle.
    // Nonreal conjugates would give such a ratio. All-real inputs would
    // give d(d-1) distinct real ratios, whereas this cover has at most four.
    fn excludes_ordered_ratios(&self, binomial: bool) -> bool {
        binomial
            && self.pole.is_zero()
            && self.q.is_one()
            && self.h[0].abs() > Q::from_integer(BigInt::one() << (self.h.len() - 1))
    }

    // V=X-a, divrem(F,V)=(p,F(a)), hence 1/V=-p/F(a) mod F.
    // Use the same image and height limit when recovering a saved pair.
    fn invariant(&self, f: &[Q]) -> Option<Poly> {
        let (mut map, r) = div_rem(f.to_vec(), &[-&self.pole, Q::one()]);
        let factor = -&self.q / r.first()?;
        for c in &mut map {
            *c *= &factor;
        }
        map[0] -= &self.pole;
        map[1] += Q::one();
        small(&map, IMAGE_BITS.min((16384 / (f.len() - 1)) as u64)).then_some(map)
    }

    // In Q[U,V]/(H(U),V^2-UV+q) the normal form is A(U)+V B(U).
    // This is the whole original quotient: F(a+V)=V^m H(V+q/V)
    // and V is a unit. No irreducibility assumption is needed.
    fn project(&self, p: &[Q]) -> Option<Poly> {
        let m = self.h.len() - 1;
        let (mut a, mut b) = (vec![Q::zero(); m], vec![Q::zero(); m]);
        for c in p.iter().rev() {
            // Multiply by a_pole+V. Only U B can reach degree m.
            let top = b.last()?.clone();
            for j in (0..m).rev() {
                let mut next = &a[j] + &self.pole * &b[j];
                if j != 0 {
                    next += &b[j - 1];
                }
                if !top.is_zero() {
                    next -= &top * &self.h[j];
                }
                a[j] = &self.pole * &a[j] - &self.q * &b[j];
                b[j] = next;
            }
            a[0] += c;
            if !small(&a, 2048) || !small(&b, 2048) {
                return None;
            }
        }
        b.iter().all(Zero::is_zero).then_some(a)
    }

    // Enclose V and q/V directly. The dense inverse polynomial may
    // be too ill-conditioned for a useful enclosure at the same depth.
    fn image_interval(&self, g: &Generator, binomial: bool) -> Option<(Q, Q)> {
        let (lo, hi) = g.refine(96)?;
        let (l, r) = (lo - &self.pole, hi - &self.pole);
        if !(&l * &r).is_positive() {
            return None;
        }
        let (x, y) = if self.q.is_negative() {
            (&l, &r)
        } else {
            (&r, &l)
        };
        let pad = Q::new(BigInt::one(), BigInt::one() << 96usize);
        let (lo, hi) = (&l + &self.q / x - &pad, &r + &self.q / y + pad);
        if binomial && lo.is_positive() {
            return Some((Q::zero(), self.h[0].abs() + Q::one()));
        }
        if binomial && hi.is_negative() {
            return Some((-self.h[0].abs() - Q::one(), Q::zero()));
        }
        Some((lo, hi))
    }

    fn restore(&self, p: &mut Poly) {
        if !self.unit.is_one() {
            for c in p.iter_mut() {
                *c /= &self.unit;
            }
        }
        p[0] += &self.pole;
    }

    fn bounds(&self, g: &Generator) -> Option<(Q, Q)> {
        let (lo, hi) = integer::bracket(&g.f, &g.lo, &g.hi, 96, true)?;
        let (lo, hi) = if self.unit.is_negative() {
            (hi, lo)
        } else {
            (lo, hi)
        };
        Some((
            (lo - &self.pole) * &self.unit,
            (hi - &self.pole) * &self.unit,
        ))
    }
}

fn shift(f: &[Q], c: &Q) -> Poly {
    let mut t = f.to_vec();
    if !c.is_zero() {
        for i in (0..f.len() - 1).rev() {
            for j in i..f.len() - 1 {
                let delta = &t[j + 1] * c;
                t[j] += delta;
            }
        }
    }
    t
}

// For f(c+X)=X^m H(X+q/X), q f'(c)=f(c)(2mc+a_(2m-1)) and
// q^m=f(c). Recover a rational c from unambiguous residue images.
// The centered case has f'(c)=0 and is tried separately.
fn poles(f: &[Q]) -> Vec<Q> {
    let n = (f.len() - 1) as i64;
    let mut out = vec![Q::zero()];
    if !f[n as usize - 1].is_zero() {
        out.push(-&f[n as usize - 1] / integer(n as usize));
    }
    let (mut value, mut modulus) = (0i64, 1i64);
    for p in [127i64, 131, 137, 139] {
        let residue = |x: &BigInt| (x % p).to_i64().unwrap().rem_euclid(p);
        if f.iter().any(|x| residue(x.denom()) == 0) {
            continue;
        }
        let mut inv = vec![0, 1];
        for i in 2..p {
            inv.push(p - (p / i) * inv[(p % i) as usize] % p);
        }
        let a: Vec<_> = f
            .iter()
            .map(|x| residue(x.numer()) * inv[residue(x.denom()) as usize] % p)
            .collect();
        let mut root = None;
        for c in 0..p {
            let (mut x, mut y, mut z) = (1, 0, 0);
            for &v in a[..n as usize].iter().rev() {
                z = (z * c + y) % p;
                y = (y * c + x) % p;
                x = (x * c + v) % p;
            }
            if x == 0 || y == 0 {
                continue;
            }
            let q = x * (n * c + a[n as usize - 1]) * inv[y as usize] % p;
            let b =
                (n * (n - 1) / 2 * c * c + (n - 1) * a[n as usize - 1] * c + a[n as usize - 2]) % p;
            if q == 0 || z * q * q % p != x * b % p || (0..n / 2).fold(1, |v, _| v * q % p) != x {
                continue;
            }
            if root.is_some() {
                root = None;
                break;
            }
            root = Some(c);
        }
        if let Some(c) = root {
            value += modulus * ((c + p - value % p) * inv[(modulus % p) as usize] % p);
            modulus *= p;
        }
    }
    let (mut a, mut b, mut u, mut v) = (modulus, value, 0i64, 1i64);
    while 2 * b * b > modulus {
        let d = a / b;
        (a, b, u, v) = (b, a - d * b, v, u - d * v);
    }
    if b != 0 && 2 * v * v <= modulus {
        out.push(Q::new(b.into(), v.into()));
    }
    out
}

fn covers(f: &[Q]) -> Vec<Cover> {
    let n = f.len() - 1;
    let mut out = Vec::new();
    if !(4..=64).contains(&n) || n % 2 != 0 || !small(f, INPUT_BITS) || !denominators(f, 512) {
        return out;
    }
    let m = n / 2;
    for pole in poles(f) {
        if !small(std::slice::from_ref(&pole), 32) {
            continue;
        }
        let t = shift(f, &pole);
        if t[0].is_zero() || !small(&t, 512) {
            continue;
        }
        let q = Q::new(
            t[0].numer().abs().nth_root(m as u32),
            t[0].denom().nth_root(m as u32),
        );
        if !small(std::slice::from_ref(&q), 64) || q.pow(m as i32) != t[0].abs() {
            continue;
        }
        for q in [q.clone(), -q] {
            let mut power = Q::one();
            if !(1..=m).all(|i| {
                power *= &q;
                t[m - i] == &power * &t[m + i]
            }) {
                continue;
            }
            // D_i(X+q/X)=X^i+(q/X)^i. The mirror equations certify
            // all the coefficients of f(c+X), including its constant.
            let mut h = vec![Q::zero(); m + 1];
            h[0] = t[m].clone();
            let (mut prev, mut p) = (vec![integer(2)], vec![Q::zero(), Q::one()]);
            for i in 1..=m {
                for (a, b) in h.iter_mut().zip(&p) {
                    *a += b * &t[m + i];
                }
                let mut next = vec![Q::zero()];
                next.extend_from_slice(&p);
                for (a, b) in next.iter_mut().zip(prev) {
                    *a -= b * &q;
                }
                (prev, p) = (p, next);
            }
            if small(&h, 128) {
                out.push(Cover {
                    pole: pole.clone(),
                    q,
                    h,
                    unit: Q::one(),
                });
            }
        }
    }
    out
}

// Same weighted content as integralScale in selected-separation.ts.
// Scale the invariant independently of the other operand, so a cold
// projection also knows which scales to test.
pub(super) fn integral_scale(f: &[Q]) -> Option<Q> {
    let n = f.len() - 1;
    let mut d = BigInt::one();
    for x in f {
        d = d.lcm(x.denom());
        if d.bits() > 1024 {
            return None;
        }
    }
    let mut unit = Q::one();
    for p in [2i32, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31].map(BigInt::from) {
        let power = f[..n]
            .iter()
            .enumerate()
            .filter(|(_, x)| !x.is_zero())
            .map(|(i, x)| {
                let (mut a, mut b, mut k) = (x.numer().clone(), x.denom().clone(), 0i32);
                while a.is_multiple_of(&p) {
                    a /= &p;
                    k -= 1;
                }
                while b.is_multiple_of(&p) {
                    b /= &p;
                    k += 1;
                }
                Integer::div_ceil(&k, &((n - i) as i32))
            })
            .max()?;
        while d.is_multiple_of(&p) {
            d /= &p;
        }
        unit *= Q::from_integer(p).pow(power);
    }
    unit *= d;
    (!unit.is_one() && small(std::slice::from_ref(&unit), 32)).then_some(unit)
}

fn charts(f: &[Q], both: bool) -> Vec<Cover> {
    let mut out = vec![];
    for x in covers(f) {
        let m = x.h.len() - 1;
        let h = shift(&x.h, &(-&x.h[m - 1] / integer(m)));
        if h[..m].iter().all(Zero::is_zero) {
            continue;
        }
        let mut units = vec![Q::one()];
        units.extend(integral_scale(&h));
        for s in units {
            for unit in [s.clone(), -s].into_iter().take(if both { 2 } else { 1 }) {
                let mut h = x.h.clone();
                let mut k = unit.clone();
                for c in h[..m].iter_mut().rev() {
                    *c *= &k;
                    k *= &unit;
                }
                let q = &x.q * &unit * &unit;
                if small(&h, 128) && small(std::slice::from_ref(&q), 64) {
                    out.push(Cover {
                        pole: x.pole.clone(),
                        q,
                        h,
                        unit,
                    });
                }
            }
        }
    }
    out
}

fn denominators(p: &[Q], bits: u64) -> bool {
    let mut d = BigInt::one();
    p.iter().all(|x| {
        d = d.lcm(x.denom());
        d.bits() <= bits
    })
}

fn even(f: &[Q]) -> bool {
    f.iter().skip(1).step_by(2).all(Zero::is_zero)
}

// X+q/X=W-d, Y+r/Y=W+d. For T=X+Y, R=T-W satisfies
// R^4-(W^2+d^2-2(q+r))R^2+(r-q-dW)^2=0, 2X=T-d+(r-q-dW)/R.
// rows[j][i]=Tr(W^i R^(2j)). Odd powers of R have zero trace.
fn resolvent(h: &[Q], d: &Q, q: &Q, r: &Q, diff: bool) -> Option<(Poly, Poly)> {
    let n = 4 * (h.len() - 1);
    let budget = (4096 / n) as u64;
    let mut input = h.to_vec();
    input.extend([d.clone(), q.clone(), r.clone()]);
    if r.is_zero()
        || (d.is_zero() && q == r)
        || !small(&input, budget)
        || !denominators(&input, budget)
        || (diff && (!d.is_zero() || even(h) || h[0].is_zero()))
    {
        return None;
    }
    let d2 = d * d;
    let a = &d2 - integer(2) * (q + r);
    let b = r - q;
    let b2 = &b * &b;
    let db = integer(2) * d * &b;
    let w = sums(h, n);
    if !small(&w, 8192) {
        return None;
    }
    let mut rows = vec![w.into_iter().map(|x| x * integer(4)).collect::<Poly>()];
    for j in 1..=n / 2 {
        let u = &rows[j - 1];
        let row: Poly = (0..=n - 2 * j)
            .map(|i| {
                let x = &u[i + 2] + &a * &u[i];
                if j == 1 {
                    return x / integer(2);
                }
                let v = &rows[j - 2];
                x + &db * &v[i + 1] - &b2 * &v[i] - &d2 * &v[i + 2]
            })
            .collect();
        if !small(&row, 8192) {
            return None;
        }
        rows.push(row);
    }
    let (mut trace, mut mixed) = (vec![], vec![]);
    // For d=0, T=X-Y has the same relative moments as R and
    // 2X=W+T+(r-q)/T. Use the shorter map whenever this separates.
    for k in 0..=n {
        if diff {
            trace.push(if k % 2 == 0 {
                rows[k / 2][0].clone()
            } else {
                Q::zero()
            });
            if k < n {
                mixed.push(if k % 2 == 0 {
                    rows[k / 2][1].clone()
                } else {
                    &b * &trace[k - 1]
                });
            }
            continue;
        }
        let (mut t, mut z) = (Q::zero(), Q::zero());
        let mut c = BigInt::one();
        for j in 0..=k {
            let row = &rows[j / 2];
            let i = k - j;
            if j % 2 == 0 {
                t += &row[i] * &c
            } else {
                z += (&b * &row[i] - d * &row[i + 1]) * &c
            }
            c = c * (k - j) / (j + 1);
        }
        trace.push(t);
        mixed.push(z);
    }
    let f = from_sums(&trace);
    let step = (1..n)
        .filter(|&i| !f[i].is_zero())
        .fold(n, |s, i| s.gcd(&i));
    if !small(&f, COMPOSITE_BITS.min((8192 * step / n) as u64)) {
        return None;
    }
    let moments = (0..n)
        .map(|k| (&trace[k + 1] + &mixed[k] - d * &trace[k]) / integer(2))
        .collect();
    Some((f, moments))
}

impl Generator {
    pub(super) fn intersection_pair(a: &Self, b: &Self) -> Option<Join> {
        if a.degree() != b.degree() || a.f == b.f {
            return None;
        }
        let xs = charts(&a.f, false);
        if xs.is_empty() {
            return None;
        }
        for y in charts(&b.f, true) {
            for x in &xs {
                let m = x.h.len() - 1;
                let d = (&x.h[m - 1] - &y.h[m - 1]) / integer(2 * m);
                if !small(std::slice::from_ref(&d), 64) {
                    continue;
                }
                let h = shift(&x.h, &(-&d));
                if h != shift(&y.h, &d) {
                    continue;
                }
                for diff in [true, false] {
                    let Some((f, moments)) = resolvent(&h, &d, &x.q, &y.q, diff) else {
                        continue;
                    };
                    let (l, h) = x.bounds(a)?;
                    let (u, v) = y.bounds(b)?;
                    let (u, v) = if diff { (-v, -u) } else { (u, v) };
                    let lo = l + u;
                    let hi = h + v;
                    if !small(&[lo.clone(), hi.clone()], 2048) {
                        continue;
                    }
                    let Some(seq) = integer::Sturm::new(&f, &derivative(&f)) else {
                        continue;
                    };
                    if seq.last_size() != 1 || seq.count(&lo, &hi) != Some(1) {
                        continue;
                    }
                    let field = Arc::new(Self {
                        f,
                        lo,
                        hi,
                        extended: true,
                    });
                    let Some(mut left) = field.interpolate(&moments) else {
                        continue;
                    };
                    let mut right = field.variable();
                    for (a, b) in right.iter_mut().zip(&left) {
                        *a = if diff { b - &*a } else { &*a - b };
                    }
                    x.restore(&mut left);
                    y.restore(&mut right);
                    if small(&left, IMAGE_BITS)
                        && small(&right, IMAGE_BITS)
                        && field.verifies(&left, a)
                        && field.verifies(&right, b)
                    {
                        return Some(Join { field, left, right });
                    }
                }
            }
        }
        None
    }

    pub(crate) fn reciprocal_value(
        self: &Arc<Self>,
        p: &[Q],
        require_generator: bool,
    ) -> Option<(Arc<Self>, Poly)> {
        let n = self.degree();
        // V^m (p(a+V)-p(a+q/V)) for nonconstant p of degree <=m
        // has lower degree than F or the wrong constant/leading ratio.
        if n > 64 || n % 2 != 0 || p.len() <= n / 2 + 1 {
            return None;
        }
        // A square can descend for both signs of q. Try the sparse
        // shared equation before its more expensive translated one.
        let preserve_ratios = possible_ordered_ratios(&self.f);
        let mut candidates = covers(&self.f);
        candidates.sort_by_key(|x| x.h.iter().filter(|v| !v.is_zero()).count());
        candidates.into_iter().find_map(|cover| {
            let m = n / 2;
            let binomial = !cover.h[0].is_zero() && cover.h[1..m].iter().all(Zero::is_zero);
            if (require_generator && !binomial)
                || (preserve_ratios && !cover.excludes_ordered_ratios(binomial))
            {
                return None;
            }
            let map = cover.project(p)?;
            // Only replace a working small-chart path if this map
            // generates U: U^m=c!=0, gcd(j,m)=1 and A=a+b U^j.
            if require_generator {
                let j = map.iter().rposition(|v| !v.is_zero())?;
                if j == 0 || j.gcd(&m) != 1 || map[1..j].iter().any(|v| !v.is_zero()) {
                    return None;
                }
            }
            let b = cover.invariant(&self.f)?;
            let bracket = cover.image_interval(self, binomial)?;
            self.verified_image(&b, &cover.h, map, bracket)
        })
    }

    // T's first two moments determine the missing translation and norm.
    // Reconstruct and compare the entire polynomial before interpolation.
    pub(super) fn intersection_projection(&self, child: &Self) -> Option<Poly> {
        let n = self.degree();
        if n != 2 * child.degree() || !small(&self.f, COMPOSITE_BITS) {
            return None;
        }
        for x in charts(&child.f, true) {
            for diff in [true, false] {
                if diff && !even(&self.f) {
                    continue;
                }
                let m = n / 4;
                let t = sums(&self.f, 2);
                let d = if diff {
                    Q::zero()
                } else {
                    &t[1] / integer(n) + &x.h[m - 1] / integer(m)
                };
                if !small(std::slice::from_ref(&d), 64) {
                    continue;
                }
                let h = shift(&x.h, &(-&d));
                let s =
                    integer(if diff { 2 } else { 6 }) * &sums(&h, 2)[2] + integer(2 * m) * &d * &d;
                let r = (s - &t[2]) / integer(n) - &x.q;
                let Some((f, moments)) = resolvent(&h, &d, &x.q, &r, diff) else {
                    continue;
                };
                if self.f != f {
                    continue;
                }
                let Some(mut map) = self.interpolate(&moments) else {
                    continue;
                };
                x.restore(&mut map);
                if !small(&map, IMAGE_BITS) {
                    continue;
                }
                if self.verifies(&map, child) {
                    return Some(map);
                }
                if diff {
                    for x in map.iter_mut().skip(1).step_by(2) {
                        *x = -&*x;
                    }
                    if self.verifies(&map, child) {
                        return Some(map);
                    }
                }
            }
        }
        for x in covers(&self.f) {
            if x.h != child.f {
                continue;
            }
            let Some(map) = x.invariant(&self.f) else {
                continue;
            };
            if self.verifies(&map, child) {
                return Some(map);
            }
        }
        None
    }
}
