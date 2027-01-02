//! Full products with a separating quotient T=X/Y. The two ordinary
//! input polynomials remain recoverable from the saved chart, without
//! serializing a witness or relying on the live embedding cache.
use super::*;

fn moments(f: &[Q], n: usize, reverse: bool) -> Option<Poly> {
    let d = f.len() - 1;
    let lead = &f[if reverse { 0 } else { d }];
    if lead.is_zero() {
        return None;
    }
    let mut t = vec![integer(d)];
    for k in 1..=n {
        let mut v = Q::zero();
        for j in 1..=k.min(d) {
            let c = &f[if reverse { j } else { d - j }];
            if !c.is_zero() {
                v -= c * if j == k { integer(k) } else { t[k - j].clone() };
            }
        }
        v /= lead;
        if !small(std::slice::from_ref(&v), 8192) {
            return None;
        }
        t.push(v);
    }
    Some(t)
}

fn inverse_moments(f: &[Q], n: usize) -> Option<Poly> {
    if !small(f, INPUT_BITS) || f.iter().any(|v| !v.is_integer()) {
        return None;
    }
    let t = moments(f, n, true)?;
    t.iter().all(|v| !v.is_zero()).then_some(t)
}

pub(super) fn join(a: &Generator, b: &Generator) -> Option<Join> {
    let (d, e) = (a.degree(), b.degree());
    if d * e <= 128 || d * e > EXTENDED_JOIN_LIMIT || d.max(e) > 64 {
        return None;
    }
    inverse_moments(&a.f, e)?;
    inverse_moments(&b.f, d)?;
    // Prefer |T| <= 1 to control coefficient cancellation on display.
    // The comparison only orders candidates and certifies no identity.
    let first = || Generator::ratio_chart(a, b, false, false);
    let second = || Generator::ratio_chart(b, a, false, false).map(Join::swap);
    if a.refine(16)
        .zip(b.refine(16))
        .is_some_and(|((x, _), (y, _))| x.abs() > y.abs())
    {
        second().or_else(first)
    } else {
        first().or_else(second)
    }
}

// Coordinates of consecutive powers of X in a monic integer quotient.
fn powers_mod(p: &[Q], k: usize) -> Option<Vec<Vec<BigInt>>> {
    let m = p.len() - 1;
    let mut powers = vec![vec![BigInt::zero(); m]];
    powers[0][0] = BigInt::one();
    for j in 0..=k {
        let u = &powers[j];
        let mut v = vec![BigInt::zero(); m];
        v[1..].clone_from_slice(&u[..m - 1]);
        if !u[m - 1].is_zero() {
            for (x, c) in v.iter_mut().zip(p) {
                *x -= &u[m - 1] * c.numer();
                if x.bits() > 1024 {
                    return None;
                }
            }
        }
        powers.push(v);
    }
    Some(powers)
}

// Seek Y D(T) = N(T), T = X/Y, in Q[X,Y]/(a,b). Multiply by Y^k
// and eliminate the reduced tensor monomials over the integers. A
// short relation replaces an inverse of degree de-1 with one of order k.
pub(super) fn short_maps(field: &Generator, a: &[Q], b: &[Q]) -> Option<[Poly; 2]> {
    let (d, e) = (a.len() - 1, b.len() - 1);
    let (k, n) = (d.max(e) + 1, d * e);
    if k > 24 || n != field.degree() {
        return None;
    }
    let (x, y) = (powers_mod(a, k)?, powers_mod(b, k)?);
    let mut rows: Vec<Option<Vec<BigInt>>> = vec![None; n];
    'columns: for j in 0..2 * k + 2 {
        let i = j / 2;
        let den = j % 2 == 0;
        let mut v = vec![BigInt::zero(); n + 2 * k + 2];
        for (base, chunk) in x[i].iter().zip(v[..n].chunks_exact_mut(e)) {
            if !base.is_zero() {
                for (t, c) in chunk.iter_mut().zip(&y[k - i + usize::from(den)]) {
                    *t = base * c;
                }
            }
        }
        v[n + j] = BigInt::from(if den { 1 } else { -1 });
        for pivot in 0..n {
            if v[pivot].is_zero() {
                continue;
            }
            let Some(row) = &rows[pivot] else {
                rows[pivot] = Some(v);
                continue 'columns;
            };
            let g = v[pivot].gcd(&row[pivot]);
            let (l, r) = (&row[pivot] / &g, &v[pivot] / g);
            for (h, q) in v[pivot..].iter_mut().zip(&row[pivot..]) {
                *h = &l * &*h - &r * q;
                if h.bits() > 1024 {
                    return None;
                }
            }
        }
        let coef = |j| {
            v[n + j..]
                .iter()
                .step_by(2)
                .cloned()
                .map(Q::from_integer)
                .collect::<Poly>()
        };
        let inverse = integer::integral_inverse(&field.f, &coef(0))?;
        if !small(&inverse, 8192) {
            return None;
        }
        let right = field.mul(&coef(1), &inverse);
        let left = field.mul(&[Q::zero(), Q::one()], &right);
        return (small(&left, IMAGE_BITS) && small(&right, IMAGE_BITS)).then_some([left, right]);
    }
    None
}

// Tr(T^k)=Tr(X^k)Tr(Y^-k). With X known use 1/T instead.
// Newton sums only propose the missing input. Recompute the full
// characteristic polynomial and check the selected real root again.
fn companion(f: &[Q], t: &[Q], left: bool) -> Option<Poly> {
    let n = t.len() - 1;
    let mut s = moments(f, n, left)?;
    for (v, c) in s.iter_mut().zip(t) {
        *v /= c;
        if !v.is_integer() || v.numer().bits() > 8192 {
            return None;
        }
    }
    let mut h = vec![Q::zero(); n + 1];
    h[n] = Q::one();
    for k in 1..=n {
        let value: Q = (1..=k).map(|j| &s[j] * &h[n - k + j]).sum();
        let c = -value / integer(k);
        if !c.is_integer() || c.numer().bits() > INPUT_BITS {
            return None;
        }
        h[n - k] = c;
    }
    (!h[0].is_zero()).then_some(h)
}

pub(super) fn projection(main: &Generator, child: &Generator) -> Option<Poly> {
    let (d, n) = (child.degree(), main.degree());
    if !main.extended
        || d < 2
        || n <= 128
        || n > EXTENDED_JOIN_LIMIT
        || n % d != 0
        || n / d < 2
        || d.max(n / d) > 64
        || !small(&main.f, COMPOSITE_BITS)
        || integer::clear(&main.f)?
            .0
            .iter()
            .map(BigInt::bits)
            .sum::<u64>()
            > 8192
    {
        return None;
    }
    let t = inverse_moments(&child.f, n / d)?;
    [true, false].into_iter().find_map(|left| {
        let other = companion(&main.f, &t, left)?;
        let (a, b) = if left {
            (&child.f, &other)
        } else {
            (&other, &child.f)
        };
        let (f, sums) = resolvent(a, b, false)?;
        if f != main.f {
            return None;
        }
        let mut maps = short_maps(main, a, b).or_else(|| main.ratio_images(&sums))?;
        let image = std::mem::take(&mut maps[usize::from(!left)]);
        main.verifies(&image, child).then_some(image)
    })
}
