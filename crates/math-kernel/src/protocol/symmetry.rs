//! Euclidean actions in the standard affine chart. Input frames have already
//! been evaluated into world coordinates; the current display frame plays no role.
use super::*;
use c::{add, affine, cross, dot, scale, sub, V3};
use std::array::from_fn;

const BAD: &str = "unsupported: invalid symmetry arguments";
fn negative(z: &Complex) -> Complex {
    Complex::zero().sub(z)
}
fn two() -> Complex {
    Complex::one().add(&Complex::one())
}

fn normal(p: &Plane) -> Result<V3, String> {
    let v = canonical(p.coordinates());
    let n: V3 = from_fn(|i| v[i].clone());
    if n.iter().all(Complex::is_zero) {
        return Err("undefined: symmetry plane at infinity".into());
    }
    if v.iter().any(|z| !z.im.is_zero()) {
        return Err("undefined: real symmetry element required".into());
    }
    Ok(n)
}
fn real_center(p: &Point) -> Result<V3, String> {
    if !p.is_real() {
        return Err("undefined: real symmetry element required".into());
    }
    affine(p)
}

// Homogeneous matrix of x -> a + f(x-a). The column action also applies
// to directions and to points at infinity, without dehomogenizing them.
fn matrix(a: &V3, f: impl Fn(&V3) -> V3) -> proj::Matrix {
    let columns: [V3; 3] = from_fn(|i| {
        f(&from_fn(|j| {
            if i == j {
                Complex::one()
            } else {
                Complex::zero()
            }
        }))
    });
    let delta = sub(a, &f(a));
    from_fn(|i| {
        from_fn(|j| match (i, j) {
            (3, 3) => Complex::one(),
            (3, _) => Complex::zero(),
            (_, 3) => delta[i].clone(),
            _ => columns[j][i].clone(),
        })
    })
}

fn rotation(a: &V3, n: &V3, cos: &Complex, sin: &Complex) -> Result<proj::Matrix, String> {
    if n.iter().any(|z| !z.im.is_zero()) {
        return Err("undefined: real symmetry element required".into());
    }
    if !cos.im.is_zero() || !sin.im.is_zero() || cos.mul(cos).add(&sin.mul(sin)) != Complex::one() {
        return Err(BAD.into());
    }
    let nn = dot(n, n);
    if nn.is_zero() {
        return Err("undefined: zero direction".into());
    }
    let along = Complex::one().sub(cos).div(&nn)?;
    let turn = if sin.is_zero() {
        Complex::zero()
    } else {
        sin.div(&c::complex_sqrt(&nn).ok_or("unsupported: rotation axis normalization")?)?
    };
    Ok(matrix(a, |p| {
        let projected = scale(n, &dot(n, p).mul(&along));
        add(
            &add(&scale(p, cos), &projected),
            &scale(&cross(n, p), &turn),
        )
    }))
}

fn isometry(
    op: &str,
    ps: &[Point],
    ls: &[Line],
    planes: &[Plane],
    args: &[Complex],
) -> Result<proj::Matrix, String> {
    match (op, ps, ls, planes, args) {
        ("CentralSymmetry", [o], [], [], []) => {
            Ok(matrix(&real_center(o)?, |p| from_fn(|i| negative(&p[i]))))
        }
        ("Mirror", [], [], [p], []) => {
            let n = normal(p)?;
            let nn = dot(&n, &n);
            let a = scale(&n, &negative(&canonical(p.coordinates())[3]).div(&nn)?);
            let k = two().div(&nn)?;
            Ok(matrix(&a, |v| sub(v, &scale(&n, &k.mul(&dot(&n, v))))))
        }
        ("Mirror", [], [axis], [], []) | ("Rotate", [], [axis], [], [_, _]) => {
            let (a, n) = c::line_basis(axis)?;
            if a.iter().any(|z| !z.im.is_zero()) {
                return Err("undefined: real symmetry element required".into());
            }
            if op == "Mirror" {
                rotation(&a, &n, &negative(&Complex::one()), &Complex::zero())
            } else {
                rotation(&a, &n, &args[0], &args[1])
            }
        }
        ("Rotate", [o], [], [p], [cos, sin]) => {
            if !p.contains(o) {
                return Err("undefined: rotation center outside plane".into());
            }
            let mut n = normal(p)?;
            // Match the intrinsic orientation of planeFrame, using exact comparisons.
            let mut pivot = 0;
            for i in 1..3 {
                if n[i].re.mul(&n[i].re) > n[pivot].re.mul(&n[pivot].re) {
                    pivot = i;
                }
            }
            if n[pivot].re < crate::radical::Real::zero() {
                n = n.map(|v| negative(&v));
            }
            rotation(&real_center(o)?, &n, cos, sin)
        }
        _ => Err(BAD.into()),
    }
}

fn image(m: &proj::Matrix, x: &Value) -> Result<Value, String> {
    let map_point = |v: &Value| Point::new(proj::apply(m, point(v)?.coordinates()));
    let map_plane = |v: &Value| {
        Plane::new(proj::apply(
            &proj::transpose(&proj::inverse(m)?),
            plane(v)?.coordinates(),
        ))
    };
    let map_points = |len: usize| {
        x["points"]
            .as_array()
            .filter(|v| v.len() == len)
            .ok_or(BAD)?
            .iter()
            .map(map_point)
            .collect::<Result<Vec<_>, _>>()
    };
    let points_json =
        |pts: &[Point]| Value::Array(pts.iter().map(|p| coordinates(p.coordinates())).collect());
    let kind = x["kind"].as_str().ok_or(BAD)?;
    match kind {
        "point" => Ok(point_geometry(&map_point(&x["coordinates"])?, 1)),
        "line" | "segment" => {
            let ps = map_points(2)?;
            let line = Line::through(ps[0].clone(), ps[1].clone())?;
            Ok(
                json!({"kind":kind,"points":points_json(&ps),"extent":x["extent"],"plucker":coordinates(&line.plucker())}),
            )
        }
        "plane" => {
            let p = map_plane(&x["coordinates"])?;
            let mut out = plane_value(&p)?;
            if x["points"].as_array().is_some_and(|pts| pts.len() == 3) {
                out["points"] = points_json(&map_points(3)?);
            }
            Ok(out)
        }
        "triangle" => triangle::construct("Triangle", &map_points(3)?, &[], &[]),
        "tetrahedron" => Ok(json!({"kind":kind,"points":points_json(&map_points(4)?)})),
        "sphere" | "circle" => {
            let sphere = c::sphere_squared(
                &map_point(&x["center"])?,
                parse_complex(&x["radiusSquared"])?,
            )?;
            Ok(if kind == "sphere" {
                sphere_value(sphere)
            } else {
                circle_value(c::Circle {
                    sphere,
                    plane: map_plane(&x["plane"])?,
                })
            })
        }
        "quadric" => quadric_value(&proj::pullback(&quadric_input(x)?, &proj::inverse(m)?)?),
        "vector" => {
            let (v, dim) = vectors::read(&x["vector"])?;
            let mapped = proj::apply(
                m,
                &[v[0].clone(), v[1].clone(), v[2].clone(), Complex::zero()],
            );
            vectors::arrow(
                affine(&map_point(&x["points"][0])?)?,
                from_fn(|i| mapped[i].clone()),
                dim,
            )
        }
        // Curve and surface expression manipulation belongs to the common
        // projective image evaluator. Send only the action across the boundary.
        "curve" | "surface" | "matrix" => Ok(
            json!({"kind":"matrix","points":[],"matrix":{"dimension":0,"entries":m.iter().map(|row|row.iter().map(raw_complex).collect::<Vec<_>>()).collect::<Vec<_>>()}}),
        ),
        _ => Err(BAD.into()),
    }
}

// Generalized spheres are closed under inversion. Intersect their images
// to cover circles with an arbitrary carrier plane, including those through O.
enum Round {
    Flat(Plane),
    Ball(c::Sphere),
}
impl Round {
    fn value(self) -> Result<Value, String> {
        match self {
            Self::Flat(p) => plane_value(&p),
            Self::Ball(s) => Ok(sphere_value(s)),
        }
    }
    fn intersect(self, b: Self) -> Result<Value, String> {
        let circle = match (self, b) {
            (Self::Ball(a), Self::Ball(b)) => c::intersect_spheres(&a, &b)?,
            (Self::Flat(p), Self::Ball(s)) | (Self::Ball(s), Self::Flat(p)) => {
                c::intersect_sphere_plane(&s, &p)?
            }
            (Self::Flat(a), Self::Flat(b)) => return Ok(line_value(&proj::meet_pair(&a, &b)?)),
        };
        Ok(circle_value(circle))
    }
}

struct Inversion {
    o: V3,
    k: Complex,
    sheet: Option<Plane>,
}
impl Inversion {
    fn new(request: &Value) -> Result<Self, String> {
        let (ref_value, sheet) = if let Some(v) = request["circles"].get(0) {
            (v, Some(plane(&v["plane"])?))
        } else {
            (request["spheres"].get(0).ok_or(BAD)?, None)
        };
        let center = point(&ref_value["center"])?;
        let o = real_center(&center)?;
        let k = parse_complex(&ref_value["radiusSquared"])?;
        if !k.im.is_zero() || k.re <= crate::radical::Real::zero() {
            return Err("undefined: radius must be positive real".into());
        }
        if let Some(p) = &sheet {
            normal(p)?;
            if !p.contains(&center) {
                return Err(BAD.into());
            }
        }
        Ok(Self { o, k, sheet })
    }
    fn check(&self, p: &Point) -> Result<(), String> {
        if self.sheet.as_ref().is_some_and(|s| !s.contains(p)) {
            return Err("undefined: outside inversion plane".into());
        }
        Ok(())
    }
    fn through_pole(&self, offset: &V3) -> Result<c::Sphere, String> {
        c::sphere_squared(&c::point(add(&self.o, offset)), dot(offset, offset))
    }
    fn invert_plane(&self, p: Plane) -> Result<Round, String> {
        let n = c::normal(&p)?;
        let h = dot(&n, &self.o).add(&p.coordinates()[3]);
        if h.is_zero() {
            return Ok(Round::Flat(p));
        }
        let d = scale(&n, &negative(&self.k).div(&two().mul(&h))?);
        Ok(Round::Ball(self.through_pole(&d)?))
    }
    fn invert_sphere(&self, x: &Value) -> Result<Round, String> {
        let v = sub(&affine(&point(&x["center"])?)?, &self.o);
        let r2 = parse_complex(&x["radiusSquared"])?;
        let power = dot(&v, &v).sub(&r2);
        if power.is_zero() {
            let d = negative(&dot(&v, &self.o).add(&self.k.div(&two())?));
            return Ok(Round::Flat(Plane::new([
                v[0].clone(),
                v[1].clone(),
                v[2].clone(),
                d,
            ])?));
        }
        let ratio = self.k.div(&power)?;
        let center = c::point(add(&self.o, &scale(&v, &ratio)));
        Ok(Round::Ball(c::sphere_squared(
            &center,
            r2.mul(&ratio).mul(&ratio),
        )?))
    }
    fn apply(&self, x: &Value) -> Result<Value, String> {
        match x["kind"].as_str().ok_or(BAD)? {
            "point" => {
                let p = point(&x["coordinates"])?;
                self.check(&p)?;
                let v = sub(&affine(&p)?, &self.o);
                let q = dot(&v, &v);
                if q.is_zero() {
                    return Err("undefined: inversion pole or isotropic separation".into());
                }
                Ok(point_geometry(
                    &c::point(add(&self.o, &scale(&v, &self.k.div(&q)?))),
                    1,
                ))
            }
            "line" => {
                if matches!(x["extent"].as_str(), Some("segment" | "ray")) {
                    return Err("unsupported: inversion requires full line".into());
                }
                let l = line(&x["points"])?;
                let (a, b) = l.basis();
                self.check(a)?;
                self.check(b)?;
                // An isotropic line through the pole lies entirely outside
                // the domain. Check its direction before the fixed-line case.
                let v = sub(&c::perpendicular_foot(&self.o, &l)?, &self.o);
                let pole = c::point(self.o.clone());
                if l.contains(&pole) {
                    return Ok(line_value(&l));
                }
                let q = dot(&v, &v);
                if q.is_zero() {
                    return Err("unsupported: isotropic inversion line".into());
                }
                let d = scale(&v, &self.k.div(&two().mul(&q))?);
                Ok(circle_value(c::Circle {
                    sphere: self.through_pole(&d)?,
                    plane: c::plane_point_line(&pole, &l)?,
                }))
            }
            "circle" => {
                let p = plane(&x["plane"])?;
                if self.sheet.as_ref().is_some_and(|s| !s.equivalent(&p)) {
                    return Err("undefined: outside inversion plane".into());
                }
                self.invert_sphere(x)?.intersect(self.invert_plane(p)?)
            }
            "sphere" if self.sheet.is_none() => self.invert_sphere(x)?.value(),
            "plane" if self.sheet.is_none() => {
                self.invert_plane(plane(&x["coordinates"])?)?.value()
            }
            _ => Err(BAD.into()),
        }
    }
}
pub(super) fn construct(
    op: &str,
    request: &Value,
    ps: &[Point],
    ls: &[Line],
    planes: &[Plane],
    args: &[Complex],
) -> Result<Value, String> {
    let x = &request["symmetrySource"];
    if op == "Invert" {
        return Inversion::new(request)?.apply(x);
    }
    let m = isometry(op, ps, ls, planes, args)?;
    // Normalizing the axis may introduce one more square root after the
    // common-field check of the request. Reject unsupported joins before
    // transforming a point or normalizing a nonzero homogeneous pivot.
    if op == "Rotate" {
        let mut source = Vec::new();
        roots(x, &mut source)?;
        crate::radical::Real::common_field(
            source
                .iter()
                .chain(m.iter().flatten().flat_map(|z| [&z.re, &z.im])),
        )?;
    }
    image(&m, x)
}
