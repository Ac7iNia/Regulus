//! Euclidean angles and bisectors in the standard real affine chart.
//! Normalize projective carriers before choosing signs, never the two rays of a point angle.
use super::*;
use crate::radical::Real;
use c::{cross, dot, scale, sub, V3};

fn real_point(p: &Point) -> Result<V3, String> {
    if !p.is_real() || p.is_at_infinity() {
        return Err("undefined: angle needs finite real points".into());
    }
    c::affine(p)
}

fn real_carrier(v: &[Complex]) -> Result<Vec<Complex>, String> {
    let result = canonical(v);
    if result.iter().any(|z| !z.im.is_zero()) {
        return Err("undefined: angle needs real carriers".into());
    }
    Ok(result)
}

fn direction(line: &Line) -> Result<V3, String> {
    // A real line may be spanned by conjugate non-real points. Choose a
    // direction with first nonzero component 1, independent of both anchors.
    let p = real_carrier(&line.plucker())?;
    Ok(canonical(&axis(&p)?).try_into().unwrap())
}

fn axis(p: &[Complex]) -> Result<V3, String> {
    let d = [p[2].clone(), p[4].clone(), p[5].clone()];
    if d.iter().all(Complex::is_zero) {
        return Err("unsupported: line at infinity".into());
    }
    Ok(d)
}

fn real_plane(p: &Plane) -> Result<Plane, String> {
    Plane::new(real_carrier(p.coordinates())?.try_into().unwrap())
}

fn rays(a: &Point, b: &Point, c: &Point) -> Result<(V3, V3, V3), String> {
    let o = real_point(b)?;
    Ok((sub(&real_point(a)?, &o), sub(&real_point(c)?, &o), o))
}

pub(super) fn dihedral(
    a: &Point,
    b: &Point,
    p: &Point,
    q: &Point,
) -> Result<(Plane, Plane), String> {
    let o = real_point(a)?;
    let axis = sub(&real_point(b)?, &o);
    let side = |x| {
        let n = cross(&axis, &sub(&real_point(x)?, &o));
        if n.iter().all(Complex::is_zero) {
            return Err("undefined: dihedral needs two half-planes".into());
        }
        let offset = Complex::zero().sub(&dot(&o, &n));
        let [x, y, z] = n;
        Plane::new([x, y, z, offset])
    };
    Ok((side(p)?, side(q)?))
}

// A three-point angle or pair of vectors is in [0,pi]. Unoriented
// carriers use the smaller angle, with the complement for line-plane.
enum Mode {
    Rays,
    Carriers,
    LinePlane,
}
fn angle(u: &V3, v: &V3, mode: Mode) -> Result<Value, String> {
    if u.iter().chain(v).any(|z| !z.im.is_zero()) {
        return Err("undefined: angle needs real vectors".into());
    }
    let n = dot(u, u).mul(&dot(v, v)).checked()?.re;
    if n.is_zero() {
        return Err("undefined: angle needs nonzero directions".into());
    }
    let d = dot(u, v).checked()?.re;
    let cos = match mode {
        Mode::Rays => d.div(&n.sqrt_checked()?)?,
        Mode::Carriers => d.abs().div(&n.sqrt_checked()?)?,
        Mode::LinePlane => n.sub(&d.mul(&d)).div(&n)?.sqrt_checked()?,
    };
    // Evaluate 1-cos² exactly before rounding. This still resolves a
    // positive angle when the display cosine rounds to one.
    let sin2 = Real::one().sub(&cos.mul(&cos)).checked()?;
    let display = |x: &Real| {
        x.to_f64()
            .filter(|v| v.is_finite() && (*v != 0. || x.is_zero()))
    };
    let radians = display(&sin2)
        .filter(|v| *v >= 0.)
        .zip(display(&cos))
        .map(|(s, c)| s.sqrt().atan2(c));
    let mut scalar = json!({"dimension":0,"approximation":radians,
        "angleCosine":{"dimension":0,"exact":cos.to_string(),"approximation":display(&cos)}});
    if cos.is_zero() {
        scalar["piFactor"] = json!("1/2");
    } else if sin2.is_zero() {
        if cos == Real::one() {
            scalar["exact"] = json!("0");
        } else {
            scalar["piFactor"] = json!("1");
        }
    }
    Ok(json!({"kind":"scalar","points":[],"approximate":scalar["exact"].is_null(),"scalar":scalar}))
}

pub(super) fn points(a: &Point, b: &Point, c: &Point) -> Result<Value, String> {
    let (u, v, _) = rays(a, b, c)?;
    angle(&u, &v, Mode::Rays)
}

pub(super) fn vectors(a: &V3, b: &V3) -> Result<Value, String> {
    Real::common_field(a.iter().chain(b).flat_map(|z| [&z.re, &z.im]))?;
    angle(a, b, Mode::Rays)
}

pub(super) fn lines(a: &Line, b: &Line) -> Result<Value, String> {
    angle(&direction(a)?, &direction(b)?, Mode::Carriers)
}

pub(super) fn around_edge(a: &Point, edge: &Line, b: &Point) -> Result<Value, String> {
    // For finite anchors U,V these are (U-V) and U×V at a common scale.
    // The normal (U-V)×X - U×V preserves the side of the half-plane.
    // Computing from the real Plücker representative also handles a basis
    // containing an ideal point or two conjugate non-real points.
    let p = real_carrier(&edge.plucker())?;
    let axis = axis(&p)?;
    let moment = [p[3].clone(), Complex::zero().sub(&p[1]), p[0].clone()];
    let side = |x| -> Result<V3, String> {
        let n = sub(&cross(&axis, &real_point(x)?), &moment);
        if n.iter().all(Complex::is_zero) {
            return Err("undefined: dihedral needs two half-planes".into());
        }
        Ok(n)
    };
    angle(&side(a)?, &side(b)?, Mode::Rays)
}

pub(super) fn line_plane(a: &Line, p: &Plane) -> Result<Value, String> {
    angle(
        &direction(a)?,
        &c::normal(&real_plane(p)?)?,
        Mode::LinePlane,
    )
}

pub(super) fn planes(a: &Plane, b: &Plane) -> Result<Value, String> {
    angle(
        &c::normal(&real_plane(a)?)?,
        &c::normal(&real_plane(b)?)?,
        Mode::Carriers,
    )
}

// Use one positive square root for the ratio of lengths. Scaling both
// inputs to unit length separately could require an extra field extension.
fn factor(u: &V3, v: &V3, carriers: bool, branch: usize) -> Result<Complex, String> {
    if cross(u, v).iter().all(Complex::is_zero) {
        return Err("undefined: bisector needs distinct intersecting carriers".into());
    }
    let mut k = dot(u, u).div(&dot(v, v))?.checked()?;
    k.re = k.re.sqrt_checked()?;
    if (branch == 2) != (carriers && dot(u, v).checked()?.re < Real::zero()) {
        k.re = k.re.neg();
    }
    Ok(k)
}

pub(super) fn bisect_points(
    a: &Point,
    b: &Point,
    c: &Point,
    branch: usize,
) -> Result<Line, String> {
    let (u, v, o) = rays(a, b, c)?;
    let k = factor(&u, &v, false, branch)?;
    c::line_points(&o, &c::add(&u, &scale(&v, &k)))
}

pub(super) fn bisect_lines(a: &Line, b: &Line, branch: usize) -> Result<Line, String> {
    let (u, v) = (direction(a)?, direction(b)?);
    let o = match a.intersect(b) {
        LineIntersection::Point(p) if !p.is_at_infinity() => real_point(&p)?,
        _ => return Err("undefined: bisector needs intersecting lines".into()),
    };
    let k = factor(&u, &v, true, branch)?;
    c::line_points(&o, &c::add(&u, &scale(&v, &k)))
}

pub(super) fn bisect_planes(
    a: &Plane,
    b: &Plane,
    carriers: bool,
    branch: usize,
) -> Result<Plane, String> {
    let (a, b) = if carriers {
        (real_plane(a)?, real_plane(b)?)
    } else {
        (a.clone(), b.clone())
    };
    let k = factor(&c::normal(&a)?, &c::normal(&b)?, carriers, branch)?;
    Plane::new(std::array::from_fn(|i| {
        a.coordinates()[i].add(&b.coordinates()[i].mul(&k))
    }))
}
