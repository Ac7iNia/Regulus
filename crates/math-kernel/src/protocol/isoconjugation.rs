//! Weighted reciprocal involutions on the open tetrahedral torus.
//! A fixed point determines the four weights up to one common scale.
use super::*;
use std::array::from_fn;

pub(super) fn pole(f: &Frame, fixed: Option<&Point>) -> Result<Vector4, String> {
    let Some(point) = fixed else {
        return Ok(from_fn(|i| Complex {
            re: f.area_squared(i),
            im: crate::radical::Real::zero(),
        }));
    };
    let r = f.point_coordinates(point);
    if r.iter().any(Complex::is_zero) {
        return Err("undefined: fixed point on a tetrahedral face".into());
    }
    let mut p = r.clone();
    for (w, x) in p.iter_mut().zip(r) {
        *w = x.mul(&x).checked()?;
    }
    Ok(p)
}

fn preview(v: &[Complex]) -> Option<Vec<f64>> {
    v.iter()
        .map(c::display_scalar)
        .collect::<Result<_, _>>()
        .ok()
}

pub(super) fn quartic(
    f: &Frame,
    p: &Vector4,
    axis: Option<&Line>,
    data: &[Complex],
) -> Result<Value, String> {
    // All three carriers give a covector on world Pluecker coordinates.
    // Convert the alternating form by H^T M H, never as a point matrix.
    let world = match (axis, data.len()) {
        (Some(l), _) => line_geometry::axis_constraint(l),
        (None, 6) => data.to_vec(),
        (None, 16) => line_geometry::associated(data)?,
        _ => return Err("undefined: expected one line complex".into()),
    };
    let row = line_geometry::pullback(&world, &f.h);
    if row.iter().all(Complex::is_zero) {
        return Err("undefined: zero complex coefficients".into());
    }
    // X_i Y_j and X_j Y_i have distinct exponent vectors even in a
    // special complex. Preserve the full quartic including face factors.
    let mut coeff = Vec::with_capacity(12);
    for (&(i, j), a) in proj::PAIRS.iter().zip(row) {
        coeff.push(a.mul(&p[j]).checked()?);
        coeff.push(Complex::zero().sub(&a.mul(&p[i])).checked()?);
    }
    let coeff = canonical(&coeff);
    Ok(json!({
        "coefficients": coordinates(&coeff),
        "constraint": coordinates(&world),
        "preview": preview(&coeff)
    }))
}

pub(super) fn septic(f: &Frame, p: &Vector4, pivot: &Point) -> Result<Value, String> {
    // The exact model is x_i(x_i+v*u_i)=q*p_i, projected to [X].
    // The real chart is optional and never used to classify the curve.
    let u = canonical(&f.point_coordinates(pivot));
    let p = canonical(p);
    let squares: Vector4 = from_fn(|i| u[i].mul(&u[i]));
    let vertices: Vec<_> = f.vertices.iter().flatten().cloned().collect();
    Ok(json!({
        "pole": coordinates(&p), "pivot": coordinates(&u),
        "fixed": proportional(&squares, &p),
        "preview": preview(&p).zip(preview(&u)).zip(preview(&vertices))
            .map(|((weights, center), frame)| json!({"weights":weights,"center":center,"frame":frame})),
    }))
}
