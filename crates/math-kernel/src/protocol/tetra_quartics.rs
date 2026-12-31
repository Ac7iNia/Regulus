//! Exact interpolation in the ordered barycentric frame. Each column
//! consists of a monomial, or a pair exchanged by weighted reciprocation.
use super::*;
use num_bigint::BigInt;
use num_integer::Integer;
use num_rational::BigRational;
use num_traits::{One, Zero};

type Powers = [u8; 4];
type Column = Vec<(Powers, Complex)>;
const DEPENDENT: &str = "non-unique: dependent quartic conditions";
const LIMIT: &str = "unsupported: quartic interpolation exceeds exact field budget";

fn columns(kind: &str, p: Option<&Vector4>) -> Vec<Column> {
    let mut basis = Vec::new();
    for a in 0..=4 {
        for b in 0..=4 - a {
            for c in 0..=4 - a - b {
                let e = [a, b, c, 4 - a - b - c];
                let support = e.iter().filter(|&&v| v != 0).count();
                let Some(p) = p else {
                    let keep = match kind {
                        "SixEdgeQuartic" => support >= 3,
                        "DoubleVertexQuartic" => e.iter().all(|&v| v <= 2),
                        "VertexQuartic" => support >= 2,
                        _ => false,
                    };
                    if keep {
                        basis.push(vec![(e, Complex::one())]);
                    }
                    continue;
                };
                if e.iter().any(|&v| v > 2) {
                    continue;
                }
                if support == 4 {
                    if matches!(kind, "GeneralInvariantQuartic" | "OppositeProductQuartic") {
                        basis.push(vec![(e, Complex::one())]);
                    }
                    continue;
                }
                if support == 3 && !matches!(kind, "GeneralSkewQuartic" | "GeneralInvariantQuartic")
                {
                    continue;
                }
                let other = e.map(|v| 2 - v);
                if e > other {
                    continue;
                }
                // For Y_i = p_i D / X_i, clearing D^2 pairs e with 2-e.
                // Products of the missing weights also work on the boundary.
                let weight = |v| {
                    (0..4)
                        .filter(|&i| e[i] == v)
                        .fold(Complex::one(), |w, i| w.mul(&p[i]))
                };
                let right = weight(2);
                let minus = matches!(kind, "GeneralSkewQuartic" | "OppositeDifferenceQuartic");
                basis.push(vec![
                    (e, weight(0)),
                    (
                        other,
                        if minus {
                            Complex::zero().sub(&right)
                        } else {
                            right
                        },
                    ),
                ]);
            }
        }
    }
    basis
}

fn integer_row(row: &[Complex]) -> Option<Vec<BigInt>> {
    let values = row
        .iter()
        .map(|z| {
            if z.im.is_zero() {
                z.re.rational()
            } else {
                None
            }
        })
        .collect::<Option<Vec<_>>>()?;
    crate::algebraic::clear_denominators(&values).map(|(v, _)| v)
}

fn quotient(a: BigInt, b: &BigInt) -> Result<BigInt, String> {
    let (q, r) = a.div_rem(b);
    if !r.is_zero() || q.bits() > 32768 {
        return Err(LIMIT.into());
    }
    Ok(q)
}

// Bareiss elimination for the common rational case. Permit a free column
// anywhere, including before the last pivot. A second free column means
// the point conditions do not determine a projective solution.
fn rational_kernel(mut a: Vec<Vec<BigInt>>) -> Result<Vec<Complex>, String> {
    let n = a.len();
    let mut pivots = Vec::new();
    let mut free = None;
    let mut previous = BigInt::one();
    for j in 0..=n {
        let i = pivots.len();
        let Some(k) = (i..n).find(|&k| !a[k][j].is_zero()) else {
            if free.replace(j).is_some() {
                return Err(DEPENDENT.into());
            }
            continue;
        };
        a.swap(i, k);
        let (top, rest) = a[i..].split_first_mut().unwrap();
        for row in rest {
            for l in j + 1..=n {
                row[l] = quotient(&top[j] * &row[l] - &row[j] * &top[l], &previous)?;
            }
        }
        previous = top[j].clone();
        pivots.push(j);
    }
    // Scale by the final minor, so Cramer's rule guarantees exact divisions.
    let mut x = vec![BigInt::zero(); n + 1];
    x[free.ok_or(DEPENDENT)?] = previous;
    for (i, &j) in pivots.iter().enumerate().rev() {
        let sum: BigInt = (j + 1..=n).map(|l| &a[i][l] * &x[l]).sum();
        x[j] = quotient(-sum, &a[i][j])?;
    }
    Ok(x.into_iter()
        .map(|v| Complex {
            re: BigRational::from_integer(v).into(),
            ..Complex::zero()
        })
        .collect())
}

fn kernel(rows: Vec<Vec<Complex>>) -> Result<Vec<Complex>, String> {
    if let Some(a) = rows.iter().map(|r| integer_row(r)).collect::<Option<_>>() {
        return rational_kernel(a);
    }
    // The shape is fixed by the selected basis (at most 30 x 31).
    // No change to the public matrix constructor or its input limits.
    let result = crate::matrix::Matrix { rows }.solve(None)?;
    if result.free.len() != 1 {
        return Err(DEPENDENT.into());
    }
    result
        .basis
        .rows
        .into_iter()
        .map(|r| r[0].clone().checked())
        .collect()
}

pub(super) fn construct(kind: &str, points: &[Point]) -> Result<Value, String> {
    let count = match kind {
        "GeneralSkewQuartic" => 8,
        "GeneralInvariantQuartic" => 9,
        "OppositeDifferenceQuartic" | "OppositeSumQuartic" => 2,
        "OppositeProductQuartic" => 3,
        "SixEdgeQuartic" => 12,
        "DoubleVertexQuartic" => 18,
        "VertexQuartic" => 30,
        _ => return Err("unsupported: unknown quartic family".into()),
    };
    let start = if count < 12 { 5 } else { 4 };
    if points.len() != start + count {
        return Err("undefined: incorrect quartic point count".into());
    }
    crate::radical::Real::common_field(
        points
            .iter()
            .flat_map(|p| p.coordinates())
            .flat_map(|z| [&z.re, &z.im]),
    )?;
    let frame = Frame::new(&points[..4])?;
    let pole = if start == 5 {
        Some(isoconjugation::pole(&frame, points.get(4))?)
    } else {
        None
    };
    let basis = columns(kind, pole.as_ref());
    if basis.len() != count + 1 {
        return Err("unsupported: invalid quartic basis".into());
    }
    let mut rows = Vec::with_capacity(count);
    for point in &points[start..] {
        let x = frame.point_coordinates(point);
        let powers = x.map(|z| {
            let q = z.mul(&z);
            [Complex::one(), z.clone(), q.clone(), q.mul(&z)]
        });
        let row = basis
            .iter()
            .map(|column| {
                column
                    .iter()
                    .fold(Complex::zero(), |sum, (e, w)| {
                        sum.add(&(0..4).fold(w.clone(), |m, i| m.mul(&powers[i][e[i] as usize])))
                    })
                    .checked()
            })
            .collect::<Result<Vec<_>, _>>()?;
        rows.push(row);
    }
    let coefficients = kernel(rows)?;
    let mut terms = Vec::new();
    let mut scale = None;
    for (c, column) in coefficients.iter().zip(basis) {
        if c.is_zero() {
            continue;
        }
        for (powers, w) in column {
            let z = c.mul(&w).checked()?;
            if scale.is_none() {
                scale = Some(Complex::one().div(&z)?);
            }
            let normalized = z.mul(scale.as_ref().unwrap()).checked()?;
            terms.push(json!({"powers":powers,"coefficient":raw_complex(&normalized)}));
        }
    }
    if terms.is_empty() {
        return Err(DEPENDENT.into());
    }
    Ok(json!({"terms":terms}))
}
