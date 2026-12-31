//! Free vectors retain their scale and may be zero. Only the two display
//! endpoints are points. No operation reads coordinates back from a drawing.
use super::*;

fn raw(v: &[Complex]) -> Value {
    Value::Array(v.iter().map(raw_complex).collect())
}

pub(super) fn read(value: &Value) -> Result<(c::V3, i64), String> {
    let components = value["components"]
        .as_array()
        .filter(|v| v.len() == 3)
        .ok_or("unsupported: expected vector components")?;
    let dim = value["dimension"]
        .as_i64()
        .filter(|n| (1..=64).contains(n))
        .ok_or("unsupported: vector dimension")?;
    Ok((
        [
            parse_complex(&components[0])?,
            parse_complex(&components[1])?,
            parse_complex(&components[2])?,
        ],
        dim,
    ))
}

pub(super) fn arrow(a: c::V3, v: c::V3, dim: i64) -> Result<Value, String> {
    if !(1..=64).contains(&dim) {
        return Err("unsupported: vector dimension".into());
    }
    let b = c::point(c::add(&a, &v));
    let origin = c::point(a);
    Ok(
        json!({"kind":"vector","vector":{"components":raw(&v),"dimension":dim},
        "points":[coordinates(origin.coordinates()),coordinates(b.coordinates())]}),
    )
}

pub(super) fn construct(
    tool: &str,
    request: &Value,
    points: &[Point],
    scalars: &[Complex],
) -> Result<Value, String> {
    let vectors = request["vectors"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .map(read)
        .collect::<Result<Vec<_>, _>>()?;
    crate::radical::Real::common_field(
        points
            .iter()
            .flat_map(|p| p.coordinates())
            .chain(scalars)
            .chain(vectors.iter().flat_map(|(v, _)| v))
            .flat_map(|z| [&z.re, &z.im]),
    )?;
    let zero = std::array::from_fn(|_| Complex::zero());
    let invalid = "unsupported: invalid vector arguments";
    let get_point = |i: usize| c::affine(points.get(i).ok_or(invalid)?);
    if tool == "AffineCombination" {
        if points.len() != scalars.len() || !(2..=32).contains(&points.len()) {
            return Err(invalid.into());
        }
        let mut sum = Complex::zero();
        let mut result = zero;
        for (p, k) in points.iter().zip(scalars) {
            result = c::add(&result, &c::scale(&c::affine(p)?, k));
            sum = sum.add(k);
        }
        if !sum.sub(&Complex::one()).is_zero() {
            return Err("undefined: affine weights must sum to one".into());
        }
        return Ok(point_geometry(&c::point(result), 1));
    }
    if tool == "Vector" {
        let a = get_point(0)?;
        let v = c::sub(&get_point(1)?, &a);
        return arrow(a, v, 1);
    }
    if tool == "VectorComponents" {
        return arrow(zero, scalars.to_vec().try_into().map_err(|_| invalid)?, 1);
    }
    if tool == "BaryVector" {
        let frame = Frame::new(points)?;
        let world = proj::apply(&frame.h, &four(scalars)?);
        if !world[3].is_zero() {
            return Err("undefined: vector weights must sum to zero".into());
        }
        return arrow(zero, std::array::from_fn(|i| world[i].clone()), 1);
    }
    let (u, m) = vectors.first().ok_or(invalid)?;
    match tool {
        "FrameCoordinates" => {
            let frame = Frame::new(points)?;
            let world = [u[0].clone(), u[1].clone(), u[2].clone(), Complex::zero()];
            Ok(json!({"coordinates":raw(&proj::apply(&frame.inv,&world)),"vector":true}))
        }
        "VectorConjugate" => arrow(zero, std::array::from_fn(|i| u[i].conjugate()), *m),
        "VectorAt" => arrow(get_point(0)?, u.clone(), *m),
        "Translate" => {
            if *m != 1 {
                return Err("undefined: displacement expected".into());
            }
            Ok(point_geometry(&c::point(c::add(&get_point(0)?, u)), 1))
        }
        "Scale" => arrow(zero, c::scale(u, scalars.first().ok_or(invalid)?), *m),
        "Length" => {
            if u.iter().any(|x| !x.im.is_zero()) {
                return Err("undefined: real vector required".into());
            }
            let length = Complex {
                re: c::dot(u, u).re.sqrt_checked()?,
                im: crate::radical::Real::zero(),
            };
            Ok(measure(length, *m))
        }
        _ => {
            let (v, n) = vectors.get(1).ok_or(invalid)?;
            if tool == "Dot" {
                return Ok(measure(c::dot(u, v), m + n));
            }
            if tool == "Cross" {
                return arrow(zero, c::cross(u, v), m + n);
            }
            if m != n {
                return Err("undefined: mismatched vector dimensions".into());
            }
            let w = match (tool, scalars) {
                ("Add", []) => c::add(u, v),
                ("Subtract", []) => c::sub(u, v),
                ("Combine", [s, t]) => c::add(&c::scale(u, s), &c::scale(v, t)),
                _ => return Err(invalid.into()),
            };
            arrow(zero, w, *m)
        }
    }
}
