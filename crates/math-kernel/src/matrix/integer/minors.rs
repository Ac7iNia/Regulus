//! Fraction-free forward reduction shared across rank, determinant,
//! inverse and solves. Row denominators are cleared before lookup, so
//! a new RHS which changes the lift cannot reuse the wrong factors.
use super::{
    snapshot::{Slot, LIMIT},
    BigInt, Budget, Gaussian,
};
use num_traits::One;
use std::rc::Rc;

type Block = Vec<Vec<Gaussian>>;
pub(super) struct Minors {
    pub(super) lu: Block,
    pub(super) pivots: Vec<usize>,
    pub(super) negative: bool,
    order: Vec<usize>,
    cost: u64,
}

thread_local! {
    static LAST: Slot<Gaussian, Minors> = const { Slot::new() };
}

const CELL_BYTES: usize = 192;

fn storage(a: &Block) -> usize {
    // Charge every retained allocation, including unused row capacity.
    let mut size = 512 + a.capacity() * 128;
    for row in a {
        size += (row.capacity() - row.len()) * std::mem::size_of::<Gaussian>();
        for z in row {
            size +=
                CELL_BYTES + 16 * (z.re.bits().div_ceil(64) + z.im.bits().div_ceil(64)) as usize;
        }
        if size > LIMIT {
            break;
        }
    }
    size
}

fn update(
    row: &mut [Gaussian],
    pivot: &[Gaussian],
    col: usize,
    start: usize,
    previous: &Gaussian,
    work: &mut Budget,
) -> Result<(), String> {
    let (left, right) = row.split_at_mut(start);
    let factor = &left[col];
    if factor.zero() && previous == &pivot[col] {
        return Ok(());
    }
    for (x, y) in right.iter_mut().zip(&pivot[start..]) {
        if x.zero() && (factor.zero() || y.zero()) {
            continue;
        }
        let mut next = x.product(&pivot[col], work)?;
        next.subtract(factor.product(y, work)?);
        *x = next.divide(previous)?;
    }
    Ok(())
}

pub(super) fn forward(mut a: Block, work: &mut Budget) -> Result<Rc<Minors>, String> {
    let (m, n) = (a.len(), a[0].len());
    // Even the smallest eligible snapshot needs both the key and the LU.
    let reuse = m >= 8 && n >= 8 && m * n <= LIMIT / (2 * CELL_BYTES);
    if reuse {
        if let Some(hit) = LAST.with(|s| s.get(&a)) {
            work.charge(hit.cost)?;
            return Ok(hit);
        }
        // The coefficient block can still own the much wider allocation
        // used for lifting the augmented matrix before splitting its RHS.
        a.shrink_to_fit();
        for row in &mut a {
            row.shrink_to_fit();
        }
    }
    let size = if reuse { storage(&a) } else { LIMIT };
    let key = (size < LIMIT).then(|| a.clone());
    let initial = work.0;
    let mut order = (0..m).collect::<Vec<_>>();
    let mut pivots = Vec::new();
    let mut negative = false;
    let mut previous = Gaussian::real(BigInt::one());
    for col in 0..n {
        let rank = pivots.len();
        let Some(p) = (rank..m)
            .filter(|&i| !a[i][col].zero())
            .min_by_key(|&i| a[i][col].bits())
        else {
            continue;
        };
        if rank != p {
            a.swap(rank, p);
            order.swap(rank, p);
            negative = !negative;
        }
        let (top, below) = a.split_at_mut(rank + 1);
        let pivot = &top[rank];
        // Leave the factors below this pivot in its column. Subsequent
        // row swaps carry all earlier multipliers with the upper entries.
        for row in below {
            update(row, pivot, col, col + 1, &previous, work)?;
        }
        pivots.push(col);
        previous = pivot[col].clone();
        if pivots.len() == m {
            break;
        }
    }
    // Products and cancellations can leave excess private BigInt capacity.
    // Only the compact copy of an eligible LU may outlive this request.
    let key = key.filter(|_| size + storage(&a) + 32 * (m + n) <= LIMIT);
    let factors = Rc::new(Minors {
        lu: if key.is_some() { a.clone() } else { a },
        pivots,
        order,
        negative,
        cost: initial - work.0,
    });
    if let Some(source) = key {
        let charge = storage(&source) + storage(&factors.lu) + 32 * (m + n);
        LAST.with(|s| s.save(source, &factors, charge));
    }
    Ok(factors)
}

impl Minors {
    pub(super) fn last(&self) -> Gaussian {
        self.pivots
            .last()
            .map(|&c| self.lu[self.pivots.len() - 1][c].clone())
            .unwrap_or_else(|| Gaussian::real(BigInt::one()))
    }

    pub(super) fn augment(
        self: Rc<Self>,
        mut rhs: Block,
        work: &mut Budget,
    ) -> Result<(Block, Vec<usize>), String> {
        let (mut a, order, pivots) = match Rc::try_unwrap(self) {
            Ok(f) => (f.lu, f.order, f.pivots),
            Err(f) => (f.lu.clone(), f.order.clone(), f.pivots.clone()),
        };
        if !rhs.is_empty() {
            let n = a[0].len();
            for (row, i) in a.iter_mut().zip(order) {
                row.append(&mut rhs[i]);
            }
            let mut previous = Gaussian::real(BigInt::one());
            for (i, &col) in pivots.iter().enumerate() {
                let (top, below) = a.split_at_mut(i + 1);
                let pivot = &top[i];
                for row in below {
                    update(row, pivot, col, n, &previous, work)?;
                }
                previous = pivot[col].clone();
            }
        }
        Ok((a, pivots))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Splitting the RHS off a lifted matrix leaves its original allocation
    // on the left even when only a few coefficient columns remain.
    fn wide_rhs() -> Block {
        let mut a = Vec::with_capacity(512);
        for _ in 0..224 {
            let mut row = Vec::with_capacity(1024);
            row.resize(264, Gaussian::real(BigInt::one()));
            let _rhs = row.split_off(8);
            a.push(row);
        }
        a
    }

    #[test]
    fn snapshot_charges_the_full_allocation_of_the_rows() {
        let a = wide_rhs();
        let reserved =
            a.iter().map(|r| r.capacity()).sum::<usize>() * std::mem::size_of::<Gaussian>();
        assert!(reserved > LIMIT);
        assert!(storage(&a) > LIMIT);
    }

    #[test]
    fn snapshot_does_not_keep_temporary_rhs_capacity() {
        let source = wide_rhs();
        let compact = source.clone();
        let mut work = Budget(2_000_000);
        let f = forward(source, &mut work).unwrap();
        assert_eq!(f.pivots, vec![0]);
        assert_eq!(f.lu.capacity(), f.lu.len());
        assert!(f.lu.iter().all(|row| row.capacity() == row.len()));
        assert!(Rc::ptr_eq(&f, &forward(compact, &mut work).unwrap()));
    }

    #[test]
    fn replay_keeps_the_cost_and_all_the_late_row_swaps() {
        let mut a = (0..24)
            .map(|i| {
                (0..24)
                    .map(|j| Gaussian {
                        re: BigInt::from(if i == j { 71 } else { i * j % 11 - 4 }),
                        im: BigInt::from(i % 2),
                    })
                    .collect::<Vec<_>>()
            })
            .collect::<Vec<_>>();
        a.swap(2, 17);
        a.swap(5, 21);
        let mut work = Budget(2_000_000);
        let f = forward(a.clone(), &mut work).unwrap();
        assert_eq!(f.pivots.len(), 24);
        assert!(f.cost > 0);
        let cached = forward(a.clone(), &mut work).unwrap();
        assert!(Rc::ptr_eq(&f, &cached));
        assert_eq!(work.0, 2_000_000 - 2 * f.cost);
        assert!(forward(a.clone(), &mut Budget(f.cost - 1)).is_err());
        let b = a
            .iter()
            .map(|row| vec![row[3].clone(), row[13].clone()])
            .collect();
        let (out, _) = cached.augment(b, &mut work).unwrap();
        assert!(out.iter().enumerate().all(|(i, r)| r[24]
            == if i <= 3 {
                r[3].clone()
            } else {
                Gaussian::real(0.into())
            }));
        assert!(out.iter().enumerate().all(|(i, r)| r[25]
            == if i <= 13 {
                r[13].clone()
            } else {
                Gaussian::real(0.into())
            }));
        a[11][13].im += 1;
        assert!(!Rc::ptr_eq(&f, &forward(a, &mut work).unwrap()));
    }
}
