//! Euclidean data of a real conic or quadric, in world coordinates.
//! Orthogonal restriction removes all terms divisible by the carrier plane.
use super::*;
use crate::scalar::Complex as C;
use c::{add, dot, scale, sub, V3};
use std::array::from_fn;

type M = [V3; 3];
fn identity(i: usize, j: usize) -> C {
    if i == j {
        C::one()
    } else {
        C::zero()
    }
}
fn trace(a: &M) -> C {
    a[0][0].add(&a[1][1]).add(&a[2][2])
}
fn times(a: &M, x: &V3) -> V3 {
    from_fn(|i| dot(&a[i], x))
}
fn norm2(a: &M) -> C {
    a.iter().fold(C::zero(), |s, v| s.add(&dot(v, v)))
}
fn real(v: &[C]) -> Result<Vec<C>, String> {
    let x = canonical(v);
    if x.iter().any(|s| !s.im.is_zero()) {
        return Err("unsupported: expected real carrier".into());
    }
    Ok(x)
}

pub(super) fn foot(p: &Point, plane: &Plane) -> Result<Point, String> {
    let n = c::normal(plane)?;
    let x = c::affine(p)?;
    let t = dot(&n, &x).add(&plane.coordinates()[3]).div(&dot(&n, &n))?;
    Ok(c::point(sub(&x, &scale(&n, &t))))
}

pub(super) fn feature(
    tool: &str,
    plane: Option<&Plane>,
    q: &[C],
    index: usize,
) -> Result<Value, String> {
    let zero = C::zero();
    let one = C::one();
    let two = one.add(&one);
    let three = two.add(&one);
    let origin = from_fn(|_| C::zero());
    let mut base = origin;
    let mut projection: M = from_fn(|i| from_fn(|j| identity(i, j)));
    let mut normal = None;
    if let Some(pi) = plane {
        let eq = real(pi.coordinates())?;
        let n: V3 = from_fn(|i| eq[i].clone());
        let inv = one.div(&dot(&n, &n))?;
        base = scale(&n, &zero.sub(&eq[3]).mul(&inv));
        projection = from_fn(|i| from_fn(|j| identity(i, j).sub(&n[i].mul(&n[j]).mul(&inv))));
        normal = Some(n);
    }
    let coefficients = real(q)?;
    let form = proj::quadric_matrix(&coefficients)?;
    let matrix: M = from_fn(|i| from_fn(|j| form[i][j].clone()));
    let at = |v: &V3| c::quadric_at(&coefficients, &c::point(v.clone()));
    // q(base+x) = x'Bx + 2g'x + k on the tangent vector space.
    let b: M = from_fn(|i| times(&projection, &times(&matrix, &projection[i])));
    let g = times(
        &projection,
        &add(&times(&matrix, &base), &from_fn(|i| form[i][3].clone())),
    );
    let center = || -> Result<V3, String> {
        let system: M =
            from_fn(|i| from_fn(|j| b[i][j].add(&identity(i, j).sub(&projection[i][j]))));
        let dual: M = from_fn(|i| c::cross(&system[(i + 1) % 3], &system[(i + 2) % 3]));
        let det = dot(&system[0], &dual[0]);
        if det.is_zero() {
            return Err("undefined: no unique finite center".into());
        }
        Ok(sub(&base, &scale(&times(&dual, &g), &one.div(&det)?)))
    };
    if tool.ends_with("Center") {
        return Ok(point_geometry(&c::point(center()?), 1));
    }
    let no_axis = "undefined: no real point focus or distinguished axis";
    let t = trace(&b);
    // Each pair is (axial eigenvalue, transverse eigenvalue). For a
    // quadric, only a double transverse eigenvalue gives point foci.
    let pairs = if plane.is_some() {
        let mut d = two.mul(&norm2(&b)).sub(&t.mul(&t));
        if d.is_zero() {
            return Err(no_axis.into());
        }
        d.re = d.re.sqrt_checked()?;
        let a = t.add(&d).div(&two)?;
        let m = t.sub(&d).div(&two)?;
        vec![(a.clone(), m.clone()), (m, a)]
    } else {
        // D=3B-tr(B)I has eigenvalues 2d,-d,-d for a surface of
        // revolution. Verify the resulting rank-one projector exactly.
        let dev: M = from_fn(|i| from_fn(|j| three.mul(&b[i][j]).sub(&t.mul(&identity(i, j)))));
        let s = norm2(&dev);
        if s.is_zero() {
            return Err(no_axis.into());
        }
        let d = dev
            .iter()
            .fold(C::zero(), |v, x| v.add(&dot(x, &times(&dev, x))))
            .div(&s)?;
        let m = t.sub(&d).div(&three)?;
        vec![(m.add(&d), m)]
    };
    let vertex = tool.ends_with("Vertex");
    for (lambda, mu) in pairs {
        let gap = lambda.sub(&mu);
        if gap.is_zero() || mu.is_zero() {
            continue;
        }
        let inv = one.div(&gap)?;
        let axis: M = from_fn(|i| from_fn(|j| b[i][j].sub(&projection[i][j].mul(&mu)).mul(&inv)));
        if axis.iter().any(|v| times(&axis, v) != *v) || trace(&axis) != one {
            continue;
        }
        let (anchor, offset, ratio) = if lambda.is_zero() {
            if index != 1 {
                continue;
            }
            let along = times(&axis, &g);
            let n = dot(&along, &along);
            if n.is_zero() {
                continue;
            }
            let o = sub(&base, &scale(&sub(&g, &along), &one.div(&mu)?));
            let tip = sub(&o, &scale(&along, &at(&o).div(&two.mul(&n))?));
            if vertex {
                return Ok(point_geometry(&c::point(tip), 1));
            }
            (
                tip,
                scale(&along, &zero.sub(&one).div(&two.mul(&mu))?),
                zero.sub(&one),
            )
        } else {
            let o = center()?;
            let value = zero.sub(&at(&o));
            let a2 = value.div(&lambda)?;
            let f2 = a2.sub(&value.div(&mu)?);
            if a2.re <= zero.re || f2.re <= zero.re {
                continue;
            }
            // Fix the sign by the first nonzero component, independently
            // of the scale or sign of the input equation.
            let v = axis.iter().find(|v| !dot(v, v).is_zero()).ok_or(no_axis)?;
            let mut k = if vertex { &a2 } else { &f2 }.div(&dot(v, v))?;
            k.re = k.re.sqrt_checked()?;
            if index == 2 {
                k = zero.sub(&k);
            }
            (o, scale(v, &k), a2.div(&f2)?)
        };
        if tool == "ConicDirectrix" {
            let direction = c::cross(normal.as_ref().ok_or(no_axis)?, &offset);
            let root = add(&anchor, &scale(&offset, &ratio));
            return Ok(line_value(&c::line_points(&root, &direction)?));
        }
        return Ok(point_geometry(&c::point(add(&anchor, &offset)), 1));
    }
    Err(no_axis.into())
}
