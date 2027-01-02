//! Certify low-degree rational images of a large selected generator.
//! A finite-field slice and a real relation are independent proposals.
use super::*;
use integer::modular::{digit, div_rem, inverse, product, scaled, M};

enum Image {
    Selected(Poly),
    UniqueOther,
}

// Reconstruct a projective row of small integers from its ratios.
// The bound 2 max(|a|,|b|)^2 < p ensures uniqueness of each a/b.
fn reconstruct(row: &[i64], p: i64) -> Option<M> {
    let mut values = vec![];
    let mut d = 1i64;
    for &x in row {
        let (mut a, mut b, mut u, mut v) = (p, x, 0, 1);
        while 2 * b * b >= p {
            let k = a / b;
            (a, b, u, v) = (b, a - k * b, v, u - k * v);
        }
        if 2 * v * v >= p {
            return None;
        }
        d = d.lcm(&v);
        if 2 * d * d >= p {
            return None;
        }
        values.push((b, v));
    }
    let row: M = values.into_iter().map(|(a, b)| a * (d / b)).collect();
    row.iter().all(|&x| 2 * x * x < p).then_some(row)
}

fn trim_mod(v: &mut M) {
    while v.last() == Some(&0) {
        v.pop();
    }
}

// Every remainder r has a cofactor t with r = U t mod A. A reduced
// map P/Q with deg P+deg Q < deg A occurs among these convergents.
fn fractions(
    mut a: M,
    mut u: M,
    p: i64,
    attempt: &mut impl FnMut(&[i64], &[i64]) -> Option<Image>,
) -> Option<Image> {
    let (mut v, mut w) = (M::new(), vec![1]);
    while let Some(&lead) = u.last() {
        let scale = inverse(*w.last()?, p);
        let row: M = u.iter().chain(&w).map(|t| t * scale % p).collect();
        if let Some(r) = reconstruct(&row, p) {
            if let Some(image) = attempt(&r[..u.len()], &r[u.len()..]) {
                return Some(image);
            }
        }
        let scale = inverse(lead, p);
        u = scaled(&u, scale, p);
        w = scaled(&w, scale, p);
        let (q, r) = div_rem(a, &u, p);
        let mut t = product(&q, &w, p);
        for (i, x) in t.iter_mut().enumerate() {
            *x = (v.get(i).copied().unwrap_or(0) - *x).rem_euclid(p);
        }
        (a, u, v, w) = (u, r, w, t);
    }
    None
}

// One component of A tensor B is enough. When deg B divides deg A,
// tracing e*Y in the second coordinate recovers the image in F_p[X]/A.
fn slices(
    main: &Generator,
    child: &Generator,
    mut attempt: impl FnMut(&[i64], &[i64]) -> Option<Image>,
) -> Option<Image> {
    let (n, m) = (main.degree(), child.degree());
    let (mut split, mut orbit) = (8_000_000usize, 48_000_000usize);
    let (f, d) = integer::clear(&main.f)?;
    let (g, e) = integer::clear(&child.f)?;
    let primes = (998_977i64..1_000_000).rev().step_by(2).filter(|&p| {
        (3..=1000)
            .step_by(2)
            .take_while(|k| k * k <= p)
            .all(|k| p % k != 0)
    });
    for p in primes.take(20) {
        split = split.checked_sub(n.pow(3) + m.pow(3))?;
        let factors = |poly: &[BigInt], den: &BigInt| {
            let c = digit(den, p);
            if c == 0 {
                return None;
            }
            let inv = inverse(c, p);
            let v: M = poly.iter().map(|x| digit(x, p) * inv % p).collect();
            frobenius::factors(&v, p)
        };
        let Some(source) =
            factors(&f, &d).and_then(|a| a.into_iter().find(|v| (7..=29).contains(&v.len())))
        else {
            continue;
        };
        let width = source.len() - 1;
        for target in factors(&g, &e).unwrap_or_default() {
            let b = target.len() - 1;
            if b == 1 || width % b != 0 {
                continue;
            }
            orbit = orbit.checked_sub((width * b).pow(2) * b + p as usize)?;
            let s = frobenius::traces(&target, p);
            for part in frobenius::orbits(&source, &target, p, true).unwrap_or_default() {
                let mut u: M = part
                    .chunks_exact(b)
                    .map(|row| row.iter().zip(&s[1..]).map(|(a, b)| a * b).sum::<i64>() % p)
                    .collect();
                trim_mod(&mut u);
                if let Some(image) = fractions(source.clone(), u, p, &mut attempt) {
                    return Some(image);
                }
            }
        }
    }
    None
}

fn polynomial(row: &[i64]) -> Poly {
    let mut v: Poly = row.iter().map(|&x| Q::from_integer(x.into())).collect();
    trim(&mut v);
    v
}

// Use the same homogeneous recurrence modulo a good prime, avoiding
// dense powers of the denominator inverse in the preliminary test.
fn modular(f: &[Q], g: &[Q], num: &[Q], den: &[Q]) -> Option<bool> {
    use integer::modular::mul;
    let (f, d) = integer::clear(f)?;
    let (g, e) = integer::clear(g)?;
    let p = 65537;
    if digit(&d, p) == 0 || digit(&e, p) == 0 {
        return None;
    }
    let inv = inverse(digit(&d, p), p);
    let modulus: M = f.iter().map(|x| digit(x, p) * inv % p).collect();
    let reduce = |a: &[Q]| a.iter().map(|v| digit(v.numer(), p)).collect::<M>();
    let (a, b) = (reduce(num), reduce(den));
    let mut r = vec![digit(g.last()?, p)];
    let mut power = vec![1];
    for c in g[..g.len() - 1].iter().rev() {
        r = mul(&r, &a, &modulus, p);
        power = mul(&power, &b, &modulus, p);
        let t = digit(c, p);
        if t != 0 {
            r.resize(r.len().max(power.len()), 0);
            for (x, y) in r.iter_mut().zip(&power) {
                *x = (*x + t * y) % p;
            }
            trim_mod(&mut r);
        }
    }
    Some(r.is_empty())
}

// Eisenstein proves Q[X]/f is a field. A simple root of f mod p
// embeds it into Q_p. Every root of monic p-integral g is integral
// there. One simple root and no other root mod p imply a unique lift.
fn unique_image(main: &Generator, child: &Generator) -> bool {
    if main.degree() != child.degree()
        || !main.f[main.degree()].is_one()
        || !child.f[child.degree()].is_one()
        || !eisenstein(&main.f)
    {
        return false;
    }
    let (Some((f, d)), Some((g, e))) = (integer::clear(&main.f), integer::clear(&child.f)) else {
        return false;
    };
    PRIMES.into_iter().any(|p| {
        if digit(&d, p) == 0 || digit(&e, p) == 0 {
            return false;
        }
        let roots = |coefficients: &[BigInt]| {
            let r: M = coefficients.iter().rev().map(|x| digit(x, p)).collect();
            let (mut count, mut simple) = (0, false);
            for x in 0..p {
                let (v, d) = r
                    .iter()
                    .fold((0, 0), |(v, d), c| ((v * x + c) % p, (d * x + v) % p));
                if v == 0 {
                    count += 1;
                    simple |= d != 0;
                }
            }
            (count, simple)
        };
        roots(&g) == (1, true) && roots(&f).1
    })
}

// Verify Q^m g(P/Q) in the entire source algebra. Raising a dense
// inverse to the m-th power would unnecessarily inflate denominators.
fn verify(main: &Generator, child: &Generator, p: Poly, q: Poly, unique: bool) -> Option<Image> {
    let (n, m) = (main.degree(), child.degree());
    if p.is_empty() || q.is_empty() || (p.len() + q.len()) * n * m > 4_000_000 {
        return None;
    }
    if modular(&main.f, &child.f, &p, &q) == Some(false) {
        return None;
    }
    let (g, d) = integer::clear(&child.f)?;
    if d.bits() > 512 {
        return None;
    }
    let mut r = vec![Q::from_integer(g[m].clone())];
    let mut power = vec![Q::one()];
    for c in g[..m].iter().rev() {
        power = main.mul(&power, &q);
        r = main.mul(&r, &p);
        for (x, y) in r.iter_mut().zip(&power) {
            if !c.is_zero() && !y.is_zero() {
                *x += y * c;
            }
        }
        trim(&mut r);
        trim(&mut power);
        if !small(&r, 8192) || !small(&power, 8192) {
            return None;
        }
    }
    if !r.is_empty() {
        return None;
    }
    let inv = integer::integral_inverse(&main.f, &q)?;
    if !small(&inv, 8192) {
        return None;
    }
    let id = main.mul(&q, &inv);
    if !id[0].is_one() || id[1..].iter().any(|c| !c.is_zero()) {
        return None;
    }
    let image = main.mul(&p, &inv);
    if !small(&image, IMAGE_BITS) {
        return None;
    }
    let mut check = main.mul(&image, &q);
    trim(&mut check);
    if check != p {
        return None;
    }
    if main.inside_bracket(&image, child) {
        Some(Image::Selected(image))
    } else {
        unique.then_some(Image::UniqueOther)
    }
}

// Outward rounding for [l,h] times [x,x+1] on the dyadic grid.
// A proposal is excluded only if P(x) and y Q(x) are disjoint.
fn times_cell((l, h): (BigInt, BigInt), x: &BigInt) -> (BigInt, BigInt) {
    let a = &l * x;
    let b = &h * x;
    let u = (&a + &l).min(a.clone());
    let v = (&b + &h).min(b.clone());
    let w = (&a + &l).max(a);
    let z = (&b + &h).max(b);
    (u.min(v) >> BITS, -((-w.max(z)) >> BITS))
}

fn image(main: &Generator, child: &Generator) -> Option<Image> {
    if incompatible(&main.f, &child.f) {
        return None;
    }
    let (x, y, unit) = (sample(main)?, sample(child)?, BigInt::one() << BITS);
    let at = |p: &[i64]| {
        p.iter()
            .rev()
            .fold((BigInt::zero(), BigInt::zero()), |v, a| {
                let (l, h) = times_cell(v, &x);
                let c = &unit * *a;
                (l + &c, h + c)
            })
    };
    let mut witness = true;
    let mut attempt = |p: &[i64], q: &[i64], unique: bool| {
        let (l, h) = at(p);
        let (u, v) = times_cell(at(q), &y);
        // Charge at most one additional check for a disjoint proposal.
        if h < u || v < l {
            if !unique || !witness {
                return None;
            }
            witness = false;
        }
        verify(main, child, polynomial(p), polynomial(q), unique)
    };
    if x.abs() < (&unit << 4usize) && y.abs() < (&unit << 4usize) {
        let mut h = vec![unit.clone()];
        for i in 1..11 {
            h.push(&h[i - 1] * &x / &unit);
        }
        for (a, b) in [(7, 4), (11, 9)] {
            let mut values = h[..a].to_vec();
            values.extend(h[..b].iter().map(|t| t * &y / &unit));
            let Some(mut row) = Proposal::from_values(values).and_then(|s| s.relation(1024)) else {
                continue;
            };
            for v in &mut row[a..] {
                *v = -*v;
            }
            if let Some(v) = attempt(&row[..a], &row[a..], false) {
                return Some(v);
            }
        }
    }
    let unique = unique_image(main, child);
    slices(main, child, |p, q| attempt(p, q, unique))
}

impl Generator {
    pub(in crate::algebraic::join) fn local_pair(a: &Arc<Self>, b: &Arc<Self>) -> Option<Join> {
        let (m, n) = (a.degree(), b.degree());
        if n * m <= EXTENDED_JOIN_LIMIT
            || n <= 64 && n * m <= 2048
            || m < 2
            || n % m != 0
            || !small(&a.f, INPUT_BITS)
            || !small(&b.f, INPUT_BITS)
            || integer::clear(&a.f)?.1.bits() > 512
            || integer::clear(&b.f)?.1.bits() > 512
        {
            return None;
        }
        let weight = |v: &Self| v.f.iter().filter(|x| !x.is_zero()).count();
        let order = if m == n && weight(a) <= weight(b) {
            [a, b]
        } else {
            [b, a]
        };
        for main in order {
            let first = Arc::ptr_eq(main, a);
            let child = if first { b } else { a };
            if main.degree() < child.degree() {
                break;
            }
            if let Some(found) = image(main, child) {
                // A reverse map forces every factor of the target to
                // have degree at least deg(f), hence equal fields. Its
                // inverse would contradict uniqueness on this branch.
                let Image::Selected(v) = found else {
                    return None;
                };
                let pair = Join {
                    field: main.clone(),
                    left: main.variable(),
                    right: v,
                };
                return Some(if first { pair } else { pair.swap() });
            }
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chart(coefficients: &[i64], lo: i64) -> Generator {
        Generator {
            f: polynomial(coefficients),
            lo: Q::from_integer(lo.into()),
            hi: Q::from_integer((lo + 1).into()),
            extended: true,
        }
    }

    #[test]
    fn exclusion_requires_the_whole_map_and_a_unique_lift() {
        // Eisenstein at 2. Modulo 3 there is exactly one root, 1,
        // and f'(1) = 2. The identity maps to the other real root.
        let a = chart(&[-2, -2, 0, 0, 1], 1);
        let b = chart(&[-2, -2, 0, 0, 1], -1);
        assert!(unique_image(&a, &b));
        let check = |p: &[i64]| verify(&a, &b, polynomial(p), polynomial(&[1]), true);
        assert!(matches!(check(&[0, 1]), Some(Image::UniqueOther)));
        // Same residue modulo the screening prime, different over Q.
        assert!(check(&[65537, 1]).is_none());

        let c = chart(&[-2, 0, 0, 0, 1], 1);
        let d = chart(&[-2, 0, 0, 0, 1], -2);
        assert!(!unique_image(&c, &d));
        let check = |p: &[i64]| verify(&c, &d, polynomial(p), polynomial(&[1]), false);
        assert!(check(&[0, 1]).is_none());
        assert!(matches!(check(&[0, -1]), Some(Image::Selected(_))));
    }

    #[test]
    fn losing_a_leading_term_in_either_polynomial_is_not_a_unique_lift() {
        // x²+3x-6 has simple roots mod 2. Clearing the target
        // (x-1)(x+1/2) gives a single simple root only at the bad
        // prime 2. Its two rational roots coincide mod 3.
        let source = chart(&[-6, 3, 1], 1);
        let mut target = chart(&[-1, -1, 1], -1);
        target.f[0] /= BigInt::from(2);
        target.f[1] /= BigInt::from(2);
        assert!(!unique_image(&source, &target));

        // Every odd prime tried divides the source denominator.
        // The source is Eisenstein at 2 but has no simple root there.
        let mut source = chart(&[-2, -2, 0, 0, 1], 1);
        let target = chart(&[-2, -2, 0, 0, 1], 1);
        source.f[1] /= PRIMES
            .iter()
            .skip(1)
            .copied()
            .map(BigInt::from)
            .product::<BigInt>();
        assert!(eisenstein(&source.f));
        assert!(!unique_image(&source, &target));
    }
}
