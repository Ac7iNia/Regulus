use super::*;
use crate::twisted_cubic::Cubic;

const INVALID: &str = "unsupported: invalid cubic arguments";

pub(super) fn result(curve: Cubic) -> Result<Value, String> {
    let affine = curve.affine_type();
    let entries = curve
        .matrix
        .iter()
        .flatten()
        .map(raw_complex)
        .collect::<Vec<_>>();
    // Approximate coefficients are for the display sampler only. The
    // defining matrix is retained over the original exact field.
    let preview = affine.and_then(|_| {
        curve
            .matrix
            .iter()
            .flatten()
            .map(|z| z.re.to_f64().filter(|x| x.is_finite()))
            .collect::<Option<Vec<_>>>()
    });
    Ok(
        json!({"kind":"curve","points":[],"cubic":{"entries":entries,"affineType":affine},"preview":preview}),
    )
}

pub(super) fn construct(
    tool: &str,
    request: &Value,
    points: &[Point],
    lines: &[Line],
    planes: &[Plane],
    scalars: &[Complex],
) -> Result<Value, String> {
    if matches!(tool, "TwistedCubic" | "OrthogonalCubic") {
        let curve = if tool == "TwistedCubic" {
            Cubic::through(points)?
        } else {
            Cubic::from_legacy_frame(points)?
        };
        return result(curve);
    }
    let rows = request["coefficients"]
        .as_array()
        .filter(|v| v.len() == 16)
        .ok_or(INVALID)?;
    let mut matrix = std::array::from_fn(|_| std::array::from_fn(|_| Complex::zero()));
    for (z, v) in matrix.iter_mut().flatten().zip(rows) {
        *z = parse_complex(v)?
    }
    if tool == "ConjugateCubic" {
        for z in matrix.iter_mut().flatten() {
            *z = z.conjugate();
        }
        return result(Cubic::new(matrix)?);
    }
    let curve = Cubic::new(matrix)?;
    if tool == "FixedTwistedCubic" {
        return result(curve);
    }
    let p = || points.first().ok_or(INVALID);
    match tool {
        "CubicPoint" | "CubicIdealPoint" => {
            let parameter = match scalars {
                [t] => [Complex::one(), t.clone()],
                [s, t] => [s.clone(), t.clone()],
                _ => return Err(INVALID.into()),
            };
            let point = curve.point(&parameter)?;
            if tool == "CubicIdealPoint" && !point.is_at_infinity() {
                return Err("undefined: not a cubic ideal point".into());
            }
            Ok(point_geometry(&point, 1))
        }
        "CubicCrossRatio" => Ok(measure(curve.cross_ratio(points)?, 0)),
        "Tangent" => Ok(line_value(&curve.tangent(p()?)?)),
        "Asymptote" => {
            let point = p()?;
            if !point.is_at_infinity() {
                return Err("undefined: not a cubic ideal point".into());
            }
            let tangent = curve.tangent(point)?;
            let (a, b) = tangent.basis();
            if a.is_at_infinity() && b.is_at_infinity() {
                return Err("undefined: repeated cubic ideal point".into());
            }
            Ok(line_value(&tangent))
        }
        "OsculatingPlane" => {
            curve.parameter(p()?)?;
            plane_value(&curve.plane(p()?)?)
        }
        "NullPlane" => plane_value(&curve.plane(p()?)?),
        "NullPole" => Ok(point_geometry(
            &curve.pole(planes.first().ok_or(INVALID)?)?,
            1,
        )),
        "NullLine" => Ok(line_value(
            &curve.polar_line(lines.first().ok_or(INVALID)?)?,
        )),
        "CubicQuadric" => {
            let [index] = scalars else {
                return Err(INVALID.into());
            };
            let index = (1..=3)
                .find(|i| index == &Complex::parse(&i.to_string(), "0").unwrap())
                .ok_or("undefined: invalid cubic index")?;
            quadric_value(&curve.quadric(index)?)
        }
        _ => Err(INVALID.into()),
    }
}
