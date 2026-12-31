//! Exact affine/Euclidean constructions in the recorded W!=0 standard context.
use crate::geometry::{canonical, plane_through, Line, LineIntersection, Plane, Point, Vector4};
use crate::scalar::Complex;

pub type V3 = [Complex; 3];
pub fn affine(p: &Point) -> Result<V3, String> {
    if p.is_at_infinity() {
        return Err("undefined: finite affine point required".into());
    }
    let w = &p.coordinates()[3];
    if w.im.is_zero() && w.re.is_one() {
        let [x, y, z, _] = p.coordinates();
        return Ok([
            x.clone().checked()?,
            y.clone().checked()?,
            z.clone().checked()?,
        ]);
    }
    let reciprocal = Complex::one().div(w)?;
    let component = |i: usize| p.coordinates()[i].mul(&reciprocal).checked();
    Ok([component(0)?, component(1)?, component(2)?])
}
pub fn point(v: V3) -> Point {
    Point::new([v[0].clone(), v[1].clone(), v[2].clone(), Complex::one()]).unwrap()
}
pub fn add(a: &V3, b: &V3) -> V3 {
    std::array::from_fn(|i| a[i].add(&b[i]))
}
pub fn sub(a: &V3, b: &V3) -> V3 {
    std::array::from_fn(|i| a[i].sub(&b[i]))
}
pub fn scale(a: &V3, t: &Complex) -> V3 {
    std::array::from_fn(|i| a[i].mul(t))
}
pub fn dot(a: &V3, b: &V3) -> Complex {
    (0..3).fold(Complex::zero(), |s, i| s.add(&a[i].mul(&b[i])))
}
pub fn cross(a: &V3, b: &V3) -> V3 {
    [
        a[1].mul(&b[2]).sub(&a[2].mul(&b[1])),
        a[2].mul(&b[0]).sub(&a[0].mul(&b[2])),
        a[0].mul(&b[1]).sub(&a[1].mul(&b[0])),
    ]
}
pub fn line_basis(line: &Line) -> Result<(V3, V3), String> {
    let (a, b) = line.basis();
    if a.is_at_infinity() && b.is_at_infinity() {
        return Err("unsupported: line at infinity".into());
    }
    if a.is_at_infinity() {
        return Ok((
            affine(b)?,
            std::array::from_fn(|i| a.coordinates()[i].clone()),
        ));
    }
    let origin = affine(a)?;
    let direction = if b.is_at_infinity() {
        std::array::from_fn(|i| b.coordinates()[i].clone())
    } else {
        sub(&affine(b)?, &origin)
    };
    Ok((origin, direction))
}
pub fn line_points(origin: &V3, direction: &V3) -> Result<Line, String> {
    Line::through(point(origin.clone()), point(add(origin, direction)))
}
pub fn normal(plane: &Plane) -> Result<V3, String> {
    let n = std::array::from_fn(|i| plane.coordinates()[i].clone());
    if n.iter().all(Complex::is_zero) {
        return Err("unsupported: plane at infinity".into());
    }
    Ok(n)
}
fn plane_normal(origin: &V3, n: &V3) -> Result<Plane, String> {
    Plane::new([
        n[0].clone(),
        n[1].clone(),
        n[2].clone(),
        Complex::zero().sub(&dot(n, origin)),
    ])
}
pub fn plane_point_line(p: &Point, line: &Line) -> Result<Plane, String> {
    let (a, b) = line.basis();
    plane_through(p, a, b)
}
pub fn plane_lines(a: &Line, b: &Line) -> Result<Plane, String> {
    let rows = vec![
        a.basis().0.coordinates().to_vec(),
        a.basis().1.coordinates().to_vec(),
        b.basis().0.coordinates().to_vec(),
        b.basis().1.coordinates().to_vec(),
    ];
    let kernel = nullspace(rows, 4);
    match kernel.len() {
        0 => Err("undefined: skew lines have no common plane".into()),
        1 => Plane::new(kernel[0].clone().try_into().unwrap()),
        _ => Err("non-unique: coincident lines have no unique common plane".into()),
    }
}
pub fn parallel_line(p: &Point, line: &Line) -> Result<Line, String> {
    line_points(&affine(p)?, &line_basis(line)?.1)
}
pub fn perpendicular_line_plane(p: &Point, plane: &Plane) -> Result<Line, String> {
    line_points(&affine(p)?, &normal(plane)?)
}
pub fn perpendicular_foot(v: &V3, line: &Line) -> Result<V3, String> {
    let (a, d) = line_basis(line)?;
    let norm = dot(&d, &d);
    if norm.is_zero() {
        return Err("undefined: isotropic line direction".into());
    }
    Ok(add(&a, &scale(&d, &dot(&sub(v, &a), &d).div(&norm)?)))
}
pub fn perpendicular_line_line(p: &Point, line: &Line) -> Result<Line, String> {
    let v = affine(p)?;
    let foot = perpendicular_foot(&v, line)?;
    if foot == v {
        return Err("non-unique: point lies on line, perpendicular line is not unique".into());
    }
    line_points(&v, &sub(&foot, &v))
}
/// The two ordered basis points are also the exact snap targets.
pub(crate) fn common_perpendicular(a: &Line, b: &Line) -> Result<Line, String> {
    let (p, u) = line_basis(a)?;
    let (q, v) = line_basis(b)?;
    let d = sub(&q, &p);
    let n = cross(&u, &v);
    // n.n is the bilinear Gram determinant. Never divide by u.u or v.v:
    // one direction may be isotropic while the pair is nondegenerate.
    let det = dot(&n, &n).checked()?;
    if n.iter().all(Complex::is_zero) {
        return Err("non-unique: parallel or coincident lines".into());
    }
    if dot(&d, &n).checked()?.is_zero() {
        return Err("undefined: common perpendicular requires skew lines".into());
    }
    if det.is_zero() {
        return Err("undefined: isotropic common normal".into());
    }
    // d = t u - s v + h n. Cross with v or u and pair with n.
    let foot = |origin: &V3, direction: &V3, other: &V3| {
        let t = dot(&cross(&d, other), &n).checked()?.div(&det)?;
        let [x, y, z] = add(origin, &scale(direction, &t));
        Ok::<_, String>(point([x.checked()?, y.checked()?, z.checked()?]))
    };
    Line::through(foot(&p, &u, &v)?, foot(&q, &v, &u)?)
}
pub fn parallel_plane(p: &Point, plane: &Plane) -> Result<Plane, String> {
    plane_normal(&affine(p)?, &normal(plane)?)
}
pub fn perpendicular_plane_point_line(p: &Point, line: &Line) -> Result<Plane, String> {
    plane_normal(&affine(p)?, &line_basis(line)?.1)
}
pub fn perpendicular_plane_line_plane(line: &Line, plane: &Plane) -> Result<Plane, String> {
    let (a, d) = line_basis(line)?;
    let n = cross(&d, &normal(plane)?);
    if n.iter().all(Complex::is_zero) {
        return Err("non-unique: line perpendicular to plane".into());
    }
    plane_normal(&a, &n)
}
pub fn point_on_line(line: &Line, t: &Complex) -> Result<Point, String> {
    let (a, d) = line_basis(line)?;
    Ok(point(add(&a, &scale(&d, t))))
}
pub fn point_on_plane(plane: &Plane, u: &Complex, v: &Complex) -> Result<Point, String> {
    let n = normal(plane)?;
    let pivot = (0..3).find(|&i| !n[i].is_zero()).unwrap();
    let free: Vec<_> = (0..3).filter(|&i| i != pivot).collect();
    let mut a = std::array::from_fn(|_| Complex::zero());
    a[free[0]] = u.clone();
    a[free[1]] = v.clone();
    a[pivot] = Complex::zero()
        .sub(
            &plane.coordinates()[3]
                .add(&n[free[0]].mul(u))
                .add(&n[free[1]].mul(v)),
        )
        .div(&n[pivot])?;
    Ok(point(a))
}

pub fn point_on_patch(points: &[Point; 3], u: &Complex, v: &Complex) -> Result<Point, String> {
    let plane = plane_through(&points[0], &points[1], &points[2])?;
    // Directions cannot serve as vertices of an affine triangle. Use the
    // same two free coordinates as plane_patch, independent of input order.
    if points.iter().any(Point::is_at_infinity) {
        return point_on_plane(&plane, u, v);
    }
    let a = affine(&points[0])?;
    let b = affine(&points[1])?;
    let c = affine(&points[2])?;
    Ok(point(add(
        &add(&a, &scale(&sub(&b, &a), u)),
        &scale(&sub(&c, &a), v),
    )))
}

/// RREF nullspace, for homogeneous systems of any small fixed dimension.
pub fn nullspace(mut rows: Vec<Vec<Complex>>, columns: usize) -> Vec<Vec<Complex>> {
    let mut pivots = Vec::new();
    for column in 0..columns {
        let rank = pivots.len();
        let Some(pivot) = (rank..rows.len()).find(|&r| !rows[r][column].is_zero()) else {
            continue;
        };
        rows.swap(rank, pivot);
        let value = rows[rank][column].clone();
        for c in &mut rows[rank] {
            *c = c.div(&value).unwrap();
        }
        let normalized = rows[rank].clone();
        for (r, row) in rows.iter_mut().enumerate() {
            if r != rank {
                let factor = row[column].clone();
                for (c, p) in row.iter_mut().zip(&normalized) {
                    *c = c.sub(&factor.mul(p));
                }
            }
        }
        pivots.push(column);
    }
    (0..columns)
        .filter(|c| !pivots.contains(c))
        .map(|free| {
            let mut v = vec![Complex::zero(); columns];
            v[free] = Complex::one();
            for (r, &pivot) in pivots.iter().enumerate() {
                v[pivot] = Complex::zero().sub(&rows[r][free]);
            }
            v
        })
        .collect()
}

pub struct Sphere {
    pub center: Point,
    pub radius_squared: Complex,
    pub coefficients: Vec<Complex>,
}
/// The complex circle is retained even when its real locus is empty.
/// Tangency gives a degenerate conic, not a regular circle in this tool.
pub fn intersect_sphere_plane(sphere: &Sphere, plane: &Plane) -> Result<Circle, String> {
    let n = normal(plane)?;
    let n2 = dot(&n, &n);
    if n2.is_zero() {
        return Err("unsupported: isotropic circle plane".into());
    }
    let origin = affine(&sphere.center)?;
    let signed = dot(&n, &origin).add(&plane.coordinates()[3]);
    let center = point(sub(&origin, &scale(&n, &signed.div(&n2)?)));
    let radius = sphere.radius_squared.sub(&signed.mul(&signed).div(&n2)?);
    if radius.is_zero() {
        return Err("unsupported: degenerate intersection conic".into());
    }
    Ok(Circle {
        sphere: sphere_squared(&center, radius)?,
        plane: plane.clone(),
    })
}
// Monic sphere equations have the same quadratic part. Subtract the
// affine powers before homogenizing, without retaining a spurious W factor.
fn power_difference(a: &Sphere, b: &Sphere) -> Result<Vector4, String> {
    let ca = &a.coefficients;
    let cb = &b.coefficients;
    Ok([
        ca[6].sub(&cb[6]).checked()?,
        ca[8].sub(&cb[8]).checked()?,
        ca[9].sub(&cb[9]).checked()?,
        ca[3].sub(&cb[3]).checked()?,
    ])
}
pub fn intersect_spheres(a: &Sphere, b: &Sphere) -> Result<Circle, String> {
    let vector = power_difference(a, b)?;
    if vector.iter().take(3).all(Complex::is_zero) {
        return Err(if vector[3].is_zero() {
            "non-unique: coincident spheres"
        } else {
            "unsupported: concentric sphere intersection at infinity"
        }
        .into());
    }
    intersect_sphere_plane(a, &Plane::new(vector)?)
}

pub(crate) enum RadicalLocus {
    Plane(Plane),
    Axis(Line),
    Center(Point),
}

pub(crate) fn radical_locus(spheres: &[Sphere]) -> Result<RadicalLocus, String> {
    if !(2..=4).contains(&spheres.len()) {
        return Err("unsupported: expected two to four spheres".into());
    }
    let rows = spheres[1..]
        .iter()
        .map(|b| power_difference(&spheres[0], b))
        .collect::<Result<Vec<_>, _>>()?;
    if let [row] = rows.as_slice() {
        if row[..3].iter().all(Complex::is_zero) {
            return Err(if row[3].is_zero() {
                "non-unique: coincident spheres"
            } else {
                "undefined: concentric spheres have no equal-power point"
            }
            .into());
        }
        return Ok(RadicalLocus::Plane(Plane::new(row.clone())?));
    }
    // Points at infinity alone cannot witness equality of affine powers.
    let basis = nullspace(rows.into_iter().map(Vec::from).collect(), 4);
    if basis.iter().all(|v| v[3].is_zero()) {
        return Err("undefined: no finite equal-power point".into());
    }
    let p = |row: &[Complex]| Point::new(std::array::from_fn(|i| row[i].clone()));
    match (spheres.len(), basis.as_slice()) {
        (3, [a, b]) => Ok(RadicalLocus::Axis(Line::through(p(a)?, p(b)?)?)),
        (4, [a]) => Ok(RadicalLocus::Center(p(a)?)),
        _ => Err("non-unique: dependent equal-power constraints".into()),
    }
}

pub(crate) fn homothety_center(a: &Sphere, b: &Sphere, branch: usize) -> Result<Point, String> {
    let radius = |s: &Sphere| {
        complex_sqrt(&s.radius_squared)
            .ok_or("unsupported: exact sphere radius requires a field extension")
    };
    let ra = radius(a)?;
    let rb = radius(b)?;
    // Both centers have W=1. Use homogeneous sums so that equal radii
    // have a well-defined external center at infinity for distinct centers.
    let ca = a.center.coordinates();
    let cb = b.center.coordinates();
    crate::radical::Real::common_field(
        ca.iter()
            .chain(cb)
            .chain([&ra, &rb])
            .flat_map(|z| [&z.re, &z.im]),
    )?;
    let signed = if branch == 1 {
        Complex::zero().sub(&rb)
    } else {
        rb
    };
    let mut result = ca.clone();
    for i in 0..4 {
        result[i] = ra.mul(&cb[i]).add(&signed.mul(&ca[i])).checked()?;
    }
    Point::new(result)
        .map_err(|_| "non-unique: coincident spheres have no unique external center".into())
}
pub fn sphere_center_point(center: &Point, on: &Point) -> Result<Sphere, String> {
    let delta = sub(&affine(on)?, &affine(center)?);
    sphere_squared(center, dot(&delta, &delta))
}
pub fn sphere_squared(center: &Point, radius_squared: Complex) -> Result<Sphere, String> {
    let c = affine(center)?;
    if radius_squared.is_zero() {
        return Err("unsupported: zero radius sphere".into());
    }
    let two = Complex::parse("-2", "0")?;
    let coefficients = vec![
        Complex::one(),
        Complex::one(),
        Complex::one(),
        dot(&c, &c).sub(&radius_squared),
        Complex::zero(),
        Complex::zero(),
        two.mul(&c[0]),
        Complex::zero(),
        two.mul(&c[1]),
        two.mul(&c[2]),
    ];
    Ok(Sphere {
        center: point(c),
        radius_squared,
        coefficients,
    })
}
pub fn sphere_radius(center: &Point, radius: &Complex) -> Result<Sphere, String> {
    if !radius.im.is_zero() || radius.re <= crate::radical::Real::zero() {
        return Err("undefined: radius must be positive real".into());
    }
    sphere_squared(center, radius.mul(radius))
}
pub struct Circle {
    pub sphere: Sphere,
    pub plane: Plane,
}
pub fn circle_center(center: &Point, on: &Point, plane: &Plane) -> Result<Circle, String> {
    if !plane.contains(center) || !plane.contains(on) {
        return Err("undefined: circle points must lie on plane".into());
    }
    if dot(&normal(plane)?, &normal(plane)?).is_zero() {
        return Err("unsupported: isotropic circle plane".into());
    }
    Ok(Circle {
        sphere: sphere_center_point(center, on)?,
        plane: plane.clone(),
    })
}
fn unique_finite_center(rows: Vec<Vec<Complex>>) -> Result<Point, String> {
    let basis = nullspace(rows, 4);
    if !basis.iter().any(|v| !v[3].is_zero()) {
        return Err("undefined: no finite sphere center".into());
    }
    if basis.len() != 1 {
        return Err("non-unique: sphere center not unique".into());
    }
    Point::new(basis[0].clone().try_into().unwrap())
}
// Stereographic points have moderately sized rational denominators. Clear
// them once so the cross products below need no recurring fraction reduction.
fn rational_offset(u: &V3, v: &V3) -> Option<(V3, V3)> {
    use num_bigint::BigInt as Z;
    use num_rational::BigRational as Q;
    use num_traits::{One, Zero};
    type I3 = [Z; 3];
    fn outer(a: &I3, b: &I3) -> I3 {
        std::array::from_fn(|i| {
            let (j, k) = ((i + 1) % 3, (i + 2) % 3);
            &a[j] * &b[k] - &a[k] * &b[j]
        })
    }
    let square = |p: &I3| p.iter().map(|x| x * x).sum::<Z>();
    let real = |q: Q| Complex {
        re: q.into(),
        im: crate::radical::Real::zero(),
    };
    let mut scale = Z::one();
    let mut entries = vec![];
    for z in u.iter().chain(v) {
        let r = z.re.rational()?;
        if !z.im.is_zero() || r.numer().bits() > 512 || r.denom().bits() > 512 {
            return None;
        }
        if &scale % r.denom() != Z::zero() {
            scale *= Q::new(r.denom().clone(), scale.clone()).numer();
        }
        entries.push(r);
    }
    let int = |i: usize| entries[i].numer() * (&scale / entries[i].denom());
    let u = std::array::from_fn(int);
    let v = std::array::from_fn(|i| int(i + 3));
    let n = outer(&u, &v);
    let d: Z = square(&n) * 2 * scale;
    if d.is_zero() {
        return None;
    }
    let (uu, vv) = (square(&u), square(&v));
    let w = std::array::from_fn(|i| &uu * &v[i] - &vv * &u[i]);
    let t = outer(&w, &n).map(|x| real(Q::new(x, d.clone())));
    Some((n.map(|x| real(Q::from_integer(x))), t))
}
pub fn circle_three(points: &[Point; 3]) -> Result<Circle, String> {
    let a = affine(&points[0])?;
    let u = sub(&affine(&points[1])?, &a);
    let v = sub(&affine(&points[2])?, &a);
    // The center is a + t in the span of u,v, with 2u·t=u² and
    // 2v·t=v². One division suffices, even for radical coordinates.
    let (n, t) = if let Some(pair) = rational_offset(&u, &v) {
        pair
    } else {
        let n = cross(&u, &v);
        if n.iter().all(Complex::is_zero) {
            return Err("non-unique: points do not determine a plane".into());
        }
        let area2 = dot(&n, &n).checked()?;
        if area2.is_zero() {
            return Err("unsupported: isotropic circle plane".into());
        }
        let two = Complex::parse("2", "0")?;
        let w = sub(&scale(&v, &dot(&u, &u)), &scale(&u, &dot(&v, &v)));
        let t = scale(&cross(&w, &n), &Complex::one().div(&two.mul(&area2))?);
        (n, t)
    };
    Ok(Circle {
        sphere: sphere_squared(&point(add(&a, &t)), dot(&t, &t).checked()?)?,
        plane: plane_normal(&a, &n)?,
    })
}
pub fn sphere_circles(a: &Circle, b: &Circle) -> Result<Sphere, String> {
    let ca = affine(&a.sphere.center)?;
    let cb = affine(&b.sphere.center)?;
    let mut rows = Vec::new();
    for circle in [a, b] {
        let center = affine(&circle.sphere.center)?;
        let n = normal(&circle.plane)?;
        for axis in 0..3 {
            let mut unit = std::array::from_fn(|_| Complex::zero());
            unit[axis] = Complex::one();
            let coeff = cross(&unit, &n);
            rows.push(vec![
                coeff[0].clone(),
                coeff[1].clone(),
                coeff[2].clone(),
                Complex::zero().sub(&dot(&coeff, &center)),
            ]);
        }
    }
    let d = scale(&sub(&cb, &ca), &Complex::parse("2", "0")?);
    rows.push(vec![
        d[0].clone(),
        d[1].clone(),
        d[2].clone(),
        dot(&ca, &ca)
            .sub(&dot(&cb, &cb))
            .add(&a.sphere.radius_squared)
            .sub(&b.sphere.radius_squared),
    ]);
    let center = unique_finite_center(rows)?;
    let displacement = sub(&affine(&center)?, &ca);
    sphere_squared(
        &center,
        a.sphere
            .radius_squared
            .add(&dot(&displacement, &displacement)),
    )
}
pub fn complex_sqrt(v: &Complex) -> Option<Complex> {
    use crate::radical::Real;
    if v.im.is_zero() {
        return if v.re < Real::zero() {
            Some(Complex {
                re: Real::zero(),
                im: v.re.neg().sqrt()?,
            })
        } else {
            Some(Complex {
                re: v.re.sqrt()?,
                im: Real::zero(),
            })
        };
    }
    let norm = v.re.mul(&v.re).add(&v.im.mul(&v.im)).sqrt()?;
    let two = Real::from(num_rational::BigRational::from_integer(2.into()));
    let real = norm.add(&v.re).div(&two).ok()?.sqrt()?;
    let mut imaginary = norm.sub(&v.re).div(&two).ok()?.sqrt()?;
    if v.im < Real::zero() {
        imaginary = imaginary.neg();
    }
    Real::common_field([&real, &imaginary]).ok()?;
    Some(Complex {
        re: real,
        im: imaginary,
    })
}
pub fn quadric_at(q: &[Complex], p: &Point) -> Complex {
    q.iter()
        .zip(monomials(p))
        .fold(Complex::zero(), |sum, (a, b)| sum.add(&a.mul(&b)))
}
pub struct QuadricSolution {
    pub point: Point,
    pub multiplicity: usize,
    pub branches: Vec<usize>,
}
pub fn quadric_solutions(line: &Line, q: &[Complex]) -> Result<Vec<QuadricSolution>, String> {
    // Restrict the quadratic form to a projective pencil first + t second.
    // Keep the original affine basis (and branch slots) when available.
    let (u, v) = line.basis();
    let (first, second) = if u.is_at_infinity() && v.is_at_infinity() {
        (u.clone(), v.clone())
    } else {
        let (origin, d) = line_basis(line)?;
        (
            point(origin),
            Point::new([d[0].clone(), d[1].clone(), d[2].clone(), Complex::zero()])?,
        )
    };
    let at = |t: &Complex| {
        Point::new(std::array::from_fn(|i| {
            first.coordinates()[i].add(&t.mul(&second.coordinates()[i]))
        }))
    };
    let a = quadric_at(q, &second);
    let c = quadric_at(q, &first);
    let b = quadric_at(q, &at(&Complex::one())?).sub(&a).sub(&c);
    if a.is_zero() {
        if b.is_zero() {
            if c.is_zero() {
                return Err("non-unique: line contained in quadric".into());
            }
            return Ok(vec![QuadricSolution {
                point: second,
                multiplicity: 2,
                branches: vec![1, 2],
            }]);
        }
        return Ok(vec![
            QuadricSolution {
                point: at(&Complex::zero().sub(&c).div(&b)?)?,
                multiplicity: 1,
                branches: vec![1],
            },
            QuadricSolution {
                point: second,
                multiplicity: 1,
                branches: vec![2],
            },
        ]);
    }
    let disc = b.mul(&b).sub(&Complex::parse("4", "0")?.mul(&a).mul(&c));
    let root = complex_sqrt(&disc).ok_or("unsupported-field: quadratic algebraic extension required")?;
    crate::radical::Real::common_field(
        first
            .coordinates()
            .iter()
            .chain(second.coordinates())
            .chain([&a, &b, &root])
            .flat_map(|v| [&v.re, &v.im]),
    )?;
    let denominator = Complex::parse("2", "0")?.mul(&a);
    let first = at(&Complex::zero().sub(&b).add(&root).div(&denominator)?)?;
    if disc.is_zero() {
        return Ok(vec![QuadricSolution {
            point: first,
            multiplicity: 2,
            branches: vec![1, 2],
        }]);
    }
    Ok(vec![
        QuadricSolution {
            point: first,
            multiplicity: 1,
            branches: vec![1],
        },
        QuadricSolution {
            point: at(&Complex::zero().sub(&b).sub(&root).div(&denominator)?)?,
            multiplicity: 1,
            branches: vec![2],
        },
    ])
}
pub fn intersect_quadric(
    line: &Line,
    q: &[Complex],
    branch: usize,
) -> Result<(Point, usize), String> {
    if branch != 1 && branch != 2 {
        return Err("undefined: branch must be 1 or 2".into());
    }
    let selected = quadric_solutions(line, q)?
        .into_iter()
        .find(|r| r.branches.contains(&branch))
        .ok_or("undefined: no selected intersection")?;
    if branch == 2 && selected.multiplicity == 2 {
        return Err("undefined: merged branch".into());
    }
    Ok((selected.point, selected.multiplicity))
}
pub fn sphere_four_points(points: &[Point; 4]) -> Result<Sphere, String> {
    let a = affine(&points[0])?;
    let two = Complex::parse("2", "0")?;
    let mut rows = Vec::new();
    for p in points.iter().skip(1) {
        let b = affine(p)?;
        let d = scale(&sub(&b, &a), &two);
        rows.push(vec![
            d[0].clone(),
            d[1].clone(),
            d[2].clone(),
            Complex::zero().sub(&dot(&b, &b).sub(&dot(&a, &a))),
        ]);
    }
    let basis = nullspace(rows, 4);
    if basis.len() != 1 {
        return Err("non-unique: four points do not determine a sphere".into());
    }
    if basis[0][3].is_zero() {
        return Err("undefined: four points have no finite sphere".into());
    }
    let center = point([
        basis[0][0].div(&basis[0][3])?,
        basis[0][1].div(&basis[0][3])?,
        basis[0][2].div(&basis[0][3])?,
    ]);
    sphere_center_point(&center, &points[0])
}

/// Monomial order X²,Y²,Z²,W²,XY,XZ,XW,YZ,YW,ZW, with no implicit factors of two.
pub fn monomials(p: &Point) -> Vec<Complex> {
    let v = p.coordinates();
    vec![
        v[0].mul(&v[0]),
        v[1].mul(&v[1]),
        v[2].mul(&v[2]),
        v[3].mul(&v[3]),
        v[0].mul(&v[1]),
        v[0].mul(&v[2]),
        v[0].mul(&v[3]),
        v[1].mul(&v[2]),
        v[1].mul(&v[3]),
        v[2].mul(&v[3]),
    ]
}
pub fn quadric_points(points: &[Point]) -> Result<Vec<Complex>, String> {
    if points.len() != 9 {
        return Err("unsupported: nine points required".into());
    }
    unique_quadric(points.iter().map(monomials).collect())
}
fn unique_quadric(rows: Vec<Vec<Complex>>) -> Result<Vec<Complex>, String> {
    let basis = nullspace(rows, 10);
    if basis.len() != 1 {
        return Err("non-unique: quadric constraints have rank less than nine".into());
    }
    Ok(canonical(&basis[0]))
}
pub fn quadric_lines(lines: &[Line; 3]) -> Result<Vec<Complex>, String> {
    for i in 0..3 {
        for j in i + 1..3 {
            if !matches!(lines[i].intersect(&lines[j]), LineIntersection::Skew) {
                return Err("unsupported: three pairwise skew lines required".into());
            }
        }
    }
    let mut rows = Vec::new();
    for line in lines {
        let (a, b) = line.basis();
        let sum = Point::new(std::array::from_fn(|i| {
            a.coordinates()[i].add(&b.coordinates()[i])
        }))?;
        rows.push(monomials(a));
        rows.push(monomials(b));
        rows.push(monomials(&sum));
    }
    unique_quadric(rows)
}
fn quadric_matrix(coefficients: &[Complex]) -> Vec<Vec<Complex>> {
    let half = Complex::parse("1/2", "0").unwrap();
    let mut matrix = vec![vec![Complex::zero(); 4]; 4];
    for i in 0..4 {
        matrix[i][i] = coefficients[i].clone();
    }
    for (index, (i, j)) in [(0, 1), (0, 2), (0, 3), (1, 2), (1, 3), (2, 3)]
        .iter()
        .enumerate()
    {
        let value = coefficients[index + 4].mul(&half);
        matrix[*i][*j] = value.clone();
        matrix[*j][*i] = value;
    }
    matrix
}
pub fn quadric_rank(coefficients: &[Complex]) -> usize {
    4 - nullspace(quadric_matrix(coefficients), 4).len()
}

/// A smooth (2,2) complete intersection is a space quartic of genus one.
/// Rank eight alone does not rule out a singular or reducible base locus.
pub fn elliptic_quartic(points: &[Point]) -> Result<[Vec<Complex>; 2], String> {
    if points.len() != 8 {
        return Err("unsupported: eight points required".into());
    }
    let basis = nullspace(points.iter().map(monomials).collect(), 10);
    let [left, right] = basis.as_slice() else {
        return Err("non-unique: eight points do not impose independent conditions".into());
    };
    if !smooth_quadric_pair(left, right)? {
        return Err("undefined: singular intersection of quadrics".into());
    }
    Ok([canonical(left), canonical(right)])
}

pub fn smooth_quadric_pair(left: &[Complex], right: &[Complex]) -> Result<bool, String> {
    if left.len() != 10 || right.len() != 10 {
        return Err("unsupported: expected two quadratic forms".into());
    }
    // Interpolate det(A + tB) at 0, 1, -1, 2 and infinity. Keep the
    // homogeneous leading term: a single root at infinity is legal.
    let det = |q: &[Complex]| crate::matrix::Matrix::new(quadric_matrix(q))?.determinant();
    let at = |n: &str| -> Result<Complex, String> {
        let t = Complex::parse(n, "0")?;
        let q: Vec<_> = left.iter().zip(right).map(|(x, y)| x.add(&t.mul(y))).collect();
        det(&q)
    };
    let a = det(left)?;
    let e = det(right)?;
    let (plus, minus) = (at("1")?, at("-1")?);
    let two = Complex::parse("2", "0")?;
    let odd = plus.sub(&minus).div(&two)?;
    let c = plus.add(&minus).div(&two)?.sub(&a).sub(&e);
    let d = at("2")?
        .sub(&a)
        .sub(&odd.mul(&two))
        .sub(&c.mul(&Complex::parse("4", "0")?))
        .sub(&e.mul(&Complex::parse("16", "0")?))
        .div(&Complex::parse("6", "0")?)?;
    let b = odd.sub(&d);
    // The binary quartic has four distinct projective roots iff 4I³ != J².
    // Raw coefficients, without binomial factors. No numerical root tests.
    let ae = a.mul(&e);
    let bd = b.mul(&d);
    let cc = c.mul(&c);
    let i = ae.mul(&Complex::parse("12", "0")?)
        .sub(&bd.mul(&Complex::parse("3", "0")?))
        .add(&cc);
    let j = ae.mul(&Complex::parse("72", "0")?)
        .add(&bd.mul(&Complex::parse("9", "0")?))
        .sub(&cc.mul(&two))
        .mul(&c)
        .sub(&a.mul(&d).mul(&d).add(&e.mul(&b).mul(&b)).mul(&Complex::parse("27", "0")?));
    let discriminant = i.mul(&i).mul(&i).mul(&Complex::parse("4", "0")?).sub(&j.mul(&j)).checked()?;
    Ok(!discriminant.is_zero())
}
pub fn display_scalar(value: &Complex) -> Result<f64, String> {
    if !value.im.is_zero() {
        return Err("unsupported: nonreal display coefficients".into());
    }
    let v = value
        .re
        .to_f64()
        .filter(|v| v.is_finite())
        .ok_or("unsupported: display coefficient out of range")?;
    if v == 0.0 && !value.is_zero() {
        return Err("unsupported: display coefficient underflow".into());
    }
    Ok(v)
}
pub fn plane_patch(plane: &Plane) -> Result<[Point; 3], String> {
    Ok([
        point_on_plane(plane, &Complex::zero(), &Complex::zero())?,
        point_on_plane(plane, &Complex::one(), &Complex::zero())?,
        point_on_plane(plane, &Complex::zero(), &Complex::one())?,
    ])
}
pub fn canonical_plane_basis(plane: &Plane) -> Result<Vector4, String> {
    Ok(canonical(plane.coordinates()).try_into().unwrap())
}
