//! Recover the component of an already isolated simple root. All accepted
//! splits multiply back over Z and separate the *original* root bracket.
use super::*;
use modular::{digit, split, PRIMES};

fn primes(wide_first: bool) -> impl Iterator<Item = i64> {
    let wide = [257, 263, 269, 271];
    let mut primes = PRIMES
        .into_iter()
        .chain([41])
        .chain(wide)
        .collect::<Vec<_>>();
    if wide_first {
        primes.rotate_right(wide.len());
    }
    primes.into_iter()
}

fn eisenstein(f: &[BigInt]) -> bool {
    let lc = f.last().unwrap();
    std::iter::once(2).chain(primes(false)).any(|p| {
        digit(lc, p) != 0
            && digit(&f[0], p * p) != 0
            && f[..f.len() - 1].iter().all(|v| digit(v, p) == 0)
    })
}

fn contains(f: &[BigInt], lo: &Q, hi: &Q) -> bool {
    let at = |q: &Q| evaluate(f, q.numer(), q.denom()).sign();
    at(lo) != at(hi)
}

// A small monic component need not inherit the large denominator of its
// complement. Try exact integer division before lifting to full height.
fn monic_quotient(f: &[BigInt], g: &[BigInt]) -> Option<ZPoly> {
    if !f[0].is_multiple_of(&g[0]) {
        return None;
    }
    let mut r = f.to_vec();
    let mut q = vec![BigInt::zero(); f.len() + 1 - g.len()];
    for i in (0..q.len()).rev() {
        q[i] = r.pop()?;
        if !q[i].is_zero() {
            for (v, c) in r[i..].iter_mut().zip(g) {
                *v -= &q[i] * c;
            }
        }
    }
    r.iter().all(Zero::is_zero).then_some(q)
}

// Enumerate increasing index tuples by cardinality. A single local factor
// remains cheap even with hundreds of components. Complementary subsets
// of equal cardinality are represented by the tuple containing index 0.
fn subsets(n: usize) -> impl Iterator<Item = Vec<usize>> {
    (1..=n / 2).flat_map(move |k| {
        let mut ids: Vec<_> = (0..k).collect();
        std::iter::from_fn(move || {
            if ids.is_empty() || 2 * k == n && ids[0] != 0 {
                return None;
            }
            let current = ids.clone();
            if let Some(i) = (0..k).rev().find(|&i| ids[i] < n - k + i) {
                ids[i] += 1;
                for j in i + 1..k {
                    ids[j] = ids[j - 1] + 1;
                }
            } else {
                ids.clear();
            }
            Some(current)
        })
    })
}

pub(in crate::algebraic) fn selected_factor(f: &[Q], lo: &Q, hi: &Q) -> Option<Poly> {
    factor_with_probes(f, lo, hi, false)
}

// Called only to certify the entire existing chart. Do not introduce a
// new selected component if the original embedding was unresolved.
pub(in crate::algebraic) fn prove_irreducible(f: &[Q], lo: &Q, hi: &Q) -> bool {
    factor_with_probes(f, lo, hi, true).as_deref() == Some(f)
}

// A square-free polynomial has finitely many bad primes. Charge both
// trial division and the Berlekamp split before probing. Across each
// fixed vector the component degrees sum to n, so at most O(p*n^2)
// coefficient operations suffice per vector. The meter also keeps p
// small enough that products of modular digits fit in i64.
fn next_prime(candidate: &mut i64, n: usize, work: &mut usize) -> Option<i64> {
    'search: loop {
        let p = *candidate;
        *candidate += 2;
        *work = work.checked_sub(1)?;
        let mut j = 3;
        while j * j <= p {
            *work = work.checked_sub(1)?;
            if p % j == 0 {
                continue 'search;
            }
            j += 2;
        }
        *work = work.checked_sub(n.pow(3).checked_mul(p as usize)?)?;
        return Some(p);
    }
}

fn factor_with_probes(f: &[Q], lo: &Q, hi: &Q, exhaustive: bool) -> Option<Poly> {
    let n = f.len().checked_sub(1)?;
    if n == 0 || n > crate::algebraic::EXTENDED_LIMIT {
        return None;
    }
    let (poly, lead) = clear(f)?;
    if n == 1 || eisenstein(&poly) {
        return Some(f.to_vec());
    }
    let max = poly.iter().map(Signed::abs).max()?;
    if max.bits() > 8192 {
        return None;
    }
    let mut possible = vec![true; n + 1];
    let mut best = None;
    let mut good = 0;
    let mut count = usize::MAX;
    let height = max.bits() + lead.bits();
    let mut work = 16_000_000usize;
    let mut preferred = primes(height > 256);
    let mut candidate = 3;
    while let Some(p) = if exhaustive {
        next_prime(&mut candidate, n, &mut work)
    } else {
        preferred.next()
    } {
        // Require both the polynomial and its derivative to retain degree.
        if n % p as usize == 0 {
            continue;
        }
        let Some((fp, parts)) = split(&poly, p) else {
            continue;
        };
        // Every rational divisor specializes to a union of components of
        // the same total degree at every good prime.
        let mut degrees = vec![false; n + 1];
        degrees[0] = true;
        for g in &parts {
            for i in (g.len() - 1..=n).rev() {
                degrees[i] |= degrees[i + 1 - g.len()];
            }
        }
        for (v, d) in possible.iter_mut().zip(degrees) {
            *v &= d;
        }
        if !possible[1..n].iter().any(|v| *v) {
            return Some(f.to_vec());
        }
        if parts.len() < count {
            count = parts.len();
            best = Some((p, fp, parts));
        }
        good += 1;
        if count <= 3 || n > 96 && height < 24 && count <= 12 || good >= if n > 96 { 2 } else { 4 }
        {
            break;
        }
    }
    let (p, fp, parts) = best?;
    // Mignotte bounds any primitive divisor by 2^n ||P||_2. Scaling
    // by lc(P) clears its unknown denominator. sqrt(n+1)<32 for n<=256.
    let bits = height + n as u64 + 6;
    let try_monic = height > 256 && n <= 96 && count <= 10;
    let early = (bits > 80 && (height < 24 || try_monic)).then_some(24);
    let mut current = poly.clone();
    let mut indices: Vec<_> = (0..count).collect();
    let mut remaining = 65536usize;
    for height in early.into_iter().chain([bits]) {
        let cost = (n * n) as u64 * (height / p.ilog2() as u64 + 1) * height.div_ceil(1024);
        work = work.checked_sub(usize::try_from(cost).ok()?)?;
        let (lifted, m) = lift_parts(&poly, p, &fp, &parts, height)?;
        let center = |v: BigInt| {
            let r = v.mod_floor(&m);
            if (&r << 1) > m {
                r - &m
            } else {
                r
            }
        };
        let trial = height < bits && try_monic;
        let combine = |ids: &[usize]| {
            ids.iter()
                .fold(
                    vec![if trial { BigInt::one() } else { lead.clone() }],
                    |r, &i| convolution(&r, &lifted[i], &m),
                )
                .into_iter()
                .map(center)
                .collect::<ZPoly>()
        };
        while indices.len() > 1 {
            let mut found = false;
            for ids in subsets(indices.len()) {
                remaining = remaining.checked_sub(1)?;
                let chosen = ids.iter().map(|&i| indices[i]).collect::<Vec<_>>();
                let degree = chosen.iter().map(|&i| lifted[i].len() - 1).sum::<usize>();
                if !possible[degree] {
                    continue;
                }
                // A root satisfies |x|<=1+max/lc. The next-to-leading
                // coefficient is additive on monic products.
                let trace = chosen
                    .iter()
                    .map(|&i| &lifted[i][lifted[i].len() - 2])
                    .sum::<BigInt>();
                if center(&lead * trace).abs() > (&lead + &max) * degree {
                    continue;
                }
                let c = center(
                    chosen
                        .iter()
                        .fold(lead.clone(), |a, &i| a * &lifted[i][0] % &m),
                );
                if !trial && !(&lead * &current[0]).is_multiple_of(&c) {
                    continue;
                }
                work = work.checked_sub(current.len() * current.len())?;
                let others = indices
                    .iter()
                    .enumerate()
                    .filter_map(|(i, &j)| (!ids.contains(&i)).then_some(j))
                    .collect::<Vec<_>>();
                let (mut a, mut b) = (combine(&chosen), combine(&others));
                if trial {
                    if let Some(q) = monic_quotient(&current, &a) {
                        for x in &mut a {
                            *x *= &lead;
                        }
                        b = q;
                    } else if let Some(q) = monic_quotient(&current, &b) {
                        for x in &mut b {
                            *x *= &lead;
                        }
                        a = q;
                    } else {
                        continue;
                    }
                }
                if !integer_product(&a, &b)
                    .into_iter()
                    .eq(current.iter().map(|x| &lead * x))
                {
                    continue;
                }
                let keep = contains(&a, lo, hi);
                if keep == contains(&b, lo, hi) {
                    return None;
                }
                (current, indices) = if keep { (a, chosen) } else { (b, others) };
                found = true;
                break;
            }
            if !found {
                break;
            }
        }
        if indices.len() == 1 {
            break;
        }
        if current.len() < poly.len() && height < bits {
            let content = current.iter().fold(BigInt::zero(), |d, x| d.gcd(x));
            if eisenstein(&current.iter().map(|x| x / &content).collect::<ZPoly>()) {
                break;
            }
        }
    }
    Some(
        current
            .into_iter()
            .map(|x| Q::new(x, lead.clone()))
            .collect(),
    )
}
