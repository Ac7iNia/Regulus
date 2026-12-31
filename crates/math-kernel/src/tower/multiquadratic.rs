//! Fast exact products for independent square roots of rational numbers.
//! A coefficient mask indexes a product of roots. Multiplying masks i,j
//! leaves i XOR j and a rational factor for every root in i AND j.
//! Over an isolated root, each mask carries a whole polynomial block.
//! Nested radicands still use the general tower.
use super::{zero, Field, Real, Value, Q};
use crate::algebraic::clear_denominators;
use num_bigint::BigInt;
use num_traits::{One, Zero};

// A second expression or a saved point often lists the same radicals in
// a different order. Match each positive root by its complete radicand,
// including the already translated masks of nested dependencies. Distinct
// masks remain distinct, so the embedding requires no field products.
pub(super) fn reindex(field: &Field, other: &Value) -> Option<Vec<Q>> {
    if field.generator.is_some()
        || other.field.generator.is_some()
        || other.field.size() > field.size()
    {
        return None;
    }
    let mut masks = vec![0usize];
    let mut used = 0;
    for d in &other.field.roots {
        let terms = d.iter().filter(|c| !c.is_zero()).count();
        let bit = field
            .roots
            .iter()
            .find(|candidate| {
                used & candidate.len() == 0
                    && candidate.iter().filter(|c| !c.is_zero()).count() == terms
                    && d.iter()
                        .zip(&masks)
                        .all(|(c, i)| c.is_zero() || candidate.get(*i) == Some(c))
            })?
            .len();
        used |= bit;
        for i in 0..masks.len() {
            masks.push(masks[i] | bit);
        }
    }
    let mut result = vec![Q::zero(); field.size()];
    for (i, c) in masks.into_iter().zip(&other.coefficients) {
        result[i] = c.clone();
    }
    Some(result)
}

pub(super) fn factors(field: &Field, level: usize) -> Option<Vec<BigInt>> {
    if level < 2 || field.generator.is_some() {
        return None;
    }
    let mut weights = vec![BigInt::one()];
    let mut bits = 0;
    for d in &field.roots[..level] {
        if !zero(&d[1..]) {
            return None;
        }
        bits += d[0].numer().bits().max(d[0].denom().bits());
        if bits > 2048 {
            return None;
        }
        let h = weights.len();
        for i in 0..h {
            weights.push(&weights[i] * d[0].numer());
            weights[i] *= d[0].denom();
        }
    }
    Some(weights)
}

// For q > 0 rational, every independent sign flip sends a square root of
// q to itself or its negative. Hence the root occupies one basis mask.
// The square of mask m is weights[m]/weights[0]. Test the coefficient
// by clearing denominators once, with no recursive inversions or GCDs.
pub(super) fn rational_root(q: &Q, weights: &[BigInt]) -> Option<Vec<Q>> {
    let numerator = q.numer() * &weights[0];
    for (mask, weight) in weights.iter().enumerate() {
        let denominator = q.denom() * weight;
        let product = &numerator * &denominator;
        let root = product.sqrt();
        if &root * &root == product {
            let mut out = vec![Q::zero(); weights.len()];
            out[mask] = Q::new(root, denominator);
            return Some(out);
        }
    }
    None
}

// Find a positive rational q with x/q a square in the current tower.
// If x = a+b√d = q(u+v√d)² and b != 0 then N(x) is a square, and
// a ± √N(x) are 2qu² and 2qdv² in either order. Conversely
// x = (t+b√d)²/(2t) for either t = a ± √N(x). If d is rational
// both signs give the same decision. For b = 0 try a and a*d.
pub(super) fn rational_class(field: &Field, level: usize, x: &[Q]) -> Option<Q> {
    if zero(&x[1..]) {
        return (x[0] > Q::zero()).then(|| x[0].clone());
    }
    if x[0] <= Q::zero() && field.roots[..level].iter().all(|d| zero(&d[1..])) {
        return None; // Nonpositive trace in a totally real field.
    }
    let lower = level - 1;
    let d = &field.roots[lower];
    let nested = !zero(&d[1..]);
    let (a, b) = x.split_at(x.len() / 2);
    if zero(b) {
        return rational_class(field, lower, a).or_else(|| {
            if !nested {
                return None;
            }
            rational_class(field, lower, &super::mul(field, lower, a, d))
        });
    }
    let norm = super::norm(field, level, a, b);
    let root = super::square_root(field, lower, &norm)?;
    let q = rational_class(field, lower, &super::plus(a, &root)).or_else(|| {
        if !nested {
            return None;
        }
        rational_class(field, lower, &super::minus(a, &root))
    })?;
    Some(q / BigInt::from(2))
}

// Returns the product times weights[0]. The second argument may lie in
// a prefix of the first argument's tower, including the rational scalar 1.
fn product(a: &[BigInt], b: &[BigInt], weights: &[BigInt]) -> Vec<BigInt> {
    let mut out = vec![BigInt::zero(); a.len().max(b.len())];
    for (i, x) in a.iter().enumerate().filter(|(_, x)| !x.is_zero()) {
        for (j, y) in b.iter().enumerate().filter(|(_, y)| !y.is_zero()) {
            out[i ^ j] += x * y * &weights[i & j];
        }
    }
    out
}

fn dense(x: &[Q]) -> bool {
    x.iter().filter(|c| !c.is_zero()).nth(2).is_some()
}

fn accumulate(out: &mut [BigInt], a: &[BigInt], b: &[BigInt]) {
    for (i, x) in a.iter().enumerate().filter(|(_, v)| !v.is_zero()) {
        for (j, y) in b.iter().enumerate().filter(|(_, v)| !v.is_zero()) {
            out[i + j] += x * y;
        }
    }
}

// Clear each operand and each base-field radicand once. Convolve entire
// blocks before reducing modulo the generator. No independence assumption
// is needed for multiplication. Reciprocals still check the selected norm.
fn algebraic_product(field: &Field, level: usize, a: &[Q], b: &[Q]) -> Option<Vec<Q>> {
    let g = field.generator.as_ref()?;
    let n = g.degree();
    if n > 12 || field.roots[..level].iter().any(|d| !zero(&d[n..])) {
        return None;
    }
    let (a, da) = clear_denominators(a)?;
    let (b, db) = clear_denominators(b)?;
    let mut denominator = da * db;
    let mut weights = vec![vec![BigInt::one()]];
    let mut bits = 0;
    for d in &field.roots[..level] {
        let (mut num, den) = clear_denominators(&d[..n])?;
        while num.last().is_some_and(Zero::is_zero) {
            num.pop();
        }
        bits += den.bits().max(num.iter().map(BigInt::bits).max()?);
        if bits > 2048 {
            return None;
        }
        denominator *= &den;
        for i in 0..weights.len() {
            let mut product = vec![BigInt::zero(); weights[i].len() + num.len() - 1];
            accumulate(&mut product, &weights[i], &num);
            weights.push(product);
            for v in &mut weights[i] {
                *v *= &den;
            }
        }
    }
    let size = 2 * n - 2 + weights.last()?.len();
    let mut blocks = vec![vec![BigInt::zero(); size]; weights.len()];
    let mut scratch = vec![BigInt::zero(); 2 * n - 1];
    for (i, x) in a
        .chunks_exact(n)
        .enumerate()
        .filter(|(_, x)| x.iter().any(|v| !v.is_zero()))
    {
        for (j, y) in b
            .chunks_exact(n)
            .enumerate()
            .filter(|(_, y)| y.iter().any(|v| !v.is_zero()))
        {
            if i & j == 0 {
                let start = &mut blocks[i ^ j];
                if weights[0][0].is_one() {
                    accumulate(start, x, y);
                    continue;
                }
            }
            scratch.fill(BigInt::zero());
            accumulate(&mut scratch, x, y);
            accumulate(&mut blocks[i ^ j], &scratch, &weights[i & j]);
        }
    }
    let mut result = Vec::with_capacity(a.len());
    for block in blocks {
        result.extend(g.reduce_integer_product(block, denominator.clone())?);
    }
    Some(result)
}

pub(super) fn multiply(field: &Field, level: usize, a: &[Q], b: &[Q]) -> Option<Vec<Q>> {
    if !dense(a) || !dense(b) {
        return None;
    }
    if field.generator.is_some() {
        return algebraic_product(field, level, a, b);
    }
    let w = factors(field, level)?;
    let (a, da) = clear_denominators(a)?;
    let (b, db) = clear_denominators(b)?;
    let d = da * db * &w[0];
    Some(
        product(&a, &b, &w)
            .into_iter()
            .map(|x| Q::new(x, d.clone()))
            .collect(),
    )
}

pub(super) fn reciprocal(field: &Field, level: usize, x: &[Q]) -> Option<Vec<Q>> {
    if !dense(x) {
        return None;
    }
    let w = factors(field, level)?;
    let (mut denominator, d) = clear_denominators(x)?;
    let bits = |a: &[BigInt]| a.iter().map(BigInt::bits).max().unwrap_or(0);
    if (bits(&denominator) + bits(&w)) * denominator.len() as u64 > 32768 {
        return None;
    }
    let mut numerator = vec![d];
    // Multiply top and bottom by the same conjugate and common factor.
    // Since the tower is a field each successive norm is nonzero. Drop
    // the upper half of the denominator once it cancels identically.
    while denominator.len() > 1 {
        let h = denominator.len() / 2;
        let mut conjugate = denominator.clone();
        for c in &mut conjugate[h..] {
            *c = -&*c;
        }
        numerator = product(&numerator, &conjugate, &w);
        denominator = product(&denominator, &conjugate, &w);
        debug_assert!(denominator[h..].iter().all(Zero::is_zero));
        denominator.truncate(h);
    }
    let d = denominator.pop().unwrap();
    Some(
        numerator
            .into_iter()
            .map(|n| Q::new(n, d.clone()))
            .collect(),
    )
}

impl Real {
    // The signed 3x3 minors of a real 3x4 matrix. A harmonic tetrahedron
    // has many such planes with entries sharing four face-area radicals.
    // Do not divide by an unrelated pivot for each elimination step.
    pub(crate) fn dual_of_three(input: &[&Self; 12]) -> Option<[Self; 4]> {
        let (field, data, d) = Self::integral_columns(input)?;
        let w = factors(&field, field.roots.len())?;
        if d.bits() > 2048 || data.iter().any(|x| x.bits() > 4096) {
            return None;
        }
        let columns = data.chunks_exact(field.size()).collect::<Vec<_>>();
        let mut cofactors: [Vec<BigInt>; 4] =
            std::array::from_fn(|_| vec![BigInt::zero(); field.size()]);
        for (i, j, k, l) in [
            (0, 1, 2, 3),
            (0, 2, 3, 1),
            (0, 3, 1, 2),
            (1, 2, 0, 3),
            (2, 3, 0, 1),
            (3, 1, 0, 2),
        ] {
            // For each even permutation (i,j,k,l), the 2x2 minor on i,j
            // occurs twice, with opposite signs. A global sign is free.
            let mut minor = product(columns[i], columns[4 + j], &w);
            for (x, y) in minor
                .iter_mut()
                .zip(product(columns[j], columns[4 + i], &w))
            {
                *x -= y;
            }
            for (x, y) in cofactors[l]
                .iter_mut()
                .zip(product(&minor, columns[8 + k], &w))
            {
                *x += y;
            }
            for (x, y) in cofactors[k]
                .iter_mut()
                .zip(product(&minor, columns[8 + l], &w))
            {
                *x -= y;
            }
        }
        let denominator = d.pow(3) * w[0].pow(2);
        Some(cofactors.map(|c| Self::from_integral(&field, c, &denominator)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Reference multiplication by adjoining one root at a time, using
    // rational arithmetic throughout instead of integer mask products.
    fn reference(ds: &[Vec<Q>], a: &[Q], b: &[Q]) -> Vec<Q> {
        let Some((d, prefix)) = ds.split_last() else {
            return vec![&a[0] * &b[0]];
        };
        let n = a.len() / 2;
        let (x, y) = a.split_at(n);
        let (u, v) = b.split_at(n);
        let mut out = reference(prefix, x, u);
        for (p, q) in out.iter_mut().zip(reference(prefix, y, v)) {
            *p += q * &d[0];
        }
        let mut tail = reference(prefix, x, v);
        for (p, q) in tail.iter_mut().zip(reference(prefix, y, u)) {
            *p += q;
        }
        out.extend(tail);
        out
    }

    #[test]
    fn products_and_norms_over_independent_roots() {
        let q = |x: i32, y: i32| Q::new(x.into(), y.into());
        let mut field = Field {
            roots: vec![],
            generator: None,
        };
        for (x, y) in [(2, 3), (5, 7), (11, 13), (17, 19)] {
            let mut root = vec![Q::zero(); field.size()];
            root[0] = q(x, y);
            field.roots.push(root);
        }
        let a: Vec<_> = (0..16).map(|i| q(i - 9, i % 3 + 1)).collect();
        let b: Vec<_> = (0..16).map(|i| q(i - 3, i % 4 + 1)).collect();
        assert_eq!(
            multiply(&field, 4, &a, &b).unwrap(),
            reference(&field.roots, &a, &b)
        );
        let mut one = vec![Q::zero(); 16];
        one[0] = Q::one();
        assert_eq!(
            reference(&field.roots, &a, &reciprocal(&field, 4, &a).unwrap()),
            one
        );
        field.roots[3][1] = Q::one();
        assert!(multiply(&field, 4, &a, &b).is_none());
        assert!(reciprocal(&field, 4, &a).is_none());
    }
}
