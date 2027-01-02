//! Fraction-free elimination before evaluating the selected embeddings.
//! A formal indeterminate denotes an *exact value*, not necessarily an
//! independent generator. Polynomial identities survive specialization.
//! Only the final pivot minor needs to be nonzero at the selected roots.
use super::{
    cost, BigInt, Budget, Complex, Gaussian, Integer, Matrix, Mode, One, Reduction, Zero,
    INTERMEDIATE_BITS, Q,
};
use crate::{matrix::EXTENDED_BYTES, radical::Real};
use std::collections::{btree_map::Entry, BTreeMap};

// A term in the numerator of a Bareiss update has total degree at most
// twice the number of rows (<= 512). Lexicographic order is multiplicative.
const VARIABLES: usize = 12;
type Powers = [u16; VARIABLES];
const CONSTANT: Powers = [0; VARIABLES];
const MAX_TERMS: usize = 4096;

#[derive(Default, PartialEq)]
struct Polynomial(BTreeMap<Powers, Gaussian>);

impl Polynomial {
    fn one() -> Self {
        Self(BTreeMap::from([(CONSTANT, Gaussian::real(BigInt::one()))]))
    }

    fn storage(&self) -> usize {
        self.0
            .values()
            .map(|z| 256 + 32 * z.bits().div_ceil(64) as usize)
            .sum()
    }

    fn accumulate(&mut self, key: Powers, term: Gaussian, negative: bool) -> Option<()> {
        if term.zero() {
            return Some(());
        }
        let cell = match self.0.entry(key) {
            Entry::Vacant(entry) => entry.insert(if negative {
                Gaussian {
                    re: -term.re,
                    im: -term.im,
                }
            } else {
                term
            }),
            Entry::Occupied(mut entry) => {
                let x = entry.get_mut();
                if negative {
                    x.subtract(term);
                } else {
                    x.re += term.re;
                    x.im += term.im;
                }
                if x.zero() {
                    entry.remove();
                    return Some(());
                }
                entry.into_mut()
            }
        };
        (cell.bits() <= INTERMEDIATE_BITS && self.0.len() <= MAX_TERMS).then_some(())
    }

    fn add_multiple(
        &mut self,
        a: &Polynomial,
        power: &Powers,
        factor: &Gaussian,
        negative: bool,
        work: &mut Budget,
    ) -> Option<()> {
        for (p, c) in &a.0 {
            let key = std::array::from_fn(|i| p[i] + power[i]);
            self.accumulate(key, c.product(factor, work).ok()?, negative)?;
        }
        Some(())
    }

    fn add_product(&mut self, a: &Self, b: &Self, negative: bool, work: &mut Budget) -> Option<()> {
        for (p, c) in &b.0 {
            self.add_multiple(a, p, c, negative, work)?;
        }
        Some(())
    }

    // No division in an algebraic field. Both the leading coefficient
    // and each monomial must divide exactly, with zero final remainder.
    fn divide(mut self, d: &Self, work: &mut Budget) -> Option<Self> {
        let (power, lead) = d.0.last_key_value()?;
        if d.0.len() == 1 && *power == CONSTANT && lead.im.is_zero() && lead.re.is_one() {
            return Some(self);
        }
        let mut quotient = Self::default();
        while let Some((p, x)) = self.0.last_key_value() {
            let mut q = CONSTANT;
            for i in 0..VARIABLES {
                q[i] = p[i].checked_sub(power[i])?;
            }
            work.charge((1 + x.bits().max(lead.bits()) / 512).pow(2))
                .ok()?;
            let c = x.clone().divide(lead).ok()?;
            self.add_multiple(d, &q, &c, true, work)?;
            quotient.accumulate(q, c, false)?;
        }
        Some(quotient)
    }

    fn evaluate(&self, roots: &[Real], denominator: &BigInt, work: &mut Budget) -> Option<Complex> {
        let mut result = Complex::zero();
        for (powers, c) in &self.0 {
            let mut z = c.clone().value(denominator.clone()).ok()?;
            for (&power, root) in powers.iter().zip(roots) {
                if power == 0 {
                    continue;
                }
                let mut factor = Complex {
                    re: root.clone(),
                    im: Real::zero(),
                };
                let mut exponent = power;
                while exponent != 0 {
                    if exponent & 1 != 0 {
                        z = work.product(&z, &factor).ok()?;
                    }
                    exponent >>= 1;
                    if exponent != 0 {
                        factor = work.product(&factor, &factor).ok()?;
                    }
                }
            }
            result = result.add(&z);
            work.charge(cost(&result).ok()?).ok()?;
        }
        Some(result)
    }
}

// Split off a rational coordinate and share all *proved* proportional
// remainders. The coordinate on its own is never used as a zero test.
fn split(x: &Real, roots: &mut Vec<Real>, work: &mut Budget) -> Option<Vec<(Powers, Q)>> {
    if let Some(q) = x.rational() {
        return Some(if q.is_zero() {
            vec![]
        } else {
            vec![(CONSTANT, q)]
        });
    }
    let q = x.matrix_constant()?;
    let mut terms = Vec::new();
    let part = if q.is_zero() {
        x.clone()
    } else {
        terms.push((CONSTANT, q.clone()));
        x.sub(&q.into()).checked().ok()?
    };
    if part.is_zero() {
        return Some(terms);
    }
    let mut powers = CONSTANT;
    for (i, root) in roots.iter().enumerate() {
        work.charge(part.matrix_cost().ok()?.0 as u64).ok()?;
        if let Some(ratio) = part.rational_ratio(root) {
            powers[i] = 1;
            terms.push((powers, ratio));
            return Some(terms);
        }
    }
    *powers.get_mut(roots.len())? = 1;
    roots.push(part);
    terms.push((powers, Q::one()));
    Some(terms)
}

fn lift<'a>(
    row: impl Iterator<Item = &'a Complex>,
    roots: &mut Vec<Real>,
    work: &mut Budget,
) -> Option<(Vec<Polynomial>, BigInt)> {
    let mut denominator = BigInt::one();
    let mut coefficients = Vec::new();
    for z in row {
        work.charge(cost(z).ok()?).ok()?;
        let parts = [split(&z.re, roots, work)?, split(&z.im, roots, work)?];
        for (_, q) in parts.iter().flatten() {
            if !q.denom().is_one() && &denominator != q.denom() {
                denominator = denominator.lcm(q.denom());
                if denominator.bits() > INTERMEDIATE_BITS {
                    return None;
                }
            }
        }
        coefficients.push(parts);
    }
    let mut polynomials = Vec::with_capacity(coefficients.len());
    for parts in coefficients {
        let mut poly = Polynomial::default();
        for (i, terms) in parts.into_iter().enumerate() {
            for (p, q) in terms {
                let n = q.numer() * (&denominator / q.denom());
                let c = if i == 0 {
                    Gaussian::real(n)
                } else {
                    Gaussian {
                        re: BigInt::zero(),
                        im: n,
                    }
                };
                poly.accumulate(p, c, false)?;
            }
        }
        polynomials.push(poly);
    }
    Some((polynomials, denominator))
}

pub(in crate::matrix) fn eliminate(
    input: &Matrix,
    mode: Mode,
    rhs: Option<&Matrix>,
    work: &mut Budget,
) -> Option<Result<Reduction, String>> {
    let (m, n) = input.shape();
    let width = n + rhs.map_or(0, |b| b.shape().1);
    let full = matches!(mode, Mode::Inverse | Mode::Reduce);
    let mut roots = Vec::new();
    let mut rows = Vec::with_capacity(m);
    let mut denominator = BigInt::one();
    let mut live = m * width * std::mem::size_of::<Polynomial>();
    for (i, row) in input.rows.iter().enumerate() {
        let (a, d) = lift(
            row.iter()
                .chain(rhs.into_iter().flat_map(|b| b.rows[i].iter())),
            &mut roots,
            work,
        )?;
        live += a.iter().map(Polynomial::storage).sum::<usize>();
        if live > EXTENDED_BYTES {
            return None;
        }
        if mode == Mode::Determinant {
            denominator *= d;
            if denominator.bits() > INTERMEDIATE_BITS {
                return None;
            }
        }
        rows.push(a);
    }
    let mut pivots = Vec::new();
    let mut previous = Polynomial::one();
    for j in 0..n {
        let rank = pivots.len();
        if rank == m {
            break;
        }
        let Some(p) = (rank..m)
            .filter(|&i| !rows[i][j].0.is_empty())
            .min_by_key(|&i| rows[i][j].storage())
        else {
            continue;
        };
        if rank != p {
            rows.swap(rank, p);
            if mode == Mode::Determinant {
                denominator = -denominator;
            }
        }
        let (before, rest) = rows.split_at_mut(rank);
        let (pivot, after) = rest.split_first_mut()?;
        // The solved columns form the previous pivot times the identity.
        // Keep that diagonal implicit, including through late row swaps.
        for row in after.iter_mut().chain(before.iter_mut().filter(|_| full)) {
            let f = std::mem::take(&mut row[j]);
            live -= f.storage();
            if f.0.is_empty() && pivot[j] == previous {
                continue;
            }
            for k in (if full { 0 } else { j + 1 })..width {
                if k == j {
                    continue;
                }
                if row[k].0.is_empty() && (f.0.is_empty() || pivot[k].0.is_empty()) {
                    continue;
                }
                let mut next = Polynomial::default();
                next.add_product(&row[k], &pivot[j], false, work)?;
                next.add_product(&f, &pivot[k], true, work)?;
                let next = next.divide(&previous, work)?;
                live = live - row[k].storage() + next.storage();
                if live > EXTENDED_BYTES {
                    return None;
                }
                row[k] = next;
            }
        }
        pivots.push(j);
        live -= pivot[j].storage();
        previous = std::mem::take(&mut pivot[j]);
    }
    let rank = pivots.len();
    if mode == Mode::Determinant {
        let det = if rank < n {
            Complex::zero()
        } else {
            previous.evaluate(&roots, &denominator, work)?
        };
        return Some(Ok(Reduction {
            pivots,
            det,
            rows: Vec::new(),
        }));
    }
    let d = previous.evaluate(&roots, &denominator, work)?;
    if mode == Mode::Inverse && (rank < n || d.is_zero()) {
        return Some(Err("undefined: singular matrix".into()));
    }
    // A vanishing formal pivot at this embedding proves neither the rank
    // nor inconsistency of the original system. Defer to field elimination.
    if d.is_zero() {
        return None;
    }
    let mut values = Vec::new();
    if full {
        for z in rows[rank..].iter().flat_map(|r| &r[n..]) {
            if !z.evaluate(&roots, &denominator, work)?.is_zero() {
                return Some(Err("undefined: inconsistent linear system".into()));
            }
        }
        values = vec![vec![Complex::zero(); width]; m];
        let mut reciprocal = None;
        for (i, &j) in pivots.iter().enumerate() {
            values[i][j] = Complex::one();
            for k in j + 1..width {
                if rows[i][k].0.is_empty() {
                    continue;
                }
                let z = rows[i][k].evaluate(&roots, &denominator, work)?;
                if z.is_zero() {
                    continue;
                }
                if reciprocal.is_none() {
                    work.charge(cost(&d).ok()?.pow(2)).ok()?;
                    reciprocal = Some(Complex::one().div(&d).ok()?);
                }
                values[i][k] = work.product(&z, reciprocal.as_ref()?).ok()?;
            }
        }
    }
    Some(Ok(Reduction {
        pivots,
        det: Complex::zero(),
        rows: values,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn matrix(entries: &[&[&str]]) -> Matrix {
        Matrix::new(
            entries
                .iter()
                .map(|row| {
                    row.iter()
                        .map(|s| Complex::parse(s, "0").unwrap())
                        .collect()
                })
                .collect(),
        )
        .unwrap()
    }

    #[test]
    fn a_specialized_zero_minor_never_proves_full_rank() {
        let a = "alg(extended;-2,0,1;1;2;0,1)";
        let t = matrix(&[&[a, "1"], &["2", a]]);
        let mut budget = Budget::dense(&t, None);
        assert!(eliminate(&t, Mode::Rank, None, &mut budget).is_none());
        assert_eq!(t.rank().unwrap(), 1);
        assert!(t.determinant().unwrap().is_zero());
        let id = matrix(&[&["1", "0"], &["0", "1"]]);
        assert!(
            matches!(eliminate(&t,Mode::Inverse,Some(&id),&mut budget),Some(Err(message)) if message.contains("singular"))
        );
    }

    #[test]
    fn nonintegral_division_and_exhaustion_defer_to_the_original_field() {
        let d = Polynomial(BTreeMap::from([(CONSTANT, Gaussian::real(2.into()))]));
        assert!(Polynomial::one().divide(&d, &mut Budget(200)).is_none());
        let t = matrix(&[&["1", "sqrt(3)"], &["sqrt(2)", "1"]]);
        assert!(eliminate(&t, Mode::Rank, None, &mut Budget(1)).is_none());
        assert_eq!(t.rank().unwrap(), 2);
    }
}
