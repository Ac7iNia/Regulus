//! Full-rank witnesses in dyadic boxes at the selected embedding.
use super::{cost, Budget, Complex, Matrix};
use num_traits::ToPrimitive;

// A complex centre with an upper bound on the L1 error. Each row has
// its own implicit common positive scale. Rescaling to 58 bits between
// steps keeps even the difference of two products well inside i128.
#[derive(Clone, Copy)]
struct Ball {
    x: i128,
    y: i128,
    error: i128,
}

impl Ball {
    fn size(self) -> i128 {
        self.x.abs() + self.y.abs()
    }

    fn product_error(self, b: Self) -> i128 {
        self.error * (b.size() + b.error) + self.size() * b.error
    }

    fn eliminate(p: Self, a: Self, q: Self, b: Self) -> Self {
        Self {
            x: p.x * a.x - p.y * a.y - q.x * b.x + q.y * b.y,
            y: p.x * a.y + p.y * a.x - q.x * b.y - q.y * b.x,
            error: p.product_error(a) + q.product_error(b),
        }
    }
}

fn enclose(row: &[Complex], columns: &[usize], work: &mut Budget) -> Option<Vec<Ball>> {
    let mut bits = 0;
    let mut ranges = Vec::with_capacity(columns.len());
    for &j in columns {
        let c = &row[j];
        work.charge(cost(c).ok()?).ok()?;
        let (x, u) = c.re.matrix_interval()?;
        let (y, v) = c.im.matrix_interval()?;
        bits = bits.max(x.bits()).max(y.bits()).max(u.bits()).max(v.bits());
        ranges.push((x, u, y, v));
    }
    let shift = bits.saturating_sub(55) as usize;
    ranges
        .into_iter()
        .map(|(x, u, y, v)| {
            let x = (x >> shift).to_i128()?;
            let y = (y >> shift).to_i128()?;
            // Arithmetic shifts round down. Negating before and after the
            // shift rounds the upper endpoint up, including for negative inputs.
            let error = -((-u >> shift).to_i128()?) - x - ((-v >> shift).to_i128()?) - y;
            Some(Ball { x, y, error })
        })
        .collect()
}

// Select distinct columns from distinct rows. Their square submatrix is
// strictly diagonally dominant after permutation: in each chosen row the
// lower bound on one modulus exceeds the sum of all other upper bounds.
// A maximal component of a nonzero null vector would contradict that row.
fn dominant(rows: &[Vec<Ball>], n: usize) -> Option<Vec<usize>> {
    let mut used = vec![false; n];
    let mut pivots = Vec::new();
    for row in rows {
        let upper = |p: &Ball| p.size() + p.error;
        let total: i128 = row.iter().map(upper).sum();
        for (j, p) in row.iter().enumerate() {
            if !used[j] && p.x.abs().max(p.y.abs()) - p.error > total - upper(p) {
                used[j] = true;
                pivots.push(j);
                break;
            }
        }
    }
    if pivots.len() != rows.len().min(n) {
        return None;
    }
    pivots.sort_unstable();
    Some(pivots)
}

// Prove a maximal minor nonzero. A failed pivot proves nothing about rank.
// Multiplying the target row by a certified nonzero pivot before subtracting
// eliminates exactly, without dividing interval endpoints or choosing a root.
pub(super) fn full_rank(
    input: &Matrix,
    columns: &[usize],
    work: &mut Budget,
) -> Option<Vec<usize>> {
    let (m, n) = (input.rows.len(), columns.len());
    let mut rows = input
        .rows
        .iter()
        .map(|r| enclose(r, columns, work))
        .collect::<Option<Vec<_>>>()?;
    if let Some(pivots) = dominant(&rows, n) {
        return Some(pivots);
    }
    let mut pivots = Vec::new();
    for j in 0..n {
        let k = pivots.len();
        if k == m {
            break;
        }
        let lower = |p: Ball| p.size() - p.error;
        let i = (k..m).max_by_key(|&i| lower(rows[i][j]))?;
        if lower(rows[i][j]) <= 0 {
            if n - j <= m.min(n) - k {
                return None;
            }
            continue;
        }
        rows.swap(k, i);
        pivots.push(j);
        let (pivot, tail) = rows[k..].split_first_mut()?;
        for row in tail {
            let q = row[j];
            if q.size() == 0 && q.error == 0 {
                continue;
            }
            work.charge(4 * (n - j) as u64).ok()?;
            let mut peak = 0;
            for t in j + 1..n {
                row[t] = Ball::eliminate(pivot[j], row[t], q, pivot[t]);
                peak = peak.max(row[t].size() + row[t].error);
            }
            let shift = (128 - peak.leading_zeros()).saturating_sub(57);
            if shift > 0 {
                for c in &mut row[j + 1..] {
                    c.x >>= shift;
                    c.y >>= shift;
                    // One unit of rounding error for each centre component.
                    c.error = -(-c.error >> shift) + 2;
                }
            }
        }
    }
    if pivots.len() != m.min(n) {
        return None;
    }
    Some(pivots)
}
