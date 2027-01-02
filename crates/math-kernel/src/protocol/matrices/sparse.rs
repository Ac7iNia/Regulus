//! Explicit, 1-based coordinate representation. Zero-width is reserved for
//! an empty kernel basis. No implicit duplicate summation or truncation.
use super::*;
use crate::matrix::{sparse::Sparse, SPARSE_ENTRIES, SPARSE_LIMIT};
use std::collections::BTreeSet;
#[cfg(any(target_arch = "wasm32", test))]
pub(crate) mod packed;

fn read(value: &Value) -> Result<(Sparse, i64), String> {
    let Some(data) = value.get("sparse") else {
        let (a, d) = read_dense(value, DENSE_LIMIT)?;
        return Ok((Sparse::from_dense(a), d));
    };
    let dimension = value["dimension"]
        .as_i64()
        .filter(|d| (-128..=128).contains(d))
        .ok_or(DIMENSION)?;
    if value
        .get("entries")
        .is_some_and(|v| !v.as_array().is_some_and(Vec::is_empty))
    {
        return Err(INVALID.into());
    }
    let index = |v: &Value, limit: usize| {
        v.as_u64()
            .filter(|&x| x > 0 && x <= limit as u64)
            .map(|x| x as usize)
            .ok_or(INVALID)
    };
    let rows = index(&data["rows"], SPARSE_LIMIT)?;
    let columns = if value["emptyColumns"] == true && data["columns"] == 0 {
        0
    } else if value["emptyColumns"] == true {
        return Err(INVALID.into());
    } else {
        index(&data["columns"], SPARSE_LIMIT)?
    };
    let triples = data["entries"]
        .as_array()
        .filter(|v| v.len() <= SPARSE_ENTRIES && v.len() <= rows * columns)
        .ok_or(INVALID)?;
    let mut out = Sparse::new(rows, columns);
    let mut seen = BTreeSet::new();
    for triple in triples {
        let [r, c, x] = triple.as_array().ok_or(INVALID)?.as_slice() else {
            return Err(INVALID.into());
        };
        let (i, j) = (index(r, rows)? - 1, index(c, columns)? - 1);
        if !seen.insert((i, j)) {
            return Err(INVALID.into());
        }
        check_sources(x)?;
        let z = parse_complex(x)?;
        cost(&z)?;
        if !z.is_zero() {
            out.rows[i].insert(j, z);
        }
    }
    Ok((out, dimension))
}

fn result(a: &Sparse, dimension: i64, bytes: usize) -> Result<Value, String> {
    if !(-128..=128).contains(&dimension) {
        return Err(DIMENSION.into());
    }
    if a.rows.len().max(a.columns) <= DENSE_LIMIT {
        return super::result_bounded(&a.dense()?, dimension, bytes);
    }
    if a.count() > SPARSE_ENTRIES {
        return Err("unsupported: sparse matrix fill budget exceeded".into());
    }
    let mut remaining = bytes - 256;
    let mut entries = Vec::with_capacity(a.count());
    for (i, row) in a.rows.iter().enumerate() {
        for (&j, z) in row {
            cost(z)?;
            let (re, im) = (z.re.to_string(), z.im.to_string());
            crate::check_scalar_size(re.len().max(im.len()))?;
            remaining = remaining
                .checked_sub(re.len() + im.len() + 22)
                .ok_or("unsupported: matrix result exceeds encoding budget")?;
            entries.push(json!([i + 1, j + 1, [re, im]]));
        }
    }
    let mut out = json!({"kind":"matrix","points":[],"matrix":{"dimension":dimension,"entries":[],
        "sparse":{"rows":a.rows.len(),"columns":a.columns}}});
    out["matrix"]["sparse"]["entries"] = Value::Array(entries);
    if a.columns == 0 {
        out["matrix"]["emptyColumns"] = json!(true);
    }
    Ok(out)
}

pub(super) fn construct(
    tool: &str,
    data: &[Value],
    scalars: &[Complex],
    request: &Value,
) -> Result<Value, String> {
    let matrices = data.iter().map(read).collect::<Result<Vec<_>, _>>()?;
    compute(
        tool,
        &matrices,
        scalars,
        &request["vectors"][0],
        byte_limit(request),
    )
}

pub(super) fn blocked(
    tool: &str,
    matrices: Vec<(Matrix, i64)>,
    scalars: &[Complex],
    request: &Value,
) -> Result<Value, String> {
    let matrices = matrices
        .into_iter()
        .map(|(a, d)| (Sparse::from_dense(a), d))
        .collect::<Vec<_>>();
    compute(
        tool,
        &matrices,
        scalars,
        &request["vectors"][0],
        byte_limit(request),
    )
}

fn compute(
    tool: &str,
    matrices: &[(Sparse, i64)],
    scalars: &[Complex],
    vector_input: &Value,
    bytes: usize,
) -> Result<Value, String> {
    let vector = if tool == "MatrixVector" {
        Some(vectors::read(vector_input)?)
    } else {
        None
    };
    crate::radical::Real::common_field(
        matrices
            .iter()
            .flat_map(|(a, _)| a.rows.iter().flat_map(|r| r.values()))
            .chain(scalars)
            .chain(vector.iter().flat_map(|(v, _)| v))
            .flat_map(|z| [&z.re, &z.im]),
    )?;
    let (a, d) = &matrices[0];
    let result = |m: &Sparse, u| result(m, u, bytes);
    match tool {
        "Matrix" => result(a, *d),
        "MatrixConjugate" => {
            let mut out = a.clone();
            for z in out.rows.iter_mut().flat_map(|r| r.values_mut()) {
                *z = z.conjugate();
            }
            result(&out, *d)
        }
        "MatrixScale" => result(&a.scale(&scalars[0])?, *d),
        "MatrixEntry" => {
            let index = |x: &Complex, n: usize| {
                x.re.to_string()
                    .parse::<usize>()
                    .ok()
                    .filter(|i| x.im.is_zero() && (1..=n).contains(i))
                    .map(|i| i - 1)
                    .ok_or("undefined: invalid matrix index")
            };
            let i = index(&scalars[0], a.rows.len())?;
            let j = index(&scalars[1], a.columns)?;
            Ok(measure(
                a.rows[i].get(&j).cloned().unwrap_or_else(Complex::zero),
                *d,
            ))
        }
        "MatrixTranspose" if a.columns == 0 => Err("unsupported: empty row matrix".into()),
        "MatrixTranspose" => result(&a.transpose(), *d),
        "MatrixDual" => result(&a.inverse()?.transpose(), -d),
        "MatrixRref" => result(&a.rref()?, 0),
        "MatrixRank" | "MatrixNullity" => {
            let rank = a.rank()?;
            let scalar = if tool == "MatrixRank" {
                rank
            } else {
                a.columns - rank
            };
            Ok(measure(Complex::parse(&scalar.to_string(), "0")?, 0))
        }
        "MatrixDet" => {
            let dimension = d * a.rows.len() as i64;
            if a.rows.len() == a.columns && !(-1024..=1024).contains(&dimension) {
                return Err("unsupported: invalid measure unit".into());
            }
            Ok(measure(a.determinant()?, dimension))
        }
        "MatrixInverse" => result(&a.inverse()?, -d),
        "MatrixInertia" => {
            let row = a
                .inertia()?
                .map(|n| Complex::parse(&n.to_string(), "0"))
                .into_iter()
                .collect::<Result<Vec<_>, _>>()?;
            super::result(&Matrix::new(vec![row])?, 0)
        }
        "MatrixKernel" | "MatrixSolve" => {
            if a.columns == 0 {
                return Err("unsupported: empty row matrix".into());
            }
            let rhs = matrices.get(1);
            let solved = a.solve(rhs.map(|b| &b.0))?;
            let out = if let (Some(x), Some((_, e))) = (&solved.particular, rhs) {
                let mut out = result(x, e - d)?;
                if !solved.free.is_empty() {
                    out["matrix"]["basis"] = result(&solved.basis, 0)?["matrix"].take();
                }
                out
            } else {
                result(&solved.basis, 0)?
            };
            finish_linear(out, &solved.free, rhs.is_some(), bytes)
        }
        "MatrixAdd" | "MatrixSubtract" | "MatrixMultiply" => {
            let (b, e) = &matrices[1];
            if tool == "MatrixMultiply" {
                return result(&a.product(b)?, d + e);
            }
            if d != e {
                return Err("undefined: mismatched matrix units".into());
            }
            result(&a.sum(b, tool == "MatrixSubtract")?, *d)
        }
        "MatrixOuter" => {
            let (b, e) = &matrices[1];
            let column = |m: &Sparse| match (m.rows.len(), m.columns) {
                (_, 1) => Ok(m.clone()),
                (1, n) if n > 0 => Ok(m.transpose()),
                _ => Err("undefined: outer requires vectors"),
            };
            result(&column(a)?.product(&column(b)?.transpose())?, d + e)
        }
        "MatrixVector" => {
            if (a.rows.len(), a.columns) != (3, 3) {
                return Err("undefined: vector requires 3x3 matrix".into());
            }
            let (v, m) = vector.ok_or(INVALID)?;
            if !(1..=64).contains(&(d + m)) {
                return Err("unsupported: vector unit exponent".into());
            }
            let column = Matrix::new(v.into_iter().map(|z| vec![z]).collect())?;
            let product = a.dense()?.product(&column)?;
            vectors::arrow(
                std::array::from_fn(|_| Complex::zero()),
                std::array::from_fn(|i| product.rows[i][0].clone()),
                d + m,
            )
        }
        _ => Err(INVALID.into()),
    }
}
