//! Two even equations collide under simultaneous sign reversal in X/Y
//! and Y/X. Separate them using T=(1+X)Y. For stride s of Y recover
//! the coordinate maps in the smaller quotient U=T^s.
use super::*;

fn stride(f: &[Q]) -> usize {
    (1..f.len())
        .filter(|&i| !f[i].is_zero())
        .fold(0, |s, i| s.gcd(&i))
}
fn integral(f: &[Q], bits: u64) -> bool {
    small(f, bits) && f.iter().all(Q::is_integer)
}
fn even(f: &[Q]) -> bool {
    (3..=25).contains(&f.len()) && !f[0].is_zero() && integral(f, 64) && stride(f) % 2 == 0
}
fn compress(f: &[Q], s: usize) -> Poly {
    f.iter().step_by(s).cloned().collect()
}
fn expand(p: &[Q], s: usize, offset: usize) -> Poly {
    let mut f = vec![Q::zero(); s * (p.len() - 1) + 1 + offset];
    for (i, c) in p.iter().enumerate() {
        f[s * i + offset] = c.clone();
    }
    f
}
fn shift(f: &[Q], positive: bool) -> Poly {
    let mut r = f.to_vec();
    for i in (0..f.len() - 1).rev() {
        for j in i..f.len() - 1 {
            let v = r[j + 1].clone();
            if positive {
                r[j] += v
            } else {
                r[j] -= v
            }
        }
    }
    r
}

// A run of 2m consecutive known traces determines the monic recurrence
// even if some early traces vanish. Use integral Bareiss elimination.
fn recurrence(t: &[Q], m: usize) -> Option<Poly> {
    let mut rows: Vec<Vec<BigInt>> = (0..m)
        .map(|i| {
            let mut row: Vec<_> = t[i..i + m].iter().map(|q| q.numer().clone()).collect();
            row.push(-t[i + m].numer());
            row
        })
        .collect();
    let mut prev = BigInt::one();
    for k in 0..m {
        let p = (k..m).find(|&i| !rows[i][k].is_zero())?;
        rows.swap(p, k);
        let (head, tail) = rows.split_at_mut(k + 1);
        let row = &head[k];
        for r in tail {
            for j in k + 1..=m {
                let v = &r[j] * &row[k] - &r[k] * &row[j];
                if v.bits() > 16384 || !v.is_multiple_of(&prev) {
                    return None;
                }
                r[j] = v / &prev;
            }
        }
        prev = row[k].clone();
    }
    let mut h = vec![Q::zero(); m + 1];
    h[m] = Q::one();
    for i in (0..m).rev() {
        let r = &rows[i];
        let mut v = r[m].clone();
        for j in i + 1..m {
            v -= &r[j] * h[j].numer();
        }
        if !v.is_multiple_of(&r[i]) {
            return None;
        }
        h[i] = Q::from_integer(v / &r[i]);
    }
    Some(h)
}

fn missing(product: &[Q], known: &[Q], m: usize) -> Option<Poly> {
    let b = sums(known, 2 * m + 16);
    let first = b[1..=m].iter().all(|t| !t.is_zero());
    let offset = if first {
        0
    } else {
        (0..=16).find(|&i| b[i..i + 2 * m].iter().all(|t| !t.is_zero()))?
    };
    let n = if first { m } else { offset + 2 * m - 1 };
    let t: Poly = sums(product, n)
        .iter()
        .zip(&b)
        .skip(offset)
        .map(|(x, y)| x / y)
        .collect();
    if !integral(&t, 8192) {
        return None;
    }
    let h = if first {
        from_sums(&t)
    } else {
        recurrence(&t, m)?
    };
    (integral(&h, 768) && !h[0].is_zero()).then_some(h)
}

// Primitive pseudo-remainders. Only a monic integral factor of the
// expected degree can reconstruct an original axis.
fn common(p: &[Q], m: usize) -> Option<Poly> {
    let part = |j| {
        p.iter()
            .skip(j)
            .step_by(2)
            .map(|q| q.numer().clone())
            .collect::<Vec<_>>()
    };
    let (mut a, mut b) = (part(0), part(1));
    while b.last().is_some_and(Zero::is_zero) {
        b.pop();
    }
    while !b.is_empty() {
        let lead = b.last()?;
        while a.len() >= b.len() {
            let i = a.len() - b.len();
            let top = a.pop()?;
            for x in &mut a {
                *x *= &*lead;
            }
            for (x, v) in a[i..].iter_mut().zip(&b) {
                *x -= &top * v;
            }
            while a.last().is_some_and(Zero::is_zero) {
                a.pop();
            }
            if a.iter().any(|v| v.bits() > 131072) {
                return None;
            }
        }
        let g = a.iter().fold(BigInt::zero(), |acc, v| acc.gcd(v));
        if !g.is_zero() && !g.is_one() {
            for v in &mut a {
                *v /= &g
            }
        }
        (a, b) = (b, a);
    }
    if a.len() != m / 2 + 1 {
        return None;
    }
    let lead = a.last()?;
    let h: Poly = a.iter().map(|x| Q::new(x.clone(), lead.clone())).collect();
    Some(expand(&h, 2, 0))
}
fn recover(f: &[Q], known: &[Q], left: bool) -> Option<Poly> {
    let m = (f.len() - 1) / (known.len() - 1);
    if left {
        return missing(f, &shift(known, false), m);
    }
    let s = stride(known);
    if stride(f) % s != 0 || m * s > 128 {
        return None;
    }
    let h = missing(&compress(f, s), &compress(known, s), m)?;
    // h((1+X)^s) vanishes at X and -X. Its even and odd parts
    // share the polynomial for X^2, which gives an axis candidate.
    common(&shift(&expand(&h, s, 0), true), m)
}

struct Chart {
    h: Poly,
    u: Poly,
    v: Poly,
    s: usize,
    inverse: Q,
}
impl Chart {
    // For an image T^j P(U)/D, evaluate the original equation in the
    // exact quotient H(U). Every Horner row lives in one class modulo s
    // with a single denominator. Cancel the row content before reuse.
    fn identity(&self, image: &[Q], child: &Generator, j: usize) -> Option<bool> {
        let r = self.h.len() - 1;
        if image.len() != r * self.s
            || image
                .iter()
                .enumerate()
                .any(|(i, v)| i % self.s != j && !v.is_zero())
        {
            return None;
        }
        let (p, d) = integer::clear(&compress(&image[j..], self.s))?;
        let mut row = vec![BigInt::zero(); r];
        row[0] = child.f.last()?.numer().clone();
        let mut scale = BigInt::one();
        let mut phase = 0;
        for c in child.f[..child.degree()].iter().rev() {
            phase += j;
            let carry = phase / self.s;
            phase %= self.s;
            let mut next = vec![BigInt::zero(); 2 * r];
            for (i, v) in row.iter().enumerate().filter(|(_, v)| !v.is_zero()) {
                for (w, q) in next[i + carry..].iter_mut().zip(&p) {
                    *w += v * q;
                }
            }
            for k in (r..next.len()).rev() {
                let (base, top) = next.split_at_mut(k);
                if !top[0].is_zero() {
                    for (v, q) in base[k - r..].iter_mut().zip(&self.h) {
                        *v -= &top[0] * q.numer();
                    }
                }
            }
            next.truncate(r);
            scale *= &d;
            if !c.is_zero() {
                if phase != 0 {
                    return None;
                }
                next[0] += c.numer() * &scale;
            }
            if next.iter().any(|x| x.bits() > 131072) {
                return None;
            }
            let mut common = scale.clone();
            for v in next.iter().filter(|v| !v.is_zero()) {
                if common.is_one() {
                    break;
                }
                let rem = v % &common;
                if !rem.is_zero() {
                    common = common.gcd(&rem);
                }
            }
            if !common.is_one() {
                scale /= &common;
                for v in &mut next {
                    *v /= &common;
                }
            }
            row = next;
        }
        Some(row.iter().all(Zero::is_zero))
    }
    fn verifies(&self, field: &Generator, image: &[Q], child: &Generator, j: usize) -> bool {
        if self.identity(image, child, j) == Some(true) {
            field.inside_bracket(image, child)
        } else {
            field.verifies(image, child)
        }
    }
    fn new(x: &[Q], y: &[Q]) -> Option<Self> {
        let n = (x.len() - 1) * (y.len() - 1);
        let s = stride(y);
        let r = n / s;
        if (x.len() - 1) * s > 128 || r > 80 {
            return None;
        }
        let a = shift(x, false);
        if a[0].is_zero() {
            return None;
        }
        let u = sums(&a, n);
        let v = sums(&compress(y, s), r);
        let traces: Poly = u.iter().step_by(s).zip(&v).map(|(l, r)| l * r).collect();
        let h = from_sums(&traces);
        if !integral(&h, COMPOSITE_BITS.min((8192 / r) as u64)) {
            return None;
        }
        Some(Self {
            h,
            u,
            v,
            s,
            inverse: -&a[1] / &a[0],
        })
    }
    fn maps(&self) -> Option<[Poly; 2]> {
        let r = self.h.len() - 1;
        let inv = integer::integral_inverse(&self.h, &derivative(&self.h))?;
        if !small(&inv, 8192) {
            return None;
        }
        let image = |left: bool| {
            let t: Poly = (0..r)
                .map(|i| {
                    let v = if left {
                        &self.u[self.s * i + 1]
                    } else if i == 0 {
                        &self.inverse
                    } else {
                        &self.u[self.s * i - 1]
                    };
                    v * &self.v[i]
                })
                .collect();
            let p = Generator::numerator(&self.h, &t);
            let mut q = integer::multiply(&self.h, &p, &inv)
                .unwrap_or_else(|| div_rem(product(&p, &inv), &self.h).1);
            q.resize(r, Q::zero());
            if left {
                q[0] -= Q::one()
            }
            let mut out = expand(&q, self.s, usize::from(!left));
            out.resize(r * self.s, Q::zero());
            out
        };
        let maps = [image(true), image(false)];
        maps.iter().all(|p| small(p, IMAGE_BITS)).then_some(maps)
    }
}

fn oriented(x: &Generator, y: &Generator) -> Option<Join> {
    let chart = Chart::new(&x.f, &y.f)?;
    let f = expand(&chart.h, chart.s, 0);
    if recover(&f, &x.f, true)? != y.f || recover(&f, &y.f, false)? != x.f {
        return None;
    }
    let (l, h) = integer::bracket(&x.f, &x.lo, &x.hi, 96, true)?;
    let (u, v) = integer::bracket(&y.f, &y.lo, &y.hi, 96, true)?;
    let reflect = l.is_positive();
    let (l, h) = if reflect {
        (Q::one() - h, Q::one() - l)
    } else {
        (Q::one() + l, Q::one() + h)
    };
    let ends = [&l * &u, &l * &v, &h * &u, &h * &v];
    let lo = ends.iter().min()?.clone();
    let hi = ends.iter().max()?.clone();
    if !small(&[lo.clone(), hi.clone()], 2048) {
        return None;
    }
    let sturm = integer::Sturm::new(&f, &derivative(&f))?;
    if !isolates(&sturm, &f, &lo, &hi) {
        return None;
    }
    let field = Arc::new(Generator {
        f,
        lo,
        hi,
        extended: true,
    });
    let [mut left, right] = chart.maps()?;
    if reflect {
        for v in &mut left {
            *v = -&*v;
        }
    }
    (chart.verifies(&field, &left, x, 0) && chart.verifies(&field, &right, y, 1)).then_some(Join {
        field,
        left,
        right,
    })
}
pub(super) fn pair(a: &Generator, b: &Generator) -> Option<Join> {
    let (d, e) = (a.degree(), b.degree());
    if d * e <= 128 || d * e > EXTENDED_JOIN_LIMIT || a.f == b.f || !even(&a.f) || !even(&b.f) {
        return None;
    }
    let (s, t) = (stride(&a.f), stride(&b.f));
    if s == d && t == e {
        return None;
    }
    let first = || oriented(a, b);
    let second = || oriented(b, a).map(Join::swap);
    if s > t {
        second().or_else(first)
    } else {
        first().or_else(second)
    }
}
pub(super) fn projection(main: &Generator, child: &Generator) -> Option<Poly> {
    let (n, d) = (main.degree(), child.degree());
    if n <= 128
        || n > EXTENDED_JOIN_LIMIT
        || n % d != 0
        || !(2..=24).contains(&(n / d))
        || !even(&child.f)
        || stride(&main.f) % 2 != 0
        || !integral(&main.f, 768)
    {
        return None;
    }
    [true, false].into_iter().find_map(|left| {
        let other = recover(&main.f, &child.f, left)?;
        if !even(&other) {
            return None;
        }
        let chart = if left {
            Chart::new(&child.f, &other)?
        } else {
            Chart::new(&other, &child.f)?
        };
        if expand(&chart.h, chart.s, 0) != main.f {
            return None;
        }
        let mut image = std::mem::take(&mut chart.maps()?[usize::from(!left)]);
        if chart.verifies(main, &image, child, usize::from(!left)) {
            return Some(image);
        }
        for v in &mut image {
            *v = -&*v
        }
        chart
            .verifies(main, &image, child, usize::from(!left))
            .then_some(image)
    })
}

#[test]
fn compressed_identity_checks_both_classes_and_tampered_maps() {
    let root = |n| Generator {
        f: vec![-integer(n), Q::zero(), Q::one()],
        lo: Q::one(),
        hi: integer(2),
        extended: true,
    };
    let (x, y) = (root(2), root(3));
    let chart = Chart::new(&x.f, &y.f).unwrap();
    let maps = chart.maps().unwrap();
    for (j, child) in [&x, &y].into_iter().enumerate() {
        let mut p = maps[j].clone();
        assert_eq!(chart.identity(&p, child, j), Some(true));
        p[j] += Q::one();
        assert_eq!(chart.identity(&p, child, j), Some(false));
        p[1 - j] += Q::one();
        assert_eq!(chart.identity(&p, child, j), None);
    }
}
