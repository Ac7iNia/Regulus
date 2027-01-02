//! A bounded search for general common subfields. Build a rational
//! correspondence on the tensor, not an assumed shape for its generators.
use super::frobenius::{modular_fibres, Chart};
use super::*;
use integer::modular::{digit, power, reciprocal, M};
use num_bigint::Sign;
use std::collections::HashMap;

type Row = Vec<BigInt>;
fn height(f: &[BigInt]) -> BigInt {
    f.iter().map(Signed::abs).max().unwrap_or_default()
}
fn zeros(n: usize) -> Row {
    vec![BigInt::zero(); n]
}
fn centered(x: BigInt, p: &BigInt) -> BigInt {
    let v = x.mod_floor(p);
    if (&v << 1usize) > *p {
        v - p
    } else {
        v
    }
}
fn slope(f: &[BigInt]) -> Row {
    f.iter().enumerate().skip(1).map(|(i, v)| v * i).collect()
}
fn poly(v: Row) -> Poly {
    v.into_iter().map(Q::from_integer).collect()
}
fn radius(f: &[BigInt]) -> BigInt {
    let (mut l, mut r) = (BigInt::zero(), BigInt::one());
    let encloses = |a: &BigInt| {
        let mut t = BigInt::one();
        for c in f.iter().rev().skip(1) {
            t = t * a - c.abs();
            if !t.is_positive() {
                return false;
            }
        }
        true
    };
    while !encloses(&r) {
        r <<= 1usize;
    }
    while &r - &l > BigInt::one() {
        let mid = (&l + &r) >> 1usize;
        if encloses(&mid) {
            r = mid
        } else {
            l = mid
        }
    }
    r
}
fn powers(f: &[BigInt]) -> Row {
    let n = f.len() - 1;
    let mut s = vec![BigInt::from(n)];
    for k in 1..=n + 1 {
        let x = (1..=n.min(k))
            .map(|j| {
                if j == k {
                    &f[n - j] * k
                } else {
                    &f[n - j] * &s[k - j]
                }
            })
            .sum::<BigInt>();
        s.push(-x);
    }
    s
}

fn sieve(f: &[BigInt], g: &[BigInt], size: usize, p: i64) -> impl Fn(&[i64]) -> bool {
    let (x, y, a, b) = (powers(f), powers(g), radius(f), radius(g));
    let (n, m) = (f.len() - 1, g.len() - 1);
    let mut tests = vec![];
    for i in 1..=2 {
        for j in 1..=2 {
            let limit = a.pow(i as u32) * b.pow(j as u32) * size;
            if (&limit << 1usize) >= BigInt::from(p) {
                continue;
            }
            let values = (0..n * m)
                .map(|k| digit(&x[k / m + i], p) * digit(&y[k % m + j], p) % p)
                .collect::<M>();
            tests.push((limit.to_i64().unwrap(), values));
        }
    }
    move |e: &[i64]| {
        tests.iter().all(|(bound, t)| {
            let v = e.iter().zip(t).map(|(x, y)| x * y).sum::<i64>() % p;
            v.min(p - v) <= *bound
        })
    }
}

// Kronecker substitution with m-1 empty Y slots between successive X
// rows. At most nm products of residues contribute to each slot.
fn product(a: &[BigInt], b: &[BigInt], f: &[BigInt], g: &[BigInt], q: &BigInt) -> Row {
    let (n, m) = (f.len() - 1, g.len() - 1);
    let w = 2 * m - 1;
    let width = (2 * q.bits() as usize + 11).div_ceil(8);
    let pack = |v: &[BigInt]| {
        let mut out = vec![0; n * w * width];
        for (k, x) in v.iter().enumerate() {
            let i = (k / m * w + k % m) * width;
            let bytes = x.to_bytes_le().1;
            out[i..i + bytes.len()].copy_from_slice(&bytes);
        }
        BigInt::from_bytes_le(Sign::Plus, &out)
    };
    let x = pack(a);
    let y = if std::ptr::eq(a, b) {
        &x * &x
    } else {
        x * pack(b)
    };
    let mut out = zeros((2 * n - 1) * w);
    for (v, chunk) in out.iter_mut().zip(y.to_bytes_le().1.chunks(width)) {
        *v = BigInt::from_bytes_le(Sign::Plus, chunk);
    }
    for i in (n..2 * n - 1).rev() {
        for j in 0..w {
            let t = &out[i * w + j] % q;
            if t.is_zero() {
                continue;
            }
            for k in 0..n {
                if !f[k].is_zero() {
                    out[(i - n + k) * w + j] -= &t * &f[k];
                }
            }
        }
    }
    for i in 0..n {
        for j in (m..w).rev() {
            let t = &out[i * w + j] % q;
            if t.is_zero() {
                continue;
            }
            for k in 0..m {
                if !g[k].is_zero() {
                    out[i * w + j - m + k] -= &t * &g[k];
                }
            }
        }
    }
    (0..n * m)
        .map(|k| out[k / m * w + k % m].mod_floor(q))
        .collect()
}

fn mul(u: &[BigInt], v: &[BigInt], f: &[BigInt], r: &BigInt) -> Row {
    product(u, v, f, &[BigInt::zero(), BigInt::one()], r)
}
fn evaluate(h: &[BigInt], v: &[BigInt], f: &[BigInt], r: &BigInt) -> Row {
    let mut out = zeros(v.len());
    for (i, c) in h.iter().rev().enumerate() {
        if i != 0 {
            out = mul(&out, v, f, r);
        }
        out[0] = (&out[0] + c).mod_floor(r);
    }
    out
}
// Lift one root per local pair. The lifted Frobenius then produces all
// its conjugates without a Newton iteration per combination of phases.
fn root(h: &[BigInt], mut v: Row, f: &[BigInt], p: i64, q: &BigInt) -> Option<Row> {
    let mut r = BigInt::from(p);
    if r == *q {
        return Some(v);
    }
    let dh = slope(h);
    let image = evaluate(&dh, &v, f, &r)
        .iter()
        .map(|x| digit(x, p))
        .collect();
    let a = f.iter().map(|x| digit(x, p)).collect::<M>();
    let mut inv = reciprocal(image, &a, p)?
        .into_iter()
        .map(BigInt::from)
        .collect::<Row>();
    inv.resize(v.len(), BigInt::zero());
    while r < *q {
        r = &r * &r;
        let delta = mul(&evaluate(h, &v, f, &r), &inv, f, &r);
        for (a, b) in v.iter_mut().zip(delta) {
            *a = (&*a - b).mod_floor(&r);
        }
        if r < *q {
            let mut u = mul(&evaluate(&dh, &v, f, &r), &inv, f, &r);
            u[0] -= 2;
            for a in &mut u {
                *a = (-&*a).mod_floor(&r);
            }
            inv = mul(&u, &inv, f, &r);
        }
    }
    Some(v)
}

fn cycle(f: &[BigInt], p: i64, q: &BigInt) -> Option<Vec<Row>> {
    let n = f.len() - 1;
    let a = f.iter().map(|x| digit(x, p)).collect::<M>();
    let mut xp = power(vec![0, 1], p, &a, p)
        .into_iter()
        .map(BigInt::from)
        .collect::<Row>();
    xp.resize(n, BigInt::zero());
    let sigma = root(f, xp, f, p, q)?;
    let mut basis = vec![zeros(n)];
    basis[0][0] = BigInt::one();
    for i in 1..n {
        basis.push(mul(&basis[i - 1], &sigma, f, q));
    }
    Some(basis)
}

fn image(
    main: &Generator,
    child: &Generator,
    f: &[BigInt],
    g: &[BigInt],
    chart: &Chart,
) -> Option<Poly> {
    let (p, n, m) = (chart.p, f.len() - 1, g.len() - 1);
    let bound = height(f) * radius(g) * (n * n);
    let mut q = BigInt::from(p);
    while q <= (&bound << 1usize) {
        q = &q * &q;
    }
    if q.bits() > 768 {
        return None;
    }
    let mut h = if chart.partial {
        vec![BigInt::zero()]
    } else {
        vec![]
    };
    h.extend_from_slice(g);
    let basis = cycle(f, p, &q)?;
    let t = powers(g);
    let df = slope(f).iter().map(|x| x.mod_floor(&q)).collect::<Row>();
    let mut terms: HashMap<(usize, usize), Vec<Row>> = HashMap::new();
    let mut cost = 0;
    for plan in &chart.plans {
        let mut out = zeros(n);
        for pair in plan {
            let key = (pair.i, pair.j);
            if let std::collections::hash_map::Entry::Vacant(entry) = terms.entry(key) {
                cost += n * n * (m + 1);
                if cost > 1200000 {
                    return None;
                }
                let parts = &chart.parts[&key];
                let mut v = zeros(n);
                for (k, x) in parts[0].iter().enumerate() {
                    v[k / m] += &t[1 + k % m] * *x;
                }
                for x in &mut v {
                    *x = x.mod_floor(&BigInt::from(p));
                }
                let mut u = root(&h, v, f, p, &q)?;
                let mut list = vec![];
                for _ in 0..parts.len() {
                    list.push(mul(&df, &u, f, &q));
                    let mut w = zeros(n);
                    for (row, c) in basis.iter().zip(&u) {
                        if !c.is_zero() {
                            for (a, b) in w.iter_mut().zip(row) {
                                *a += b * c;
                            }
                        }
                    }
                    u = w.into_iter().map(|x| x % &q).collect();
                }
                entry.insert(list);
            }
            for (a, b) in out.iter_mut().zip(&terms[&key][pair.phase]) {
                *a += b;
            }
        }
        let numerator = out.into_iter().map(|x| centered(x, &q)).collect::<Row>();
        if height(&numerator) > bound {
            continue;
        }
        let num = poly(numerator);
        let den = derivative(&main.f);
        if integer::possible_map(&main.f, &child.f, &num, &den) != Some(true) {
            continue;
        }
        let inverse = integer::integral_inverse(&main.f, &den)?;
        if !small(&inverse, 8192) {
            return None;
        }
        let candidate = main.mul(&num, &inverse);
        if small(&candidate, IMAGE_BITS) && main.verifies(&candidate, child) {
            return Some(candidate);
        }
    }
    None
}

// The rational numerator f'(X)g'(Y)E is integral. Synthetic division
// from one end or the other bounds every coefficient of f(X)/(X-x)
// by n times the height of f. A single fibre contributes one product.
fn numerators(f: &[BigInt], g: &[BigInt], size: usize, chart: &Chart) -> Option<Vec<Row>> {
    let (n, m) = (f.len() - 1, g.len() - 1);
    let bound = height(f) * height(g) * (n * m * size);
    let mut q = BigInt::from(chart.p);
    while q <= (&bound << 1usize) {
        q = &q * &q;
        if q.bits() > 768 {
            return None;
        }
    }
    let lift = |initial: M| {
        let mut e = initial.into_iter().map(BigInt::from).collect::<Row>();
        let mut r = BigInt::from(chart.p);
        while r < q {
            r = &r * &r;
            let square = product(&e, &e, f, g, &r);
            let cube = product(&square, &e, f, g, &r);
            e = square
                .into_iter()
                .zip(cube)
                .map(|(x, y)| (x * 3i32 - y * 2i32).mod_floor(&r))
                .collect();
        }
        e
    };
    let (df, dg) = (slope(f), slope(g));
    let h = (0..n * m)
        .map(|i| (&df[i / m] * &dg[i % m]).mod_floor(&q))
        .collect::<Row>();
    let accepts = sieve(f, g, size, chart.p);
    let plans: Vec<_> = chart
        .plans
        .iter()
        .filter(|plan| accepts(&chart.candidate(plan, n * m)))
        .collect();
    let mut out = vec![];
    if plans.len() <= 8 {
        for plan in plans {
            let e = lift(chart.candidate(plan, n * m));
            let u = product(&e, &h, f, g, &q)
                .into_iter()
                .map(|v| centered(v, &q))
                .collect::<Row>();
            if height(&u) <= bound {
                out.push(u);
            }
        }
        return Some(out);
    }
    // Orthogonal local idempotents add after lifting. Form the terms
    // once and prune nonintegral combinations coefficient by coefficient.
    let basis = cycle(f, chart.p, &q)?;
    let mut cache: HashMap<(usize, usize, usize), Vec<Row>> = HashMap::new();
    let mut work = 0;
    for plan in plans {
        for &pair in plan {
            let period = pair.period;
            let key = (pair.i, pair.j, period);
            if cache.contains_key(&key) {
                continue;
            }
            work += n * m * (period + 8);
            if work > 120000 {
                return None;
            }
            let mut e =
                lift(chart.candidate(&[super::frobenius::Pair { phase: 0, ..pair }], n * m));
            let mut list = vec![product(&e, &h, f, g, &q)];
            while list.len() < period {
                let mut w = zeros(n * m);
                for x in 0..n {
                    for y in 0..n {
                        if !basis[x][y].is_zero() {
                            for k in 0..m {
                                w[y * m + k] += &basis[x][y] * &e[x * m + k];
                            }
                        }
                    }
                }
                e = w.into_iter().map(|v| v % &q).collect();
                list.push(product(&e, &h, f, g, &q));
            }
            cache.insert(key, list);
        }
        let terms: Vec<_> = plan
            .iter()
            .map(|pair| &cache[&(pair.i, pair.j, pair.period)][pair.phase])
            .collect();
        let mut u = vec![];
        for k in 0..n * m {
            let v = centered(terms.iter().map(|t| &t[k]).sum(), &q);
            if v.abs() > bound {
                break;
            }
            u.push(v);
        }
        if u.len() == n * m {
            out.push(u);
        }
    }
    Some(out)
}
fn recover(f: &[BigInt], g: &[BigInt], size: usize, u: Row) -> Option<Vec<Poly>> {
    let (n, m) = (f.len() - 1, g.len() - 1);
    let mut rows = vec![zeros(size + 1); size + 1];
    for j in 0..m {
        for i in 0..=size {
            let mut t = if i < n {
                u[(n - i - 1) * m + m - j - 1].clone()
            } else {
                BigInt::zero()
            };
            for k in 1..=n.min(i) {
                t -= &f[n - k] * &rows[j][i - k];
            }
            rows[j][i] = t;
        }
    }
    for i in 0..=size {
        for j in 0..=size - i {
            let mut t = rows[j][i].clone();
            for k in 1..=m.min(j) {
                t -= &g[m - k] * &rows[j - k][i];
            }
            if t.bits() > 8192 {
                return None;
            }
            rows[j][i] = t;
        }
    }
    if rows[0][0] != BigInt::from(size) {
        return None;
    }
    Some(rows.into_iter().map(poly).collect())
}

impl Generator {
    pub(super) fn fibre_pair(a: &Arc<Self>, b: &Arc<Self>) -> Option<Join> {
        let (m, n) = (a.degree(), b.degree());
        if m < 2 || n > 64 || n * m > 2048 || !small(&a.f, INPUT_BITS) || !small(&b.f, INPUT_BITS) {
            return None;
        }
        if a.f.iter().chain(&b.f).any(|x| !x.is_integer()) {
            let normalize = |x: &Self| -> Option<(Arc<Self>, Q)> {
                let s = intersection::integral_scale(&x.f).unwrap_or_else(Q::one);
                let mut f = x.f.clone();
                let mut k = s.clone();
                for c in f[..x.degree()].iter_mut().rev() {
                    *c *= &k;
                    if !c.is_integer() {
                        return None;
                    }
                    k *= &s;
                }
                Some((
                    Arc::new(Self {
                        f,
                        lo: &x.lo * &s,
                        hi: &x.hi * &s,
                        extended: true,
                    }),
                    s,
                ))
            };
            let ((x, u), (y, v)) = (normalize(a)?, normalize(b)?);
            let mut joint = Self::fibre_pair(&x, &y)?;
            for c in &mut joint.left {
                *c /= &u;
            }
            for c in &mut joint.right {
                *c /= &v;
            }
            return (joint.field.verifies(&joint.left, a) && joint.field.verifies(&joint.right, b))
                .then_some(joint);
        }
        let (f, g) = (
            b.f.iter().map(|c| c.numer().clone()).collect::<Row>(),
            a.f.iter().map(|c| c.numer().clone()).collect::<Row>(),
        );
        if m == n && height(&g) < height(&f) {
            return Self::fibre_pair(b, a).map(Join::swap);
        }
        for d in (2..=m).rev() {
            if n * m > 64 * d {
                break;
            }
            if n % d != 0 || m % d != 0 {
                continue;
            }
            if d < m && f == g {
                break;
            }
            let Some(chart) = modular_fibres(&f, &g, d) else {
                continue;
            };
            if d == m {
                if let Some(left) = image(b, a, &f, &g, &chart) {
                    return Some(Join {
                        field: b.clone(),
                        left,
                        right: b.variable(),
                    });
                }
                continue;
            }
            let size = n * m / d;
            let Some(proposals) = numerators(&f, &g, size, &chart) else {
                continue;
            };
            for u in proposals {
                let Some(rows) = recover(&f, &g, size, u) else {
                    continue;
                };
                if let Ok(joint) = Self::separated(b, a, Some(&rows)) {
                    return Some(joint.swap());
                }
            }
        }
        None
    }
}
