//! Exact row-oriented sparse arithmetic. The leading-column queues
//! separate disconnected row/column blocks without permuting variables.
//! The right side is always carried along, never used to select pivots.
mod pairs;
use super::{
    cost, Budget, Complex, Matrix, Mode, DENSE_LIMIT, EXTENDED_WORK_LIMIT, SPARSE_ENTRIES,
};
use std::collections::BTreeMap;

pub(crate) type Row = BTreeMap<usize, Complex>;
#[derive(Clone)]
pub(crate) struct Sparse {
    pub rows: Vec<Row>,
    pub columns: usize,
}

struct Reduction {
    pivots: Vec<usize>,
    rows: Vec<Row>,
    det: Complex,
}

pub(crate) struct Solution {
    pub free: Vec<usize>,
    pub basis: Sparse,
    pub particular: Option<Sparse>,
}

const FILL: &str = "unsupported: sparse matrix fill budget exceeded";
const SINGULAR: &str = "undefined: singular matrix";

fn change(row: &mut Row, j: usize, value: Complex, subtract: bool) -> Result<(), String> {
    let next = match (row.get(&j), subtract) {
        (Some(x), true) => x.sub(&value),
        (Some(x), false) => x.add(&value),
        (None, true) => Complex::zero().sub(&value),
        (None, false) => value,
    };
    cost(&next)?;
    if next.is_zero() {
        row.remove(&j);
    } else {
        row.insert(j, next);
    }
    Ok(())
}

fn reciprocal(x: &Complex, work: &mut Budget) -> Result<Complex, String> {
    let units = cost(x)?;
    work.charge(units * units)?;
    let y = Complex::one().div(x)?;
    cost(&y)?;
    Ok(y)
}

fn add_multiple(
    row: &mut Row,
    source: &Row,
    factor: &Complex,
    subtract: bool,
    work: &mut Budget,
) -> Result<(), String> {
    // A field multiplication plus a tree lookup/insert is more expensive
    // than one product of small integral entries in a dense array.
    work.charge(16 * source.len() as u64)?;
    for (&k, y) in source {
        change(row, k, work.product(factor, y)?, subtract)?;
    }
    Ok(())
}

fn cancel(row: &mut Row, pivot: &Row, j: usize, work: &mut Budget) -> Result<(), String> {
    let factor = row.remove(&j).ok_or("unsupported: missing sparse pivot")?;
    work.charge(16 * pivot.len() as u64)?;
    for (&k, y) in pivot.range(j + 1..) {
        change(row, k, work.product(&factor, y)?, true)?;
    }
    Ok(())
}

fn account(fill: &mut usize, old: usize, new: usize) -> Result<(), String> {
    *fill = *fill - old + new;
    // An augmented system initially holds at most two complete inputs.
    if *fill > 2 * SPARSE_ENTRIES {
        return Err(FILL.into());
    }
    Ok(())
}

fn scalar_reduction(
    n: usize,
    mode: Mode,
    pivots: Vec<usize>,
    order: Vec<usize>,
    mut det: Complex,
) -> Reduction {
    if mode == Mode::Determinant {
        if pivots.len() < n {
            det = Complex::zero();
        } else {
            // Parity of the row permutation (pivot columns stay ordered).
            let mut seen = vec![false; n];
            let mut odd = false;
            for i in 0..n {
                if seen[i] {
                    continue;
                }
                let mut k = i;
                while !seen[k] {
                    seen[k] = true;
                    k = order[k];
                    if k != i {
                        odd = !odd;
                    }
                }
            }
            if odd {
                det = Complex::zero().sub(&det);
            }
        }
    }
    Reduction {
        pivots,
        rows: Vec::new(),
        det,
    }
}

impl Sparse {
    pub fn new(height: usize, columns: usize) -> Self {
        Self {
            rows: vec![Row::new(); height],
            columns,
        }
    }

    pub fn from_dense(a: Matrix) -> Self {
        let columns = a.shape().1;
        let rows = a
            .rows
            .into_iter()
            .map(|r| {
                r.into_iter()
                    .enumerate()
                    .filter(|(_, z)| !z.is_zero())
                    .collect()
            })
            .collect();
        Self { rows, columns }
    }

    pub fn dense(&self) -> Result<Matrix, String> {
        if self.rows.len().max(self.columns) > DENSE_LIMIT {
            return Err(FILL.into());
        }
        let rows = self
            .rows
            .iter()
            .map(|r| {
                let mut out = vec![Complex::zero(); self.columns];
                for (&j, x) in r {
                    out[j] = x.clone();
                }
                out
            })
            .collect();
        Ok(Matrix { rows })
    }

    pub fn count(&self) -> usize {
        self.rows.iter().map(Row::len).sum()
    }

    pub fn transpose(&self) -> Self {
        let mut out = Self::new(self.columns, self.rows.len());
        for (i, row) in self.rows.iter().enumerate() {
            for (&j, x) in row {
                out.rows[j].insert(i, x.clone());
            }
        }
        out
    }

    pub fn scale(&self, s: &Complex) -> Result<Self, String> {
        let mut out = Self::new(self.rows.len(), self.columns);
        if s.is_zero() {
            return Ok(out);
        }
        let mut work = Budget(EXTENDED_WORK_LIMIT);
        for (src, dst) in self.rows.iter().zip(&mut out.rows) {
            for (&j, x) in src {
                dst.insert(j, work.product(x, s)?);
            }
        }
        Ok(out)
    }

    pub fn sum(&self, b: &Self, subtract: bool) -> Result<Self, String> {
        if self.columns != b.columns || self.rows.len() != b.rows.len() {
            return Err("undefined: unequal matrix shapes".into());
        }
        let mut out = self.clone();
        let mut work = Budget(EXTENDED_WORK_LIMIT);
        for (r, s) in out.rows.iter_mut().zip(&b.rows) {
            for (&k, z) in s {
                work.charge(cost(z)? + r.get(&k).map_or(Ok(0), cost)?)?;
                change(r, k, z.clone(), subtract)?;
            }
        }
        if out.count() > SPARSE_ENTRIES {
            return Err(FILL.into());
        }
        Ok(out)
    }

    pub fn product(&self, b: &Self) -> Result<Self, String> {
        if self.columns != b.rows.len() {
            return Err("undefined: incompatible matrix product".into());
        }
        let mut out = Self::new(self.rows.len(), b.columns);
        let mut work = Budget(EXTENDED_WORK_LIMIT);
        let mut fill = 0;
        for (input, row) in self.rows.iter().zip(&mut out.rows) {
            for (&k, x) in input {
                add_multiple(row, &b.rows[k], x, false, &mut work)?;
            }
            fill += row.len();
            if fill > SPARSE_ENTRIES {
                return Err(FILL.into());
            }
        }
        Ok(out)
    }

    fn square(&self) -> Result<(), String> {
        if self.rows.len() != self.columns {
            return Err("undefined: square matrix required".into());
        }
        Ok(())
    }

    fn eliminate(&self, mode: Mode, rhs: Option<&Self>) -> Result<Reduction, String> {
        let (m, n) = (self.rows.len(), self.columns);
        if rhs.is_some_and(|b| b.rows.len() != m) {
            return Err("undefined: unequal system rows".into());
        }
        let full = matches!(mode, Mode::Inverse | Mode::Reduce);
        if !full && rhs.is_none() {
            if let Some(result) = pairs::eliminate(self, mode, &mut Budget(EXTENDED_WORK_LIMIT)) {
                return Ok(result);
            }
        }
        let mut work = Budget(EXTENDED_WORK_LIMIT);
        let mut rows = self.rows.clone();
        if let Some(b) = rhs {
            for (r, s) in rows.iter_mut().zip(&b.rows) {
                r.extend(s.iter().map(|(&j, x)| (j + n, x.clone())));
            }
        }
        let mut fill = rows.iter().map(Row::len).sum::<usize>();
        let mut queues = vec![Vec::new(); n];
        for (i, row) in rows.iter().enumerate() {
            if let Some((&j, _)) = row.first_key_value().filter(|(&j, _)| j < n) {
                queues[j].push(i);
            }
        }
        let mut pivots = Vec::new();
        let mut order = Vec::new();
        let mut det = Complex::one();
        // A repeated algebraic pivot in independent blocks uses one
        // reciprocal within this request. Never use formatted or
        // approximate values as field identities.
        let mut cached: Option<(Complex, Complex)> = None;
        for j in 0..n {
            let mut candidates = std::mem::take(&mut queues[j]);
            let Some((index, _)) = candidates
                .iter()
                .enumerate()
                .min_by_key(|(_, &i)| rows[i].len())
            else {
                continue;
            };
            let i = candidates.swap_remove(index);
            let mut pivot = std::mem::take(&mut rows[i]);
            let lead = &pivot[&j];
            if mode == Mode::Determinant {
                det = work.product(&det, lead)?;
            }
            if (full || !candidates.is_empty()) && !(lead.re.is_one() && lead.im.is_zero()) {
                let lead = pivot.insert(j, Complex::one()).unwrap();
                let units = cost(&lead)?;
                let mut inverse = None;
                for (_, x) in pivot.range_mut(j + 1..) {
                    if units > 1 {
                        work.charge(units + cost(x)?)?;
                        if *x == lead {
                            *x = Complex::one();
                            continue;
                        }
                    }
                    if inverse.is_none() {
                        if units >= 8 {
                            work.charge(units)?;
                            if let Some((_, inv)) = cached.as_ref().filter(|(v, _)| v == &lead) {
                                inverse = Some(inv.clone());
                            }
                        }
                        if inverse.is_none() {
                            let inv = reciprocal(&lead, &mut work)?;
                            if units >= 8 {
                                cached = Some((lead.clone(), inv.clone()));
                            }
                            inverse = Some(inv);
                        }
                    }
                    *x = work.product(x, inverse.as_ref().unwrap())?;
                }
            }
            for k in candidates {
                let row = &mut rows[k];
                let size = row.len();
                cancel(row, &pivot, j, &mut work)?;
                account(&mut fill, size, row.len())?;
                if let Some((&c, _)) = row.first_key_value().filter(|(&c, _)| c < n) {
                    queues[c].push(k);
                }
            }
            rows[i] = pivot;
            pivots.push(j);
            order.push(i);
        }
        let rank = pivots.len();
        if mode == Mode::Inverse && rank != n {
            return Err(SINGULAR.into());
        }
        if !full {
            return Ok(scalar_reduction(n, mode, pivots, order, det));
        }
        if rhs.is_some()
            && rows
                .iter()
                .any(|r| r.first_key_value().is_some_and(|(&j, _)| j >= n))
        {
            return Err("undefined: inconsistent linear system".into());
        }
        let mut by_column = vec![None; n];
        for (&j, &i) in pivots.iter().zip(&order).rev() {
            let mut row = std::mem::take(&mut rows[i]);
            // Later rows already have no other pivot entries. No new
            // pivot column can appear when one of them is subtracted.
            let above: Vec<_> = row
                .range(j + 1..n)
                .filter_map(|(&c, _)| by_column[c].map(|k| (c, k)))
                .collect();
            for (c, k) in above {
                let size = row.len();
                cancel(&mut row, &rows[k], c, &mut work)?;
                account(&mut fill, size, row.len())?;
            }
            rows[i] = row;
            by_column[j] = Some(i);
        }
        let mut ordered = Vec::with_capacity(m);
        for i in order {
            ordered.push(std::mem::take(&mut rows[i]));
        }
        ordered.resize_with(m, Row::new);
        Ok(Reduction {
            pivots,
            rows: ordered,
            det,
        })
    }

    pub fn rank(&self) -> Result<usize, String> {
        Ok(self.eliminate(Mode::Rank, None)?.pivots.len())
    }

    pub fn determinant(&self) -> Result<Complex, String> {
        self.square()?;
        Ok(self.eliminate(Mode::Determinant, None)?.det)
    }

    pub fn rref(&self) -> Result<Self, String> {
        let rows = self.eliminate(Mode::Reduce, None)?.rows;
        Ok(Self {
            rows,
            columns: self.columns,
        })
    }

    pub fn inverse(&self) -> Result<Self, String> {
        self.square()?;
        let n = self.columns;
        let mut id = Self::new(n, n);
        for i in 0..n {
            id.rows[i].insert(i, Complex::one());
        }
        let reduction = self.eliminate(Mode::Inverse, Some(&id))?;
        let rows = reduction
            .rows
            .into_iter()
            .map(|r| {
                r.into_iter()
                    .filter_map(|(j, x)| j.checked_sub(n).map(|k| (k, x)))
                    .collect()
            })
            .collect();
        Ok(Self { rows, columns: n })
    }

    pub fn solve(&self, rhs: Option<&Self>) -> Result<Solution, String> {
        let Reduction { pivots, rows, .. } = self.eliminate(Mode::Reduce, rhs)?;
        let n = self.columns;
        let free: Vec<_> = (0..n)
            .filter(|j| pivots.binary_search(j).is_err())
            .collect();
        let mut basis = Self::new(n, free.len());
        let mut particular = rhs.map(|b| Self::new(n, b.columns));
        for (k, &j) in free.iter().enumerate() {
            basis.rows[j].insert(k, Complex::one());
        }
        for (p, row) in pivots.into_iter().zip(rows) {
            for (j, x) in row {
                if j >= n {
                    if let Some(b) = &mut particular {
                        b.rows[p].insert(j - n, x);
                    }
                } else if j != p {
                    let k = free
                        .binary_search(&j)
                        .map_err(|_| "unsupported: nonreduced sparse row")?;
                    basis.rows[p].insert(k, Complex::zero().sub(&x));
                }
            }
        }
        Ok(Solution {
            free,
            basis,
            particular,
        })
    }

    // Real symmetric congruence. A diagonal pivot contributes its own
    // sign. A zero-diagonal pair [[0,b],[b,0]] contributes (+,-) and
    // its inverse has just two entries 1/b, so only neighbours interact.
    pub fn inertia(&self) -> Result<[usize; 3], String> {
        self.square()?;
        for (i, row) in self.rows.iter().enumerate() {
            for (&j, x) in row {
                if !x.im.is_zero() || self.rows[j].get(&i) != Some(x) {
                    return Err("undefined: inertia needs real symmetric form".into());
                }
            }
        }
        let mut rows = self.rows.clone();
        let mut work = Budget(EXTENDED_WORK_LIMIT);
        let mut fill = self.count();
        let (mut pos, mut neg) = (0, 0);
        while let Some(i) = rows.iter().position(|r| !r.is_empty()) {
            let j = *rows[i].first_key_value().unwrap().0;
            let (u, v) = if rows[i].contains_key(&i) {
                (i, i)
            } else if rows[j].contains_key(&j) {
                (j, j)
            } else {
                (i, j)
            };
            let pivot = &rows[u][&v];
            let inv = reciprocal(pivot, &mut work)?;
            if u != v {
                pos += 1;
                neg += 1;
            } else if pivot.re > crate::radical::Real::zero() {
                pos += 1;
            } else {
                neg += 1;
            }
            let mut take = |i| {
                let mut r: Row = std::mem::take(&mut rows[i]);
                fill -= r.len();
                r.remove(&u);
                r.remove(&v);
                for &k in r.keys() {
                    rows[k].remove(&i);
                    fill -= 1;
                }
                r
            };
            let a = take(u);
            let b = if u == v { None } else { Some(take(v)) };
            let mut schur = |left: &Row, right: &Row| -> Result<(), String> {
                for (&k, x) in left {
                    let size = rows[k].len();
                    let ratio = work.product(x, &inv)?;
                    add_multiple(&mut rows[k], right, &ratio, true, &mut work)?;
                    account(&mut fill, size, rows[k].len())?;
                }
                Ok(())
            };
            if let Some(b) = b {
                schur(&a, &b)?;
                schur(&b, &a)?;
            } else {
                schur(&a, &a)?;
            }
        }
        Ok([pos, neg, self.columns - pos - neg])
    }
}
