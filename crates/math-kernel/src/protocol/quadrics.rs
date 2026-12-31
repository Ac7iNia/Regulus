use super::*;
use crate::matrix::Matrix;

fn dense(a: &proj::Matrix, n: usize) -> Result<Matrix, String> {
    Matrix::new(a[..n].iter().map(|r| r[..n].to_vec()).collect())
}

// Normalize a projective form before taking signs: iQ can have a real locus.
pub(super) fn signature(values: &[Complex]) -> Result<Value, String> {
    let rep = canonical(values);
    if rep.iter().any(|x| !x.im.is_zero()) {
        return Ok(Value::Null);
    }
    let q = proj::quadric_matrix(&rep)?;
    Ok(json!({"inertia":dense(&q,4)?.inertia()?,"infinity":dense(&q,3)?.inertia()?}))
}

// Restrict a symmetric form to a coordinate complement of its radical.
// The non-free columns give a basis modulo the radical, so the matching
// principal block is invertible even if every diagonal entry is zero.
// The dual equation p^t G p = 0 is only defined on ker(Q)^perp.
fn dual_geometry(tool: &str, q: &proj::Matrix, planes: &[Plane]) -> Result<Value, String> {
    let a = dense(q, 4)?;
    let kernel = a.solve(None)?;
    let rank = 4 - kernel.free.len();
    if tool == "SingularSpace" {
        let mut out = matrices::result(&kernel.basis, 0)?;
        out["matrix"]["quadricRole"] = json!("singular");
        return Ok(out);
    }
    if rank < 2 {
        return Err("undefined: no regular quadric point".into());
    }
    if tool == "DualForm" {
        let indices: Vec<_> = (0..4).filter(|j| !kernel.free.contains(j)).collect();
        let restriction = Matrix::new(
            indices
                .iter()
                .map(|&i| indices.iter().map(|&j| q[i][j].clone()).collect())
                .collect(),
        )?;
        let inverse = restriction.inverse()?;
        let mut g = vec![vec![Complex::zero(); 4]; 4];
        for (i, &r) in indices.iter().enumerate() {
            for (j, &c) in indices.iter().enumerate() {
                g[r][c] = inverse.rows[i][j].clone();
            }
        }
        let mut out = matrices::result(&Matrix::new(g)?, 0)?;
        out["matrix"]["quadricRole"] = json!("dual");
        if rank < 4 {
            out["matrix"]["radical"] = matrices::result(&kernel.basis, 0)?["matrix"].take();
        }
        return Ok(out);
    }
    let p = planes
        .first()
        .ok_or("unsupported: missing tangent plane")?
        .coordinates();
    let rhs = Matrix::new(p.iter().map(|v| vec![v.clone()]).collect())?;
    let solution = a.solve(Some(&rhs)).map_err(|e| {
        if e.contains("inconsistent linear system") {
            String::from("undefined: plane misses quadric radical")
        } else {
            e
        }
    })?;
    let v = solution
        .particular
        .ok_or("unsupported: missing polar preimage")?;
    let x = std::array::from_fn(|i| v.rows[i][0].clone());
    if !dot(p, &x).is_zero() {
        return Err("undefined: plane not tangent to quadric".into());
    }
    // The contact closure is P(<x> + ker Q). Its singular subspace is
    // included in this closure, not in the domain of the tangent map.
    if tool == "ContactLine" {
        if rank != 3 {
            return Err("undefined: contact locus not a line".into());
        }
        let vertex = std::array::from_fn(|i| kernel.basis.rows[i][0].clone());
        return Ok(line_value(&Line::through(
            Point::new(x)?,
            Point::new(vertex)?,
        )?));
    }
    let mut columns = v.rows;
    for (r, k) in columns.iter_mut().zip(kernel.basis.rows) {
        r.extend(k);
    }
    let mut out = matrices::result(&Matrix::new(columns)?, 0)?;
    out["matrix"]["quadricRole"] = json!("contact");
    Ok(out)
}

pub(super) fn construct(
    tool: &str,
    request: &Value,
    points: &[Point],
    planes: &[Plane],
    scalars: &[Complex],
) -> Result<Value, String> {
    let q = quadric_input(request)?;
    crate::radical::Real::common_field(
        q.iter()
            .chain(points.iter().flat_map(|p| p.coordinates()))
            .chain(planes.iter().flat_map(|p| p.coordinates()))
            .flat_map(|z| [&z.re, &z.im]),
    )?;
    let matrix = proj::quadric_matrix(&q)?;
    if matches!(
        tool,
        "SingularSpace" | "DualForm" | "ContactSpace" | "ContactLine"
    ) {
        return dual_geometry(tool, &matrix, planes);
    }
    if tool == "DualQuadric" {
        let inverse = proj::inverse(&matrix).map_err(|_| "undefined: singular polarity")?;
        return matrices::result(&dense(&inverse, 4)?, 0);
    }
    if tool == "ContactPoint" {
        let plane = planes.first().ok_or("unsupported: missing tangent plane")?;
        let point = Polarity::new(&q)?.pole(plane)?;
        if !dot(point.coordinates(), plane.coordinates()).is_zero() {
            return Err("undefined: plane not tangent to quadric".into());
        }
        return Ok(point_geometry(&point, 1));
    }
    let p = points
        .first()
        .ok_or("unsupported: missing point on quadric")?;
    if !c::quadric_at(&q, p).is_zero() {
        return Err("undefined: point outside quadric".into());
    }
    let coefficients = proj::apply(&matrix, p.coordinates());
    if coefficients.iter().all(Complex::is_zero) {
        return Err("non-unique: singular point on quadric".into());
    }
    if tool == "TangentPlane" {
        return plane_value(&Plane::new(coefficients)?);
    }
    // A complement to <p> inside its tangent plane. The two roots on this
    // projective line give the two generators, including ideal directions.
    let i = p.coordinates().iter().position(|x| !x.is_zero()).unwrap();
    let mut complement = vec![Complex::zero(); 4];
    complement[i] = Complex::one();
    let basis = c::nullspace(vec![coefficients.to_vec(), complement], 4);
    let line = Line::through(Point::new(four(&basis[0])?)?, Point::new(four(&basis[1])?)?)?;
    let k = match scalars {
        [z] if *z == Complex::one() => 1,
        [z] if *z == Complex::one().add(&Complex::one()) => 2,
        _ => return Err("undefined: branch must be 1 or 2".into()),
    };
    let (point, multiplicity) = c::intersect_quadric(&line, &q, k)?;
    let mut out = line_value(&Line::through(p.clone(), point)?);
    out["branch"] = json!({"index":k,"rule":"quadratic-formula"});
    out["multiplicity"] = json!(multiplicity);
    Ok(out)
}
