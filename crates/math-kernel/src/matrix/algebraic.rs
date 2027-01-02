//! Optional certificates for dense matrices over selected algebraic roots.
//! Inconclusive proofs leave the original field operations and budgets intact.
use super::{cost, integer, Budget, Complex, Matrix, Mode, Reduction};
use crate::radical::Real;
mod witness;
use witness::full_rank;

// Extract a nonzero real factor only when every real and imaginary part
// is an exact rational multiple of it. The remaining system is over Q(i).
fn factor<'a>(
    line: impl Iterator<Item = &'a Complex> + Clone,
    work: &mut Budget,
) -> Option<(Complex, Vec<Complex>)> {
    let Some(scale) = line
        .clone()
        .flat_map(|z| [&z.re, &z.im])
        .find(|x| x.rational().is_none())
    else {
        return Some((Complex::one(), line.cloned().collect()));
    };
    let mut values = Vec::with_capacity(line.size_hint().0);
    for z in line {
        work.charge(cost(z).ok()?).ok()?;
        let unit = Complex {
            re: z.re.rational_ratio(scale)?.into(),
            im: z.im.rational_ratio(scale)?.into(),
        };
        cost(&unit).ok()?;
        values.push(unit);
    }
    Some((
        Complex {
            re: scale.clone(),
            im: Real::zero(),
        },
        values,
    ))
}

fn inverse(x: &Complex, work: &mut Budget) -> Option<Complex> {
    let units = cost(x).ok()?;
    work.charge(units * units).ok()?;
    let r = Complex::one().div(x).ok()?;
    cost(&r).ok()?;
    Some(r)
}

// Row scaling cancels in RREF and in a jointly scaled RHS. For A=D*C
// with the identity RHS we instead solve for C^-1 and return C^-1*D^-1.
// In the column case [A|B]=[C|S]*D, reduced row i must be multiplied by
// D[j]/D[pivot_i] at column j. Pivot columns are already unit vectors.
fn scaled(
    input: &Matrix,
    mode: Mode,
    rhs: Option<&Matrix>,
    columns: bool,
    work: &mut Budget,
) -> Option<Result<Reduction, String>> {
    let (m, n) = input.shape();
    let defer = mode == Mode::Inverse && !columns;
    let joint = rhs.filter(|_| !defer);
    let mut factors = Vec::new();
    let mut matrix = Matrix {
        rows: vec![Vec::new(); m],
    };
    if columns {
        for block in std::iter::once(input).chain(joint) {
            for j in 0..block.shape().1 {
                let (d, values) = factor(block.rows.iter().map(|row| &row[j]), work)?;
                factors.push(d);
                for (row, z) in matrix.rows.iter_mut().zip(values) {
                    row.push(z);
                }
            }
        }
    } else {
        for (i, row) in input.rows.iter().enumerate() {
            let line = row
                .iter()
                .chain(joint.into_iter().flat_map(|b| b.rows[i].iter()));
            let (d, values) = factor(line, work)?;
            factors.push(d);
            matrix.rows[i] = values;
        }
    }
    let right = joint.map(|_| Matrix {
        rows: matrix.rows.iter_mut().map(|row| row.split_off(n)).collect(),
    });
    // All entries are now rational complex scalars. This also enables
    // the ordinary integral shortcuts before general integer elimination.
    let mut result = match matrix.eliminate(mode, right.as_ref().or(rhs)) {
        Ok(r) => r,
        Err(e) if e.starts_with("undefined:") => return Some(Err(e)),
        Err(_) => return None,
    };
    if mode == Mode::Determinant && !result.det.is_zero() {
        for factor in &factors {
            result.det = work.product(&result.det, factor).ok()?;
        }
    }
    if defer {
        for (j, d) in factors.iter().enumerate() {
            let reciprocal = inverse(d, work)?;
            for row in &mut result.rows {
                let z = &mut row[n + j];
                if !z.is_zero() {
                    *z = work.product(z, &reciprocal).ok()?;
                }
            }
        }
    } else if columns {
        for (&p, row) in result.pivots.iter().zip(&mut result.rows) {
            let mut reciprocal = None;
            for (j, z) in row.iter_mut().enumerate().skip(p + 1) {
                if z.is_zero() {
                    continue;
                }
                if reciprocal.is_none() {
                    reciprocal = Some(inverse(&factors[p], work)?);
                }
                let numerator = work.product(z, &factors[j]).ok()?;
                *z = work.product(&numerator, reciprocal.as_ref()?).ok()?;
            }
        }
    }
    Some(Ok(result))
}

fn constants(a: &Matrix, work: &mut Budget) -> Option<Matrix> {
    let mut rows = Vec::with_capacity(a.rows.len());
    for row in &a.rows {
        let mut values = Vec::with_capacity(row.len());
        for z in row {
            work.charge(cost(z).ok()?).ok()?;
            values.push(Complex {
                re: z.re.matrix_constant()?.into(),
                im: z.im.matrix_constant()?.into(),
            });
        }
        rows.push(values);
    }
    Some(Matrix { rows })
}

// Use the rational coordinates to propose dependencies, never to accept
// them. A certified independent column set P and exact A_P*R=[A|B] prove
// both rank bounds, consistency, and the normalized solution in one pass.
fn relations(
    input: &Matrix,
    mode: Mode,
    rhs: Option<&Matrix>,
    work: &mut Budget,
) -> Option<Result<Reduction, String>> {
    let n = input.shape().1;
    let rhs = rhs.filter(|_| mode != Mode::Inverse);
    let b = match rhs {
        Some(b) => Some(constants(b, work)?),
        None => None,
    };
    let candidate = integer::eliminate(&constants(input, work)?, Mode::Reduce, b.as_ref()).ok()?;
    let rank = candidate.pivots.len();
    if rank == 0 || rank == n && rhs.is_none() {
        return None;
    }
    full_rank(input, &candidate.pivots, work)?;
    let mut targets: Vec<_> = (0..n).filter(|j| !candidate.pivots.contains(j)).collect();
    if let Some(b) = rhs {
        targets.extend(n..n + b.shape().1);
    }
    for (i, row) in input.rows.iter().enumerate() {
        for &j in &targets {
            let expected = if j < n { &row[j] } else { &rhs?.rows[i][j - n] };
            let mut sum = Complex::zero();
            for (&p, coefficients) in candidate.pivots.iter().zip(&candidate.rows) {
                if !coefficients[j].is_zero() {
                    sum = sum.add(&work.product(&row[p], &coefficients[j]).ok()?);
                    cost(&sum).ok()?;
                }
            }
            if !sum.sub(expected).is_zero() {
                return None;
            }
        }
    }
    if mode == Mode::Inverse {
        return Some(Err("undefined: singular matrix".into()));
    }
    // A determinant reaches this point only when rank < n.
    Some(Ok(Reduction {
        det: Complex::zero(),
        ..candidate
    }))
}

// Laplace expansion by the last row. Keep each prefix minor only once
// and cap the lattice before allocating it. No inversions in a joined field.
fn determinant(input: &Matrix, work: &mut Budget) -> Option<Reduction> {
    let n = input.shape().0;
    if n > 8 {
        return None;
    }
    let mut minors = Vec::with_capacity(1 << n);
    minors.push(Complex::one());
    for mask in 1usize..1 << n {
        let row = &input.rows[mask.count_ones() as usize - 1];
        let mut value = Complex::zero();
        let mut columns = mask;
        let mut positive = true;
        while columns != 0 {
            let j = (usize::BITS - columns.leading_zeros() - 1) as usize;
            let bit = 1 << j;
            let x = &minors[mask ^ bit];
            if !row[j].is_zero() && !x.is_zero() {
                let term = work.product(x, &row[j]).ok()?;
                value = if positive {
                    value.add(&term)
                } else {
                    value.sub(&term)
                };
                cost(&value).ok()?;
            }
            columns ^= bit;
            positive = !positive;
        }
        minors.push(value);
    }
    Some(Reduction {
        pivots: Vec::new(),
        det: minors.pop()?,
        rows: Vec::new(),
    })
}

pub(super) fn eliminate(
    input: &Matrix,
    mode: Mode,
    rhs: Option<&Matrix>,
) -> Option<Result<Reduction, String>> {
    let (m, n) = input.shape();
    let mut work = Budget::dense(input, rhs);
    if let Some(result) = scaled(input, mode, rhs, false, &mut work)
        .or_else(|| scaled(input, mode, rhs, true, &mut work))
    {
        return Some(result);
    }
    if mode == Mode::Rank || mode == Mode::Reduce && rhs.is_none() && m >= n {
        let columns: Vec<_> = (0..n).collect();
        if let Some(pivots) = full_rank(input, &columns, &mut work) {
            let mut rows = Vec::new();
            if mode == Mode::Reduce {
                rows = vec![vec![Complex::zero(); n]; m];
                for (i, row) in rows.iter_mut().take(n).enumerate() {
                    row[i] = Complex::one();
                }
            }
            return Some(Ok(Reduction {
                pivots,
                det: Complex::zero(),
                rows,
            }));
        }
    }
    if matches!(mode, Mode::Inverse | Mode::Determinant) {
        if let Some(result) = integer::selected::eliminate(input, mode, rhs, &mut work) {
            return Some(result);
        }
    }
    if let Some(result) = relations(input, mode, rhs, &mut work) {
        return Some(result);
    }
    if matches!(mode, Mode::Reduce | Mode::Rank) {
        return integer::selected::eliminate(input, mode, rhs, &mut work);
    }
    if mode == Mode::Determinant {
        return determinant(input, &mut work).map(Ok);
    }
    None
}
