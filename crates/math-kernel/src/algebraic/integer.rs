//! Fraction-free arithmetic in the polynomial basis. Keep a positive
//! denominator for a whole block rather than reducing each partial product.
use super::{Poly, Q};
use num_bigint::BigInt;
use num_integer::Integer;
use num_traits::{One, Signed, ToPrimitive, Zero};
use std::cmp::Ordering;

#[path = "factor.rs"]
mod factor;
pub(super) use factor::{prove_irreducible, selected_factor};

// Small-prime decomposition is shared by rational factor selection and
// square detection. All modular witnesses must be checked again over Q.
// Modular coefficients use i64. No operation constructs p^degree.
pub(in crate::algebraic) mod modular {
    use super::*;
    pub type M = Vec<i64>;
    pub const PRIMES: [i64; 11] = [3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37];
    pub fn digit(x: &BigInt, p: i64) -> i64 {
        (x % p).to_i64().unwrap().rem_euclid(p)
    }
    fn trim(x: &mut M) {
        while x.last() == Some(&0) {
            x.pop();
        }
    }
    pub fn inverse(x: i64, p: i64) -> i64 {
        if p > 271 {
            let (mut a, mut b, mut u, mut v) = (p, x, 0, 1);
            while b != 0 {
                let k = a / b;
                (a, b, u, v) = (b, a - k * b, v, u - k * v);
            }
            return u.rem_euclid(p);
        }
        (1..p).find(|i| x * i % p == 1).unwrap()
    }
    pub fn scaled(a: &[i64], scale: i64, p: i64) -> M {
        let mut result: M = a.iter().map(|x| (x * scale).rem_euclid(p)).collect();
        trim(&mut result);
        result
    }
    pub fn product(a: &[i64], b: &[i64], p: i64) -> M {
        let mut r = vec![0; a.len() + b.len()];
        for (i, &x) in a.iter().enumerate() {
            for (j, &y) in b.iter().enumerate() {
                r[i + j] = (r[i + j] + x * y) % p;
            }
        }
        trim(&mut r);
        r
    }
    pub fn div_rem(mut a: M, b: &[i64], p: i64) -> (M, M) {
        debug_assert_eq!(b.last(), Some(&1));
        // A reduced coefficient vector can have padding or lose its
        // leading term modulo p. Even when deg(a) < deg(b), the returned
        // remainder must have its true degree before the next inverse.
        trim(&mut a);
        let mut q = vec![0; (a.len() + 1).saturating_sub(b.len())];
        while a.len() >= b.len() {
            let shift = a.len() - b.len();
            let top = a.pop().unwrap();
            q[shift] = top;
            for (v, y) in a[shift..].iter_mut().zip(b) {
                *v = (*v - top * y).rem_euclid(p);
            }
            trim(&mut a);
        }
        (q, a)
    }
    pub fn gcd(mut a: M, mut b: M, p: i64) -> M {
        trim(&mut a);
        trim(&mut b);
        while let Some(&lc) = b.last() {
            b = scaled(&b, inverse(lc, p), p);
            let r = div_rem(a, &b, p).1;
            a = b;
            b = r;
        }
        a
    }
    pub fn mul(a: &[i64], b: &[i64], f: &[i64], p: i64) -> M {
        div_rem(product(a, b, p), f, p).1
    }
    pub fn power(mut a: M, mut exponent: i64, f: &[i64], p: i64) -> M {
        let mut result = vec![1];
        while exponent != 0 {
            if exponent & 1 != 0 {
                result = mul(&result, &a, f, p);
            }
            exponent >>= 1;
            if exponent > 0 {
                a = mul(&a, &a, f, p);
            }
        }
        result
    }
    // Extended Euclid in F_p[X]. The input is a nonzero multiple of
    // the complementary factors of a square-free modular polynomial.
    pub fn reciprocal(a: M, f: &[i64], p: i64) -> Option<M> {
        if f.len() < 2 || f.last() != Some(&1) {
            return None;
        }
        let (mut a, mut b) = (f.to_vec(), div_rem(a, f, p).1);
        let (mut u, mut v) = (M::new(), vec![1]);
        while let Some(&lc) = b.last() {
            let k = inverse(lc, p);
            b = scaled(&b, k, p);
            v = scaled(&v, k, p);
            let (q, r) = div_rem(a, &b, p);
            let qv = product(&q, &v, p);
            u.resize(u.len().max(qv.len()), 0);
            for (c, x) in u.iter_mut().zip(qv) {
                *c = (*c - x).rem_euclid(p);
            }
            trim(&mut u);
            (a, b) = (b, r);
            (u, v) = (v, u);
        }
        (a == [1]).then_some(u)
    }

    // Nullspace of v -> weight * v(X^p) - v(X) in F_p[X]/f.
    pub fn fixed(f: &[i64], weight: &[i64], p: i64) -> Vec<M> {
        let n = f.len() - 1;
        let xp = power(vec![0, 1], p, f, p);
        let mut column = weight.to_vec();
        let mut rows = vec![vec![0; n]; n];
        for j in 0..n {
            for (row, c) in rows.iter_mut().zip(&column) {
                row[j] = *c;
            }
            rows[j][j] = (rows[j][j] - 1).rem_euclid(p);
            column = mul(&column, &xp, f, p);
        }
        let mut pivots = vec![];
        let mut free = vec![];
        for j in 0..n {
            let i = pivots.len();
            let Some(k) = (i..n).find(|&k| rows[k][j] != 0) else {
                free.push(j);
                continue;
            };
            rows.swap(i, k);
            let scale = inverse(rows[i][j], p);
            for v in &mut rows[i] {
                *v = *v * scale % p;
            }
            let pivot = rows[i].clone();
            for (r, row) in rows.iter_mut().enumerate() {
                if r != i && row[j] != 0 {
                    let c = row[j];
                    for (v, y) in row[j..].iter_mut().zip(&pivot[j..]) {
                        *v = (*v - c * y).rem_euclid(p);
                    }
                }
            }
            pivots.push(j);
        }
        free.into_iter()
            .map(|j| {
                let mut v = vec![0; n];
                v[j] = 1;
                for (row, &k) in rows.iter().zip(&pivots) {
                    v[k] = (-row[j]).rem_euclid(p);
                }
                trim(&mut v);
                v
            })
            .collect()
    }

    // Berlekamp: for square-free f the fixed subalgebra is a copy of F_p
    // per irreducible factor. Its basis separates all pairs of components.
    pub fn split(poly: &[BigInt], p: i64) -> Option<(M, Vec<M>)> {
        let lc = digit(poly.last()?, p);
        if lc == 0 {
            return None;
        }
        let inv = inverse(lc, p);
        let f: M = poly.iter().map(|x| digit(x, p) * inv % p).collect();
        let mut derivative: M = f
            .iter()
            .enumerate()
            .skip(1)
            .map(|(i, x)| x * i as i64 % p)
            .collect();
        trim(&mut derivative);
        if gcd(f.clone(), derivative, p).len() != 1 {
            return None;
        }
        let basis = fixed(&f, &[1], p);
        let mut parts = vec![f.clone()];
        for b in &basis {
            if b.len() <= 1 {
                continue;
            }
            let mut pieces = vec![];
            for mut h in parts {
                for c in 0..p {
                    if h.len() == 2 {
                        break;
                    }
                    let mut residue = b.clone();
                    residue[0] = (residue[0] - c).rem_euclid(p);
                    let d = gcd(h.clone(), residue, p);
                    if d.len() > 1 && d.len() < h.len() {
                        h = div_rem(h, &d, p).0;
                        pieces.push(d);
                    }
                }
                pieces.push(h);
            }
            parts = pieces;
            if parts.len() == basis.len() {
                break;
            }
        }
        (parts.len() == basis.len()).then_some((f, parts))
    }
}

type ZPoly = Vec<BigInt>;
// Test an integer rational function P/Q in one good modular image.
// Only a negative result may discard a proposal. Acceptance still
// requires the exact rational remainder and original embedding.
pub(super) fn possible_map(f: &[Q], g: &[Q], num: &[Q], den: &[Q]) -> Option<bool> {
    use modular::*;
    let (f, d) = clear(f)?;
    let (g, e) = clear(g)?;
    let p = [65537, 65521]
        .into_iter()
        .find(|&p| digit(&d, p) != 0 && digit(&e, p) != 0)?;
    let a: M = f.iter().map(|x| digit(x, p)).collect();
    let modulus = scaled(&a, inverse(digit(&d, p), p), p);
    let to_poly = |v: &[Q]| v.iter().map(|x| digit(x.numer(), p)).collect::<M>();
    let inv = reciprocal(to_poly(den), &modulus, p)?;
    let image = mul(&to_poly(num), &inv, &modulus, p);
    let mut r = M::new();
    for x in g.iter().rev() {
        r = mul(&r, &image, &modulus, p);
        if r.is_empty() {
            r.push(0);
        }
        r[0] = (r[0] + digit(x, p)) % p;
    }
    Some(r.iter().all(|&c| c == 0))
}

fn integer_product(a: &[BigInt], b: &[BigInt]) -> ZPoly {
    let mut result = vec![BigInt::zero(); a.len() + b.len() - 1];
    for (i, x) in a.iter().enumerate().filter(|(_, x)| !x.is_zero()) {
        for (j, y) in b.iter().enumerate().filter(|(_, y)| !y.is_zero()) {
            result[i + j] += x * y;
        }
    }
    result
}

fn convolution(a: &[BigInt], b: &[BigInt], modulus: &BigInt) -> ZPoly {
    let mut result = integer_product(a, b);
    for v in &mut result {
        *v = v.mod_floor(modulus);
    }
    result
}

// Simultaneous Hensel lifting. For one new base-p digit solve
// (P - lc * product(g_i))/m = lc * sum(delta_i * product_{j!=i}(g_j))
// independently modulo each g_i. The inverses only need computing once.
fn lift_parts(
    poly: &[BigInt],
    p: i64,
    f: &[i64],
    parts: &[modular::M],
    bits: u64,
) -> Option<(Vec<ZPoly>, BigInt)> {
    use modular::*;
    let leading = poly.last().unwrap();
    let inverses: Vec<_> = parts
        .iter()
        .map(|g| {
            let cofactor = div_rem(f.to_vec(), g, p).0;
            reciprocal(scaled(&cofactor, digit(leading, p), p), g, p)
        })
        .collect::<Option<_>>()?;
    let mut lifted: Vec<ZPoly> = parts
        .iter()
        .map(|g| g.iter().copied().map(BigInt::from).collect())
        .collect();
    let mut m = BigInt::from(p);
    while m.bits() <= bits {
        let next = &m * p;
        let estimate = lifted
            .iter()
            .fold(vec![leading.clone()], |r, g| convolution(&r, g, &next));
        let mut error: M = poly
            .iter()
            .zip(estimate)
            .map(|(x, y)| digit(&((x - y) / &m), p))
            .collect();
        while error.last() == Some(&0) {
            error.pop();
        }
        for ((g, inv), output) in parts.iter().zip(&inverses).zip(&mut lifted) {
            for (v, c) in output.iter_mut().zip(mul(&error, inv, g, p)) {
                *v += &m * c;
            }
        }
        m = next;
    }
    Some((lifted, m))
}

// In a finite component K, solve v(X) = x^((p-1)/2) v(X^p).
// A nonzero fixed vector has x*v^2 in F_p and can be scaled to x*v^2=1.
// Each component contributes one independent choice of sign. CRT lifts
// those inverse roots back to the polynomial basis of the whole chart.
fn inverse_roots(f: &[i64], parts: &[modular::M], x: &[i64], p: i64) -> Option<Vec<modular::M>> {
    use modular::*;
    let mut roots = vec![vec![0; f.len() - 1]];
    for (i, g) in parts.iter().enumerate() {
        let w = power(x.to_vec(), (p - 1) / 2, g, p);
        let v = fixed(g, &w, p).pop()?;
        let c = mul(&mul(&v, &v, g, p), x, g, p);
        if c.len() != 1 {
            return None;
        }
        let scale = (1..p).find(|k| k * k * c[0] % p == 1)?;
        let cofactor = div_rem(f.to_vec(), g, p).0;
        let inv = reciprocal(cofactor.clone(), g, p)?;
        let term = product(&cofactor, &mul(&inv, &scaled(&v, scale, p), g, p), p);
        // The global sign is immaterial; positive_root selects it later.
        if i != 0 {
            roots.extend_from_within(..);
        }
        let half = roots.len() / 2;
        for (j, r) in roots.iter_mut().enumerate() {
            for (a, b) in r.iter_mut().zip(&term) {
                *a = (*a + if j < half { -b } else { *b }).rem_euclid(p);
            }
        }
    }
    Some(roots)
}

fn modular_product(a: &[BigInt], b: &[BigInt], f: &[BigInt], m: &BigInt) -> ZPoly {
    let mut r = convolution(a, b, m);
    while r.len() >= f.len() {
        let shift = r.len() - f.len();
        let top = r.pop().unwrap();
        for (v, y) in r[shift..].iter_mut().zip(f) {
            *v = (&*v - &top * y).mod_floor(m);
        }
    }
    r
}

fn reconstruct(x: &BigInt, m: &BigInt, bound: &BigInt) -> Option<Q> {
    if x <= bound {
        return Some(Q::from_integer(x.clone()));
    }
    let (mut a, mut b) = (m.clone(), x.clone());
    let (mut u, mut v) = (BigInt::zero(), BigInt::one());
    while &b > bound {
        let (q, r) = a.div_rem(&b);
        (a, b) = (b, r);
        let next = u - q * &v;
        (u, v) = (v, next);
    }
    if v.is_zero() || v.abs() > *bound {
        return None;
    }
    Some(Q::new(b, v))
}

// Newton-lift v=1/sqrt(x) modulo p, p^2, p^4, ... . Rational
// reconstruction only proposes candidates. Acceptance requires an exact
// square in Q[X]/f; budget exhaustion never certifies a nonsquare.
pub(super) fn field_sqrt(g: &super::Generator, value: &[Q]) -> Option<Poly> {
    use modular::*;
    let (f, df) = clear(&g.f)?;
    let (x, dx) = clear(value)?;
    if f.iter().chain(&x).chain([&dx]).any(|t| t.bits() > 4096) {
        return None;
    }
    let mut candidate = None;
    let mut best = 7;
    let mut tried = 0;
    for p in PRIMES {
        let d = digit(&dx, p);
        if d == 0 {
            continue;
        }
        let Some((fp, parts)) = split(&f, p) else {
            continue;
        };
        let xp = scaled(
            &x.iter().map(|z| digit(z, p)).collect::<M>(),
            inverse(d, p),
            p,
        );
        if gcd(fp.clone(), xp.clone(), p).len() != 1 {
            continue;
        }
        if parts.len() > 6 {
            continue;
        }
        let roots = inverse_roots(&fp, &parts, &xp, p)?;
        if parts.len() < best {
            best = parts.len();
            candidate = Some((p, roots));
        }
        tried += 1;
        // Several cheap local obstructions are preferable to lifting
        // thousands of bits for an ordinary nonsquare on a drawing.
        if tried == 4 {
            break;
        }
    }
    let (p, roots) = candidate?;
    let mut lifted: Vec<ZPoly> = roots
        .into_iter()
        .map(|r| r.into_iter().map(BigInt::from).collect())
        .collect();
    let mut m = BigInt::from(p);
    let mut work = 0;
    while m.bits() < 4096 {
        m = &m * &m;
        work += m.bits() * (lifted.len() * g.degree() * g.degree()) as u64;
        if work > 12_000_000 {
            return None;
        }
        let normalize = |v: &[BigInt], d: &BigInt| -> ZPoly {
            let inv = d.extended_gcd(&m).x;
            v.iter().map(|z| (z * &inv).mod_floor(&m)).collect()
        };
        let fm = normalize(&f, &df);
        let xm = normalize(&x, &dx);
        let bound = (&m >> 1usize).sqrt();
        for root in &mut lifted {
            let square = modular_product(root, root, &fm, &m);
            let mut scale = modular_product(&xm, &square, &fm, &m);
            scale[0] -= 3;
            for y in &mut scale {
                if y.is_odd() {
                    *y -= &m;
                }
                *y = -&*y >> 1;
            }
            *root = modular_product(root, &scale, &fm, &m);
            let product = modular_product(&xm, root, &fm, &m);
            let Some(proposal) = product
                .iter()
                .map(|v| reconstruct(v, &m, &bound))
                .collect::<Option<Poly>>()
            else {
                continue;
            };
            if g.mul(&proposal, &proposal) == value {
                return Some(proposal);
            }
        }
    }
    None
}

pub(crate) fn clear(p: &[Q]) -> Option<(Vec<BigInt>, BigInt)> {
    let mut d = p.iter().map(|c| c.denom()).max()?.clone();
    for c in p {
        if !c.denom().is_one() && c.denom() != &d && !d.is_multiple_of(c.denom()) {
            d = d.lcm(c.denom());
        }
        if d.bits() > 8192 {
            return None;
        }
    }
    let coefficients = p
        .iter()
        .map(|c| {
            if c.is_zero() || c.denom() == &d {
                c.numer().clone()
            } else {
                c.numer() * (&d / c.denom())
            }
        })
        .collect();
    Some((coefficients, d))
}

// In a pseudo-remainder most entries are exact multiples of the running
// content. One remainder avoids repeating a wide binary gcd for each.
fn row_content<'a>(row: impl Iterator<Item = &'a BigInt>) -> BigInt {
    let mut g = BigInt::zero();
    for x in row.filter(|x| !x.is_zero()) {
        if g.is_zero() {
            g = x.abs();
        } else {
            let r = x % &g;
            if !r.is_zero() {
                g = g.gcd(&r);
            }
        }
        if g.is_one() {
            break;
        }
    }
    g
}

// Keep the Bezout relation r = u * (d*p) mod f over integers. Remove
// common content from the remainder and its cofactor together. A
// nonconstant gcd still needs selected-component inversion in Generator.
pub(super) fn integral_inverse(f: &[Q], p: &[Q]) -> Option<Poly> {
    let (mut a, _) = clear(f)?;
    let (mut b, d) = clear(p)?;
    let (mut u, mut v) = (vec![], vec![BigInt::one()]);
    while b.last().is_some_and(Zero::is_zero) {
        b.pop();
    }
    while b.len() > 1 {
        while a.len() >= b.len() {
            let shift = a.len() - b.len();
            let top = a.pop()?;
            let lead = b.last()?;
            u.resize(u.len().max(v.len() + shift), BigInt::zero());
            for x in a.iter_mut().chain(&mut u) {
                *x *= &*lead;
            }
            for (x, y) in a[shift..]
                .iter_mut()
                .zip(&b)
                .chain(u[shift..].iter_mut().zip(&v))
            {
                *x -= &top * y;
            }
            while a.last().is_some_and(Zero::is_zero) {
                a.pop();
            }
            if a.iter().chain(&u).any(|q| q.bits() > 131072) {
                return None;
            }
        }
        if a.is_empty() {
            return None;
        }
        let content = row_content(a.iter().chain(&u));
        if !content.is_one() {
            for x in a.iter_mut().chain(&mut u) {
                *x /= &content;
            }
        }
        (a, b) = (b, a);
        (u, v) = (v, u);
    }
    let lead = b.first()?;
    if v.len() >= f.len() {
        return None;
    }
    let mut result = v
        .into_iter()
        .map(|x| Q::new(x * &d, lead.clone()))
        .collect::<Poly>();
    result.resize(f.len() - 1, Q::zero());
    Some(result)
}

pub(super) fn multiply(f: &[Q], a: &[Q], b: &[Q]) -> Option<Poly> {
    let n = f.len() - 1;
    // Keep the ordinary rational implementation for very sparse products
    // and for unrelated denominators that would cause excessive growth.
    if a.len() > n
        || b.len() > n
        || a.iter().filter(|x| !x.is_zero()).count() * b.iter().filter(|x| !x.is_zero()).count() < 4
    {
        return None;
    }
    let (f, leading) = clear(f)?;
    let (a, da) = clear(a)?;
    let (b, db) = clear(b)?;
    let mut p = vec![BigInt::zero(); 2 * n - 1];
    for (i, x) in a.iter().enumerate().filter(|(_, x)| !x.is_zero()) {
        for (j, y) in b.iter().enumerate().filter(|(_, y)| !y.is_zero()) {
            p[i + j] += x * y;
        }
    }
    reduce(&f, &leading, p, da * db)
}

pub(super) fn reduce(
    f: &[BigInt],
    leading: &BigInt,
    mut p: Vec<BigInt>,
    mut d: BigInt,
) -> Option<Poly> {
    let n = f.len() - 1;
    let binomial = f[1..n].iter().all(Zero::is_zero) && p.len() < 2 * n;
    if binomial {
        // For alpha^n = c, each coefficient needs at most one substitution.
        let (low, high) = p.split_at_mut(n);
        if high.iter().any(|v| !v.is_zero()) {
            d *= leading;
            for x in low.iter_mut() {
                *x *= leading;
            }
            for (x, y) in low.iter_mut().zip(high) {
                *x -= &f[0] * &*y;
            }
        }
    } else {
        // For F = D*f and current top coefficient c, subtracting
        // (c/D)*F only costs D/gcd(D,c) in the common denominator.
        // Bound this actual multiplier. Zero positions cost nothing.
        let mut extra = BigInt::one();
        for k in (n..p.len()).rev() {
            let (low, high) = p.split_at_mut(k);
            if high[0].is_zero() {
                continue;
            }
            if !leading.is_one() {
                let common = (&high[0] % leading).gcd(leading);
                high[0] /= &common;
                let step = leading / common;
                if !step.is_one() {
                    extra *= &step;
                    if extra.bits() > 8192 {
                        return None;
                    }
                    for x in low.iter_mut() {
                        *x *= &step;
                    }
                }
            }
            for (x, c) in low[k - n..].iter_mut().zip(f) {
                *x -= c * &high[0];
            }
        }
        if !extra.is_one() {
            d *= extra;
        }
    }
    Some(
        p.into_iter()
            .take(n)
            .map(|x| Q::new(x, d.clone()))
            .collect(),
    )
}

fn evaluate(coefficients: &[BigInt], x: &BigInt, d: &BigInt) -> BigInt {
    let mut value = coefficients.last().unwrap().clone();
    let mut scale = BigInt::one();
    for c in coefficients.iter().rev().skip(1) {
        scale *= d;
        value *= x;
        if !c.is_zero() {
            value += c * &scale;
        }
    }
    value
}

// Each pseudo-division step multiplies by |lc|, so primitive-part
// cancellation and the final negation preserve the Sturm sign convention.
// A nonconstant last row is the gcd, also needed for square-free checks.
pub(super) struct Sturm(Vec<Vec<BigInt>>);

impl Sturm {
    pub(super) fn new(f: &[Q], g: &[Q]) -> Option<Self> {
        if f.len() > super::EXTENDED_LIMIT + 1 {
            return None;
        }
        let mut rows = vec![clear(f)?.0];
        if !g.is_empty() {
            rows.push(clear(g)?.0);
        }
        while rows.len() >= 2 {
            let b = rows.last()?;
            let mut r = rows[rows.len() - 2].clone();
            let lc = b.last()?;
            while r.len() >= b.len() {
                let shift = r.len() - b.len();
                let top = r.pop()?;
                let scale = if lc.is_negative() { -top } else { top };
                for x in &mut r {
                    *x *= lc.abs();
                }
                for (x, c) in r[shift..].iter_mut().zip(b) {
                    *x -= c * &scale;
                }
                while r.last().is_some_and(Zero::is_zero) {
                    r.pop();
                }
                if r.iter().any(|c| c.bits() > 131_072) {
                    return None;
                }
            }
            if r.is_empty() {
                break;
            }
            let content = row_content(r.iter());
            for c in &mut r {
                *c = -&*c / &content;
            }
            rows.push(r);
        }
        Some(Self(rows))
    }

    pub(super) fn last_size(&self) -> usize {
        self.0.last().unwrap().len()
    }

    // Dyadic Fujiwara bound. Beyond this radius the absolute lower
    // terms form a geometric sum strictly smaller than the leading term.
    pub(super) fn root_radius(&self) -> Q {
        let f = &self.0[0];
        let n = f.len() - 1;
        let leading = f[n].bits();
        let mut exponent = 1;
        for (i, c) in f[..n].iter().enumerate().filter(|(_, c)| !c.is_zero()) {
            let height = (c.bits() + 1).saturating_sub(leading);
            exponent = exponent.max(1 + height.div_ceil((n - i) as u64));
        }
        Q::from_integer(BigInt::one() << exponent as usize)
    }

    // Open brackets only. A zero endpoint is not a valid certificate.
    pub(super) fn count(&self, lo: &Q, hi: &Q) -> Option<i32> {
        let variations = |x: &Q| {
            let mut prev = Ordering::Equal;
            let mut changes = 0;
            for (i, row) in self.0.iter().enumerate() {
                let sign = evaluate(row, x.numer(), x.denom()).cmp(&BigInt::zero());
                if sign == Ordering::Equal {
                    if i == 0 {
                        return None;
                    }
                    continue;
                }
                changes += i32::from(i != 0 && prev != sign);
                prev = sign;
            }
            Some(changes)
        };
        Some(variations(lo)? - variations(hi)?)
    }
}

// Evaluate d^n f(x/d) with the same positive denominator on both sides
// of the root bracket. Each bisection only doubles d. The caller has
// already certified exactly one simple root between the endpoints.
pub(super) fn bisect(f: &[Q], lo: &Q, hi: &Q, steps: usize) -> Option<(Q, Q)> {
    bracket(f, lo, hi, steps, false)
}

// The sign at the left endpoint distinguishes the two real roots.
// Bound the discriminant's square root with directed integer rounding
// before subtracting the center, even after thousands of cancelled bits.
pub(super) fn quadratic_interval(f: &[Q], lo: &Q, hi: &Q, bits: usize) -> Option<(Q, Q)> {
    let (coefficients, _) = clear(f)?;
    let [c, b, a] = coefficients.as_slice() else {
        return None;
    };
    let lower = evaluate(&coefficients, lo.numer(), lo.denom()).is_positive() == a.is_positive();
    let d = (b * b - (a * c << 2usize)) << (2 * bits);
    if !d.is_positive() {
        return None;
    }
    let r = d.sqrt();
    let t = if &r * &r == d { r.clone() } else { &r + 1 };
    let center = if a.is_positive() { -b } else { b.clone() } << bits;
    let denom = a.abs() << (bits + 1);
    let (l, h) = if lower {
        (&center - t, center - r)
    } else {
        (&center + r, center + t)
    };
    Some((
        Q::new(l, denom.clone()).max(lo.clone()),
        Q::new(h, denom).min(hi.clone()),
    ))
}

pub(super) fn bracket(f: &[Q], lo: &Q, hi: &Q, steps: usize, open: bool) -> Option<(Q, Q)> {
    // Integer bisection does not use the small-prime factorization tables.
    let denominator_bits = lo.denom().bits() + hi.denom().bits();
    if f.len() > super::EXTENDED_LIMIT + 1
        || denominator_bits > 32768
        || (denominator_bits + 2 * steps as u64) * (f.len() - 1) as u64 > 2_097_152
    {
        return None;
    }
    let (coefficients, _) = clear(f)?;
    let mut d = lo.denom().lcm(hi.denom());
    let mut l = lo.numer() * (&d / lo.denom());
    let mut h = hi.numer() * (&d / hi.denom());
    let positive = evaluate(&coefficients, &l, &d).is_positive();
    for _ in 0..steps {
        let mid = &l + &h;
        d <<= 1;
        let value = evaluate(&coefficients, &mid, &d);
        if value.is_zero() {
            if open {
                l = (l << 1) + &mid;
                h = (h << 1) + &mid;
                d <<= 1;
                continue;
            }
            let root = Q::new(mid, d);
            return Some((root.clone(), root));
        }
        if value.is_positive() == positive {
            l = mid;
            h <<= 1;
        } else {
            l <<= 1;
            h = mid;
        }
    }
    Some((Q::new(l, d.clone()), Q::new(h, d)))
}

// Exact enclosure [low / d, high / d]. Only the final conversion for the
// viewport rounds to floating point. Sign and norm tests use integers.
pub(super) struct Bounds {
    low: BigInt,
    high: BigInt,
    d: BigInt,
}

impl Bounds {
    // Round only strictly inside the half-subnormal interval, and only
    // if the entire enclosure has a definite sign.
    pub(super) fn display_underflow(&self) -> Option<f64> {
        if self.low.is_positive() && (&self.high << 1075usize) < self.d {
            Some(0.)
        } else if self.high.is_negative() && (-&self.low << 1075usize) < self.d {
            Some(-0.)
        } else {
            None
        }
    }
    pub(super) fn sign(&self) -> Option<Ordering> {
        if self.low.is_positive() {
            Some(Ordering::Greater)
        } else if self.high.is_negative() {
            Some(Ordering::Less)
        } else if self.low.is_zero() && self.high.is_zero() {
            Some(Ordering::Equal)
        } else {
            None
        }
    }

    pub(super) fn display(self) -> Option<(f64, f64)> {
        Some((
            Q::new_raw(self.low, self.d.clone()).to_f64()?,
            Q::new_raw(self.high, self.d).to_f64()?,
        ))
    }

    fn absolute(self) -> Option<Self> {
        match self.sign()? {
            Ordering::Less => Some(Self {
                low: -self.high,
                high: -self.low,
                d: self.d,
            }),
            _ => Some(self),
        }
    }

    // Compare |a|^2 with |b|^2 * c for a positive radicand c. Only
    // disjoint intervals prove an ordering. Cancellation and redundant
    // layers still go through the exact norm in the preceding field.
    pub(super) fn norm_sign(a: Self, b: Self, c: Self) -> Option<Ordering> {
        let a = a.absolute()?;
        let b = b.absolute()?;
        let lhs = &b.d * &b.d * &c.d;
        let rhs = &a.d * &a.d;
        if &a.low * &a.low * &lhs > &b.high * &b.high * c.high * &rhs {
            Some(Ordering::Greater)
        } else if &a.high * &a.high * lhs < &b.low * &b.low * c.low * rhs {
            Some(Ordering::Less)
        } else {
            None
        }
    }
}

pub(super) fn bounds(p: &[Q], lo: &Q, hi: &Q) -> Option<Bounds> {
    if p.len() > super::EXTENDED_LIMIT || lo.denom().bits() + hi.denom().bits() > 1024 {
        return None;
    }
    // D is positive, so an enclosure for D*p can be divided by D at
    // the end. Do not accumulate a copy of a large shared denominator
    // at every Horner step. clear() caps the LCM at 8192 bits, and the
    // original coefficient limit then bounds each lifted integer by 16384.
    let widest = p.iter().map(|c| c.denom().bits()).max().unwrap_or(0);
    let lifted;
    let mut common = None;
    let p = if widest > 32 && p.len() >= 4 && super::check_height(p).is_ok() {
        if let Some((values, d)) = clear(p) {
            lifted = values.into_iter().map(Q::from_integer).collect::<Vec<_>>();
            common = Some(d);
            lifted.as_slice()
        } else {
            p
        }
    } else {
        p
    };
    if common.is_none() && widest > 2048 {
        return None;
    }
    let mut terms = p.iter().rev().skip_while(|c| c.is_zero());
    let Some(first) = terms.next() else {
        return Some(Bounds {
            low: BigInt::zero(),
            high: BigInt::zero(),
            d: BigInt::one(),
        });
    };
    let mut result = Bounds {
        low: first.numer().clone(),
        high: first.numer().clone(),
        d: first.denom().clone(),
    };
    let (x, y, w) = if lo.denom() == hi.denom() {
        (lo.numer().clone(), hi.numer().clone(), lo.denom().clone())
    } else {
        (
            lo.numer() * hi.denom(),
            hi.numer() * lo.denom(),
            lo.denom() * hi.denom(),
        )
    };
    for c in terms {
        let (a, b) = (&result.low, &result.high);
        let (lower, upper) = if !x.is_negative() {
            (
                a * if a.is_negative() { &y } else { &x },
                b * if b.is_negative() { &x } else { &y },
            )
        } else if !y.is_positive() {
            (
                b * if b.is_negative() { &y } else { &x },
                a * if a.is_negative() { &x } else { &y },
            )
        } else {
            ((a * &y).min(b * &x), (a * &x).max(b * &y))
        };
        result.d *= &w;
        if c.is_zero() {
            result.low = lower;
            result.high = upper;
            continue;
        }
        let offset = c.numer() * &result.d;
        result.low = lower * c.denom() + &offset;
        result.high = upper * c.denom() + offset;
        result.d *= c.denom();
    }
    if let Some(d) = common {
        result.d *= d;
    }
    Some(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::algebraic::{at, div_rem, product, Generator};

    #[test]
    fn modular_degree_drops_before_inversion_and_division() {
        for p in [5, 65537] {
            let f = [p - 2, 0, 1];
            assert_eq!(modular::reciprocal(vec![1, 0], &f, p), Some(vec![1]));
            assert_eq!(modular::reciprocal(vec![0, 0], &f, p), None);
            assert_eq!(modular::gcd(f.to_vec(), vec![1, 0], p), vec![1]);
            assert_eq!(modular::gcd(f.to_vec(), vec![0, 0], p), f);
            let (q, r) = modular::div_rem(vec![2, 1, 1, 0, 0], &f, p);
            assert_eq!(q, vec![1]);
            assert_eq!(r, vec![4, 1]);
        }
    }

    #[test]
    fn modular_map_with_vanishing_leading_digit_preserves_the_remainder() {
        let int = |n: i32| Q::from_integer(n.into());
        let f = [int(-2), int(0), int(1)];
        let x = [int(0), int(1)];
        // In the first probe the denominator 1+65537X is the unit 1.
        let den = [int(1), int(65537)];
        assert_eq!(possible_map(&f, &f, &x, &den), Some(true));
        assert_eq!(possible_map(&f, &f, &[int(1)], &den), Some(false));
        assert_eq!(possible_map(&f, &f, &x, &[int(65537)]), None);
    }

    #[test]
    fn row_content_matches_binary_gcd_for_zeros_signs_and_partial_factors() {
        let d = (BigInt::one() << 534usize) + BigInt::from(27);
        let x = &d * ((BigInt::one() << 1000usize) + BigInt::one());
        let row = [
            0.into(),
            -x,
            &d * 45,
            &d * 15,
            0.into(),
            d.clone(),
            d * 3 + 1,
        ];
        for n in 0..=row.len() {
            let expected = row[..n].iter().fold(BigInt::zero(), |a, b| a.gcd(b));
            assert_eq!(row_content(row[..n].iter()), expected);
        }
    }

    #[test]
    fn reduction_charges_only_uncancelled_denominator_growth() {
        // (D X^128 + X + 1) divides D X^254 + X^127 + X^126.
        let d = BigInt::one() << 112usize;
        let mut f = vec![BigInt::zero(); 129];
        f[0] = BigInt::one();
        f[1] = BigInt::one();
        f[128] = d.clone();
        let mut p = vec![BigInt::zero(); 255];
        p[254] = d.clone();
        let mut expected = vec![Q::zero(); 128];
        expected[126] = Q::new((-1).into(), 7.into());
        expected[127] = expected[126].clone();
        assert_eq!(reduce(&f, &d, p, 7.into()), Some(expected));

        let d = BigInt::one() << 8191usize;
        let f = [BigInt::one(), BigInt::one(), d.clone()];
        let ok = reduce(&f, &d, vec![0.into(), 0.into(), 1.into()], 3.into()).unwrap();
        assert_eq!(ok, vec![Q::new((-1).into(), &d * 3); 2]);
        assert!(reduce(
            &f,
            &d,
            vec![0.into(), 0.into(), 0.into(), 1.into()],
            1.into()
        )
        .is_none());
    }

    #[test]
    fn inverse_remainders_are_exact_with_or_without_a_common_factor() {
        for n in 2..=14 {
            let mut f = vec![Q::zero(); n + 1];
            f[n] = Q::one();
            f[0] = Q::new((-2).into(), 3.into());
            let p = (0..n)
                .map(|k| Q::new((k + 2).into(), (n - k).into()))
                .collect::<Poly>();
            let result = integral_inverse(&f, &p).unwrap();
            assert_eq!(div_rem(product(&p, &result), &f).1, vec![Q::one()]);
        }
        let p = vec![Q::one(), Q::one()];
        assert!(integral_inverse(&product(&p, &p), &p).is_none());
    }

    #[test]
    fn integral_bisection_matches_exact_rational_endpoints() {
        for certificate in [
            "-2,0,0,0,1;-3/2;-1;0,1",
            "-1/3,0,0,1;-1/4;4/3;0,1",
            "-1,0,1;0;2;0,1",
            "-2,0,0,0,0,0,0,0,0,0,0,0,1;1;5/3;0,1",
        ] {
            let (g, _) = Generator::parse(certificate).unwrap();
            let (mut lo, mut hi) = (g.lo.clone(), g.hi.clone());
            let pos = at(&g.f, &lo).is_positive();
            for _ in 0..64 {
                let mid = (&lo + &hi) / Q::from_integer(2.into());
                let v = at(&g.f, &mid);
                if v.is_zero() {
                    lo = mid.clone();
                    hi = mid;
                    break;
                }
                if v.is_positive() == pos {
                    lo = mid;
                } else {
                    hi = mid;
                }
            }
            assert_eq!(bisect(&g.f, &g.lo, &g.hi, 64), Some((lo, hi)));
        }
    }

    #[test]
    fn interval_norm_does_not_decide_an_overlapping_or_zero_difference() {
        let (g, alpha) = Generator::parse("-2,0,1;-3/2;-1;0,1").unwrap();
        let integer = |n: i32| vec![Q::from_integer(n.into()), Q::zero()];
        assert_eq!(g.radical_sign(&alpha, &integer(1), &integer(2)), None);
        assert_eq!(
            g.radical_sign(&integer(1), &alpha, &integer(4)),
            Some(Ordering::Less)
        );
        assert_eq!(
            g.radical_sign(&integer(4), &alpha, &integer(2)),
            Some(Ordering::Greater)
        );
        assert_eq!(
            g.radical_sign(&integer(-4), &integer(1), &integer(2)),
            Some(Ordering::Less)
        );
    }

    #[test]
    fn integral_products_match_polynomial_division() {
        for n in 2..=12 {
            let make = |s: i32| {
                (1..=n)
                    .map(|i| Q::new((s * i - 5).into(), (i + 3).into()))
                    .collect::<Vec<_>>()
            };
            for mut f in [make(-3), vec![Q::zero(); n as usize]] {
                f[0] = Q::new((-7).into(), 5.into());
                f.push(Q::one());
                for (a, b) in [
                    (make(2), make(3)),
                    (make(4), make(-4)),
                    (make(-1), make(-1)),
                ] {
                    let mut expected = div_rem(product(&a, &b), &f).1;
                    expected.resize(n as usize, Q::zero());
                    assert_eq!(multiply(&f, &a, &b).unwrap(), expected);
                }
            }
        }
    }
}
