//! Bounded searches for dependencies between isolated real generators.
use super::*;
use std::collections::HashMap;

#[path = "dense_image.rs"]
mod dense_image;

// A shared field of degree d requires d | gcd(m,n) and the relative
// construction has size mn/d. Test this before changing coordinates.
fn shared_degrees(m: usize, n: usize) -> impl Iterator<Item = usize> {
    let common = m.gcd(&n);
    (2..=common)
        .rev()
        .filter(move |&d| common % d == 0 && (d != m || d != n) && m * n / d <= EXTENDED_JOIN_LIMIT)
}

#[cfg(test)]
#[test]
fn shared_degrees_preserve_every_affordable_proper_factor_in_order() {
    for n in 2..=EXTENDED_JOIN_LIMIT {
        for m in 2..=n {
            let expected = (2..=m).rev().filter(|&d| {
                m % d == 0 && n % d == 0 && d != n && m * n / d <= EXTENDED_JOIN_LIMIT
            });
            assert!(shared_degrees(m, n).eq(expected), "{m}, {n}");
        }
    }
}

// For f=H(P) with H monic and centered of degree d, P is the
// polynomial part of f^(1/d) at infinity. Compute those coefficients
// by logarithmic differentiation, then certify H by repeated division.
fn decomposition(f: &[Q], d: usize) -> Option<(Poly, Poly)> {
    let n = f.len() - 1;
    let r = n / d;
    let mut p = vec![Q::zero(); r + 1];
    p[r] = Q::one();
    for j in 1..=r {
        let v: Q = (1..=j)
            .filter(|&i| !f[n - i].is_zero())
            .map(|i| (integer((d + 1) * i) - integer(d * j)) * &f[n - i] * &p[r - j + i])
            .sum();
        p[r - j] = v / integer(d * j);
    }
    if !small(&p, 128) {
        return None;
    }
    let mut h = vec![];
    let mut t = f.to_vec();
    while !t.is_empty() {
        let (q, b) = div_rem(t, &p);
        if b.len() > 1 || !small(&q, 512) {
            return None;
        }
        h.push(b.first().cloned().unwrap_or_default());
        t = q;
    }
    Some((p, h))
}

// A necessary condition for f(c+z)^(1/d) is that coefficients r+1
// through 2r-1 vanish, where r=n/d. Sieve small rational poles in
// two residue fields before repeating the full decomposition over Q.
fn poles(f: &[Q]) -> Vec<Q> {
    let n = f.len() - 1;
    let mut out: Vec<_> = [0, 1, -1, 2, -2].map(|v| Q::from_integer(v.into())).into();
    if n > 16 || !(2..=n / 2).any(|d| n % d == 0) {
        return out;
    }
    let mut candidates = Vec::new();
    for b in 1..=16i64 {
        for a in -16..=16i64 {
            if a != 0 && (b != 1 || a.abs() > 2) && a.gcd(&b) == 1 {
                candidates.push((a, b));
            }
        }
    }
    let mut sieved = false;
    for p in [127i64, 131] {
        let mut inv = vec![0, 1];
        for i in 2..p {
            inv.push(p - (p / i) * inv[(p % i) as usize] % p);
        }
        let residue = |x: &BigInt| (x % p).to_i64().unwrap().rem_euclid(p) as usize;
        if f.iter().any(|v| residue(v.denom()) == 0) {
            continue;
        }
        sieved = true;
        let source: Vec<_> = f
            .iter()
            .map(|v| residue(v.numer()) as i64 * inv[residue(v.denom())] % p)
            .collect();
        let possible: Vec<_> = (0..p)
            .map(|c| {
                let mut t = source.clone();
                for i in (0..n).rev() {
                    for j in i..n {
                        t[j] = (t[j] + c * t[j + 1]) % p;
                    }
                }
                t[0] == 0
                    || (2..=n / 2).filter(|d| n % d == 0).any(|d| {
                        let r = n / d;
                        let mut a = [0i64; 16];
                        a[0] = 1;
                        for j in 1..2 * r {
                            let mut v = 0;
                            for i in 1..=j {
                                v += (((d + 1) * i) as i64 - (d * j) as i64) * t[i] * a[j - i];
                            }
                            a[j] = v % p * inv[((d * j) as i64 * t[0] % p) as usize] % p;
                            if j > r && a[j] != 0 {
                                return false;
                            }
                        }
                        true
                    })
            })
            .collect();
        candidates.retain(|&(a, b)| possible[((p + a) * inv[b as usize] % p) as usize]);
    }
    if sieved {
        out.extend(
            candidates
                .into_iter()
                .take(12)
                .map(|(a, b)| Q::new(a.into(), b.into())),
        );
    }
    out
}

// Any fractional linear coordinate with finite pole c is affine in
// t=1/(x-c). Its polynomial is t^n f(c+1/t)/f(c). The nonzero constant
// gives a polynomial expression for x=c+1/t without a field inversion.
struct Chart {
    root: Arc<Generator>,
    back: Option<Poly>,
}
impl Chart {
    fn alternatives(g: &Arc<Generator>) -> Vec<Self> {
        let n = g.degree();
        if !(4..=32).contains(&n) || !small(&g.f, 64) {
            return Vec::new();
        }
        let Some((l, h)) = integer::bracket(&g.f, &g.lo, &g.hi, 48, true) else {
            return Vec::new();
        };
        let mut charts = Vec::new();
        for c in poles(&g.f) {
            let (lo, hi) = (&l - &c, &h - &c);
            if !(&lo * &hi).is_positive() || !small(&[lo.clone(), hi.clone()], 2048) {
                continue;
            }
            let mut f = g.f.clone();
            if !c.is_zero() {
                for i in (0..n).rev() {
                    for j in i..n {
                        let v = &c * &f[j + 1];
                        f[j] += v;
                    }
                }
            }
            let leading = f[0].clone();
            if leading.is_zero() {
                continue;
            }
            f.reverse();
            for v in &mut f {
                *v /= &leading;
            }
            if !small(&f, 64) {
                continue;
            }
            let mut back: Poly = f[1..].iter().map(|v| -v / &f[0]).collect();
            back[0] += &c;
            let root = Arc::new(Generator {
                f,
                lo: hi.recip(),
                hi: lo.recip(),
                extended: g.extended,
            });
            charts.push(Self {
                root,
                back: Some(back),
            });
        }
        charts.sort_by_key(|c| {
            c.root
                .f
                .iter()
                .map(|v| v.numer().bits() + v.denom().bits())
                .sum::<u64>()
        });
        charts
    }
    fn restore(&self, main: &Generator, child: &Generator, image: Poly) -> Option<Poly> {
        let Some(back) = &self.back else {
            return Some(image);
        };
        let p = main.compose(back, &image);
        (small(&p, IMAGE_BITS) && main.verifies(&p, child)).then_some(p)
    }
}

// The ratio Q(gamma-w*x)/P(w*x) suggests a rational scale when reopening
// an embedding. A convergent is only a candidate. The full sequence of
// mixed moments and the selected real root must be verified separately.
fn proposed_scale(main: &Generator, child: &Generator, p: &[Q], q: &[Q], w: usize) -> Option<Q> {
    if main.degree() > 64 || child.degree() > 32 {
        return None;
    }
    let sample = |g: &Generator| {
        let (l, _) = g.refine(128)?;
        Some(Q::new(
            (l.numer() << 128usize) / l.denom(),
            BigInt::one() << 128usize,
        ))
    };
    let x = sample(child)? * integer(w);
    let y = sample(main)? - &x;
    let den = at(p, &x);
    if den.is_zero() {
        return None;
    }
    let ratio = at(q, &y) / den;
    let (mut a, mut b) = (ratio.numer().abs(), ratio.denom().clone());
    let (mut u, mut v, mut l, mut h) =
        (BigInt::zero(), BigInt::one(), BigInt::one(), BigInt::zero());
    while !b.is_zero() {
        let (r, rest) = a.div_rem(&b);
        let next = &l + &r * &h;
        if next > BigInt::one() << 32usize {
            break;
        }
        (u, v) = (v.clone(), u + &r * &v);
        (l, h) = (h, next);
        (a, b) = (b, rest);
    }
    if v.is_zero() || h.is_zero() || v.bits() > 64 {
        return None;
    }
    let k = Q::new(if ratio.is_negative() { -v } else { v }, h);
    ((ratio - &k).abs() * (BigInt::one() << 56usize) < Q::one()).then_some(k)
}

// M[j][i] sums x^i y^j over just the pairs with Q(y)=P(x).
// Eliminating y^s may add deg(P) powers of x. Extend the table
// accordingly when recovering the larger input of a saved sum.
fn relative_traces(f: &[Q], p: &[Q], q: &[Q], n: usize) -> Vec<Poly> {
    let s = q.len() - 1;
    let extra = p.len().saturating_sub(q.len());
    let width = |j| n - j + (n - j) / s * extra;
    let base = sums(f, width(0));
    let mut rows: Vec<Poly> = vec![base.iter().map(|v| v * integer(s)).collect()];
    for j in 1..=n {
        let mut row = Vec::with_capacity(width(j) + 1);
        for i in 0..=width(j) {
            let mut v = Q::zero();
            for k in 1..=j.min(s) {
                if !q[s - k].is_zero() {
                    v -= &q[s - k]
                        * if k == j {
                            integer(j) * &base[i]
                        } else {
                            rows[j - k][i].clone()
                        };
                }
            }
            if j >= s {
                for (k, t) in p.iter().enumerate().filter(|(_, c)| !c.is_zero()) {
                    v += t * &rows[j - s][i + k];
                }
            }
            row.push(v);
        }
        rows.push(row);
    }
    rows
}
pub(super) fn relative_moment(rows: &[Poly], weight: usize, k: usize, shift: usize) -> Q {
    let mut value = Q::zero();
    let mut c = BigInt::one();
    for j in 0..=k {
        let a = &rows[j][k - j + shift];
        if !a.is_zero() {
            value += a * &c;
        }
        c = c * ((k - j) * weight) / (j + 1);
    }
    value
}

impl Generator {
    // y=(c+u*x+v*x²+w*x³)/(a+b*x+d*x²). Match fractional parts of the
    // two sides using the chosen embeddings. This eliminates c, leaving
    // two three-dimensional searches instead of a six-dimensional loop.
    pub(super) fn fractional_image(&self, child: &Self) -> Option<Poly> {
        let (n, m) = (self.degree(), child.degree());
        if n < 4
            || m < 2
            || n % m != 0
            || m * n > 4096
            || !small(&self.f, INPUT_BITS)
            || !small(&child.f, INPUT_BITS)
        {
            return None;
        }
        self.filtered_image(child)
    }
    fn short_fractional_image(&self, child: &Self) -> Option<Poly> {
        let m = child.degree();
        const UNIT: i128 = 1 << 48;
        let sample = |g: &Self| {
            let (lo, _) = g.refine(56)?;
            ((lo.numer() << 48usize) / lo.denom())
                .to_i128()
                .filter(|v| v.unsigned_abs() <= 8 * UNIT as u128)
        };
        let (x, y) = (sample(self)?, sample(child)?);
        let x2 = x * x / UNIT;
        let (x3, xy, x2y) = (x * x2 / UNIT, x * y / UNIT, x2 * y / UNIT);
        // 33^3 < 65536. Reserve zero as end-of-list.
        let mut head = vec![0u16; 65536];
        let mut rows = vec![(0i128, 0u16)];
        let bucket = |v: i128| ((v >> 32) & 65535) as usize;
        for i in -16..=16 {
            for j in -16..=16 {
                for k in -16..=16 {
                    let t = i * x + j * x2 + k * x3;
                    let h = bucket(t);
                    rows.push((t, head[h]));
                    head[h] = (rows.len() - 1) as u16;
                }
            }
        }
        let mut remaining = 8usize;
        let integral = |v: i128| Q::from_integer(v.into());
        for a in 0..=16 {
            for b in -16..=16 {
                for d in -16..=16 {
                    if a == 0 && (b < 0 || b == 0 && d <= 0) {
                        continue;
                    }
                    let t = a * y + b * xy + d * x2y;
                    let h = bucket(t);
                    for offset in [65535, 0, 1] {
                        let mut id = head[(h + offset) & 65535];
                        while id != 0 {
                            let index = id as usize;
                            let delta = t - rows[index].0;
                            id = rows[index].1;
                            let c = (delta + UNIT / 2) >> 48;
                            if (delta - c * UNIT).abs() > 1 << 18 {
                                continue;
                            }
                            remaining = remaining.checked_sub(1)?;
                            let coeff = |k: usize| integral(((index - 1) / k % 33) as i128 - 16);
                            let mut num = vec![integral(c), coeff(1089), coeff(33), coeff(1)];
                            let mut den = vec![integral(a), integral(b), integral(d)];
                            trim(&mut num);
                            trim(&mut den);
                            if num.is_empty()
                                || integer::possible_map(&self.f, &child.f, &num, &den)
                                    != Some(true)
                            {
                                continue;
                            }
                            let Some(inv) = integer::integral_inverse(&self.f, &den) else {
                                continue;
                            };
                            let image = self.mul(&num, &inv);
                            if small(&image, 8192 / m as u64) && self.verifies(&image, child) {
                                return Some(image);
                            }
                        }
                    }
                }
            }
        }
        None
    }
    // In gamma=w*x+y the first deg(Q) moments of y still recover Q,
    // because P(x) is centered. Rebuild and match all higher mixed
    // moments before verifying a candidate at the selected real root.
    pub(super) fn relative_projection(
        &self,
        child: &Self,
        t: &[Q],
        q: &[Q],
        w: usize,
    ) -> Option<Poly> {
        let (n, m, s) = (self.degree(), child.degree(), q.len() - 1);
        if m < 4 || !small(q, 128) || !small(&child.f, 64) {
            return None;
        }
        let f: Poly = child
            .f
            .iter()
            .enumerate()
            .map(|(i, c)| c * integer(w).pow((m - i) as i32))
            .collect();
        for d in (2..=m / 2).rev() {
            let r = m / d;
            if m % d != 0 || r * m > 512 || (w > 1 && r < s) {
                continue;
            }
            let Some((p, _)) = decomposition(&f, d) else {
                continue;
            };
            let count = if w == 1 && r <= s { WEIGHTS } else { 1 };
            let mut scales: Vec<_> = proposed_scale(self, child, &p, q, w).into_iter().collect();
            for k in 1..=count {
                let factor = integer(k).pow(s as i32) / integer(w).pow(r as i32);
                for scale in [factor.clone(), -factor] {
                    if !scales.contains(&scale) {
                        scales.push(scale);
                    }
                }
            }
            for scale in scales {
                let target: Poly = p.iter().map(|c| c * &scale).collect();
                let rows = relative_traces(&f, &target, q, n);
                if t.iter()
                    .enumerate()
                    .any(|(i, c)| *c != relative_moment(&rows, 1, i, 0))
                {
                    continue;
                }
                let values: Poly = (0..n)
                    .map(|k| relative_moment(&rows, 1, k, 1) / integer(w))
                    .collect();
                let image = self.interpolate(&values)?;
                if small(&image, IMAGE_BITS) && self.verifies(&image, child) {
                    return Some(image);
                }
            }
        }
        None
    }
    pub(super) fn hidden_projection(&self, child: &Arc<Self>) -> Option<Poly> {
        let (n, m) = (self.degree(), child.degree());
        if n <= m || n > 64 || n % m != 0 {
            return None;
        }
        for chart in Chart::alternatives(child) {
            if !(2..=m / 2).any(|d| m % d == 0 && decomposition(&chart.root.f, d).is_some()) {
                continue;
            }
            if let Some(image) = self.projection(&chart.root) {
                if let Some(p) = chart.restore(self, child, image) {
                    return Some(p);
                }
            }
        }
        None
    }
    pub(super) fn shared_pair(a: &Arc<Self>, b: &Arc<Self>) -> Option<Join> {
        let (m, n) = (a.degree(), b.degree());
        if m < 2 || n > EXTENDED_JOIN_LIMIT || !small(&a.f, 64) || !small(&b.f, 64) {
            return None;
        }
        let mut degrees = shared_degrees(m, n).peekable();
        let transform = m * n / *degrees.peek()? <= 64;
        let charts = |g: &Arc<Self>| {
            let mut out = vec![Chart {
                root: g.clone(),
                back: None,
            }];
            if transform {
                out.extend(Chart::alternatives(g));
            }
            out
        };
        let left = charts(a);
        let right = charts(b);
        for d in degrees {
            let size = m * n / d;
            let options = |charts: &[Chart]| {
                charts
                    .iter()
                    .enumerate()
                    .filter_map(|(i, c)| {
                        if size > 64 && c.back.is_some() {
                            return None;
                        }
                        let (p, h) = decomposition(&c.root.f, d)?;
                        Some((i, p, h))
                    })
                    .collect::<Vec<_>>()
            };
            let ys = options(&right);
            for (i, p, h) in options(&left) {
                let x = &left[i];
                for (j, q, g) in &ys {
                    let y = &right[*j];
                    for k in matching_scales(&h, g, 64) {
                        if d == m {
                            let mut image: Poly = q.iter().map(|v| v / &k).collect();
                            image[0] -= &p[0];
                            image.resize(n, Q::zero());
                            if !y.root.verifies(&image, &x.root) {
                                continue;
                            }
                            let Some(left) = x.restore(&y.root, a, image) else {
                                continue;
                            };
                            let Some(right) = y.restore(&y.root, b, y.root.variable()) else {
                                continue;
                            };
                            return Some(Join {
                                field: y.root.clone(),
                                left,
                                right,
                            });
                        }
                        let target: Poly = p.iter().map(|v| v * &k).collect();
                        let l = x.root.sign(&target);
                        let r = y.root.sign(q);
                        if l != r {
                            continue;
                        }
                        let rows = relative_traces(&x.root.f, &target, q, size);
                        let Ok(joint) = Self::separated(&x.root, &y.root, Some(&rows)) else {
                            continue;
                        };
                        let Some(left) = x.restore(&joint.field, a, joint.left) else {
                            continue;
                        };
                        let Some(right) = y.restore(&joint.field, b, joint.right) else {
                            continue;
                        };
                        return Some(Join {
                            field: joint.field,
                            left,
                            right,
                        });
                    }
                }
            }
        }
        None
    }
    // Match fractional parts of d*y - a*x^i and b*x^j. Grid matching
    // only proposes a small rational map, with no role in acceptance.
    pub(super) fn sparse_image(&self, child: &Self) -> Option<Poly> {
        let n = self.degree();
        if child.degree() < 2
            || n % child.degree() != 0
            || !small(&self.f, INPUT_BITS)
            || !small(&child.f, INPUT_BITS)
            || self.excludes_sparse_image(child)
        {
            return None;
        }
        const UNIT: i128 = 1 << 48;
        const MASK: i128 = (1 << 24) - 1;
        let sample = |g: &Self| {
            let (lo, _) = g.refine(56)?;
            ((lo.numer() << 48usize) / lo.denom())
                .to_i128()
                .filter(|x| x.unsigned_abs() < 1 << 62)
        };
        let (x, y) = (sample(self)?, sample(child)?);
        let mut bins = HashMap::new();
        bins.insert(0i128, vec![(0usize, 0i128, 0i128)]);
        let mut attempts = 0;
        let mut t = x;
        for i in 1..n {
            if t.unsigned_abs() >= 1 << 62 {
                break;
            }
            for c in (-8i128..=8).filter(|&c| c != 0) {
                let v = t * c;
                for d in 1i128..=8 {
                    let target = y * d - v;
                    for k in -1i128..=1 {
                        let Some(entries) = bins.get(&(((target >> 24) + k) & MASK)) else {
                            continue;
                        };
                        for &(j, u, b) in entries {
                            if i == j {
                                continue;
                            }
                            attempts += 1;
                            if attempts > 12 {
                                return None;
                            }
                            let fraction = |r: i128| Q::new(r.into(), d.into());
                            let mut p = vec![Q::zero(); n];
                            p[0] = fraction((target - u + UNIT / 2) >> 48);
                            if j > 0 {
                                p[j] = fraction(b);
                            }
                            p[i] = fraction(c);
                            if self.verifies(&p, child) {
                                return Some(p);
                            }
                        }
                    }
                }
                let bin = bins.entry((v >> 24) & MASK).or_default();
                if bin.len() < 8 {
                    bin.push((i, v, c));
                }
            }
            t = t * x / UNIT;
        }
        None
    }
}
