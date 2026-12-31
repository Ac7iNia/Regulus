use super::*;
use crate::triangle::Triangle;
use std::array::from_fn;

const INVALID: &str = "undefined: invalid triangle arguments";

fn index(scalars: &[Complex]) -> Result<usize, String> {
    let [number] = scalars else {
        return Err(INVALID.into());
    };
    if !number.im.is_zero() {
        return Err(INVALID.into());
    }
    number
        .re
        .to_string()
        .parse()
        .map_err(|_| "undefined: triangle index must be positive".into())
}

pub(super) fn construct(
    tool: &str,
    points: &[Point],
    lines: &[Line],
    scalars: &[Complex],
) -> Result<Value, String> {
    let vertices = points.get(..3).ok_or(INVALID)?;
    let tri = Triangle::new(vertices)?;
    let point = || points.get(3).ok_or(INVALID);
    let triple =
        || -> Result<c::V3, String> { scalars.to_vec().try_into().map_err(|_| INVALID.into()) };
    let make_point = |x: c::V3| -> Result<Value, String> {
        let mut value = point_geometry(&tri.point(&x)?, 1);
        value["triangleWeights"] = coordinates(&x);
        Ok(value)
    };
    match tool {
        "Triangle" => Ok(
            json!({"kind":"triangle","points":vertices.iter().map(|p|coordinates(p.coordinates())).collect::<Vec<_>>(),
            "coordinates":coordinates(tri.plane.coordinates()),"sideSquares":tri.squares.iter().map(|x|x.re.to_string()).collect::<Vec<_>>()}),
        ),
        "TrianglePoint" => make_point(triple()?),
        "TriangleLine" => Ok(line_value(&tri.line(&triple()?)?)),
        "TriangleCenter" => make_point(tri.center(index(scalars)?)?),
        "TriangleBrocard1" | "TriangleBrocard2" if points.len() == 3 && scalars.is_empty() => {
            // First: (a²c² : b²a² : c²b²). Reversing the cycle gives the
            // other point. Neither is a symmetric ETC center.
            let step = if tool == "TriangleBrocard1" { 2 } else { 1 };
            let s = &tri.squares;
            make_point(from_fn(|i| s[i].mul(&s[(i + step) % 3])))
        }
        "TriangleAreaVector" | "TriangleReverseAreaVector"
            if points.len() == 3 && scalars.is_empty() =>
        {
            let k = if tool == "TriangleAreaVector" {
                "1/2"
            } else {
                "-1/2"
            };
            let v = c::scale(&tri.oriented_normal(), &Complex::parse(k, "0")?);
            vectors::arrow(from_fn(|_| Complex::zero()), v, 2)
        }
        "TriangleIsogonal" => make_point(tri.isogonal(&tri.coordinates(point()?)?)?),
        "TriangleCoordinates" => {
            let weights = if let Some(l) = lines.first() {
                let (a, b) = l.basis();
                c::cross(&tri.coordinates(a)?, &tri.coordinates(b)?)
            } else {
                tri.coordinates(point()?)?
            };
            let entries = canonical(&weights)
                .iter()
                .map(|x| [raw_complex(x)])
                .collect::<Vec<_>>();
            Ok(json!({"kind":"matrix","matrix":{"dimension":0,"entries":entries},"points":[]}))
        }
        "TriangleSide" => match index(scalars)? {
            i @ 1..=3 => Ok(measure(tri.side(i - 1)?, 1)),
            _ => Err("undefined: triangle side index 1..3".into()),
        },
        "TriangleArea" => Ok(measure(tri.area()?, 2)),
        "TriangleCubic" => {
            let terms = tri.cubic(index(scalars)?)?;
            let plane = tri.plane.coordinates();
            let equation = |powers: [u8; 4], z: &Complex| json!({"powers":powers,"coefficient":z.re.to_string()});
            let linear: Vec<_> = plane
                .iter()
                .enumerate()
                .filter(|(_, c)| !c.is_zero())
                .map(|(i, z)| equation(from_fn(|j| (i == j) as u8), z))
                .collect();
            let cubic: Vec<_> = terms
                .iter()
                .map(|(&powers, z)| equation(powers, z))
                .collect();
            // Exact coefficients and rendering approximations never share a field.
            let preview = plane
                .iter()
                .chain(terms.values())
                .map(|z| z.re.to_f64().filter(|x| x.is_finite()))
                .collect::<Option<Vec<_>>>();
            Ok(
                json!({"kind":"curve","points":[],"plane":coordinates(plane),"preview":preview,
                "polynomial":[{"degree":1,"terms":linear},{"degree":3,"terms":cubic}]}),
            )
        }
        _ => Err(INVALID.into()),
    }
}
