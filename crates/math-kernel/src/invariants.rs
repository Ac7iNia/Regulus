use crate::constructions as c;
use crate::geometry::{
    dot, plane_through, Line, LineIntersection, LinePlaneIntersection, Plane, Point,
};
use crate::projective::{apply, cross_ratio, quadric_matrix};
use crate::scalar::Complex as C;
use std::array::from_fn;

pub fn area(points: &[Point]) -> Result<C, String> {
    let invalid = "undefined: polygon needs finite real coplanar vertices";
    if points.len() < 3 || points.iter().any(|p| !p.is_real() || p.is_at_infinity()) {
        return Err(invalid.into());
    }
    let vertices = points
        .iter()
        .map(c::affine)
        .collect::<Result<Vec<_>, _>>()?;
    let mut twice = from_fn(|_| C::zero());
    for i in 0..vertices.len() {
        twice = c::add(
            &twice,
            &c::cross(&vertices[i], &vertices[(i + 1) % vertices.len()]),
        );
    }
    let norm = c::dot(&twice, &twice);
    // Signed areas may cancel on a self-crossing polygon. In that case
    // find a plane independently from a non-collinear triple.
    let mut normal = twice;
    if norm.is_zero() {
        if let Some(axis) = vertices
            .iter()
            .map(|v| c::sub(v, &vertices[0]))
            .find(|v| v.iter().any(|x| !x.is_zero()))
        {
            for v in &vertices {
                normal = c::cross(&axis, &c::sub(v, &vertices[0]));
                if normal.iter().any(|x| !x.is_zero()) {
                    break;
                }
            }
        }
    }
    if vertices
        .iter()
        .any(|v| !c::dot(&normal, &c::sub(v, &vertices[0])).is_zero())
    {
        return Err(invalid.into());
    }
    if norm.is_zero() {
        return Ok(C::zero());
    }
    let mut result = C::zero();
    result.re = norm.re.sqrt_checked()?;
    result.div(&C::one().add(&C::one()))
}

pub fn planes(p: &[Plane]) -> Result<C, String> {
    let dual = p
        .iter()
        .map(|a| Point::new(a.coordinates().clone()))
        .collect::<Result<Vec<_>, _>>()?;
    let [a, b, c, d] = dual.as_slice() else {
        return Err("undefined: plane pencil".into());
    };
    cross_ratio(a, b, c, d).map_err(|_| "undefined: plane pencil".into())
}
fn basis(i: usize) -> [C; 4] {
    from_fn(|j| if i == j { C::one() } else { C::zero() })
}

pub fn lines(ls: &[Line]) -> Result<C, String> {
    let invalid = "undefined: line pencil or ruling";
    let [a, b, c, d] = ls else {
        return Err(invalid.into());
    };
    let meet = |x: &Line, y: &Line| match x.intersect(y) {
        LineIntersection::Point(p) => Ok(*p),
        _ => Err(invalid.to_string()),
    };
    let cut = |line: &Line, plane: &Plane| match line.intersect_plane(plane) {
        LinePlaneIntersection::Point(p) => Ok(*p),
        _ => Err(invalid.to_string()),
    };
    if let LineIntersection::Point(p) = a.intersect(b) {
        // Project the pencil from its common point to a transverse plane.
        if !c.contains(&p) || !d.contains(&p) {
            return Err(invalid.into());
        }
        let i = p
            .coordinates()
            .iter()
            .position(|z| !z.is_zero())
            .ok_or(invalid)?;
        let h = Plane::new(basis(i))?;
        return cross_ratio(&cut(a, &h)?, &cut(b, &h)?, &cut(c, &h)?, &cut(d, &h)?)
            .map_err(|_| invalid.into());
    }
    for (i, x) in ls.iter().enumerate() {
        if ls[..i]
            .iter()
            .any(|y| !matches!(x.intersect(y), LineIntersection::Skew))
        {
            return Err(invalid.into());
        }
    }
    // Three skew lines define a smooth ruled quadric. Three distinct hits
    // certify that the fourth line lies on it (restriction has degree two).
    let (u, v) = a.basis();
    let sum = Point::new(from_fn(|i| u.coordinates()[i].add(&v.coordinates()[i])))?;
    let mut ratio = None;
    for p in [u, v, &sum] {
        let r = cut(c, &c::plane_point_line(p, b)?)?;
        let t = Line::through(p.clone(), r.clone())?;
        let k = cross_ratio(p, &meet(b, &t)?, &r, &meet(d, &t)?)?;
        if ratio.as_ref().is_some_and(|x| x != &k) {
            return Err(invalid.into());
        }
        ratio = Some(k);
    }
    ratio.ok_or(invalid.into())
}

pub fn conic(points: &[Point], plane: &Plane, coeff: &[C]) -> Result<C, String> {
    let invalid = "undefined: conic ratio";
    let [a, b, c, d] = points else {
        return Err(invalid.into());
    };
    let q = quadric_matrix(coeff)?;
    if points
        .iter()
        .any(|x| !plane.contains(x) || !dot(x.coordinates(), &apply(&q, x.coordinates())).is_zero())
    {
        return Err(invalid.into());
    }
    // Use A,B,C as a basis in the carrier. All three off-diagonal
    // entries must be nonzero for the restricted conic to be smooth.
    let ab = apply(&q, a.coordinates());
    let ac = dot(&ab, c.coordinates());
    if ac.is_zero()
        || dot(&ab, b.coordinates()).is_zero()
        || dot(&apply(&q, b.coordinates()), c.coordinates()).is_zero()
    {
        return Err(invalid.into());
    }
    let i = plane
        .coordinates()
        .iter()
        .position(|x| !x.is_zero())
        .ok_or(invalid)?;
    let linear = plane_through(a, b, &Point::new(basis(i))?)?;
    let height = dot(linear.coordinates(), c.coordinates());
    if height.is_zero() || points[..3].iter().any(|x| d.equivalent(x)) {
        return Err(invalid.into());
    }
    // Projection from A sends A to its tangent, B,C to the coordinate axes.
    let z = dot(linear.coordinates(), d.coordinates()).div(&height)?;
    ac.mul(&z).div(&dot(&ab, d.coordinates()))
}
