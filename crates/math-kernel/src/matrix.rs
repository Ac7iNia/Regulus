//! Rectangular matrices over the exact scalar field. No choice of projective
//! representative, tolerance, or conjugation is involved in these operations.
use crate::scalar::Complex;
mod algebraic;
pub(crate) mod integer;
pub(crate) mod sparse;

#[derive(Clone)]
pub(crate) struct Matrix {
    pub rows: Vec<Vec<Complex>>,
}

pub(crate) const LIMIT: usize = 64;
pub(crate) const DENSE_LIMIT: usize = 256;
pub(crate) const SPARSE_LIMIT: usize = 1024;
pub(crate) const SPARSE_ENTRIES: usize = 65536;
pub(crate) const COEFFICIENT_BITS: u64 = 8192;
pub(crate) const WORK_LIMIT: u64 = 2_000_000;
pub(crate) const EXTENDED_WORK_LIMIT: u64 = 64_000_000;
pub(crate) const EXTENDED_BYTES: usize = 16 * 1024 * 1024;
const INTERMEDIATE_BITS: u64 = 4 * COEFFICIENT_BITS;
const TOO_WIDE: &str = "unsupported: matrix coefficient bit budget exceeded";
const TOO_MUCH_WORK: &str = "unsupported: matrix arithmetic budget exceeded";

struct Budget(u64);
impl Budget {
    fn dense(a: &Matrix, b: Option<&Matrix>) -> Self {
        let large = |m: &Matrix| m.shape().0.max(m.shape().1) > LIMIT;
        Self(if large(a) || b.is_some_and(large) {
            EXTENDED_WORK_LIMIT
        } else {
            WORK_LIMIT
        })
    }

    fn charge(&mut self, units: u64) -> Result<(), String> {
        self.0 = self.0.checked_sub(units).ok_or(TOO_MUCH_WORK)?;
        Ok(())
    }
    fn product(&mut self, a: &Complex, b: &Complex) -> Result<Complex, String> {
        self.charge(cost(a)? * cost(b)?)?;
        let z = a.mul(b);
        cost(&z)?;
        Ok(z)
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Mode {
    Rank,
    Determinant,
    Reduce,
    Inverse,
}
struct Reduction {
    pivots: Vec<usize>,
    det: Complex,
    rows: Vec<Vec<Complex>>,
}

pub(crate) fn cost(z: &Complex) -> Result<u64, String> {
    let (r, a) = z.re.matrix_cost()?;
    let (i, b) = z.im.matrix_cost()?;
    let bits = a.max(b);
    if bits > COEFFICIENT_BITS {
        return Err(TOO_WIDE.into());
    }
    Ok((r.max(i) as u64) * bits.div_ceil(256).max(1) * if z.im.is_zero() { 1 } else { 2 })
}
impl Matrix {
    pub fn new(rows: Vec<Vec<Complex>>) -> Result<Self, String> {
        if !(1..=DENSE_LIMIT).contains(&rows.len())
            || !(1..=DENSE_LIMIT).contains(&rows[0].len())
            || rows.iter().any(|r| r.len() != rows[0].len())
        {
            return Err("unsupported: invalid matrix shape".into());
        }
        Ok(Self { rows })
    }

    pub fn shape(&self) -> (usize, usize) {
        (self.rows.len(), self.rows[0].len())
    }

    pub fn transpose(&self) -> Self {
        Self {
            rows: (0..self.shape().1)
                .map(|j| self.rows.iter().map(|r| r[j].clone()).collect())
                .collect(),
        }
    }

    pub fn scale(&self, s: &Complex) -> Result<Self, String> {
        let mut work = Budget::dense(self, None);
        let mut result = self.clone();
        for x in result.rows.iter_mut().flatten() {
            if !x.is_zero() {
                *x = work.product(x, s)?;
            }
        }
        Ok(result)
    }

    fn rational(&self) -> bool {
        self.rows
            .iter()
            .flatten()
            .all(|z| z.re.rational().is_some() && z.im.rational().is_some())
    }

    pub fn sum(&self, rhs: &Self, subtract: bool) -> Result<Self, String> {
        if self.shape() != rhs.shape() {
            return Err("undefined: unequal matrix shapes".into());
        }
        let op = if subtract { Complex::sub } else { Complex::add };
        let mut work = Budget::dense(self, Some(rhs));
        let mut result = self.clone();
        for (x, y) in result
            .rows
            .iter_mut()
            .flatten()
            .zip(rhs.rows.iter().flatten())
        {
            if !y.is_zero() {
                work.charge(cost(x)? + cost(y)?)?;
                *x = op(x, y);
                cost(x)?;
            }
        }
        Ok(result)
    }

    pub fn product(&self, rhs: &Self) -> Result<Self, String> {
        if self.shape().1 != rhs.shape().0 {
            return Err("undefined: incompatible matrix product".into());
        }
        if self.shape().1 >= 32 {
            if let Some(product) = integer::small_product(self, rhs) {
                return Ok(product);
            }
        }
        if self.rational() && rhs.rational() {
            return integer::product(self, rhs);
        }
        // Visit just the nonzero pairs, especially for projective maps
        // and sparse radical blocks where a field product is expensive.
        let mut work = Budget::dense(self, Some(rhs));
        let mut rows = vec![vec![Complex::zero(); rhs.shape().1]; self.shape().0];
        for (r, out) in self.rows.iter().zip(&mut rows) {
            for (x, b) in r.iter().zip(&rhs.rows).filter(|(x, _)| !x.is_zero()) {
                for (cell, y) in out.iter_mut().zip(b).filter(|(_, y)| !y.is_zero()) {
                    *cell = cell.add(&work.product(x, y)?);
                    cost(cell)?;
                }
            }
        }
        Ok(Self { rows })
    }

    /// Reduce only the original columns. An arbitrary right-hand block follows
    /// the same row operations, without participating in pivot selection.
    fn eliminate(&self, mode: Mode, rhs: Option<&Self>) -> Result<Reduction, String> {
        let (m, n) = self.shape();
        if rhs.is_some_and(|b| b.shape().0 != m) {
            return Err("undefined: unequal system rows".into());
        }
        // Rows with a single nonzero need no fill-in. Scaling the entire
        // trailing block by each pivot would manufacture large minors
        // whose values are irrelevant to rank, kernel or a diagonal solve.
        let uncoupled = self
            .rows
            .iter()
            .all(|r| r.iter().filter(|x| !x.is_zero()).nth(1).is_none());
        if !uncoupled && m == n && n >= 8 && matches!(mode, Mode::Rank | Mode::Determinant) {
            if let Some(result) = integer::shortcut(self, mode) {
                return Ok(result);
            }
        }
        if !uncoupled && self.rational() && rhs.is_none_or(Matrix::rational) {
            return integer::eliminate(self, mode, rhs);
        }
        if !uncoupled
            && self
                .rows
                .iter()
                .flatten()
                .any(|z| z.re.has_algebraic_base() || z.im.has_algebraic_base())
        {
            if let Some(result) = algebraic::eliminate(self, mode, rhs) {
                return result;
            }
        }
        let full = matches!(mode, Mode::Reduce | Mode::Inverse);
        let mut work = Budget::dense(self, rhs);
        let mut a = self.clone();
        if let Some(b) = rhs {
            for (r, s) in a.rows.iter_mut().zip(&b.rows) {
                r.extend_from_slice(s);
            }
        }
        let mut pivots = Vec::new();
        let mut det = Complex::one();
        for j in 0..n {
            let rank = pivots.len();
            let Some(p) = (rank..m).find(|&i| !a.rows[i][j].is_zero()) else {
                continue;
            };
            if p != rank {
                a.rows.swap(p, rank);
                det = Complex::zero().sub(&det);
            }
            let pivot = a.rows[rank][j].clone();
            if mode == Mode::Determinant {
                det = work.product(&det, &pivot)?;
            }
            if !full && !a.rows[rank + 1..].iter().any(|r| !r[j].is_zero()) {
                pivots.push(j);
                continue;
            }
            let units = cost(&pivot)?;
            work.charge(units * units)?;
            let reciprocal = Complex::one().div(&pivot)?;
            cost(&reciprocal)?;
            a.rows[rank][j] = Complex::one();
            for x in &mut a.rows[rank][j + 1..] {
                if !x.is_zero() {
                    *x = work.product(x, &reciprocal)?;
                }
            }
            let (before, rest) = a.rows.split_at_mut(rank);
            let (row, after) = rest.split_first_mut().unwrap();
            for r in after.iter_mut().chain(before.iter_mut().filter(|_| full)) {
                let factor = r[j].clone();
                if factor.is_zero() {
                    continue;
                }
                r[j] = Complex::zero();
                for (x, y) in r[j + 1..].iter_mut().zip(&row[j + 1..]) {
                    if y.is_zero() {
                        continue;
                    }
                    *x = x.sub(&work.product(&factor, y)?);
                    cost(x)?;
                }
            }
            pivots.push(j);
            if pivots.len() == m {
                break;
            }
        }
        if pivots.len() < n {
            det = Complex::zero();
        }
        Ok(Reduction {
            pivots,
            det,
            rows: a.rows,
        })
    }

    /// Sylvester inertia by congruence, including pivots with zero diagonal.
    pub fn inertia(&self) -> Result<[usize; 3], String> {
        self.square()?;
        let mut work = Budget::dense(self, None);
        let mut a = self.rows.clone();
        let n = a.len();
        for i in 0..n {
            for j in 0..n {
                if !a[i][j].im.is_zero() || a[i][j] != a[j][i] {
                    return Err("undefined: inertia needs real symmetric form".into());
                }
            }
        }
        let mut positive = 0;
        let mut negative = 0;
        for k in 0..n {
            let Some(i) = (k..n).find(|&i| a[i][k..].iter().any(|v| !v.is_zero())) else {
                break;
            };
            if a[i][i].is_zero() {
                // With a nonzero pair and no diagonal, e_i+e_j has nonzero norm.
                let j = (k..n).find(|&j| !a[i][j].is_zero()).unwrap();
                if a[j][j].is_zero() {
                    for r in k..n {
                        a[i][r] = a[i][r].add(&a[j][r]);
                    }
                    for row in &mut a[k..] {
                        row[i] = row[i].add(&row[j]);
                    }
                } else {
                    a.swap(i, j);
                    for row in &mut a {
                        row.swap(i, j);
                    }
                }
            }
            a.swap(i, k);
            for row in &mut a {
                row.swap(i, k);
            }
            let pivot = a[k][k].clone();
            if pivot.re > crate::radical::Real::zero() {
                positive += 1;
            } else {
                negative += 1;
            }
            for i in k + 1..n {
                if a[i][k].is_zero() {
                    continue;
                }
                work.charge(cost(&a[i][k])? * cost(&pivot)?)?;
                let ratio = a[i][k].div(&pivot)?;
                for j in i..n {
                    if a[k][j].is_zero() {
                        continue;
                    }
                    a[i][j] = a[i][j].sub(&work.product(&ratio, &a[k][j])?);
                    cost(&a[i][j])?;
                    a[j][i] = a[i][j].clone();
                }
            }
        }
        Ok([positive, negative, n - positive - negative])
    }

    pub fn rank(&self) -> Result<usize, String> {
        Ok(self.eliminate(Mode::Rank, None)?.pivots.len())
    }

    fn square(&self) -> Result<(), String> {
        if self.shape().0 != self.shape().1 {
            return Err("undefined: square matrix required".into());
        }
        Ok(())
    }

    pub fn determinant(&self) -> Result<Complex, String> {
        self.square()?;
        Ok(self.eliminate(Mode::Determinant, None)?.det)
    }

    pub fn rref(&self) -> Result<Self, String> {
        Ok(Self {
            rows: self.eliminate(Mode::Reduce, None)?.rows,
        })
    }

    pub fn solve(&self, rhs: Option<&Self>) -> Result<Solution, String> {
        let n = self.shape().1;
        if let Some(x) = rhs.and_then(|b| integer::structured_solve(self, Some(b))) {
            return Ok(Solution {
                basis: Self {
                    rows: vec![Vec::new(); n],
                },
                free: Vec::new(),
                particular: Some(x),
            });
        }
        let Reduction { pivots, rows, .. } = self.eliminate(Mode::Reduce, rhs)?;
        if rows[pivots.len()..]
            .iter()
            .any(|row| row[n..].iter().any(|q| !q.is_zero()))
        {
            return Err("undefined: inconsistent linear system".into());
        }
        let free: Vec<_> = (0..n).filter(|j| !pivots.contains(j)).collect();
        let mut basis = vec![vec![Complex::zero(); free.len()]; n];
        for (k, &j) in free.iter().enumerate() {
            basis[j][k] = Complex::one();
            for (i, &p) in pivots.iter().enumerate() {
                basis[p][k] = Complex::zero().sub(&rows[i][j]);
            }
        }
        let particular = rhs.map(|b| {
            let mut particular = vec![vec![Complex::zero(); b.shape().1]; n];
            for (i, &p) in pivots.iter().enumerate() {
                particular[p].clone_from_slice(&rows[i][n..]);
            }
            Self { rows: particular }
        });
        Ok(Solution {
            basis: Self { rows: basis },
            free,
            particular,
        })
    }

    pub fn inverse(&self) -> Result<Self, String> {
        self.square()?;
        let n = self.shape().0;
        if let Some(inverse) = integer::structured_solve(self, None) {
            return Ok(inverse);
        }
        let mut identity = Self {
            rows: vec![vec![Complex::zero(); n]; n],
        };
        for i in 0..n {
            identity.rows[i][i] = Complex::one();
        }
        let Reduction {
            pivots, mut rows, ..
        } = self.eliminate(Mode::Inverse, Some(&identity))?;
        if pivots.len() != n {
            return Err("undefined: singular matrix".into());
        }
        for row in &mut rows {
            row.drain(..n);
        }
        Ok(Self { rows })
    }
}

pub(crate) struct Solution {
    pub basis: Matrix,
    pub free: Vec<usize>,
    pub particular: Option<Matrix>,
}

#[cfg(test)]
mod tests {
    use super::*;
    fn integers(rows: &[&[i32]]) -> Matrix {
        Matrix::new(
            rows.iter()
                .map(|r| {
                    r.iter()
                        .map(|x| Complex::parse(&x.to_string(), "0").unwrap())
                        .collect()
                })
                .collect(),
        )
        .unwrap()
    }
    #[test]
    fn row_swaps_and_exact_inverse() {
        let a = integers(&[&[0, 2, 1], &[1, 0, 3], &[0, 0, 5]]);
        assert_eq!(
            a.determinant().unwrap(),
            Complex::parse("-10", "0").unwrap()
        );
        let b = a.inverse().unwrap();
        let identity = integers(&[&[1, 0, 0], &[0, 1, 0], &[0, 0, 1]]);
        assert_eq!(a.product(&b).unwrap().rows, identity.rows);
        assert_eq!(b.product(&a).unwrap().rows, identity.rows);
    }
    #[test]
    fn skip_empty_columns_and_distinguish_singularity() {
        let a = integers(&[&[0, 1, 2], &[0, 2, 4]]);
        assert_eq!(a.rank().unwrap(), 1);
        assert!(a.determinant().is_err());
        let b = a.product(&a.transpose()).unwrap();
        assert!(b.determinant().unwrap().is_zero());
        assert!(b.inverse().is_err());
        assert!(Matrix::new(vec![]).is_err());
        assert!(Matrix::new(vec![vec![Complex::zero()], vec![]]).is_err());
    }

    #[test]
    fn integer_shortcuts_certify_only_exact_results() {
        let a = integers(&[&[0, 2], &[3, 1]]);
        let d = integer::shortcut(&a, Mode::Determinant).unwrap();
        assert_eq!(d.det, Complex::parse("-6", "0").unwrap());
        let b = integers(&[&[2, 1], &[1, 2]]);
        assert!(integer::shortcut(&b, Mode::Determinant).is_none());
        assert_eq!(b.determinant().unwrap(), Complex::parse("3", "0").unwrap());
        let mut c = integers(&[&[1, 1], &[0, 1]]);
        c.rows[0][0] = Complex::parse("1", "1").unwrap();
        assert!(integer::shortcut(&c, Mode::Rank).is_some());
        assert!(integer::shortcut(&c, Mode::Determinant).is_none());
        for (real, im) in [
            ("65537", "0"),
            ("256", "-1"),
            ("1/3", "0"),
            ("sqrt(2)", "0"),
        ] {
            c.rows[0][0] = Complex::parse(real, im).unwrap();
            assert!(integer::shortcut(&c, Mode::Rank).is_none());
            assert_eq!(c.rank().unwrap(), 2);
        }
        let mut large = integers(&[&[1, 2], &[0, 3]]);
        large.rows[1][0] = Complex::parse("9223372036854775807", "0").unwrap();
        assert!(integer::shortcut(&large, Mode::Determinant).is_none());
        assert_eq!(
            large.determinant().unwrap(),
            Complex::parse("-18446744073709551611", "0").unwrap()
        );
    }
}
