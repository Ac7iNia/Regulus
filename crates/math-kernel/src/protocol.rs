mod angles;
mod apex;
mod conics;
mod cubic;
mod isoconjugation;
mod isogonal_line;
mod landmarks;
mod line_geometry;
mod matrices;
#[cfg(target_arch = "wasm32")]
pub(crate) use matrices::indexed::evaluate as evaluate_indexed;
#[cfg(target_arch = "wasm32")]
pub(crate) use matrices::sparse::packed::evaluate as evaluate_sparse;
mod octad;
mod quadrics;
mod symmetry;
mod tetra_quartics;
mod triangle;
mod vectors;
use crate::constructions as c;
use crate::geometry::*;
use crate::projective::{self as proj, Polarity};
use crate::scalar::Complex;
use crate::tetrahedron::Frame;
use serde_json::{json, Value};

fn vector(value: &Value) -> Result<Vector4, String> {
    let values = value
        .as_array()
        .filter(|v| v.len() == 4)
        .ok_or("unsupported: expected four homogeneous coordinates")?;
    let parsed: Result<Vec<_>, _> = values
        .iter()
        .map(|v| {
            if let Some(re) = v.as_str() {
                Complex::parse(re, "0")
            } else {
                let pair = v
                    .as_array()
                    .filter(|p| p.len() == 2)
                    .ok_or("unsupported: complex coordinate requires [re, im] strings")?;
                Complex::parse(
                    pair[0]
                        .as_str()
                        .ok_or("unsupported: real part must be a string")?,
                    pair[1]
                        .as_str()
                        .ok_or("unsupported: imaginary part must be a string")?,
                )
            }
        })
        .collect();
    parsed?
        .try_into()
        .map_err(|_| "unsupported: expected four coordinates".into())
}

fn point(v: &Value) -> Result<Point, String> {
    Point::new(vector(v)?)
}
fn plane(v: &Value) -> Result<Plane, String> {
    Plane::new(vector(v)?)
}
fn line(v: &Value) -> Result<Line, String> {
    let pair = v
        .as_array()
        .filter(|p| p.len() == 2)
        .ok_or("unsupported: line requires two points")?;
    Line::through(point(&pair[0])?, point(&pair[1])?)
}
fn coordinates(v: &[Complex]) -> Value {
    json!(canonical(v)
        .iter()
        .map(|c| [c.re.to_string(), c.im.to_string()])
        .collect::<Vec<_>>())
}
fn raw_complex(v: &Complex) -> Value {
    json!([v.re.to_string(), v.im.to_string()])
}
fn algebraic_real(v: &[Complex]) -> bool {
    v.iter().all(|x| x.im.is_zero()) && v.iter().any(|x| x.re.has_algebraic_base())
}
// A constructed affine point or homogeneous equation already has an
// exact representative. Avoid increasing its degree/size just to print
// the first nonzero entry as 1. Explicit normalization stays separate.
fn construction_coordinates(v: &[Complex]) -> Value {
    if algebraic_real(v) {
        Value::Array(v.iter().map(raw_complex).collect())
    } else {
        coordinates(v)
    }
}
fn attached_point(p: Point) -> Value {
    let coords = construction_coordinates(p.coordinates());
    json!({"kind":"point","coordinates":coords,"points":[coords]})
}
pub(crate) fn measure(z: Complex, dim: i64) -> Value {
    let approx = if z.im.is_zero() { z.re.to_f64() } else { None };
    json!({"kind":"scalar","points":[],"measure":{"value":raw_complex(&z),"dimension":dim,"approximation":approx}})
}
fn parse_complex(value: &Value) -> Result<Complex, String> {
    if let Some(text) = value.as_str() {
        return Complex::parse(text, "0");
    }
    let pair = value
        .as_array()
        .filter(|p| p.len() == 2)
        .ok_or("unsupported: complex pair required")?;
    Complex::parse(
        pair[0]
            .as_str()
            .ok_or("unsupported: scalar string required")?,
        pair[1]
            .as_str()
            .ok_or("unsupported: scalar string required")?,
    )
}
fn line_value(line: &Line) -> Value {
    let (a, b) = line.basis();
    let points = match c::line_basis(line) {
        Ok((origin, direction)) => vec![
            coordinates(c::point(origin.clone()).coordinates()),
            coordinates(c::point(c::add(&origin, &direction)).coordinates()),
        ],
        Err(_) => vec![coordinates(a.coordinates()), coordinates(b.coordinates())],
    };
    json!({"kind":"line","points":points,"plucker":coordinates(&line.plucker())})
}
fn plucker_value(entries: &[Complex], frame: Option<&Frame>) -> Result<Value, String> {
    let local = proj::plucker_line(entries)?;
    let world = match frame {
        Some(f) => f.line(&local)?,
        None => local,
    };
    if !entries.iter().any(|v| v.re.extended_base() || v.im.extended_base()) {
        return Ok(line_value(&world));
    }
    // Two independent rows of the verified skew matrix already span the line.
    // Keep the homogeneous chart to avoid expanding inverses just for display.
    let (a, b) = world.basis();
    let raw = |v: &[Complex]| Value::Array(v.iter().map(raw_complex).collect());
    let plucker = match frame {
        Some(_) => raw(&world.plucker()),
        None => raw(entries),
    };
    Ok(json!({"kind":"line","points":[raw(a.coordinates()),raw(b.coordinates())],"plucker":plucker}))
}
fn plane_value(plane: &Plane) -> Result<Value, String> {
    let points = match c::plane_patch(plane) {
        Ok(points) => points
            .iter()
            .map(|p| coordinates(p.coordinates()))
            .collect::<Vec<_>>(),
        Err(_) => c::nullspace(vec![plane.coordinates().to_vec()], 4)
            .iter()
            .map(|p| coordinates(p))
            .collect(),
    };
    Ok(json!({"kind":"plane","coordinates":coordinates(plane.coordinates()),"points":points}))
}
fn sphere_value(s: c::Sphere) -> Value {
    // In centered coordinates the form is diag(1, 1, 1, -r²).
    // sphere_squared enforces r² != 0, including over the complex field.
    let center = coordinates(s.center.coordinates());
    json!({"kind":"sphere","center":center,"points":[center],"radiusSquared":raw_complex(&s.radius_squared),"coefficients":coordinates(&s.coefficients),"rank":4})
}
fn circle_value(circle: c::Circle) -> Value {
    let mut value = sphere_value(circle.sphere);
    value["kind"] = json!("circle");
    value["plane"] = coordinates(circle.plane.coordinates());
    value
}
fn point_geometry(p: &Point, multiplicity: usize) -> Value {
    let coords = coordinates(p.coordinates());
    json!({"kind":"point","coordinates":coords,"points":[coords],"multiplicity":multiplicity})
}
fn check_path_domain(line: &Line, p: &Point, extent: &Value) -> Result<(), String> {
    if extent != "segment" && extent != "ray" {
        return Ok(());
    }
    if p.is_at_infinity() {
        return Err("undefined: parameter outside path domain".into());
    }
    let (origin, d) = c::line_basis(line)?;
    let position = c::affine(p)?;
    let axis = (0..3).find(|&i| !d[i].is_zero()).unwrap();
    let t = position[axis].sub(&origin[axis]).div(&d[axis])?;
    if !t.im.is_zero()
        || t.re < crate::radical::Real::zero()
        || extent == "segment" && t.re > crate::radical::Real::one()
    {
        return Err("undefined: parameter outside path domain".into());
    }
    Ok(())
}
// On a common carrier use the first path's affine parameter. A singleton
// intersection must be the left or right endpoint of the first interval.
fn coincident_paths(a: &Line, b: &Line, e: &Value, f: &Value) -> Result<Value, String> {
    use crate::radical::Real;
    if (e != "segment" && e != "ray") || (f != "segment" && f != "ray") {
        return Err("non-unique: coincident intersection".into());
    }
    let (p, q) = a.basis();
    let (r, s) = b.basis();
    if [p, q, r, s]
        .iter()
        .any(|v| v.is_at_infinity() || !v.is_real())
    {
        return Err("unsupported: ordered finite real endpoints required".into());
    }
    let (origin, d) = c::line_basis(a)?;
    let axis = (0..3).find(|&i| !d[i].is_zero()).unwrap();
    let parameter = |v| -> Result<Real, String> {
        Ok(c::affine(v)?[axis].sub(&origin[axis]).div(&d[axis])?.re)
    };
    let (x, y) = (parameter(r)?, parameter(s)?);
    let right = y > x;
    if f == "segment" || !right {
        let hi = if right { &y } else { &x };
        if hi == &Real::zero() {
            return Ok(point_geometry(p, 1));
        }
        if hi < &Real::zero() {
            return Err("undefined: disjoint path domains".into());
        }
    }
    if e == "segment" && (f == "segment" || right) {
        let lo = if right { &x } else { &y };
        if lo == &Real::one() {
            return Ok(point_geometry(q, 1));
        }
        if lo > &Real::one() {
            return Err("undefined: disjoint path domains".into());
        }
    }
    Err("non-unique: overlapping path domains".into())
}
fn intersection_result(
    line: &Line,
    roots: Vec<c::QuadricSolution>,
    index: usize,
    request: &Value,
) -> Result<Value, String> {
    let entries = roots
        .iter()
        .map(|root| {
            json!({
                "coordinates": coordinates(root.point.coordinates()),
                "multiplicity": root.multiplicity,
                "branches": root.branches,
                "reality": if root.point.is_real() { "real" } else { "non-real" },
                "location": if root.point.is_at_infinity() { "at-infinity" } else { "finite" },
                "admissible": check_path_domain(line, &root.point, &request["extent"]).is_ok()
            })
        })
        .collect::<Vec<_>>();
    let root = roots.iter().find(|r| r.branches.contains(&index));
    let state = match root {
        None => "absent",
        Some(r) if check_path_domain(line, &r.point, &request["extent"]).is_err() => {
            "outside-domain"
        }
        Some(r) if r.multiplicity == 2 && index == 2 => "merged",
        Some(_) => "selected",
    };
    if request["includeSolutions"] == true {
        let selected = root.filter(|_| state == "selected").map(|r| {
            let mut value = point_geometry(&r.point, r.multiplicity);
            value["branch"] = json!({"index":index,"rule":"quadratic-formula"});
            value
        });
        return Ok(
            json!({"selected":selected,"selectedBranch":index,"selectionState":state,"solutionSet":{"domain":"complex-projective-carrier","continuity":"not-tracked","entries":entries}}),
        );
    }
    match state {
        "absent" => return Err("undefined: no selected intersection".into()),
        "merged" => return Err("undefined: merged branch".into()),
        "outside-domain" => return Err("undefined: parameter outside path domain".into()),
        _ => {}
    }
    let root = root.unwrap();
    let mut value = point_geometry(&root.point, root.multiplicity);
    value["branch"] = json!({"index":index,"rule":"quadratic-formula"});
    Ok(value)
}
fn four(values: &[Complex]) -> Result<Vector4, String> {
    values
        .to_vec()
        .try_into()
        .map_err(|_| "unsupported: four coordinates required".into())
}
fn feature_tool(tool: &str) -> bool {
    matches!(
        tool,
        "BaryPoint" | "BaryPlane" | "BaryLine" | "BaryQuadric" | "Measure"
    )
}
fn quadric_value(values: &[Complex]) -> Result<Value, String> {
    if values.len() != 10 {
        return Err("unsupported: ten quadric coefficients required".into());
    }
    if values.iter().all(Complex::is_zero) {
        return Err("undefined: all-zero quadric".into());
    }
    Ok(
        json!({"kind":"quadric","points":[],"coefficients":coordinates(values),"quadratic":quadrics::signature(values)?,"rank":c::quadric_rank(values)}),
    )
}
fn quadric_input(request: &Value) -> Result<Vec<Complex>, String> {
    let q = request["coefficients"]
        .as_array()
        .filter(|v| v.len() == 10)
        .ok_or("unsupported: ten quadric coefficients required")?
        .iter()
        .map(parse_complex)
        .collect::<Result<Vec<_>, _>>()?;
    if q.iter().all(Complex::is_zero) {
        return Err("undefined: all-zero quadric".into());
    }
    Ok(q)
}
fn construct(request: &Value) -> Result<Value, String> {
    let ps: Vec<Point> = request["points"]
        .as_array()
        .map(|v| v.iter().map(point).collect::<Result<Vec<_>, _>>())
        .transpose()?
        .unwrap_or_default();
    let ls: Vec<Line> = request["lines"]
        .as_array()
        .map(|v| v.iter().map(line).collect::<Result<Vec<_>, _>>())
        .transpose()?
        .unwrap_or_default();
    let planes: Vec<Plane> = request["planes"]
        .as_array()
        .map(|v| v.iter().map(plane).collect::<Result<Vec<_>, _>>())
        .transpose()?
        .unwrap_or_default();
    let tool = request["tool"].as_str().unwrap_or("");
    let frame = if matches!(
        tool,
        "BaryPoint"
            | "NormalizedBaryPoint"
            | "BaryPlane"
            | "BaryLine"
            | "Measure"
            | "BaryQuadric"
            | "FrameCoordinates"
            | "TetraMetrics"
            | "Isoconjugation"
            | "Isoconjugate"
            | "IsoconjugateLine"
            | "IsoconjugatePlane"
            | "PivotQuartic"
            | "ComplexQuartic"
            | "PivotSeptic"
            | "Isogonal"
            | "IsogonalLine"
            | "IsogonalPlane"
            | "Isotomic"
            | "Symmedian"
            | "IsogonalCircumcenter"
            | "Centroid"
            | "Circumcenter"
            | "Incenter"
            | "Insphere"
            | "Circumsphere"
            | "MongePoint"
            | "FaceCenter"
            | "Altitude"
            | "Frame"
    ) {
        Some(Frame::new(ps.get(..4).unwrap_or(&[]))?)
    } else {
        None
    };
    let mut scalars = vec![];
    let mut dimension = None;
    for x in request["scalars"].as_array().into_iter().flatten() {
        if let (Some(f), true) = (&frame, feature_tool(tool)) {
            let (z, d) = if let Some(source) = x.as_str() {
                let v = crate::feature::evaluate(f, source)?;
                (
                    Complex {
                        re: v.value,
                        im: crate::radical::Real::zero(),
                    },
                    v.dimension,
                )
            } else {
                (parse_complex(x)?, 0)
            };
            if (!z.is_zero() || tool == "Measure")
                && dimension.replace(d).is_some_and(|prev| prev != d)
            {
                return Err("undefined: invalid weight dimensions".into());
            }
            scalars.push(z);
        } else {
            scalars.push(parse_complex(x)?);
        }
    }
    if let Some(kind) = tool.strip_prefix("TetraQuartic:") {
        return tetra_quartics::construct(kind, &ps);
    }
    if let Some(kind) = tool.strip_prefix("SpecialApex:") {
        return apex::construct(kind, &ps, &scalars);
    }
    if let Some(op) = tool.strip_prefix("Klein:") {
        return line_geometry::construct(op, request, &ps, &ls, &planes, &scalars);
    }
    if let Some(op) = tool.strip_prefix("Symmetry:") {
        return symmetry::construct(op, request, &ps, &ls, &planes, &scalars);
    }
    if tool == "FixedConic" {
        return conics::fixed(&scalars, &request["indices"]);
    }
    if matches!(
        tool,
        "ConicPoints" | "ConicLines" | "Ellipse" | "Hyperbola" | "Parabola"
    ) {
        return conics::construct(tool, &ps, &ls);
    }
    if tool.starts_with("Triangle") {
        return triangle::construct(tool, &ps, &ls, &scalars);
    }
    if matches!(
        tool,
        "TwistedCubic"
            | "FixedTwistedCubic"
            | "ConjugateCubic"
            | "OrthogonalCubic"
            | "OsculatingPlane"
            | "NullPlane"
            | "NullPole"
            | "NullLine"
            | "Tangent"
            | "Asymptote"
            | "CubicPoint"
            | "CubicCrossRatio"
            | "CubicQuadric"
            | "CubicIdealPoint"
    ) {
        return cubic::construct(tool, request, &ps, &ls, &planes, &scalars);
    }
    let operation = tool.strip_prefix("Bary").unwrap_or(tool);
    if matches!(
        operation,
        "PointMatrix"
            | "PointFromMatrix"
            | "PlaneMatrix"
            | "LineMatrix"
            | "QuadricMatrix"
            | "SphereMatrix"
            | "PlaneFromMatrix"
            | "LineFromMatrix"
            | "QuadricFromMatrix"
    ) {
        let count = if tool == operation { 0 } else { 4 };
        if !scalars.is_empty() || ps.len() != count + usize::from(operation == "PointMatrix") {
            return Err("unsupported: invalid geometry matrix arguments".into());
        }
        let basis = (tool != operation)
            .then(|| Frame::new(&ps[..count]))
            .transpose()?;
        return matrices::geometry(
            operation,
            request,
            basis.as_ref(),
            &ps[count..],
            &planes,
            &ls,
        );
    }
    if operation == "Projectivity" || operation == "ProjectiveFrame" {
        let (basis, points) = if tool != operation {
            let anchors = ps
                .get(..4)
                .ok_or("unsupported: missing projectivity frame")?;
            (Some(Frame::new(anchors)?), &ps[4..])
        } else {
            (None, ps.as_slice())
        };
        return matrices::projectivity(operation, points, basis.as_ref());
    }
    if operation.starts_with("Transform") {
        let (basis, targets) = if tool != operation {
            let vertices = ps
                .get(..4)
                .ok_or("unsupported: missing transformation frame")?;
            (Some(Frame::new(vertices)?), &ps[4..])
        } else {
            (None, ps.as_slice())
        };
        return matrices::transform(operation, request, basis.as_ref(), targets, &planes, &ls);
    }
    if tool.starts_with("Matrix") {
        return matrices::construct(tool, request, &scalars);
    }
    if matches!(
        tool,
        "Vector"
            | "AffineCombination"
            | "VectorComponents"
            | "BaryVector"
            | "VectorConjugate"
            | "VectorAt"
            | "Translate"
            | "Scale"
            | "Length"
            | "Dot"
            | "Cross"
            | "Add"
            | "Subtract"
            | "Combine"
    ) || tool == "FrameCoordinates" && request["vectors"].get(0).is_some()
    {
        return vectors::construct(tool, request, &ps, &scalars);
    }
    let p = |i| {
        ps.get(i)
            .ok_or("unsupported: point argument missing".to_string())
    };
    let l = |i| {
        ls.get(i)
            .ok_or("unsupported: line argument missing".to_string())
    };
    let pi = |i| {
        planes
            .get(i)
            .ok_or("unsupported: plane argument missing".to_string())
    };
    let s = |i| {
        scalars
            .get(i)
            .ok_or("unsupported: scalar argument missing".to_string())
    };
    let sphere = |i: usize| -> Result<c::Sphere, String> {
        let v = &request["spheres"][i];
        c::sphere_squared(&point(&v["center"])?, parse_complex(&v["radiusSquared"])?)
    };
    let circle = |i: usize| -> Result<c::Circle, String> {
        let value = &request["circles"][i];
        Ok(c::Circle {
            sphere: c::sphere_squared(
                &point(&value["center"])?,
                parse_complex(&value["radiusSquared"])?,
            )?,
            plane: plane(&value["plane"])?,
        })
    };
    let branch = || -> Result<usize, String> {
        let value = s(0)?;
        if !value.im.is_zero() {
            return Err("undefined: branch must be 1 or 2".into());
        }
        match value.re.to_string().as_str() {
            "1" => Ok(1),
            "2" => Ok(2),
            _ => Err("undefined: branch must be 1 or 2".into()),
        }
    };
    if let Some(f) = frame {
        crate::radical::Real::common_field(
            f.vertices
                .iter()
                .flatten()
                .chain(scalars.iter())
                .flat_map(|v| [&v.re, &v.im]),
        )?;
        let point_result = |p: Point| Ok(point_geometry(&p, 1));
        let fixed = if tool.starts_with("Isoconjug")
            || matches!(tool, "PivotQuartic" | "ComplexQuartic" | "PivotSeptic")
        {
            Some(ps.get(4).ok_or("undefined: expected a fixed point")?)
        } else {
            None
        };
        let pole = || isoconjugation::pole(&f, fixed);
        return match tool {
            "Frame" => Ok(
                json!({"kind":"tetrahedron","points":ps.iter().take(4).map(|p|coordinates(p.coordinates())).collect::<Vec<_>>()}),
            ),
            "Measure" => Ok(
                json!({"kind":"scalar","points":[],"measure":{"value":raw_complex(s(0)?),"dimension":dimension.unwrap_or(0),"approximation":s(0)?.re.to_f64()}}),
            ),
            "Isoconjugation" => Ok(json!({"pole": coordinates(&pole()?)})),
            "PivotQuartic" => isoconjugation::quartic(&f, &pole()?, Some(l(0)?), &[]),
            "ComplexQuartic" => isoconjugation::quartic(&f, &pole()?, None, &scalars),
            "PivotSeptic" => {
                isoconjugation::septic(&f, &pole()?, ps.get(5).ok_or("undefined: expected pivot")?)
            }
            "IsogonalLine" | "IsoconjugateLine" => isogonal_line::image(&f, l(0)?, &pole()?),
            "IsogonalPlane" | "IsoconjugatePlane" => {
                // Pull back the source plane by the isogonal involution
                // on the open torus. An absent coefficient contributes a
                // common coordinate factor, not a component of the image.
                let source = pi(0)?;
                let mut weights = f.plane_coordinates(source);
                for (w, factor) in weights.iter_mut().zip(pole()?) {
                    *w = w.mul(&factor).checked()?;
                }
                if weights.iter().filter(|w| !w.is_zero()).count() < 2 {
                    return Err("undefined: isogonal face contracts to vertex".into());
                }
                let weights = canonical(&weights);
                let preview = weights
                    .iter()
                    .map(c::display_scalar)
                    .collect::<Result<Vec<_>, _>>()
                    .ok();
                Ok(json!({
                    "coefficients":weights.iter().map(raw_complex).collect::<Vec<_>>(),
                    "infinity":source.equivalent(&StandardContext::infinity_plane()),
                    "preview":preview,
                }))
            }
            "Isogonal" | "Isoconjugate" | "Isotomic" | "Symmedian" | "IsogonalCircumcenter" => {
                let weights = if tool == "Symmedian" {
                    std::array::from_fn(|_| Complex::one())
                } else if tool == "IsogonalCircumcenter" {
                    f.point_coordinates(&f.circumsphere()?.center)
                } else {
                    f.point_coordinates(
                        ps.get(if fixed.is_some() { 5 } else { 4 })
                            .ok_or("undefined: expected a point")?,
                    )
                };
                // Cubic representative extends to a single vanishing weight.
                if weights.iter().filter(|w| w.is_zero()).count() > 1 {
                    return Err("undefined: conjugation is indeterminate on an edge".into());
                }
                let factors = if tool == "Isotomic" {
                    std::array::from_fn(|_| Complex::one())
                } else {
                    pole()?
                };
                let image = std::array::from_fn(|i| {
                    let factor = factors[i].clone();
                    weights
                        .iter()
                        .enumerate()
                        .filter(|(j, _)| *j != i)
                        .fold(factor, |a, (_, b)| a.mul(b))
                });
                point_result(f.point(&image)?)
            }
            "TetraMetrics" => Ok(crate::measurements::metrics(&f)),
            "FrameCoordinates" => {
                if let Some(x) = ps.get(4) {
                    let weights = f.point_coordinates(x);
                    // coordinates() rescales by the first nonzero coefficient.
                    // Serialize the sum-one representative without rescaling.
                    let normalized = Frame::normalized_weights(&weights)?
                        .map(|v| v.iter().map(raw_complex).collect::<Vec<_>>());
                    return Ok(
                        json!({"coordinates":coordinates(&weights),"normalized":normalized}),
                    );
                }
                let values = if let Some(plane) = planes.first() {
                    coordinates(&f.plane_coordinates(plane))
                } else if request["coefficients"].is_array() {
                    coordinates(&proj::pullback(&quadric_input(request)?, &f.h)?)
                } else {
                    coordinates(&f.line_coordinates(l(0)?)?)
                };
                Ok(json!({"coordinates":values}))
            }
            "BaryQuadric" => quadric_value(&proj::pullback(&scalars, &f.inv)?),
            "BaryPoint" | "NormalizedBaryPoint" => {
                let weights = four(&scalars)?;
                if tool == "NormalizedBaryPoint"
                    && weights.iter().fold(Complex::zero(), |s, w| s.add(w)) != Complex::one()
                {
                    return Err("undefined: normalized weights must sum to one".into());
                }
                let mut result = point_geometry(&f.point(&weights)?, 1);
                // Only a finite real point has draggable sum-one real weights.
                // Failure to normalize must not invalidate the projective point.
                if let Ok(Some(w)) = Frame::normalized_weights(&weights) {
                    if w.iter().all(|z| z.im.is_zero()) {
                        result["affineWeights"] = json!(w.map(|z| z.re.to_string()));
                    }
                }
                Ok(result)
            }
            "BaryPlane" => plane_value(&f.plane(&four(&scalars)?)?),
            "BaryLine" => plucker_value(&scalars, Some(&f)),
            "Centroid" => point_result(f.centroid()?),
            "Circumcenter" => point_result(f.circumsphere()?.center),
            "Circumsphere" => Ok(sphere_value(f.circumsphere()?)),
            "Incenter" => point_result(f.incenter()?),
            "Insphere" => Ok(sphere_value(f.insphere()?)),
            "MongePoint" => point_result(f.monge()?),
            "FaceCenter" => point_result(f.face_center(crate::tetrahedron::index(s(0)?)?)?),
            "Altitude" => Ok(line_value(&f.altitude(crate::tetrahedron::index(s(0)?)?)?)),
            _ => Err("unsupported: frame operation".into()),
        };
    }
    match tool {
        "PointCoordinates" => {
            let x = p(0)?;
            let affine = if x.is_at_infinity() {
                None
            } else {
                Some(c::affine(x)?.map(|z| raw_complex(&z)))
            };
            Ok(json!({"coordinates":coordinates(x.coordinates()),"affine":affine}))
        }
        "PolygonArea" => Ok(measure(crate::invariants::area(&ps)?, 2)),
        "CrossRatio" if planes.len() == 4 => Ok(measure(crate::invariants::planes(&planes)?, 0)),
        "CrossRatio" if ls.len() == 4 => Ok(measure(crate::invariants::lines(&ls)?, 0)),
        "CrossRatio" if planes.len() == 1 => Ok(measure(
            crate::invariants::conic(&ps, pi(0)?, &quadric_input(request)?)?,
            0,
        )),
        "CrossRatio" => Ok(measure(proj::cross_ratio(p(0)?, p(1)?, p(2)?, p(3)?)?, 0)),
        "LineDirection" => {
            let (v, _) = vectors::read(&request["vectors"][0])?;
            crate::radical::Real::common_field(
                v.iter()
                    .chain(p(0)?.coordinates())
                    .flat_map(|z| [&z.re, &z.im]),
            )?;
            let [x, y, z] = v;
            if p(0)?.is_at_infinity() {
                return Err("undefined: finite affine point required".into());
            }
            let dir = Point::new([x, y, z, Complex::zero()])
                .map_err(|_| "undefined: zero direction vector")?;
            Ok(line_value(&Line::through(p(0)?.clone(), dir)?))
        }
        "HomogeneousPoint" => {
            let p = Point::new(four(&scalars)?)?;
            let mut value = point_geometry(&p, 1);
            if !p.is_at_infinity() && p.is_real() {
                if let Ok(v) = c::affine(&p) {
                    value["affinePosition"] = json!(v.map(|z| z.re.to_string()));
                }
            }
            Ok(value)
        }
        "HomogeneousPlane" => plane_value(&Plane::new(four(&scalars)?)?),
        "PluckerLine" => plucker_value(&scalars, None),
        "RealLinePatch" => {
            let coordinates = canonical(&l(0)?.plucker());
            if coordinates.iter().any(|x| !x.im.is_zero()) {
                return Err("unsupported: non-real line".into());
            }
            let real = proj::plucker_line(&coordinates)?;
            c::line_basis(&real)?;
            Ok(line_value(&real))
        }
        "QuadricForm" => quadric_value(&scalars),
        // Standard real structure acts in the fixed world basis, before
        // any choice of affine patch or passive frame coordinates.
        "Conjugate" => {
            let bar = |v: &Vector4| std::array::from_fn(|i| v[i].conjugate());
            match (ps.as_slice(), ls.as_slice(), planes.as_slice()) {
                ([x], [], []) => Ok(point_geometry(&Point::new(bar(x.coordinates()))?, 1)),
                ([], [line], []) => {
                    let (a, b) = line.basis();
                    Ok(line_value(&Line::through(
                        Point::new(bar(a.coordinates()))?,
                        Point::new(bar(b.coordinates()))?,
                    )?))
                }
                ([], [], [plane]) => plane_value(&Plane::new(bar(plane.coordinates()))?),
                ([], [], []) => quadric_value(
                    &quadric_input(request)?
                        .iter()
                        .map(Complex::conjugate)
                        .collect::<Vec<_>>(),
                ),
                _ => Err("unsupported: expected one geometric object".into()),
            }
        }
        "InfinityPlane" => plane_value(&StandardContext::infinity_plane()),
        "AbsoluteConic" => Ok(json!({
            "kind":"curve","points":[],"absolute":"conic",
            "plane":coordinates(StandardContext::infinity_plane().coordinates()),
            "coefficients":coordinates(&StandardContext::absolute_form()),
            "conic":{"axes":[0,1,2],"rank":3}
        })),
        "CircularPoint" => {
            let carrier = match (planes.as_slice(), ps.as_slice()) {
                ([plane], []) => plane.clone(),
                ([], [a, b, c]) => plane_through(a, b, c)?,
                _ => return Err("unsupported: expected plane or three points".into()),
            };
            if carrier.coordinates()[..3].iter().all(Complex::is_zero) {
                return Err("non-unique: plane contains absolute conic".into());
            }
            let axis = proj::meet_pair(&carrier, &StandardContext::infinity_plane())?;
            let (point, mult) =
                c::intersect_quadric(&axis, &StandardContext::absolute_form(), branch()?)?;
            Ok(point_geometry(&point, mult))
        }
        "IdealPoint" => match l(0)?.intersect_plane(&StandardContext::infinity_plane()) {
            LinePlaneIntersection::Point(x) => Ok(point_geometry(&x, 1)),
            _ => Err("non-unique: line at infinity".into()),
        },
        "MeetPlanes" => Ok(point_geometry(&meet_planes(pi(0)?, pi(1)?, pi(2)?)?, 1)),
        "NearPoint" | "FarPoint" => {
            let flip = if tool == "NearPoint" {
                vec![crate::tetrahedron::index(s(0)?)?]
            } else {
                // Complementary pairs differ by a global sign. Keep AB, AC, AD.
                let i = crate::tetrahedron::index(s(0)?)
                    .ok()
                    .filter(|&i| i < 3)
                    .ok_or("undefined: far pair index must be 1..3")?;
                vec![0, i + 1]
            };
            let image = proj::correspondent([p(0)?, p(1)?, p(2)?, p(3)?], p(4)?, &flip)?;
            Ok(point_geometry(&image, 1))
        }
        "Harmonic" if !ls.is_empty() => Ok(point_geometry(
            &proj::skew_harmonic(p(0)?, l(0)?, l(1)?)?,
            1,
        )),
        "Harmonic" => Ok(point_geometry(&proj::harmonic(p(0)?, p(1)?, p(2)?)?, 1)),
        "TangentPlane" | "ContactPoint" | "Generator" | "DualQuadric" | "SingularSpace"
        | "DualForm" | "ContactSpace" | "ContactLine" => {
            quadrics::construct(tool, request, &ps, &planes, &scalars)
        }
        "ConicPolarity" => conics::polarity(pi(0)?, &quadric_input(request)?, &ps, &ls),
        "CayleyPoint" => Ok(point_geometry(&octad::eighth(&ps)?, 1)),
        "PlaneFoot" => Ok(point_geometry(&landmarks::foot(p(0)?, pi(0)?)?, 1)),
        "ConicCenter" | "QuadricCenter" | "ConicFocus" | "QuadricFocus" | "ConicVertex"
        | "QuadricVertex" | "ConicDirectrix" => landmarks::feature(
            tool,
            if tool.starts_with("Conic") {
                Some(pi(0)?)
            } else {
                None
            },
            &quadric_input(request)?,
            if tool.ends_with("Center") {
                1
            } else {
                branch()?
            },
        ),
        "PolarPlane" | "PolarLine" | "Pole" => {
            let polarity = Polarity::new(&quadric_input(request)?)?;
            match tool {
                "PolarPlane" => plane_value(&polarity.plane(p(0)?)?),
                "PolarLine" => Ok(line_value(&polarity.line(l(0)?)?)),
                _ => Ok(point_geometry(&polarity.pole(pi(0)?)?, 1)),
            }
        }
        "PlanePointLine" => plane_value(&c::plane_point_line(p(0)?, l(0)?)?),
        "PlaneLines" => plane_value(&c::plane_lines(l(0)?, l(1)?)?),
        "Angle" => angles::points(p(0)?, p(1)?, p(2)?),
        "AnglePointLinePoint" => angles::around_edge(p(0)?, l(0)?, p(1)?),
        "AngleLines" => angles::lines(l(0)?, l(1)?),
        "AngleLinePlane" => angles::line_plane(l(0)?, pi(0)?),
        "AnglePlanes" => angles::planes(pi(0)?, pi(1)?),
        "AngleVectors" => angles::vectors(
            &vectors::read(&request["vectors"][0])?.0,
            &vectors::read(&request["vectors"][1])?.0,
        ),
        "DihedralAngle" | "AngleBisectorPlanePoints" => {
            let (a, b) = angles::dihedral(p(0)?, p(1)?, p(2)?, p(3)?)?;
            if tool == "DihedralAngle" {
                angles::vectors(&c::normal(&a)?, &c::normal(&b)?)
            } else {
                plane_value(&angles::bisect_planes(&a, &b, false, branch()?)?)
            }
        }
        "AngleBisector" => Ok(line_value(&angles::bisect_points(
            p(0)?,
            p(1)?,
            p(2)?,
            branch()?,
        )?)),
        "AngleBisectorLines" => Ok(line_value(&angles::bisect_lines(l(0)?, l(1)?, branch()?)?)),
        "AngleBisectorPlane" => {
            plane_value(&angles::bisect_planes(pi(0)?, pi(1)?, true, branch()?)?)
        }
        "ParallelLine" => Ok(line_value(&c::parallel_line(p(0)?, l(0)?)?)),
        "PerpendicularLinePlane" => Ok(line_value(&c::perpendicular_line_plane(p(0)?, pi(0)?)?)),
        "Foot" => {
            let foot = c::perpendicular_foot(&c::affine(p(0)?)?, l(0)?)?;
            Ok(point_geometry(&c::point(foot), 1))
        }
        "PerpendicularLineLine" => Ok(line_value(&c::perpendicular_line_line(p(0)?, l(0)?)?)),
        "CommonPerpendicular" | "CommonPerpendicularFoot" => {
            let foot = tool == "CommonPerpendicularFoot";
            if ls.len() != 2 || scalars.len() != usize::from(foot) {
                return Err("unsupported: invalid common perpendicular arguments".into());
            }
            let line = c::common_perpendicular(l(0)?, l(1)?)?;
            if foot {
                let (a, b) = line.basis();
                Ok(point_geometry(if branch()? == 1 { a } else { b }, 1))
            } else {
                Ok(line_value(&line))
            }
        }
        "ParallelPlane" => plane_value(&c::parallel_plane(p(0)?, pi(0)?)?),
        "PerpendicularPlanePointLine" => {
            plane_value(&c::perpendicular_plane_point_line(p(0)?, l(0)?)?)
        }
        "PerpendicularPlaneLinePlane" => {
            plane_value(&c::perpendicular_plane_line_plane(l(0)?, pi(0)?)?)
        }
        "PointOnLine" => Ok({
            if request["extent"] == "segment" || request["extent"] == "ray" {
                let t = s(0)?;
                if !t.im.is_zero()
                    || t.re < crate::radical::Real::zero()
                    || request["extent"] == "segment" && t.re > crate::radical::Real::one()
                {
                    return Err("undefined: parameter outside path domain".into());
                }
            }
            attached_point(c::point_on_line(l(0)?, s(0)?)?)
        }),
        "PointOnPlane" => Ok(attached_point(c::point_on_plane(pi(0)?, s(0)?, s(1)?)?)),
        "PointOnPatch" => Ok(attached_point(c::point_on_patch(
            &[p(0)?.clone(), p(1)?.clone(), p(2)?.clone()],
            s(0)?,
            s(1)?,
        )?)),
        "SphereCenterPoint" => Ok(sphere_value(c::sphere_center_point(p(0)?, p(1)?)?)),
        "FixedMeasure" => {
            let dim = s(1)?;
            if !dim.im.is_zero() {
                return Err("unsupported: invalid measure unit".into());
            }
            let exponent = dim
                .re
                .to_string()
                .parse::<i64>()
                .ok()
                .filter(|n| (-1024..=1024).contains(n))
                .ok_or("unsupported: invalid measure unit")?;
            Ok(measure(s(0)?.clone(), exponent))
        }
        "FixedSphere" => Ok(sphere_value(c::sphere_squared(p(0)?, s(0)?.clone())?)),
        "FixedCircle" => {
            if !pi(0)?.contains(p(0)?) {
                return Err("undefined: circle center not on plane".into());
            }
            Ok(circle_value(c::Circle {
                sphere: c::sphere_squared(p(0)?, s(0)?.clone())?,
                plane: pi(0)?.clone(),
            }))
        }
        "SphereRadius" => Ok(sphere_value(c::sphere_radius(p(0)?, s(0)?)?)),
        "CircleThreePoints" => Ok(circle_value(c::circle_three(&[
            p(0)?.clone(),
            p(1)?.clone(),
            p(2)?.clone(),
        ])?)),
        "CircleCenterPointPlane" => Ok(circle_value(c::circle_center(p(0)?, p(1)?, pi(0)?)?)),
        "CircleAxisPoint" => {
            let on = p(0)?;
            let axis = l(0)?;
            let center = c::point(c::perpendicular_foot(&c::affine(on)?, axis)?);
            if center.equivalent(on) {
                return Err("undefined: circle point on axis".into());
            }
            let plane = c::perpendicular_plane_point_line(on, axis)?;
            Ok(circle_value(c::circle_center(&center, on, &plane)?))
        }
        "SphereCircles" => Ok(sphere_value(c::sphere_circles(&circle(0)?, &circle(1)?)?)),
        "SpherePower" => {
            let ball = sphere(0)?;
            let v = c::sub(&c::affine(p(0)?)?, &c::affine(&ball.center)?);
            Ok(measure(c::dot(&v, &v).sub(&ball.radius_squared).checked()?, 2))
        }
        "RadicalPlane" | "RadicalAxis" | "RadicalCenter" | "HomothetyCenter" => {
            let count = match tool {
                "RadicalAxis" => 3,
                "RadicalCenter" => 4,
                _ => 2,
            };
            if request["spheres"].as_array().map(Vec::len) != Some(count)
                || scalars.len() != usize::from(tool == "HomothetyCenter")
            {
                return Err("unsupported: invalid sphere arguments".into());
            }
            if tool == "HomothetyCenter" {
                return Ok(point_geometry(
                    &c::homothety_center(&sphere(0)?, &sphere(1)?, branch()?)?,
                    1,
                ));
            }
            let spheres = (0..count).map(sphere).collect::<Result<Vec<_>, _>>()?;
            match c::radical_locus(&spheres)? {
                c::RadicalLocus::Plane(p) => plane_value(&p),
                c::RadicalLocus::Axis(l) => Ok(line_value(&l)),
                c::RadicalLocus::Center(p) => Ok(point_geometry(&p, 1)),
            }
        }
        "IntersectSpherePlane" | "IntersectSpheres" => {
            Ok(circle_value(if request["tool"] == "IntersectSpherePlane" {
                c::intersect_sphere_plane(&sphere(0)?, pi(0)?)?
            } else {
                c::intersect_spheres(&sphere(0)?, &sphere(1)?)?
            }))
        }
        "IntersectLines" => match l(0)?.intersect(l(1)?) {
            LineIntersection::Point(p) => {
                check_path_domain(l(0)?, &p, &request["extent"])?;
                check_path_domain(l(1)?, &p, &request["secondExtent"])?;
                Ok(point_geometry(&p, 1))
            }
            LineIntersection::Skew => Err("undefined: skew lines do not intersect".into()),
            LineIntersection::Coincident => {
                coincident_paths(l(0)?, l(1)?, &request["extent"], &request["secondExtent"])
            }
        },
        "IntersectLinePlane" => match l(0)?.intersect_plane(pi(0)?) {
            LinePlaneIntersection::Point(p) => {
                check_path_domain(l(0)?, &p, &request["extent"])?;
                Ok(point_geometry(&p, 1))
            }
            _ => Err("non-unique: line contained in plane".into()),
        },
        "IntersectPlanes" => Ok(line_value(&proj::meet_pair(pi(0)?, pi(1)?)?)),
        "IntersectCirclePlane" => {
            let circle = circle(0)?;
            let section = pi(0)?;
            if circle.plane.equivalent(section) {
                return Err("non-unique: plane contains circle".into());
            }
            let axis = proj::meet_pair(&circle.plane, section)?;
            let roots = c::quadric_solutions(&axis, &circle.sphere.coefficients)?;
            intersection_result(&axis, roots, branch()?, request)
        }
        "IntersectCircles" | "IntersectCircleSphere" => {
            let a = circle(0)?;
            let other = if tool == "IntersectCircles" {
                Some(circle(1)?)
            } else {
                None
            };
            let b = if let Some(c) = other.as_ref() {
                c.sphere.coefficients.clone()
            } else {
                sphere(0)?.coefficients
            };
            let q = &a.sphere.coefficients;
            // On a common plane, subtract the two monic sphere equations.
            // Otherwise first restrict to the intersection of the planes.
            let separate = other.as_ref().filter(|o| !o.plane.equivalent(&a.plane));
            let section = if let Some(o) = separate {
                o.plane.clone()
            } else {
                let v = [6, 8, 9, 3].map(|i| q[i].sub(&b[i]));
                if v.iter().all(Complex::is_zero) || proportional(&v, a.plane.coordinates()) {
                    return Err("non-unique: common circle".into());
                }
                Plane::new(v)?
            };
            let axis = proj::meet_pair(&a.plane, &section)?;
            let mut roots = c::quadric_solutions(&axis, q)?;
            if separate.is_some() {
                roots.retain(|r| c::quadric_at(&b, &r.point).is_zero());
                // On the common axis the multiplicity is the minimum of
                // both orders of vanishing, even when the first circle is tangent.
                let form = proj::quadric_matrix(&b)?;
                let (x, y) = axis.basis();
                for r in roots.iter_mut().filter(|r| r.multiplicity == 2) {
                    let gradient = proj::apply(&form, r.point.coordinates());
                    if [x, y]
                        .iter()
                        .any(|p| !dot(&gradient, p.coordinates()).is_zero())
                    {
                        r.multiplicity = 1;
                        r.branches = vec![1];
                    }
                }
            }
            intersection_result(&axis, roots, branch()?, request)
        }
        "IntersectConicPlane" => {
            let axis = proj::meet_pair(pi(0)?, pi(1)?)?;
            let roots = c::quadric_solutions(&axis, &quadric_input(request)?)?;
            intersection_result(&axis, roots, branch()?, request)
        }
        "IntersectLineSphere"
        | "IntersectLineQuadric"
        | "IntersectLineCircle"
        | "IntersectLineConic" => {
            let index = branch()?;
            let coefficients = if matches!(tool, "IntersectLineCircle" | "IntersectLineConic") {
                let (plane, q) = if tool == "IntersectLineCircle" {
                    let circle = circle(0)?;
                    (circle.plane, circle.sphere.coefficients)
                } else {
                    (pi(0)?.clone(), quadric_input(request)?)
                };
                if let LinePlaneIntersection::Point(p) = l(0)?.intersect_plane(&plane) {
                    let roots = if c::quadric_at(&q, &p).is_zero() {
                        vec![c::QuadricSolution {
                            point: *p,
                            multiplicity: 1,
                            branches: vec![1],
                        }]
                    } else {
                        vec![]
                    };
                    return intersection_result(l(0)?, roots, index, request);
                }
                q
            } else {
                let values = request["coefficients"]
                    .as_array()
                    .filter(|v| v.len() == 10)
                    .ok_or("unsupported: ten quadric coefficients required")?;
                values
                    .iter()
                    .map(parse_complex)
                    .collect::<Result<Vec<_>, _>>()?
            };
            intersection_result(
                l(0)?,
                c::quadric_solutions(l(0)?, &coefficients)?,
                index,
                request,
            )
        }
        "SphereFourPoints" => Ok(sphere_value(c::sphere_four_points(&[
            p(0)?.clone(),
            p(1)?.clone(),
            p(2)?.clone(),
            p(3)?.clone(),
        ])?)),
        "SmoothQuadricPair" => {
            let (a, b) = scalars.split_at(scalars.len() / 2);
            Ok(json!(c::smooth_quadric_pair(a, b)?))
        }
        "EllipticQuartic" => {
            let [a, b] = c::elliptic_quartic(&ps)?;
            Ok(json!([coordinates(&a), coordinates(&b)]))
        }
        "QuadricPoints" | "QuadricLines" => {
            let coefficients = if request["tool"] == "QuadricPoints" {
                c::quadric_points(&ps)?
            } else {
                c::quadric_lines(&[l(0)?.clone(), l(1)?.clone(), l(2)?.clone()])?
            };
            quadric_value(&coefficients)
        }
        _ => Err("unsupported: construction tool".into()),
    }
}
fn point_value(p: &Point) -> Value {
    json!({"coordinates":coordinates(p.coordinates()),
        "reality":if p.is_real() { "real" } else { "non-real" },
        "location":if p.is_at_infinity() { "at-infinity" } else { "finite" }})
}
pub(crate) fn exact(value: Value) -> Value {
    json!({"protocolVersion":1,"status":"exact","value":value})
}

fn roots(value: &Value, out: &mut Vec<crate::radical::Real>) -> Result<(), String> {
    match value {
        Value::String(s) if s.contains("sqrt") || s.contains("alg(") => {
            out.push(crate::radical::Real::parse(s)?)
        }
        Value::Array(values) => {
            for v in values {
                roots(v, out)?;
            }
        }
        Value::Object(values) => {
            for v in values.values() {
                roots(v, out)?;
            }
        }
        _ => {}
    }
    Ok(())
}

fn projected_vectors(
    request: &Value,
    preflight: &mut crate::tower::FieldPreflight,
) -> Option<(Vector4, Vector4)> {
    let mut a = vector(&request["a"]).ok()?;
    let mut b = vector(&request["b"]).ok()?;
    let values = a
        .iter_mut()
        .chain(&mut b)
        .flat_map(|z| [&mut z.re, &mut z.im]);
    crate::radical::Real::project_coordinates(values, preflight)?;
    Some((a, b))
}

fn execute(request: &Value) -> Result<Value, String> {
    if request["protocolVersion"] != 1 {
        return Err("unsupported: kernel protocol version".into());
    }
    // Check matrix scalar budgets before collecting and evaluating radicals.
    if request["op"] == "construct" && request["tool"].as_str().is_some_and(|t| t.starts_with("Matrix")) {
        matrices::check_sources(&request["scalars"])?;
    }
    // Check a single supported exact coefficient field before APIs whose
    // nonzero-pivot invariants assume every field inverse is supported.
    let mut radicals = Vec::new();
    let mut coordinate_only = request["op"] == "equivalent";
    for key in [
        "point",
        "a",
        "b",
        "points",
        "line",
        "lines",
        "plane",
        "planes",
        "scalars",
        "center",
        "radiusSquared",
        "circles",
        "spheres",
        "symmetrySource",
        "coefficients",
    ] {
        if key == "scalars" && feature_tool(request["tool"].as_str().unwrap_or("")) {
            continue;
        }
        let before = radicals.len();
        roots(&request[key], &mut radicals)?;
        if radicals.len() != before && !matches!(key, "a" | "b") {
            coordinate_only = false;
        }
    }
    // For large nonlinear coordinates the ambient compositum can cost
    // more to reject than validating the entire projected field. Attempt
    // each preflight at most once, always retaining the original error
    // when no complete replacement of the two vectors can be verified.
    let mut preflight = crate::tower::FieldPreflight::default();
    let project_first = coordinate_only
        && radicals.len() > 1
        && radicals.iter().any(crate::radical::Real::large_coordinate);
    let checked = (!project_first).then(|| preflight.check(&radicals));
    if coordinate_only && !matches!(checked, Some(Ok(()))) {
        if let Some((a, b)) = projected_vectors(request, &mut preflight) {
            return Ok(exact(json!(Point::new(a)?.equivalent(&Point::new(b)?))));
        }
    }
    checked.unwrap_or_else(|| preflight.check(&radicals))?;
    match request["op"].as_str().unwrap_or("") {
        "context" => Ok(exact(
            json!({"field":"Q(i)","baseField":"Q(i)","scalarDomain":"isolated-real-complex-v1","extensions":["real-quadratic-tower","isolated-real-generator","quadratic-over-isolated"],
            "isolatedDegreeLimit":crate::algebraic::LIMIT,"joinedDegreeLimit":crate::algebraic::JOINED_DEGREE_LIMIT,
            "extendedIsolatedDegreeLimit":crate::algebraic::EXTENDED_LIMIT,"extendedJoinedDegreeLimit":crate::algebraic::EXTENDED_JOIN_LIMIT,
            "extendedMixedTowerDegreeLimit":crate::algebraic::EXTENDED_LIMIT,"extendedRootPrefix":crate::algebraic::EXTENDED_PREFIX,
            "intervalBitsLimit":crate::tower::INTERVAL_BITS,
            "matrixAxisLimit":crate::matrix::LIMIT,"matrixCoefficientBitsLimit":crate::matrix::COEFFICIENT_BITS,
            "matrixWorkLimit":crate::matrix::WORK_LIMIT,
            "matrixDenseAxisLimit":crate::matrix::DENSE_LIMIT,"matrixSparseAxisLimit":crate::matrix::SPARSE_LIMIT,
            "matrixSparseEntriesLimit":crate::matrix::SPARSE_ENTRIES,"matrixExtendedWorkLimit":crate::matrix::EXTENDED_WORK_LIMIT,
            "matrixExtendedBytes":crate::matrix::EXTENDED_BYTES,
            "multiquadraticRootDegreeLimit":crate::tower::MULTIQUADRATIC_ROOT_LIMIT,
            "rationalTowerDegreeLimit":crate::tower::RATIONAL_LIMIT,"mixedTowerDegreeLimit":crate::tower::MAX_DEGREE,"inverseDegreeLimit":crate::tower::MAX_DEGREE,"realStructure":"standard-conjugation",
            "affineChart":"W!=0","infinityPlane":["0","0","0","1"],
            "euclideanForm":"X*X+Y*Y+Z*Z", "unitScale":"1",
            "absoluteConic":{"plane":"W=0","equation":"X*X+Y*Y+Z*Z=0"}}),
        )),
        "real-interval" => {
            let bits = request["bits"]
                .as_u64()
                .filter(|n| (1..=crate::tower::INTERVAL_BITS as u64).contains(n))
                .ok_or("unsupported: invalid interval precision")? as usize;
            let source = request["source"]
                .as_str()
                .ok_or("unsupported: real expression required")?;
            let number = crate::radical::Real::parse(source)?;
            let (lo, hi, work) = number
                .enclosure(bits)
                .ok_or("unsupported: interval refinement exceeds budget")?;
            Ok(exact(
                json!({"interval":[lo.to_string(),hi.to_string()],"bits":bits,"workBits":work}),
            ))
        }
        "real" => {
            let source = request["source"]
                .as_str()
                .ok_or("unsupported: real expression required")?;
            let number = crate::radical::Real::parse(source)?;
            let text = number.to_string();
            crate::check_scalar_size(text.len())?;
            Ok(exact(json!({"exact":text,"approximation":number.to_f64()})))
        }
        "affine-real" => {
            let p = point(&request["point"])?;
            if !p.is_real() {
                return Err("undefined: real point required".into());
            }
            let xyz = c::affine(&p)?;
            Ok(exact(json!(xyz.map(|z| z.re.to_string()))))
        }
        "construct" => Ok(exact(construct(request)?)),
        "display-sphere" => {
            let center = point(&request["center"])?;
            let squared = parse_complex(&request["radiusSquared"])?;
            Ok(
                match (center.affine_display(), c::display_scalar(&squared)) {
                    (Ok(center), Ok(r2)) if r2 > 0.0 => {
                        json!({"protocolVersion":1,"status":"approximate","value":{"center":center,"radius":r2.sqrt()}})
                    }
                    (Ok(_), Ok(r2)) if r2 < 0.0 => {
                        json!({"protocolVersion":1,"status":"not-visible","reason":"empty-real-locus"})
                    }
                    _ => {
                        json!({"protocolVersion":1,"status":"not-visible","reason":"unsupported-real-locus"})
                    }
                },
            )
        }
        "display-quadric" => {
            let input = request["coefficients"]
                .as_array()
                .filter(|v| v.len() == 10)
                .ok_or("unsupported: ten quadric coefficients required")?;
            let values = input
                .iter()
                .map(parse_complex)
                .collect::<Result<Vec<_>, _>>()?;
            if values.iter().all(Complex::is_zero) {
                return Err("undefined: all-zero quadric".into());
            }
            let normalized = canonical(&values);
            if normalized.iter().any(|v| !v.im.is_zero()) {
                return Ok(
                    json!({"protocolVersion":1,"status":"not-visible","reason":"unsupported-real-locus"}),
                );
            }
            let maximum = normalized.iter().map(|v| v.re.abs()).max().unwrap();
            let divisor = Complex {
                re: maximum,
                im: crate::radical::Real::zero(),
            };
            let preview = normalized
                .iter()
                .map(|v| v.div(&divisor).and_then(|v| c::display_scalar(&v)))
                .collect::<Result<Vec<_>, _>>()?;
            Ok(json!({"protocolVersion":1,"status":"approximate","value":{"coefficients":preview}}))
        }
        "point" => Ok(exact(point_value(&point(&request["point"])?))),
        "midpoint" => Ok(exact(point_value(&midpoint(
            &point(&request["a"])?,
            &point(&request["b"])?,
        )?))),
        "tetrahedron" => {
            let inputs = request["points"]
                .as_array()
                .filter(|v| v.len() == 4)
                .ok_or("unsupported: expected four points")?;
            let points = [
                point(&inputs[0])?,
                point(&inputs[1])?,
                point(&inputs[2])?,
                point(&inputs[3])?,
            ];
            validate_tetrahedron(&points)?;
            Ok(exact(
                json!({"points":points.iter().map(point_value).collect::<Vec<_>>()}),
            ))
        }
        "equivalent" => Ok(exact(json!(
            point(&request["a"])?.equivalent(&point(&request["b"])?)
        ))),
        "incident" => Ok(exact(json!(
            plane(&request["plane"])?.contains(&point(&request["point"])?)
        ))),
        "line" => {
            let wedge = line(&request["line"])?.plucker();
            let plucker = if request["normalize"] == false {
                Value::Array(wedge.iter().map(raw_complex).collect())
            } else {
                coordinates(&wedge)
            };
            Ok(exact(json!({"plucker":plucker})))
        }
        "plane-through" => {
            let inputs = request["points"]
                .as_array()
                .filter(|v| v.len() == 3)
                .ok_or("unsupported: expected three points")?;
            let pi = plane_through(
                &point(&inputs[0])?,
                &point(&inputs[1])?,
                &point(&inputs[2])?,
            )?;
            Ok(exact(json!({"coordinates":coordinates(pi.coordinates())})))
        }
        "meet-planes" => {
            let inputs = request["planes"]
                .as_array()
                .filter(|v| v.len() == 3)
                .ok_or("unsupported: expected three planes")?;
            let p = meet_planes(
                &plane(&inputs[0])?,
                &plane(&inputs[1])?,
                &plane(&inputs[2])?,
            )?;
            Ok(exact(point_value(&p)))
        }
        "intersect-lines" => Ok(exact(
            match line(&request["a"])?.intersect(&line(&request["b"])?) {
                LineIntersection::Point(p) => json!({"kind":"point","point":point_value(&p)}),
                LineIntersection::Coincident => json!({"kind":"coincident"}),
                LineIntersection::Skew => json!({"kind":"skew"}),
            },
        )),
        "intersect-line-plane" => Ok(exact(
            match line(&request["line"])?.intersect_plane(&plane(&request["plane"])?) {
                LinePlaneIntersection::Point(p) => json!({"kind":"point","point":point_value(&p)}),
                LinePlaneIntersection::Contained => json!({"kind":"contained"}),
            },
        )),
        "absolute-contains" => Ok(exact(json!(StandardContext::absolute_contains(&point(
            &request["point"]
        )?)))),
        "display-point" => Ok(match point(&request["point"])?.affine_display() {
            Ok(v) => json!({"protocolVersion":1,"status":"approximate","value":{"coordinates":v}}),
            Err(reason) => json!({"protocolVersion":1,"status":"not-visible","reason":reason}),
        }),
        _ => Err("unsupported: kernel operation".into()),
    }
}

pub fn evaluate(input: &[u8]) -> Vec<u8> {
    let mut bytes = crate::MAX_REQUEST;
    let result = if input.len() > crate::matrix::EXTENDED_BYTES {
        Err(format!(
            "unsupported: request exceeds {} bytes",
            crate::matrix::EXTENDED_BYTES
        ))
    } else {
        serde_json::from_slice(input)
            .map_err(|_| "unsupported: invalid JSON".to_string())
            .and_then(|v| {
                bytes = matrices::byte_limit(&v);
                if input.len() > bytes {
                    return Err(format!(
                        "unsupported: request exceeds {} bytes",
                        crate::MAX_REQUEST
                    ));
                }
                execute(&v)
            })
    };
    response(result, bytes)
}

// Exact payload strings are ASCII scalar components or short protocol tags.
// In particular a complex pair is two separate scalars, even in a nested
// construction result. Check the rendered forms after all normalization.
fn check_response_scalars(value: &Value) -> Result<(), String> {
    match value {
        Value::String(s) => crate::check_scalar_size(s.len()),
        Value::Array(a) => a.iter().try_for_each(check_response_scalars),
        Value::Object(o) => o.values().try_for_each(check_response_scalars),
        _ => Ok(()),
    }
}

// Include framing, repeated fields and all escaping in the byte budget.
// Stop writing before a large result could allocate an unbounded ABI buffer.
struct ResponseBuffer {
    data: Vec<u8>,
    limit: usize,
}

impl std::io::Write for ResponseBuffer {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.write_all(buf)?;
        Ok(buf.len())
    }

    #[inline]
    fn write_all(&mut self, buf: &[u8]) -> std::io::Result<()> {
        if buf.len() > self.limit - self.data.len() {
            return Err(std::io::ErrorKind::WriteZero.into());
        }
        self.data.extend_from_slice(buf);
        Ok(())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

fn response(result: Result<Value, String>, bytes: usize) -> Vec<u8> {
    let error = match result.and_then(|output| {
        let mut buffer = ResponseBuffer {
            data: Vec::with_capacity(128),
            limit: bytes,
        };
        let written = serde_json::to_writer(&mut buffer, &output);
        // A complete short JSON document cannot contain an oversized scalar.
        // On overflow retain the more specific scalar limit when applicable.
        if (written.is_err() || buffer.data.len() > crate::MAX_SCALAR)
            && output["status"] == "exact"
        {
            check_response_scalars(&output["value"])?;
        }
        written.map_err(|_| format!("unsupported: response exceeds {bytes} bytes"))?;
        Ok(buffer.data)
    }) {
        Ok(data) => return data,
        Err(error) => error,
    };
    let (status, reason) = error.split_once(": ").unwrap_or(("unsupported", &error));
    // Keep the public status and human-readable reason stable. Only
    // tagged errors from the field operations may enable a numeric retry.
    let output = match status {
        "unsupported-field" => {
            json!({"protocolVersion":1,"status":"unsupported","limit":"number-field","reason":reason})
        }
        "unsupported-scalar" => {
            json!({"protocolVersion":1,"status":"unsupported","limit":"scalar-size","reason":reason})
        }
        _ => json!({"protocolVersion":1,"status":status,"reason":reason}),
    };
    serde_json::to_vec(&output).expect("finite JSON response")
}

#[cfg(test)]
mod response_bounds {
    use super::*;
    use crate::{MAX_REQUEST, MAX_SCALAR};

    fn decode(result: Result<Value, String>, bytes: usize) -> Value {
        serde_json::from_slice(&response(result, bytes)).unwrap()
    }

    #[test]
    fn scalar_limit_is_per_component_and_applies_at_every_depth() {
        let digits = "9".repeat(MAX_SCALAR);
        let point = exact(json!({"points":[[["1","0"], [digits,digits]]]}));
        assert_eq!(decode(Ok(point.clone()), MAX_REQUEST), point);
        let long = format!("{digits}0");
        for value in [
            json!([long, "0", "0"]),
            json!({"points":[[["1","0"], ["0",long]]]}),
            json!({"measure":{"value":[long,"0"]}}),
            json!({"interval":["0",long]}),
        ] {
            let reply = decode(Ok(exact(value)), MAX_REQUEST);
            assert_eq!(reply["status"], "unsupported");
            assert_eq!(reply["limit"], "scalar-size");
            assert!(reply.get("value").is_none());
        }
    }

    #[test]
    fn envelope_counts_json_framing_and_preserves_existing_failures() {
        let digits = "1".repeat(MAX_SCALAR);
        let full = exact(json!(vec![&digits; MAX_REQUEST / MAX_SCALAR]));
        let reply = decode(Ok(full.clone()), MAX_REQUEST);
        assert_eq!(reply["status"], "unsupported");
        assert!(reply.get("limit").is_none());
        assert!(reply.get("value").is_none());
        assert_eq!(
            decode(Ok(full), crate::matrix::EXTENDED_BYTES)["status"],
            "exact"
        );
        let value = exact(json!(["1", "2", "3"]));
        let length = serde_json::to_vec(&value).unwrap().len();
        assert_eq!(decode(Ok(value.clone()), length), value);
        assert_eq!(decode(Ok(value), length - 1)["status"], "unsupported");
        let error = decode(Err("undefined: zero denominator".into()), MAX_REQUEST);
        assert_eq!(
            error,
            json!({"protocolVersion":1,"status":"undefined","reason":"zero denominator"})
        );
        let field = decode(Err("unsupported-field: degree".into()), MAX_REQUEST);
        assert_eq!(field["limit"], "number-field");
    }
}
