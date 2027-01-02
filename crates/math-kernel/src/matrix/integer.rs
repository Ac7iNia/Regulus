//! Fraction-free elimination over Z[i]. Clearing one denominator per row
//! includes every right-hand side. No approximate pivots or complex norms
//! are used for rank; conjugation is confined to exact scalar division.
mod factors;
mod minors;
#[cfg(any(target_arch = "wasm32", test))]
pub(crate) mod packed;
pub(super) mod selected;
mod snapshot;
mod wide;
use super::{cost, Budget, Complex, Matrix, Mode, Reduction, INTERMEDIATE_BITS, TOO_WIDE};
use num_bigint::BigInt;
use num_integer::Integer;
use num_rational::BigRational as Q;
use num_traits::{One, ToPrimitive, Zero};

#[derive(Clone, PartialEq)]
struct Gaussian {
    re: BigInt,
    im: BigInt,
}

impl Gaussian {
    fn real(re: BigInt) -> Self {
        Self {
            re,
            im: BigInt::zero(),
        }
    }

    fn zero(&self) -> bool {
        self.re.is_zero() && self.im.is_zero()
    }

    fn bits(&self) -> u64 {
        self.re.bits().max(self.im.bits())
    }

    fn product(&self, b: &Self, budget: &mut Budget) -> Result<Self, String> {
        if self.zero() || b.zero() {
            return Ok(Self::real(BigInt::zero()));
        }
        let real = self.im.is_zero() && b.im.is_zero();
        let words = 1 + self.bits().max(b.bits()) / 512;
        budget.charge(words * words * if real { 1 } else { 2 })?;
        if real {
            return Ok(Self::real(&self.re * &b.re));
        }
        Ok(Self {
            re: &self.re * &b.re - &self.im * &b.im,
            im: &self.re * &b.im + &self.im * &b.re,
        })
    }

    fn subtract(&mut self, b: Self) {
        self.re -= b.re;
        self.im -= b.im;
    }

    fn fraction(self, d: &Self) -> Result<(Self, BigInt), String> {
        if d.zero() {
            return Err("undefined: zero matrix pivot".into());
        }
        if d.im.is_zero() {
            return Ok((self, d.re.clone()));
        }
        let numerator = Self {
            re: &self.re * &d.re + &self.im * &d.im,
            im: &self.im * &d.re - &self.re * &d.im,
        };
        Ok((numerator, &d.re * &d.re + &d.im * &d.im))
    }

    // Bareiss and the subsequent adjugate solves have exact quotients.
    // Verify this invariant before accepting a coefficient.
    fn divide(self, d: &Self) -> Result<Self, String> {
        let quotient = if self.zero() || d.im.is_zero() && d.re.is_one() {
            self
        } else {
            let (num, den) = self.fraction(d)?;
            let (re, r) = num.re.div_rem(&den);
            let (im, s) = num.im.div_rem(&den);
            if !r.is_zero() || !s.is_zero() {
                return Err("unsupported: nonintegral matrix minor".into());
            }
            Self { re, im }
        };
        if quotient.bits() > INTERMEDIATE_BITS {
            return Err(TOO_WIDE.into());
        }
        Ok(quotient)
    }

    fn value(self, denominator: BigInt) -> Result<Complex, String> {
        let q = |x: BigInt| {
            if x.is_zero() {
                Q::zero()
            } else if denominator.is_one() {
                Q::from_integer(x)
            } else {
                Q::new(x, denominator.clone())
            }
        };
        let z = Complex {
            re: q(self.re).into(),
            im: q(self.im).into(),
        };
        cost(&z)?;
        Ok(z)
    }
}

struct Row {
    cells: Vec<Gaussian>,
    denominator: BigInt,
}

fn clear<'a>(entries: impl Iterator<Item = &'a Complex>) -> Result<Row, String> {
    let mut denominator = BigInt::one();
    let mut values = Vec::new();
    for z in entries {
        let re = z.re.rational().ok_or("unsupported: expected rational")?;
        let im = z.im.rational().ok_or("unsupported: expected rational")?;
        for q in [&re, &im] {
            if !q.denom().is_one() && q.denom() != &denominator {
                denominator = denominator.lcm(q.denom());
                if denominator.bits() > INTERMEDIATE_BITS {
                    return Err(TOO_WIDE.into());
                }
            }
        }
        values.push((re, im));
    }
    let lift = |q: Q| {
        if q.is_zero() || &denominator == q.denom() {
            q.numer().clone()
        } else {
            q.numer() * (&denominator / q.denom())
        }
    };
    let cells = values
        .into_iter()
        .map(|(r, i)| Gaussian {
            re: lift(r),
            im: lift(i),
        })
        .collect::<Vec<_>>();
    if cells.iter().any(|z| z.bits() > INTERMEDIATE_BITS) {
        return Err(TOO_WIDE.into());
    }
    Ok(Row { cells, denominator })
}

fn small(rows: &[Row]) -> Option<Vec<Vec<i64>>> {
    rows.iter()
        .map(|row| {
            row.cells
                .iter()
                .map(|z| {
                    // 256 products of two 59-bit magnitudes fit in i128.
                    let bits = if row.cells.len() > 128 { 59 } else { 60 };
                    if !z.im.is_zero() || z.re.bits() > bits {
                        return None;
                    }
                    z.re.to_i64()
                })
                .collect()
        })
        .collect()
}

// Exact real triangular and orthogonal solves. First clear denominators
// in each row of A. Apply the same scale to B (or to the identity).
// Overflow, nonintegral quotients or missing pivots leave the original
// matrices untouched for general Gaussian-integer elimination.
pub(super) fn structured_solve(a: &Matrix, b: Option<&Matrix>) -> Option<Matrix> {
    let n = a.shape().0;
    if n < 32 || a.shape().1 != n || b.is_some_and(|x| x.shape().0 != n) {
        return None;
    }
    let rows = a
        .rows
        .iter()
        .map(|r| clear(r.iter()).ok())
        .collect::<Option<Vec<_>>>()?;
    let entries = small(&rows)?;
    let mut rhs = Vec::with_capacity(n);
    for (i, row) in rows.iter().enumerate() {
        let mut result = Vec::with_capacity(b.map_or(n, |x| x.shape().1));
        if let Some(b) = b {
            for x in &b.rows[i] {
                if !x.im.is_zero() {
                    return None;
                }
                let q = x.re.rational()?;
                if !q.is_integer() {
                    return None;
                }
                let z = q.numer() * &row.denominator;
                if z.bits() > INTERMEDIATE_BITS {
                    return None;
                }
                result.push(z);
            }
        } else {
            result.resize(n, BigInt::zero());
            result[i] = row.denominator.clone();
        }
        rhs.push(result);
    }
    let (rhs, common) = solve_rows(&entries, rhs, b.is_none(), Budget::dense(a, b))?;
    let mut out = Vec::with_capacity(n);
    for row in rhs {
        let mut values = Vec::with_capacity(row.len());
        for x in row {
            values.push(Gaussian::real(x).value(common.clone()).ok()?);
        }
        out.push(values);
    }
    Some(Matrix { rows: out })
}

fn solve_rows(
    entries: &[Vec<i64>],
    mut rhs: Vec<Vec<BigInt>>,
    inverse: bool,
    mut work: Budget,
) -> Option<(Vec<Vec<BigInt>>, BigInt)> {
    let n = entries.len();
    if let Some(norms) = orthogonal(entries) {
        // For V V^T = D the solution is V^T D^-1 B. Check every pair
        // before using this identity, including nonvanishing diagonal.
        let denominator = normalize(&mut rhs, &norms)?;
        if inverse {
            for (j, row) in rhs.iter_mut().enumerate() {
                let scalar = row[j].clone();
                for (x, &k) in row.iter_mut().zip(&entries[j]) {
                    *x = &scalar * k;
                }
            }
            for i in 0..n {
                let (top, rest) = rhs.split_at_mut(i);
                for (j, row) in top.iter_mut().enumerate() {
                    std::mem::swap(&mut row[i], &mut rest[0][j]);
                }
            }
        } else if let Some(result) = narrow_transpose(entries, &rhs, &mut work) {
            rhs = result;
        } else {
            let mut out = vec![vec![BigInt::zero(); rhs[0].len()]; n];
            for (row, coefficients) in rhs.iter().zip(entries) {
                for (dst, &k) in out.iter_mut().zip(coefficients) {
                    add_row(dst, row, k, &mut work)?;
                }
            }
            rhs = out;
        }
        Some((rhs, denominator))
    } else {
        // Clearing denominators scales each identity row independently.
        // Symmetry of the cleared matrix alone would then be insufficient.
        let symmetric_inverse = inverse
            && rhs.iter().enumerate().all(|(i, row)| row[i].is_one())
            && entries
                .iter()
                .enumerate()
                .all(|(i, row)| (0..i).all(|j| row[j] == entries[j][i]));
        if let Some(factors) = factors::factor(entries) {
            return factors.solve(rhs, symmetric_inverse, &mut work);
        }
        primitive_solve(entries, rhs, work)
    }
}

// A = D P with D the positive row contents. Integer triangular
// factors may exist for P even when A has a non-integral multiplier.
// Solve P Y = lcm(D) D^-1 B. The scaled identity is not an identity
// RHS, even if the primitive matrix happens to be symmetric.
fn primitive_solve(
    a: &[Vec<i64>],
    mut rhs: Vec<Vec<BigInt>>,
    mut work: Budget,
) -> Option<(Vec<Vec<BigInt>>, BigInt)> {
    let n = a.len();
    work.charge((n * (n + rhs.first()?.len())) as u64).ok()?;
    let mut content = Vec::with_capacity(n);
    for row in a {
        let mut d = 0u64;
        for v in row {
            d = d.gcd(&v.unsigned_abs());
            if d == 1 {
                break;
            }
        }
        if d == 0 {
            return None;
        }
        content.push(i64::try_from(d).ok()?);
    }
    if content.iter().all(|&d| d == 1) {
        return None;
    }
    let primitive = a
        .iter()
        .zip(&content)
        .map(|(row, d)| row.iter().map(|x| x / d).collect())
        .collect::<Vec<_>>();
    let factors = factors::factor(&primitive)?;
    let diag = content.into_iter().map(BigInt::from).collect::<Vec<_>>();
    let multiplier = normalize(&mut rhs, &diag)?;
    let (values, divisor) = factors.solve(rhs, false, &mut work)?;
    let common = divisor * multiplier;
    (common.bits() <= INTERMEDIATE_BITS).then_some((values, common))
}

// A^T B, after clearing the row norms from B. At most 256 products
// of two magnitudes strictly below 2^27 give a sum below 2^62. Charge
// precisely the nonzero products used by add_row, before allocation.
fn narrow_transpose(
    a: &[Vec<i64>],
    b: &[Vec<BigInt>],
    work: &mut Budget,
) -> Option<Vec<Vec<BigInt>>> {
    if a.len() > super::DENSE_LIMIT || a.len() != b.len() || a.is_empty() {
        return None;
    }
    let mut units = 0;
    let mut rhs = Vec::with_capacity(b.len());
    for (row, r) in a.iter().zip(b) {
        if row.iter().any(|x| x.unsigned_abs() >= 1 << 27) {
            return None;
        }
        let values = r
            .iter()
            .map(|x| x.to_i64().filter(|v| v.unsigned_abs() < 1 << 27))
            .collect::<Option<Vec<_>>>()?;
        units +=
            row.iter().filter(|&&x| x != 0).count() * values.iter().filter(|&&x| x != 0).count();
        rhs.push(values);
    }
    work.charge(units as u64).ok()?;
    let mut out = vec![vec![0_i64; b[0].len()]; a.len()];
    for (row, r) in a.iter().zip(rhs) {
        for (&x, result) in row.iter().zip(&mut out) {
            if x != 0 {
                for (v, &y) in result.iter_mut().zip(&r) {
                    *v += x * y;
                }
            }
        }
    }
    Some(
        out.into_iter()
            .map(|r| r.into_iter().map(BigInt::from).collect())
            .collect(),
    )
}

fn orthogonal(a: &[Vec<i64>]) -> Option<Vec<BigInt>> {
    // Private, bounded copy. A different RHS needs no new Gram proof,
    // but a row swap, changed coefficient or changed shape does.
    thread_local! {
        static LAST: snapshot::Slot<i64, Vec<BigInt>> = const { snapshot::Slot::new() };
    }
    LAST.with(|last| {
        if let Some(norms) = last.get(a) {
            return Some((*norms).clone());
        }
        let norms = std::rc::Rc::new(gram_diagonal(a)?);
        let bytes = snapshot::square_storage(a.len()) + 128 * norms.len();
        last.save(a.to_vec(), &norms, bytes);
        Some((*norms).clone())
    })
}

fn gram_diagonal(a: &[Vec<i64>]) -> Option<Vec<BigInt>> {
    let mut norms = Vec::with_capacity(a.len());
    // At most 256 products of two 27-bit magnitudes. Avoid lowering each
    // multiply to a software i128 operation when the i64 sum is exact.
    let narrow = a.iter().flatten().all(|x| x.unsigned_abs() < 1 << 27);
    for (i, r) in a.iter().enumerate() {
        for (j, s) in a[..=i].iter().enumerate() {
            // small() reserves all required carry bits.
            let dot = if narrow {
                i128::from(r.iter().zip(s).map(|(&x, &y)| x * y).sum::<i64>())
            } else {
                r.iter()
                    .zip(s)
                    .map(|(&x, &y)| x as i128 * y as i128)
                    .sum::<i128>()
            };
            if (i == j) != (dot != 0) {
                return None;
            }
            if i == j {
                norms.push(dot.into());
            }
        }
    }
    Some(norms)
}

fn normalize(rhs: &mut [Vec<BigInt>], diag: &[BigInt]) -> Option<BigInt> {
    let mut den = BigInt::one();
    for d in diag {
        den = den.lcm(d);
        if den.bits() > INTERMEDIATE_BITS {
            return None;
        }
    }
    for (row, d) in rhs.iter_mut().zip(diag) {
        let scale = &den / d;
        for x in row {
            if !x.is_zero() {
                *x *= &scale;
                if x.bits() > INTERMEDIATE_BITS {
                    return None;
                }
            }
        }
    }
    Some(den)
}

#[cfg(test)]
mod symmetric_inverse_tests {
    use super::*;

    fn rows(a: [[i64; 2]; 2]) -> Vec<Vec<BigInt>> {
        a.map(|r| r.map(BigInt::from).to_vec()).to_vec()
    }

    #[test]
    fn primitive_rows_scale_the_original_rhs_including_inverse() {
        let a = vec![vec![3, 0], vec![-10, 5]];
        let id = rows([[1, 0], [0, 1]]);
        assert!(solve_rows(&a, id.clone(), true, Budget(0)).is_none());
        assert_eq!(
            solve_rows(&a, id, true, Budget(100)),
            Some((rows([[5, 0], [10, 3]]), BigInt::from(15)))
        );
        let b = rows([[1, 2], [4, -1]]);
        assert_eq!(
            solve_rows(&a, b, false, Budget(100)),
            Some((rows([[5, 10], [22, 17]]), BigInt::from(15)))
        );
        assert!(solve_rows(
            &[vec![3, 0], vec![0, 0]],
            rows([[1, 0], [0, 1]]),
            true,
            Budget(100)
        )
        .is_none());
    }

    #[test]
    fn lower_triangle_charges_only_required_updates_after_pivoting() {
        // Swap the first pivot to 1. One forward update, one back update
        // in column 0. Computing column 1 again would cost a third unit.
        let a = vec![vec![-2, 1], vec![1, -1]];
        let id = rows([[1, 0], [0, 1]]);
        let expected = (rows([[-1, -1], [-1, -2]]), BigInt::one());
        assert_eq!(solve_rows(&a, id.clone(), true, Budget(2)), Some(expected));
        assert!(solve_rows(&a, id, true, Budget(1)).is_none());
        // Same cached factors, but clearing unequal row denominators
        // yielded this symmetric A and a nonidentity diagonal RHS.
        let scaled = rows([[3, 0], [0, 4]]);
        assert!(solve_rows(&a, scaled.clone(), true, Budget(2)).is_none());
        assert_eq!(
            solve_rows(&a, scaled, true, Budget(3)),
            Some((rows([[-3, -4], [-3, -8]]), BigInt::one()))
        );
    }
}

#[cfg(test)]
mod orthogonal_tests {
    use super::*;

    #[test]
    fn scaled_columns_and_narrow_accumulation() {
        let x = (1_i64 << 27) - 1;
        let a = vec![vec![x, x], vec![x, -x]];
        let rhs = vec![vec![BigInt::from(x), BigInt::zero()]; 2];
        let mut work = Budget(4);
        let v = narrow_transpose(&a, &rhs, &mut work).unwrap();
        assert_eq!(v[0][0], BigInt::from(2 * x * x));
        assert!(v[1][0].is_zero());
        assert_eq!(work.0, 0);
        assert!(narrow_transpose(&a, &rhs, &mut Budget(3)).is_none());
        let mut wide = rhs.clone();
        wide[1][0] += 1;
        assert!(narrow_transpose(&a, &wide, &mut Budget(50)).is_none());
        let mut b = a.clone();
        assert!(orthogonal(&b).is_some());
        b[1][0] -= 1;
        assert!(orthogonal(&b).is_none());
        b.swap(0, 1);
        assert!(orthogonal(&b).is_none());
    }
}

fn add_row(row: &mut [BigInt], pivot: &[BigInt], factor: i64, work: &mut Budget) -> Option<()> {
    if factor == 0 {
        return Some(());
    }
    for (x, y) in row.iter_mut().zip(pivot) {
        if y.is_zero() {
            continue;
        }
        work.charge(1 + x.bits().max(y.bits()) / 512).ok()?;
        match factor {
            1 => *x += y,
            -1 => *x -= y,
            _ => *x += y * factor,
        }
        if x.bits() > INTERMEDIATE_BITS {
            return None;
        }
    }
    Some(())
}

// Only full-rank square matrices can finish here. For rank, project
// Z[i] to F_65537 via i -> 256. A missing pivot in that image proves
// nothing. For determinants, perform only integral row additions, with
// overflow and inexact division returning to the unmodified input.
pub(super) fn shortcut(input: &Matrix, mode: Mode) -> Option<Reduction> {
    const P: i64 = 65537;
    fn integer(x: Q) -> Option<i64> {
        if !x.is_integer() {
            return None;
        }
        x.numer().to_i64()
    }
    let n = input.rows.len();
    let modular = mode == Mode::Rank;
    let mut a = Vec::with_capacity(n);
    for row in &input.rows {
        let mut r = Vec::with_capacity(n);
        for z in row {
            let x = integer(z.re.rational()?)?;
            r.push(if modular {
                let y = if z.im.is_zero() {
                    0
                } else {
                    integer(z.im.rational()?)?
                };
                (x % P + 256 * (y % P)) % P
            } else if z.im.is_zero() {
                x
            } else {
                return None;
            });
        }
        a.push(r);
    }
    if !modular && n >= 32 {
        if let Some(f) = factors::factor(&a) {
            return Some(Reduction {
                pivots: (0..n).collect(),
                det: Gaussian::real(f.determinant()).value(BigInt::one()).ok()?,
                rows: Vec::new(),
            });
        }
    }
    let mut det = BigInt::one();
    for k in 0..n {
        let p = (k..n).find(|&i| a[i][k] != 0)?;
        if p != k {
            a.swap(k, p);
            det = -det;
        }
        let (top, below) = a.split_at_mut(k + 1);
        let pivot = &top[k];
        let lead = pivot[k];
        if !modular {
            det *= lead;
        }
        for row in below {
            let factor = row[k];
            if factor == 0 {
                continue;
            }
            let tail = row[k + 1..].iter_mut().zip(&pivot[k + 1..]);
            if modular {
                // Residues have magnitude <= 2^16. Both products fit i64.
                for (x, y) in tail {
                    *x = (lead * *x - factor * y) % P;
                }
            } else {
                if factor.checked_rem(lead)? != 0 {
                    return None;
                }
                let q = factor.checked_div(lead)?;
                for (x, y) in tail {
                    *x = x.checked_sub(q.checked_mul(*y)?)?;
                }
            }
        }
    }
    Some(Reduction {
        pivots: (0..n).collect(),
        det: if modular {
            Complex::zero()
        } else {
            Gaussian::real(det).value(BigInt::one()).ok()?
        },
        rows: Vec::new(),
    })
}

// For at most 256 factors per dot product, 27 + 27 + 8 = 62
// magnitude bits suffice. Wider inputs keep the i128 / BigInt path.
pub(super) fn small_product(a: &Matrix, b: &Matrix) -> Option<Matrix> {
    let value = |z: &Complex| {
        if !z.im.is_zero() {
            return None;
        }
        let q = z.re.rational()?;
        if !q.is_integer() || q.numer().bits() > 27 {
            return None;
        }
        q.numer().to_i64()
    };
    let mut right = vec![Vec::with_capacity(b.rows.len()); b.shape().1];
    for row in &b.rows {
        for (col, z) in right.iter_mut().zip(row) {
            col.push(value(z)?);
        }
    }
    let mut rows = Vec::with_capacity(a.rows.len());
    for r in &a.rows {
        let row = r.iter().map(value).collect::<Option<Vec<_>>>()?;
        rows.push(
            right
                .iter()
                .map(|col| {
                    let x = row.iter().zip(col).map(|(a, b)| a * b).sum::<i64>();
                    Complex {
                        re: Q::from_integer(x.into()).into(),
                        im: crate::radical::Real::zero(),
                    }
                })
                .collect(),
        );
    }
    Some(Matrix { rows })
}

pub(super) fn product(a: &Matrix, b: &Matrix) -> Result<Matrix, String> {
    let left = a
        .rows
        .iter()
        .map(|r| clear(r.iter()))
        .collect::<Result<Vec<_>, _>>();
    let right = (0..b.shape().1)
        .map(|j| clear(b.rows.iter().map(|r| &r[j])))
        .collect::<Result<Vec<_>, _>>();
    let (left, right) = match (left, right) {
        (Ok(l), Ok(r)) => (l, r),
        (Err(e), _) | (_, Err(e)) if e == TOO_WIDE => return wide::product(a, b),
        (Err(e), _) | (_, Err(e)) => return Err(e),
    };
    let small = small(&left).and_then(|l| small(&right).map(|r| (l, r)));
    let mut budget = Budget::dense(a, Some(b));
    let mut rows = Vec::with_capacity(left.len());
    for (i, x) in left.iter().enumerate() {
        let mut row = Vec::with_capacity(right.len());
        for (j, y) in right.iter().enumerate() {
            let sum = if let Some((l, r)) = &small {
                // small() reserves the carry bits for this dot product.
                let s: i128 = l[i]
                    .iter()
                    .zip(&r[j])
                    .map(|(&a, &b)| a as i128 * b as i128)
                    .sum();
                Gaussian::real(s.into())
            } else {
                let mut sum = Gaussian::real(BigInt::zero());
                for (u, v) in x.cells.iter().zip(&y.cells) {
                    if u.zero() || v.zero() {
                        continue;
                    }
                    let p = u.product(v, &mut budget)?;
                    sum.re += p.re;
                    sum.im += p.im;
                }
                sum
            };
            row.push(sum.value(&x.denominator * &y.denominator)?);
        }
        rows.push(row);
    }
    Ok(Matrix { rows })
}

pub(super) fn eliminate(
    input: &Matrix,
    mode: Mode,
    rhs: Option<&Matrix>,
) -> Result<Reduction, String> {
    let (m, n) = input.shape();
    let width = n + rhs.map_or(0, |b| b.shape().1);
    let mut budget = Budget::dense(input, rhs);
    let mut a = Vec::with_capacity(m);
    let mut denominator = BigInt::one();
    for (i, r) in input.rows.iter().enumerate() {
        let row = clear(
            r.iter()
                .chain(rhs.into_iter().flat_map(|b| b.rows[i].iter())),
        )?;
        if mode == Mode::Determinant {
            denominator *= row.denominator;
            if denominator.bits() > INTERMEDIATE_BITS {
                return Err(TOO_WIDE.into());
            }
        }
        a.push(row.cells);
    }
    let scales = if mode != Mode::Determinant && wide::wide(&a) {
        let scales = wide::remove_content(&mut a, n);
        if wide::wide(&a) {
            if let Some(result) = wide::witness(&a, n, mode == Mode::Rank, &scales, &mut budget) {
                return Ok(result);
            }
        }
        Some(scales)
    } else {
        None
    };
    let right = if width > n {
        a.iter_mut().map(|r| r.split_off(n)).collect()
    } else {
        Vec::new()
    };
    let factors = minors::forward(a, &mut budget)?;
    if factors.negative {
        denominator = -denominator;
    }
    let rank = factors.pivots.len();
    let previous = factors.last();
    if mode == Mode::Inverse && rank != n {
        return Err("undefined: singular matrix".into());
    }
    if !matches!(mode, Mode::Reduce | Mode::Inverse) {
        let det = if mode == Mode::Determinant && rank == n {
            previous.value(denominator)?
        } else {
            Complex::zero()
        };
        return Ok(Reduction {
            pivots: factors.pivots.clone(),
            det,
            rows: Vec::new(),
        });
    }
    let (mut a, pivots) = factors.augment(right, &mut budget)?;
    if a[rank..].iter().any(|r| r[n..].iter().any(|x| !x.zero())) {
        return Err("undefined: inconsistent linear system".into());
    }
    // Cramer's rule with the pivot minor as a common denominator. Solve
    // only free and RHS columns, synthesizing pivot columns as unit vectors.
    let targets: Vec<_> = (0..width).filter(|j| !pivots.contains(j)).collect();
    for i in (0..rank).rev() {
        let col = pivots[i];
        for &j in &targets {
            if j < col {
                continue;
            }
            let mut x = previous.product(&a[i][j], &mut budget)?;
            for k in i + 1..rank {
                let u = &a[i][pivots[k]];
                if !u.zero() && !a[k][j].zero() {
                    x.subtract(u.product(&a[k][j], &mut budget)?);
                }
            }
            a[i][j] = x.divide(&a[i][col])?;
        }
    }
    let mut rows = vec![vec![Complex::zero(); width]; m];
    for (i, &pivot) in pivots.iter().enumerate() {
        rows[i][pivot] = Complex::one();
        for &j in &targets {
            if a[i][j].zero() {
                continue;
            }
            let (num, den) = a[i][j].clone().fraction(&previous)?;
            rows[i][j] = wide::restore(num, den, scales.as_deref(), n, pivot, j)?;
        }
    }
    Ok(Reduction {
        pivots,
        det: Complex::zero(),
        rows,
    })
}
