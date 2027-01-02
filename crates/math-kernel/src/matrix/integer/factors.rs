//! P A = L D U. The strict triangles share one allocation. Row swaps
//! permute the already stored columns of L as well as the trailing matrix.
use super::snapshot::{square_storage, Slot};
use super::{add_row, normalize, BigInt, Budget};
use num_traits::One;
use std::rc::Rc;

pub(super) struct Factors {
    lu: Vec<Vec<i64>>,
    permutation: Vec<usize>,
    sign: i32,
    diagonal: Vec<BigInt>,
}

// One bounded factorization per kernel thread. Never retain RHS, units or
// output. Equality compares all entries, including row order and shape.
thread_local! {
    static LAST: Slot<i64, Factors> = const { Slot::new() };
}

pub(super) fn factor(a: &[Vec<i64>]) -> Option<Rc<Factors>> {
    LAST.with(|last| {
        if let Some(f) = last.get(a) {
            return Some(f);
        }
        let f = Rc::new(Factors::new(a.to_vec())?);
        last.save(a.to_vec(), &f, 2 * square_storage(a.len()) + a.len() * 128);
        Some(f)
    })
}

impl Factors {
    fn new(mut lu: Vec<Vec<i64>>) -> Option<Self> {
        let n = lu.len();
        let mut permutation = (0..n).collect::<Vec<_>>();
        let mut sign = 1;
        let mut diagonal = Vec::with_capacity(n);
        for j in 0..n {
            let mut p = (j..n).find(|&i| lu[i][j] != 0)?;
            for k in p + 1..n {
                let x = lu[k][j].unsigned_abs();
                if x == 0 || x > lu[p][j].unsigned_abs() {
                    continue;
                }
                if x < lu[p][j].unsigned_abs() {
                    p = k;
                }
                if lu[k][j + 1..].iter().all(|v| *v == 0) {
                    p = k;
                    if x == 1 {
                        break;
                    }
                }
            }
            if p != j {
                lu.swap(j, p);
                permutation.swap(j, p);
                sign = -sign;
            }
            let (top, below) = lu.split_at_mut(j + 1);
            let pivot = &mut top[j];
            let lead = pivot[j];
            diagonal.push(BigInt::from(lead));
            for row in below {
                if row[j] == 0 {
                    continue;
                }
                if row[j].checked_rem(lead)? != 0 {
                    return None;
                }
                let q = row[j].checked_div(lead)?;
                row[j] = q;
                for (x, &y) in row[j + 1..].iter_mut().zip(&pivot[j + 1..]) {
                    *x = x.checked_sub(q.checked_mul(y)?)?;
                }
            }
            for x in &mut pivot[j + 1..] {
                if x.checked_rem(lead)? != 0 {
                    return None;
                }
                *x = x.checked_div(lead)?;
            }
        }
        Some(Self {
            lu,
            permutation,
            sign,
            diagonal,
        })
    }
    pub(super) fn determinant(&self) -> BigInt {
        self.diagonal.iter().fold(BigInt::one(), |x, y| x * y) * self.sign
    }
    pub(super) fn solve(
        &self,
        mut rhs: Vec<Vec<BigInt>>,
        symmetric_inverse: bool,
        work: &mut Budget,
    ) -> Option<(Vec<Vec<BigInt>>, BigInt)> {
        let mut values = self
            .permutation
            .iter()
            .map(|&p| std::mem::take(&mut rhs[p]))
            .collect::<Vec<_>>();
        for (i, factors) in self.lu.iter().enumerate() {
            let (left, right) = values.split_at_mut(i);
            for (&k, row) in factors.iter().zip(left) {
                add_row(&mut right[0], row, k.checked_neg()?, work)?;
            }
        }
        let den = normalize(&mut values, &self.diagonal)?;
        for i in (0..self.lu.len()).rev() {
            let (left, right) = values.split_at_mut(i + 1);
            // Row pivoting permuted the RHS, not the unknowns. Every
            // solved row k > i already has all columns through i.
            let width = if symmetric_inverse {
                i + 1
            } else {
                left[i].len()
            };
            for (&k, row) in self.lu[i][i + 1..].iter().zip(right) {
                add_row(&mut left[i][..width], &row[..width], k.checked_neg()?, work)?;
            }
        }
        if symmetric_inverse {
            for i in 1..values.len() {
                let (top, rest) = values.split_at_mut(i);
                for (j, row) in top.iter_mut().enumerate() {
                    row[i].clone_from(&rest[0][j]);
                }
            }
        }
        Some((values, den))
    }
}
