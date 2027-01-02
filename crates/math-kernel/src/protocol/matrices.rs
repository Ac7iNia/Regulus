use super::*;
use crate::matrix::{cost, Matrix, COEFFICIENT_BITS, DENSE_LIMIT, LIMIT};
#[cfg(any(target_arch = "wasm32", test))]
pub(super) mod indexed;
pub(super) mod sparse;

const INVALID: &str = "unsupported: invalid matrix arguments";
const DIMENSION: &str = "unsupported: matrix unit exponent";
const DIGITS: usize = (COEFFICIENT_BITS as usize * 30103) / 100000 + 1;

pub(super) fn byte_limit(v: &Value) -> usize {
    if v["op"] == "construct"
        && v["matrixMode"] == "extended"
        && v["matrixBytes"] == crate::matrix::EXTENDED_BYTES
        && v["matrices"]
            .as_array()
            .is_some_and(|a| (1..=2).contains(&a.len()))
        && matches!(
            v["tool"].as_str(),
            Some(
                "Matrix"
                    | "MatrixEntry"
                    | "MatrixScale"
                    | "MatrixTranspose"
                    | "MatrixAdd"
                    | "MatrixSubtract"
                    | "MatrixMultiply"
                    | "MatrixConjugate"
                    | "MatrixDual"
                    | "MatrixOuter"
                    | "MatrixRank"
                    | "MatrixNullity"
                    | "MatrixRref"
                    | "MatrixDet"
                    | "MatrixInverse"
                    | "MatrixKernel"
                    | "MatrixSolve"
                    | "MatrixInertia"
            )
        )
    {
        crate::matrix::EXTENDED_BYTES
    } else {
        crate::MAX_REQUEST
    }
}

// Reject an oversized literal or a tower of powers before BigInt parsing
// and exponentiation. The exact parser remains responsible for syntax.
// Charge powers locally: x^2+y^2 is additive, (x^2)^2 compounds.
pub(super) fn check_sources(value: &Value) -> Result<(), String> {
    if let Some(values) = value.as_array() {
        return values.iter().try_for_each(check_sources);
    }
    let Some(s) = value.as_str() else {
        return Ok(());
    };
    crate::check_scalar_size(s.len())?;
    const TOO_LARGE: &str = "unsupported: matrix scalar source exceeds bit budget";
    let mut digits = 0;
    let mut groups = Vec::new();
    let (mut total, mut atom) = (0usize, 0usize);
    for ch in s.bytes() {
        if ch.is_ascii_digit() {
            digits += 1;
            if digits > DIGITS {
                return Err(TOO_LARGE.into());
            }
            atom = digits;
            total += 1;
            continue;
        }
        digits = 0;
        match ch {
            b'(' => {
                if groups.len() >= 32 {
                    return Err(TOO_LARGE.into());
                }
                groups.push(total);
                total = 0;
            }
            b')' => {
                atom = total;
                total += groups.pop().ok_or(INVALID)?;
            }
            b'^' => {
                // The scalar grammar admits powers up to 12. Include
                // an exponent supplied by a parenthesized expression.
                if atom > COEFFICIENT_BITS as usize / 12 {
                    return Err(TOO_LARGE.into());
                }
                total += 11 * atom;
            }
            _ => {}
        }
    }
    Ok(())
}

fn read(value: &Value) -> Result<(Matrix, i64), String> {
    read_dense(value, LIMIT)
}

fn read_dense(value: &Value, limit: usize) -> Result<(Matrix, i64), String> {
    read_block(value, limit, false)
}

// Recent scalar parsing has only a few slots. A wide, dense integer
// matrix can evict the entire cache many times within one call. Retain
// only bounded decimal atoms of the coefficient block, never the RHS,
// units or results. A position is a lookup hint: the entire signed input
// must match, and all coefficient and matrix guards still run on a hit.
fn wide_integer(text: &str, index: usize) -> Option<crate::radical::Real> {
    use num_bigint::BigInt;
    use num_rational::BigRational;
    use std::cell::RefCell;
    // Each slot holds <= 2468 ASCII bytes and <= 8192 magnitude bits.
    const SLOTS: usize = 512;
    thread_local! {
        static RECENT: RefCell<Vec<Option<(String,BigInt)>>> = RefCell::new(vec![None;SLOTS]);
    }
    if text.len() < 128 || text.len() > DIGITS + 1 || index >= SLOTS {
        return None;
    }
    RECENT.with(|recent| {
        let mut entries = recent.borrow_mut();
        let slot = &mut entries[index];
        if let Some((key, x)) = slot {
            if key == text {
                return Some(BigRational::from_integer(x.clone()).into());
            }
        }
        let digits = text.strip_prefix('-').unwrap_or(text);
        if digits.len() > DIGITS || !digits.bytes().all(|c| c.is_ascii_digit()) {
            return None;
        }
        let x = text.parse::<BigInt>().ok()?;
        if x.bits() > COEFFICIENT_BITS {
            return None;
        }
        *slot = Some((text.to_owned(), x.clone()));
        Some(BigRational::from_integer(x).into())
    })
}

fn integer_entry(v: &Value, index: usize) -> Option<Complex> {
    let (x, y) = if let Some(s) = v.as_str() {
        (s, "0")
    } else {
        let pair = v.as_array().filter(|p| p.len() == 2)?;
        (pair[0].as_str()?, pair[1].as_str()?)
    };
    let re = wide_integer(x, 2 * index)?;
    let im = if y == "0" {
        crate::radical::Real::zero()
    } else {
        wide_integer(y, 2 * index + 1)?
    };
    Some(Complex { re, im })
}

fn read_block(value: &Value, limit: usize, coefficients: bool) -> Result<(Matrix, i64), String> {
    if value.get("sparse").is_some() {
        return Err(INVALID.into());
    }
    let dimension = value["dimension"]
        .as_i64()
        .filter(|d| (-128..=128).contains(d))
        .ok_or(DIMENSION)?;
    let rows = value["entries"]
        .as_array()
        .filter(|rows| rows.len() <= limit)
        .ok_or(INVALID)?;
    // A full column rank matrix has an empty basis, never a zero generator.
    if value["emptyColumns"] == true
        && !rows.is_empty()
        && rows.iter().all(|r| r.as_array().is_some_and(Vec::is_empty))
    {
        return Ok((
            Matrix {
                rows: vec![vec![]; rows.len()],
            },
            dimension,
        ));
    }
    let width = rows
        .first()
        .and_then(Value::as_array)
        .map(Vec::len)
        .ok_or(INVALID)?;
    if value["emptyColumns"] == true
        || !(1..=limit).contains(&width)
        || rows
            .iter()
            .any(|r| !r.as_array().is_some_and(|r| r.len() == width))
    {
        return Err(INVALID.into());
    }
    let mut index = 0;
    let data = rows
        .iter()
        .map(|row| {
            row.as_array()
                .filter(|r| r.len() <= limit)
                .ok_or(INVALID)?
                .iter()
                .map(|v| {
                    let cached = if coefficients {
                        integer_entry(v, index)
                    } else {
                        None
                    };
                    index += 1;
                    let z = if let Some(z) = cached {
                        z
                    } else {
                        check_sources(v)?;
                        parse_complex(v)?
                    };
                    cost(&z)?;
                    Ok(z)
                })
                .collect::<Result<Vec<_>, String>>()
        })
        .collect::<Result<_, _>>()?;
    Ok((Matrix::new(data)?, dimension))
}

pub(super) fn result(a: &Matrix, dimension: i64) -> Result<Value, String> {
    result_bounded(a, dimension, crate::MAX_REQUEST)
}
fn encoded_entry(z: &Complex, count: usize, remaining: &mut usize) -> Result<Value, String> {
    cost(z)?;
    let re = z.re.to_string();
    let im = z.im.to_string();
    crate::check_scalar_size(re.len().max(im.len()))?;
    *remaining = remaining
        .checked_sub((re.len() + im.len() + 12).saturating_mul(count))
        .ok_or("unsupported: matrix result exceeds encoding budget")?;
    Ok(Value::Array(vec![Value::String(re), Value::String(im)]))
}

fn result_bounded(a: &Matrix, dimension: i64, bytes: usize) -> Result<Value, String> {
    if !(-128..=128).contains(&dimension) {
        return Err(DIMENSION.into());
    }
    let mut remaining = bytes - 256;
    let mut entries = Vec::with_capacity(a.rows.len());
    for row in &a.rows {
        let mut values = Vec::with_capacity(row.len());
        for z in row {
            values.push(encoded_entry(z, 1, &mut remaining)?);
        }
        entries.push(Value::Array(values));
    }
    let mut out = json!({"kind":"matrix","points":[],"matrix":{"dimension":dimension}});
    out["matrix"]["entries"] = Value::Array(entries);
    if a.shape().1 == 0 {
        out["matrix"]["emptyColumns"] = json!(true);
    }
    Ok(out)
}

// A particular solution and its kernel basis are a single matrix value.
// An individual matrix can fit while the pair cannot be submitted again.
fn finish_linear(
    mut out: Value,
    free: &[usize],
    solve: bool,
    bytes: usize,
) -> Result<Value, String> {
    out["matrix"]["linear"] = json!({"kind":if solve{"solution"}else{"kernel"},"free":free.iter().map(|j|j+1).collect::<Vec<_>>()});
    if !free.is_empty() && serde_json::to_vec(&out).map_err(|_| INVALID)?.len() > bytes - 128 {
        return Err("unsupported: matrix result exceeds encoding budget".into());
    }
    Ok(out)
}

fn matrix_count(tool: &str) -> usize {
    if matches!(
        tool,
        "MatrixAdd" | "MatrixSubtract" | "MatrixMultiply" | "MatrixSolve" | "MatrixOuter"
    ) {
        2
    } else {
        1
    }
}

fn prefer_blocks(height: usize, width: usize, nonzero: usize) -> bool {
    height.max(width) > LIMIT && nonzero * 8 <= height * width
}

pub(super) fn construct(tool: &str, request: &Value, scalars: &[Complex]) -> Result<Value, String> {
    if tool == "MatrixOuterVectors" {
        let (u, d) = vectors::read(&request["vectors"][0])?;
        let (v, e) = vectors::read(&request["vectors"][1])?;
        crate::radical::Real::common_field(u.iter().chain(&v).flat_map(|z| [&z.re, &z.im]))?;
        let a = Matrix::new(
            u.iter()
                .map(|x| v.iter().map(|y| x.mul(y)).collect())
                .collect(),
        )?;
        return result(&a, d + e);
    }
    let data = request["matrices"].as_array().ok_or(INVALID)?;
    let expected = matrix_count(tool);
    let parameters = match tool {
        "MatrixScale" => 1,
        "MatrixEntry" => 2,
        _ => 0,
    };
    if data.len() != expected || scalars.len() != parameters {
        return Err(INVALID.into());
    }
    let limit = match request.get("matrixMode") {
        None => LIMIT,
        Some(mode) if mode == "extended" => DENSE_LIMIT,
        _ => return Err(INVALID.into()),
    };
    for z in scalars {
        cost(z)?;
    }
    if limit == DENSE_LIMIT && data.iter().any(|v| v.get("sparse").is_some()) {
        return sparse::construct(tool, data, scalars, request);
    }
    let matrices = data
        .iter()
        .enumerate()
        .map(|(i, v)| read_block(v, limit, i == 0))
        .collect::<Result<Vec<_>, _>>()?;
    compute_dense(tool, request, scalars, limit, matrices)
}

fn compute_dense(
    tool: &str,
    request: &Value,
    scalars: &[Complex],
    limit: usize,
    matrices: Vec<(Matrix, i64)>,
) -> Result<Value, String> {
    // Independent high-bit blocks must not acquire the product of
    // unrelated pivot minors just because they arrived in a dense array.
    let a = &matrices[0].0;
    let (height, width) = a.shape();
    if limit == DENSE_LIMIT
        && prefer_blocks(
            height,
            width,
            a.rows.iter().flatten().filter(|x| !x.is_zero()).count(),
        )
    {
        return sparse::blocked(tool, matrices, scalars, request);
    }
    let vector = if tool == "MatrixVector" {
        Some(vectors::read(&request["vectors"][0])?)
    } else {
        None
    };
    crate::radical::Real::common_field(
        matrices
            .iter()
            .flat_map(|(a, _)| a.rows.iter().flatten())
            .chain(scalars)
            .chain(vector.iter().flat_map(|(v, _)| v))
            .flat_map(|z| [&z.re, &z.im]),
    )?;
    let (a, d) = &matrices[0];
    let bytes = byte_limit(request);
    let result = |m: &Matrix, u| result_bounded(m, u, bytes);
    match tool {
        "Matrix" => result(a, *d),
        "MatrixConjugate" => {
            let mut m = a.clone();
            for x in m.rows.iter_mut().flatten() {
                *x = x.conjugate();
            }
            result(&m, *d)
        }
        "MatrixScale" => result(&a.scale(&scalars[0])?, *d),
        "MatrixEntry" => {
            let index = |x: &Complex, size: usize| {
                if x.im.is_zero() {
                    if let Ok(i) = x.re.to_string().parse::<usize>() {
                        if (1..=size).contains(&i) {
                            return Ok(i - 1);
                        }
                    }
                }
                Err("undefined: invalid matrix index")
            };
            let (rows, cols) = a.shape();
            let i = index(&scalars[0], rows)?;
            let j = index(&scalars[1], cols)?;
            Ok(measure(a.rows[i][j].clone(), *d))
        }
        "MatrixTranspose" if a.shape().1 == 0 => Err("unsupported: empty row matrix".into()),
        "MatrixInertia" => {
            let row = a
                .inertia()?
                .map(|n| Complex::parse(&n.to_string(), "0"))
                .into_iter()
                .collect::<Result<Vec<_>, _>>()?;
            result(&Matrix::new(vec![row])?, 0)
        }
        "MatrixDual" => result(&a.inverse()?.transpose(), -d),
        "MatrixRref" => result(&a.rref()?, 0),
        "MatrixNullity" => Ok(measure(
            Complex::parse(&(a.shape().1 - a.rank()?).to_string(), "0")?,
            0,
        )),
        "MatrixKernel" | "MatrixSolve" => {
            if a.shape().1 == 0 {
                return Err("unsupported: empty row matrix".into());
            }
            let rhs = matrices.get(1);
            let solve = a.solve(rhs.map(|b| &b.0))?;
            let out = if let (Some(x), Some((_, e))) = (&solve.particular, rhs) {
                let mut solution = result(x, e - d)?;
                if !solve.free.is_empty() {
                    solution["matrix"]["basis"] = result(&solve.basis, 0)?["matrix"].take();
                }
                solution
            } else {
                result(&solve.basis, 0)?
            };
            finish_linear(out, &solve.free, rhs.is_some(), bytes)
        }
        "MatrixOuter" => {
            let (b, e) = &matrices[1];
            let column = |m: &Matrix| match m.shape() {
                (_, 1) => Ok(m.clone()),
                (1, cols) if cols > 0 => Ok(m.transpose()),
                _ => Err("undefined: outer requires vectors".to_string()),
            };
            result(&column(a)?.product(&column(b)?.transpose())?, d + e)
        }
        "MatrixTranspose" => result(&a.transpose(), *d),
        "MatrixRank" => Ok(measure(Complex::parse(&a.rank()?.to_string(), "0")?, 0)),
        "MatrixDet" => {
            // The result must remain admissible as a FixedMeasure after detach.
            let (m, n) = a.shape();
            let dimension = d * m as i64;
            if m == n && !(-1024..=1024).contains(&dimension) {
                return Err("unsupported: invalid measure unit".into());
            }
            Ok(measure(a.determinant()?, dimension))
        }
        "MatrixInverse" => result(&a.inverse()?, -d),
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
        "MatrixVector" => {
            if a.shape() != (3, 3) {
                return Err("undefined: vector requires 3x3 matrix".into());
            }
            let (v, m) = vector.ok_or(INVALID)?;
            if !(1..=64).contains(&(d + m)) {
                return Err("unsupported: vector unit exponent".into());
            }
            let column = Matrix::new(v.into_iter().map(|z| vec![z]).collect())?;
            let product = a.product(&column)?;
            vectors::arrow(
                std::array::from_fn(|_| Complex::zero()),
                std::array::from_fn(|i| product.rows[i][0].clone()),
                d + m,
            )
        }
        _ => Err(INVALID.into()),
    }
}

fn representative(map: &proj::Matrix) -> Result<Value, String> {
    let pivot = map.iter().flatten().find(|z| !z.is_zero()).ok_or(INVALID)?;
    let out = Matrix::new(map.iter().map(|row| row.to_vec()).collect())?;
    result(&out.scale(&Complex::one().div(pivot)?)?, 0)
}

/// Active collineation on the world object. A matrix entered in the frame
/// with columns H acts by H M H^-1, including on objects defined elsewhere.
pub(super) fn transform(
    tool: &str,
    request: &Value,
    basis: Option<&Frame>,
    points: &[Point],
    planes: &[Plane],
    lines: &[Line],
) -> Result<Value, String> {
    let [data] = request["matrices"].as_array().ok_or(INVALID)?.as_slice() else {
        return Err(INVALID.into());
    };
    let (a, dimension) = read(data)?;
    if matches!(tool, "TransformMap" | "TransformCoordinates") && dimension != 0 {
        return Err("undefined: transformation requires dimensionless matrix".into());
    }
    if a.shape() != (4, 4) {
        return Err("undefined: transformation requires 4x4 matrix".into());
    }
    let cubic = if tool == "TransformTwisted" {
        request["coefficients"]
            .as_array()
            .filter(|v| v.len() == 16)
            .ok_or(INVALID)?
            .iter()
            .map(parse_complex)
            .collect::<Result<Vec<_>, _>>()?
    } else {
        vec![]
    };
    let q = if matches!(tool, "TransformQuadric" | "TransformSphere") {
        quadric_input(request)?
    } else {
        vec![]
    };
    crate::radical::Real::common_field(
        a.rows
            .iter()
            .flatten()
            .chain(basis.iter().flat_map(|f| f.vertices.iter().flatten()))
            .chain(points.iter().flat_map(|p| p.coordinates()))
            .chain(planes.iter().flat_map(|p| p.coordinates()))
            .chain(lines.iter().flat_map(|l| {
                let (x, y) = l.basis();
                x.coordinates().iter().chain(y.coordinates())
            }))
            .chain(&q)
            .chain(&cubic)
            .flat_map(|z| [&z.re, &z.im]),
    )?;
    let raw = std::array::from_fn(|i| std::array::from_fn(|j| a.rows[i][j].clone()));
    let converted = basis.map(|f| {
        // Matrix(T, map) expresses a fixed world action in the requested basis.
        if tool == "TransformCoordinates" {
            proj::product(&proj::product(&f.inv, &raw), &f.h)
        } else {
            proj::product(&proj::product(&f.h, &raw), &f.inv)
        }
    });
    let m = converted.as_ref().unwrap_or(&raw);
    let inverse = proj::inverse(m)?;
    match tool {
        "TransformMap" => {
            let world = representative(m)?["matrix"].take();
            let matrix = if basis.is_some() {
                representative(&raw)?["matrix"].take()
            } else {
                world.clone()
            };
            Ok(json!({"kind":"projectiveMap","points":[],"projectiveMap":{
                "chart":if basis.is_some(){"tetrahedron"}else{"world"},
                "matrix":matrix,"world":world,"inverse":representative(&inverse)?["matrix"].take()
            }}))
        }
        "TransformMatrix" | "TransformCoordinates" => representative(m),
        "TransformInverse" => representative(&inverse),
        "TransformTwisted" => {
            let columns =
                std::array::from_fn(|i| std::array::from_fn(|j| cubic[i * 4 + j].clone()));
            let mut image = proj::product(m, &columns);
            let pivot = image
                .iter()
                .flatten()
                .find(|z| !z.is_zero())
                .ok_or(INVALID)?
                .clone();
            for z in image.iter_mut().flatten() {
                *z = z.div(&pivot)?;
            }
            cubic::result(crate::twisted_cubic::Cubic::new(image)?)
        }
        "TransformPoint" => Ok(point_geometry(
            &Point::new(proj::apply(m, points.first().ok_or(INVALID)?.coordinates()))?,
            1,
        )),
        "TransformLine" => Ok(line_value(&proj::transform_line(
            m,
            lines.first().ok_or(INVALID)?,
        )?)),
        "TransformPlane" => plane_value(&Plane::new(proj::apply(
            &proj::transpose(&inverse),
            planes.first().ok_or(INVALID)?.coordinates(),
        ))?),
        "TransformSphere" | "TransformQuadric" => quadric_value(&proj::pullback(&q, &inverse)?),
        _ => Err(INVALID.into()),
    }
}

pub(super) fn projectivity(
    tool: &str,
    points: &[Point],
    basis: Option<&Frame>,
) -> Result<Value, String> {
    crate::radical::Real::common_field(
        points
            .iter()
            .flat_map(|p| p.coordinates())
            .chain(basis.iter().flat_map(|f| f.vertices.iter().flatten()))
            .flat_map(|z| [&z.re, &z.im]),
    )?;
    let m = if tool == "ProjectiveFrame" {
        let h = proj::projective_frame(points)?;
        if let Some(f) = basis {
            proj::product(&f.inv, &h)
        } else {
            h
        }
    } else {
        if points.len() != 10 {
            return Err("unsupported: expected ten points".into());
        }
        let source = proj::projective_frame(&points[..5])?;
        let target = proj::projective_frame(&points[5..])?;
        let world = proj::product(&target, &proj::inverse(&source)?);
        if let Some(f) = basis {
            proj::product(&proj::product(&f.inv, &world), &f.h)
        } else {
            world
        }
    };
    representative(&m)
}

// A geometry has no intrinsic scale. Pick the same representative as the
// coordinate inspector *before* packing mixed monomials into two entries.
pub(super) fn geometry(
    tool: &str,
    request: &Value,
    basis: Option<&Frame>,
    points: &[Point],
    planes: &[Plane],
    lines: &[Line],
) -> Result<Value, String> {
    let check_field = |values: &[Complex]| {
        crate::radical::Real::common_field(
            basis
                .iter()
                .flat_map(|f| f.vertices.iter().flatten())
                .chain(values)
                .flat_map(|z| [&z.re, &z.im]),
        )
        .map(|_| ())
    };
    let square = |a: proj::Matrix| result(&Matrix::new(a.into_iter().map(Vec::from).collect())?, 0);
    match tool {
        "PointMatrix" => {
            let p = points.first().ok_or(INVALID)?;
            check_field(p.coordinates())?;
            let col = basis.map_or_else(|| p.coordinates().clone(), |f| f.point_coordinates(p));
            result(
                &Matrix::new(canonical(&col).into_iter().map(|x| vec![x]).collect())?,
                0,
            )
        }
        "PlaneMatrix" => {
            let p = planes.first().ok_or(INVALID)?;
            check_field(p.coordinates())?;
            let coefficients =
                basis.map_or_else(|| p.coordinates().clone(), |f| f.plane_coordinates(p));
            let column = canonical(&coefficients)
                .into_iter()
                .map(|z| vec![z])
                .collect();
            result(&Matrix::new(column)?, 0)
        }
        "LineMatrix" => {
            let l = lines.first().ok_or(INVALID)?;
            let (x, y) = l.basis();
            let mut inputs = x.coordinates().to_vec();
            inputs.extend_from_slice(y.coordinates());
            check_field(&inputs)?;
            let coordinates = match basis {
                Some(f) => f.line_coordinates(l)?,
                None => l.plucker(),
            };
            square(proj::line_matrix(&canonical(&coordinates)))
        }
        "SphereMatrix" | "QuadricMatrix" => {
            let q = quadric_input(request)?;
            check_field(&q)?;
            let coefficients = match basis {
                Some(f) => proj::pullback(&q, &f.h)?,
                None => q,
            };
            square(proj::quadric_matrix(&canonical(&coefficients))?)
        }
        _ => {
            let [data] = request["matrices"].as_array().ok_or(INVALID)?.as_slice() else {
                return Err(INVALID.into());
            };
            let (a, _) = read(data)?;
            let entries: Vec<_> = a.rows.iter().flatten().cloned().collect();
            check_field(&entries)?;
            if tool == "PointFromMatrix" {
                if !matches!(a.shape(), (1, 4) | (4, 1)) {
                    return Err("undefined: point matrix requires four coefficients".into());
                }
                let v = four(&entries)?;
                let p = match basis {
                    Some(f) => f.point(&v)?,
                    None => Point::new(v)?,
                };
                return Ok(point_geometry(&p, 1));
            }
            if tool == "PlaneFromMatrix" {
                if !matches!(a.shape(), (1, 4) | (4, 1)) {
                    return Err("undefined: plane matrix requires four coefficients".into());
                }
                let v = four(&entries)?;
                let p = match basis {
                    Some(f) => f.plane(&v)?,
                    None => Plane::new(v)?,
                };
                return plane_value(&p);
            }
            if a.shape() != (4, 4) {
                return Err("undefined: expected 4x4 geometry matrix".into());
            }
            let r = &a.rows;
            if tool == "LineFromMatrix" {
                if (0..4).any(|i| !r[i][i].is_zero())
                    || proj::PAIRS
                        .iter()
                        .any(|&(i, j)| !r[i][j].add(&r[j][i]).is_zero())
                {
                    return Err("undefined: expected skew line matrix".into());
                }
                let upper = proj::PAIRS.map(|(i, j)| r[i][j].clone());
                let line = proj::plucker_line(&upper)?;
                return match basis {
                    Some(f) => Ok(line_value(&f.line(&line)?)),
                    None => Ok(line_value(&line)),
                };
            }
            if proj::PAIRS.iter().any(|&(i, j)| r[i][j] != r[j][i]) {
                return Err("undefined: expected symmetric quadric matrix".into());
            }
            let mut coefficients: Vec<_> = (0..4).map(|i| r[i][i].clone()).collect();
            coefficients.extend(proj::PAIRS.map(|(i, j)| r[i][j].add(&r[j][i])));
            match basis {
                Some(f) => quadric_value(&proj::pullback(&coefficients, &f.inv)?),
                None => quadric_value(&coefficients),
            }
        }
    }
}
