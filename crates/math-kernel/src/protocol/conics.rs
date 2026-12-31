//! A plane and the restriction of a symmetric form to it. No metric is
//! involved in choosing the chart for incidence and duality.
use super::*;
use crate::scalar::Complex as C;
use c::V3;
use std::array::from_fn;

type Form = [V3; 3];

fn rank(m: &Form) -> Result<usize, String> {
    // Minors avoid inverting an algebraic pivot when a frozen form
    // is reopened. The first nonzero row cross product certifies rank
    // at least two, and the remaining row tests the determinant.
    for i in 0..3 {
        let minor = c::cross(&m[(i + 1) % 3], &m[(i + 2) % 3]);
        for x in &minor {
            x.clone().checked()?;
        }
        if minor.iter().any(|x| !x.is_zero()) {
            return Ok(if c::dot(&minor, &m[i]).checked()?.is_zero() {
                2
            } else {
                3
            });
        }
    }
    Ok(usize::from(m.iter().flatten().any(|x| !x.is_zero())))
}

// An ambient quadric defining a conic can be singular, or changed by any
// multiple of the carrier equation. Only its restriction to the plane
// defines the polarity. No affine patch or Euclidean metric is needed.
pub(super) fn polarity(
    carrier: &Plane,
    coefficients: &[C],
    points: &[Point],
    lines: &[Line],
) -> Result<Value, String> {
    let q = proj::quadric_matrix(coefficients)?;
    let basis = c::nullspace(vec![carrier.coordinates().to_vec()], 4)
        .into_iter()
        .map(|v| four(&v))
        .collect::<Result<Vec<_>, _>>()?;
    let restricted = from_fn(|i| {
        let image = proj::apply(&q, &basis[i]);
        from_fn(|j| dot(&image, &basis[j]))
    });
    if rank(&restricted)? != 3 {
        return Err("undefined: singular conic polarity".into());
    }
    let polar = |p: &Point| {
        if !carrier.contains(p) {
            return Err("undefined: outside conic plane".into());
        }
        Plane::new(proj::apply(&q, p.coordinates()))
    };
    match (points, lines) {
        ([p], []) => Ok(line_value(&proj::meet_pair(carrier, &polar(p)?)?)),
        ([], [l]) => {
            let (a, b) = l.basis();
            let pole = meet_planes(carrier, &polar(a)?, &polar(b)?)?;
            Ok(point_geometry(&pole, 1))
        }
        _ => Err("unsupported: conic polarity needs one point or line".into()),
    }
}

fn interpolate(points: Vec<V3>) -> Result<Form, String> {
    let rows = points
        .iter()
        .map(|[x, y, z]| vec![x.mul(x), y.mul(y), z.mul(z), x.mul(y), x.mul(z), y.mul(z)])
        .collect();
    let kernel = c::nullspace(rows, 6);
    if kernel.len() != 1 {
        return Err("undefined: conic not unique".into());
    }
    let f = &kernel[0];
    let half = C::parse("1/2", "0")?;
    Ok(from_fn(|i| {
        from_fn(|j| {
            if i == j {
                f[i].clone()
            } else {
                f[2 + i + j].mul(&half)
            }
        })
    }))
}

fn adjugate(m: &Form) -> Form {
    from_fn(|i| c::cross(&m[(i + 1) % 3], &m[(i + 2) % 3]))
}

fn relative(x: &Vector4, p: &V3) -> V3 {
    from_fn(|i| x[i].sub(&p[i].mul(&x[3])))
}

// All three columns use the same homogeneous scale. With algebraic
// inputs, keeping this scale avoids an inversion that could turn a sparse
// quadratic form into thousands of digits per coefficient.
fn basis(plane: &[C], pivot: usize, axes: [usize; 3]) -> [Vector4; 3] {
    axes.map(|i| {
        from_fn(|j| {
            if i == j {
                plane[pivot].clone()
            } else if j == pivot {
                C::zero().sub(&plane[i])
            } else {
                C::zero()
            }
        })
    })
}

fn parabola(focus: &Point, line: &Line, basis: &[Vector4; 3]) -> Result<Form, String> {
    if !focus.is_real() {
        return Err("undefined: real conic inputs required".into());
    }
    let first = c::affine(focus)?;
    let u = basis.each_ref().map(|x| relative(x, &first));
    let (a, d) = c::line_basis(line)?;
    let foot = c::perpendicular_foot(&first, line)?;
    let inv = C::one().div(&c::dot(&d, &d))?;
    // Complex representatives of a real line are allowed.
    if !c::point(foot).is_real() || canonical(&d).iter().any(|x| !x.im.is_zero()) {
        return Err("undefined: real conic inputs required".into());
    }
    let v = basis.each_ref().map(|x| relative(x, &a));
    Ok(from_fn(|i| {
        from_fn(|j| {
            c::dot(&u[i], &u[j])
                .sub(&c::dot(&v[i], &v[j]))
                .add(&c::dot(&d, &v[i]).mul(&c::dot(&d, &v[j])).mul(&inv))
        })
    }))
}

fn focal(tool: &str, ps: &[Point]) -> Result<Value, String> {
    if !ps.iter().all(Point::is_real) {
        return Err("undefined: real conic inputs required".into());
    }
    let first = c::affine(&ps[0])?;
    let second = c::affine(&ps[1])?;
    let p = c::affine(&ps[2])?;
    let n = c::cross(&c::sub(&second, &first), &c::sub(&p, &first));
    let mut plane = n.to_vec();
    plane.push(C::zero().sub(&c::dot(&n, &first)));
    for x in &plane {
        x.clone().checked()?;
    }
    if n.iter().all(C::is_zero) {
        return Err("undefined: conic plane not unique".into());
    }
    let pivot = carrier_pivot(&plane);
    let axes = from_fn(|i| if i < pivot { i } else { i + 1 });
    let plane = chart_plane(&plane, pivot)?;
    let basis = basis(&plane, pivot, axes);
    let half = C::parse("1/2", "0")?;
    let center = c::scale(&c::add(&first, &second), &half);
    let f = c::scale(&c::sub(&second, &first), &half);
    let squared = |v: V3| c::dot(&v, &v);
    let d1 = squared(c::sub(&p, &first));
    let d2 = squared(c::sub(&p, &second));
    let mut product = d1.mul(&d2);
    product.re = product.re.sqrt_checked()?;
    let sum = d1.add(&d2).mul(&half);
    let a2 = if tool == "Ellipse" {
        sum.add(&product)
    } else {
        sum.sub(&product)
    }
    .mul(&half)
    .checked()?;
    let a2b2 = a2.mul(&a2.sub(&c::dot(&f, &f)));
    let v = basis.each_ref().map(|x| relative(x, &center));
    let projection = v.each_ref().map(|x| c::dot(&f, x));
    let mut matrix: Form = from_fn(|_| from_fn(|_| C::zero()));
    for i in 0..3 {
        for j in i..3 {
            let term = a2
                .mul(&c::dot(&v[i], &v[j]))
                .sub(&projection[i].mul(&projection[j]))
                .sub(&a2b2.mul(&basis[i][3]).mul(&basis[j][3]));
            matrix[i][j] = term.clone();
            matrix[j][i] = term;
        }
    }
    // Three noncollinear finite real inputs imply distinct foci and
    // strict triangle inequalities. In principal axes the form is
    // diag(a²-c², a², -a²(a²-c²)); only the double bisector can degenerate.
    let ranks = if a2.is_zero() { (1, 1) } else { (3, 2) };
    result(plane, axes, matrix, json!({"axes":axes}), Some(ranks))
}

fn chart(rows: Vec<Vec<C>>) -> Result<(Vec<C>, usize, [usize; 3]), String> {
    let planes = c::nullspace(rows, 4);
    if planes.is_empty() {
        return Err("undefined: conic inputs not coplanar".into());
    }
    if planes.len() != 1 {
        return Err("undefined: conic plane not unique".into());
    }
    let plane = canonical(&planes[0]);
    let pivot = carrier_pivot(&plane);
    let inverse = C::one().div(&plane[pivot])?;
    let plane: Vec<_> = plane.iter().map(|x| x.mul(&inverse)).collect();
    let axes: [usize; 3] = from_fn(|i| if i < pivot { i } else { i + 1 });
    Ok((plane, pivot, axes))
}

fn carrier_pivot(plane: &[C]) -> usize {
    // For a real carrier, eliminate its largest spatial component. Solving
    // for an arbitrarily small normal coordinate would flatten the display
    // chart as the plane approaches a coordinate plane.
    if plane.iter().all(|x| x.im.is_zero()) {
        (0..3)
            .filter(|&i| !plane[i].is_zero())
            .max_by_key(|&i| plane[i].re.abs())
            .unwrap_or(3)
    } else {
        plane.iter().position(|x| !x.is_zero()).unwrap()
    }
}

fn chart_plane(plane: &[C], pivot: usize) -> Result<Vec<C>, String> {
    if algebraic_real(plane) {
        return Ok(plane.to_vec());
    }
    let inverse = C::one().div(&plane[pivot])?;
    plane.iter().map(|x| x.mul(&inverse).checked()).collect()
}

// X = M (s²,st,t²,0). Complete the three columns by the chart's
// eliminated axis. The first three dual rows recover U,V,W on the
// carrier and its exact equation is UW - V² = 0.
pub(super) fn parameterized(m: &proj::Matrix) -> Result<Value, String> {
    let rows = proj::transpose(m)[..3].iter().map(|v| v.to_vec()).collect();
    let (plane, pivot, axes) = chart(rows)?;
    let mut basis = m.clone();
    basis[pivot][3] = C::one();
    let [u, v, w, _] = proj::inverse(&basis)?;
    let half = C::parse("1/2", "0")?;
    let q = from_fn(|r| {
        from_fn(|s| {
            let (i, j) = (axes[r], axes[s]);
            u[i].mul(&w[j])
                .add(&u[j].mul(&w[i]))
                .mul(&half)
                .sub(&v[i].mul(&v[j]))
        })
    });
    result(plane, axes, q, json!({"axes":axes}), None)
}

pub(super) fn construct(tool: &str, ps: &[Point], ls: &[Line]) -> Result<Value, String> {
    let required = match tool {
        "ConicPoints" => (5, 0),
        "ConicLines" => (0, 5),
        "Parabola" => (1, 1),
        _ => (3, 0),
    };
    if (ps.len(), ls.len()) != required {
        return Err("undefined: wrong conic input count".into());
    }
    if matches!(tool, "Ellipse" | "Hyperbola") {
        return focal(tool, ps);
    }
    let inputs = ps.iter().chain(ls.iter().flat_map(|l| {
        let (a, b) = l.basis();
        [a, b]
    }));
    let (plane, pivot, axes) = chart(inputs.map(|p| p.coordinates().to_vec()).collect())?;
    let local = |p: &Point| axes.map(|j| p.coordinates()[j].clone());
    let mut metadata = json!({"axes": axes});
    let matrix = match tool {
        "ConicPoints" => interpolate(ps.iter().map(local).collect())?,
        "ConicLines" => {
            let dual = interpolate(
                ls.iter()
                    .map(|l| {
                        let (a, b) = l.basis();
                        c::cross(&local(a), &local(b))
                    })
                    .collect(),
            )?;
            // Keep the original dual form even for two pencils. The singular
            // adjugate alone would lose their individual centers.
            metadata["dualRank"] = json!(rank(&dual)?);
            metadata["dual"] = coordinates(&dual.concat());
            adjugate(&dual)
        }
        _ => {
            let matrix = parabola(&ps[0], &ls[0], &basis(&plane, pivot, axes))?;
            // A unique carrier excludes a focus on the directrix.
            return result(plane, axes, matrix, metadata, Some((3, 1)));
        }
    };
    result(plane, axes, matrix, metadata, None)
}

// The eliminated coordinate is part of the exact definition. A singular
// envelope cannot be recovered from the point form of its adjugate.
pub(super) fn fixed(values: &[C], indices: &Value) -> Result<Value, String> {
    let err = || "invalid: independent conic".to_string();
    if !matches!(values.len(), 13 | 14) {
        return Err(err());
    }
    let axes: [usize; 3] = serde_json::from_value(indices.clone()).map_err(|_| err())?;
    if !(axes[0] < axes[1] && axes[1] < axes[2] && axes[2] <= 3) {
        return Err(err());
    }
    let pivot = 6 - axes.iter().sum::<usize>();
    // Restore the chart scale for legacy representatives. Algebraic
    // carriers keep the smaller input coefficients through a round trip.
    if values[pivot].is_zero() {
        return Err(err());
    }
    let plane = chart_plane(&values[..4], pivot)?;
    let q = &values[4..];
    let mut metadata = json!({"axes": axes});
    let matrix = if q.len() == 9 {
        let dual: Form = from_fn(|i| from_fn(|j| q[3 * i + j].clone()));
        for i in 0..3 {
            for j in 0..i {
                if !dual[i][j].sub(&dual[j][i]).is_zero() {
                    return Err(err());
                }
            }
        }
        metadata["dualRank"] = json!(rank(&dual)?);
        metadata["dual"] = coordinates(q);
        adjugate(&dual)
    } else {
        let half = C::parse("1/2", "0")?;
        let mut full: [[C; 4]; 4] = from_fn(|_| from_fn(|_| C::zero()));
        let mut k = 4;
        for i in 0..4 {
            full[i][i] = q[i].clone();
            for j in i + 1..4 {
                full[i][j] = q[k].mul(&half);
                full[j][i] = full[i][j].clone();
                k += 1;
            }
        }
        if full[pivot].iter().any(|c| !c.is_zero()) {
            return Err(err());
        }
        from_fn(|i| from_fn(|j| full[axes[i]][axes[j]].clone()))
    };
    result(plane, axes, matrix, metadata, None)
}

fn result(
    plane: Vec<C>,
    axes: [usize; 3],
    matrix: Form,
    mut metadata: Value,
    metric_ranks: Option<(usize, usize)>,
) -> Result<Value, String> {
    let pivot = 6 - axes.iter().sum::<usize>();
    let r = match metric_ranks {
        Some((r, _)) => r,
        None => rank(&matrix)?,
    };
    if r == 0 {
        return Err("undefined: conic not unique".into());
    }
    metadata["rank"] = json!(r);
    if let Some((_, affine)) = metric_ranks {
        metadata["affineRank"] = json!(affine);
    } else if pivot != 3 {
        let a = &matrix[0][0];
        let b = &matrix[0][1];
        let d = &matrix[1][1];
        metadata["affineRank"] = json!(if !a.mul(d).sub(&b.mul(b)).is_zero() {
            2
        } else if a.is_zero() && b.is_zero() && d.is_zero() {
            0
        } else {
            1
        });
    }
    let entry = |i, j| match (
        axes.iter().position(|&x| x == i),
        axes.iter().position(|&x| x == j),
    ) {
        (Some(a), Some(b)) => matrix[a][b].clone(),
        _ => C::zero(),
    };
    let mut coeffs: Vec<C> = (0..4).map(|i| entry(i, i)).collect();
    for i in 0..4 {
        for j in i + 1..4 {
            let x = entry(i, j);
            coeffs.push(x.add(&x));
        }
    }
    for coefficient in &coeffs {
        coefficient.clone().checked()?;
    }
    let preview = display_form(&plane, &coeffs, pivot);
    Ok(
        json!({"kind":"curve", "points":[], "plane":construction_coordinates(&plane),
        "coefficients":construction_coordinates(&coeffs), "conic":metadata, "preview": preview}),
    )
}

fn display_form(plane: &[C], coeffs: &[C], pivot: usize) -> Option<Vec<f64>> {
    // The sampler solves the plane equation for the eliminated variable,
    // and uses the first nonzero quadratic coefficient as its unit.
    let mut preview = display_ratios(plane, pivot)?;
    let first = coeffs.iter().position(|x| !x.is_zero())?;
    preview.extend(display_ratios(coeffs, first)?);
    Some(preview)
}

fn display_ratios(entries: &[C], pivot: usize) -> Option<Vec<f64>> {
    // Try the original real scale first. For complex representatives
    // or extreme exponents divide in the exact field before rounding.
    if let Ok(mut raw) = entries
        .iter()
        .map(c::display_scalar)
        .collect::<Result<Vec<_>, _>>()
    {
        let scale = raw[pivot];
        if scale == 1. {
            return Some(raw);
        }
        if raw.iter_mut().all(|x| {
            let old = *x;
            *x /= scale;
            x.is_finite() && (*x != 0. || old == 0.)
        }) {
            return Some(raw);
        }
    }
    let inv = C::one().div(&entries[pivot]).ok()?;
    entries
        .iter()
        .map(|x| c::display_scalar(&x.mul(&inv)).ok())
        .collect()
}
