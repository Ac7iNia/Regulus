//! Projective invariants, changes of coordinates, transformations and polarities.
use crate::geometry::{dot, Line, Plane, Point, Vector4};
use crate::scalar::Complex as C;
use std::array::from_fn;

pub type Matrix = [Vector4; 4];
pub const PAIRS: [(usize, usize); 6] = [(0, 1), (0, 2), (0, 3), (1, 2), (1, 3), (2, 3)];

pub fn transpose(m: &Matrix) -> Matrix {
    from_fn(|i| from_fn(|j| m[j][i].clone()))
}
pub fn apply(m: &Matrix, v: &Vector4) -> Vector4 {
    if v.iter().any(|x| x.re.has_multiple_radicals()) {
        if let Some(image) = rational_action(m, v) {
            return image;
        }
    }
    from_fn(|i| dot(&m[i], v))
}
// A change of frame can have entirely rational entries even when the
// transformed point contains several unrelated square roots.
fn rational_action(m: &Matrix, v: &Vector4) -> Option<Vector4> {
    use crate::radical::Real;
    if !v.iter().all(|x| x.im.is_zero()) {
        return None;
    }
    let rows = m
        .iter()
        .flatten()
        .map(|x| {
            if x.im.is_zero() {
                x.re.rational()
            } else {
                None
            }
        })
        .collect::<Option<Vec<_>>>()?;
    let (rows, d) = crate::algebraic::clear_denominators(&rows)?;
    let vector: [&Real; 4] = from_fn(|j| &v[j].re);
    Real::rational_map(&vector, rows.chunks_exact(4), d)?
        .into_iter()
        .map(|re| C {
            re,
            im: Real::zero(),
        })
        .collect::<Vec<_>>()
        .try_into()
        .ok()
}
pub fn product(a: &Matrix, b: &Matrix) -> Matrix {
    transpose(&transpose(b).map(|v| apply(a, &v)))
}
pub fn inverse(m: &Matrix) -> Result<Matrix, String> {
    let mut a = m.clone();
    let mut inverse: Matrix = from_fn(|i| from_fn(|j| if i == j { C::one() } else { C::zero() }));
    for col in 0..4 {
        let pivot = (col..4)
            .find(|&r| !a[r][col].is_zero())
            .ok_or("undefined: singular matrix")?;
        a.swap(pivot, col);
        inverse.swap(pivot, col);
        let d = a[col][col].clone();
        for row in [&mut a[col], &mut inverse[col]] {
            for x in row {
                *x = x.div(&d)?;
            }
        }
        for r in 0..4 {
            if r == col {
                continue;
            }
            let f = a[r][col].clone();
            if f.is_zero() {
                continue;
            }
            for j in 0..4 {
                a[r][j] = a[r][j].sub(&f.mul(&a[col][j]));
                inverse[r][j] = inverse[r][j].sub(&f.mul(&inverse[col][j]));
            }
        }
    }
    Ok(inverse)
}

/// The first four columns are scaled so their sum represents the fifth point.
/// Changing any input representative only scales the whole frame matrix.
pub fn projective_frame(points: &[Point]) -> Result<Matrix, String> {
    let [a, b, c, d, e] = points else {
        return Err("unsupported: expected five points".into());
    };
    let columns = [a, b, c, d];
    let matrix = from_fn(|i| from_fn(|j| columns[j].coordinates()[i].clone()));
    let inverse = inverse(&matrix).map_err(|error| {
        if error == "undefined: singular matrix" {
            "undefined: dependent projective frame".into()
        } else {
            error
        }
    })?;
    let weights = apply(&inverse, e.coordinates());
    if weights.iter().any(C::is_zero) {
        return Err("undefined: dependent projective frame".into());
    }
    Ok(from_fn(|i| from_fn(|j| matrix[i][j].mul(&weights[j]))))
}

pub fn transform_line(m: &Matrix, line: &Line) -> Result<Line, String> {
    let (a, b) = line.basis();
    Line::through(
        Point::new(apply(m, a.coordinates()))?,
        Point::new(apply(m, b.coordinates()))?,
    )
}

/// For L = x y^T - y x^T, any columns i,j with Lij != 0 span the line.
pub fn plucker_line(v: &[C]) -> Result<Line, String> {
    if v.len() != 6 {
        return Err("unsupported: six Plucker coordinates required".into());
    }
    let k = v
        .iter()
        .position(|x| !x.is_zero())
        .ok_or("undefined: all-zero Plucker vector")?;
    if !v[0]
        .mul(&v[5])
        .sub(&v[1].mul(&v[4]))
        .add(&v[2].mul(&v[3]))
        .is_zero()
    {
        return Err("undefined: invalid Plucker relation".into());
    }
    let skew = line_matrix(v);
    let (i, j) = PAIRS[k];
    Line::through(Point::new(skew[i].clone())?, Point::new(skew[j].clone())?)
}

pub(crate) fn line_matrix(v: &[C]) -> Matrix {
    let mut skew: Matrix = from_fn(|_| from_fn(|_| C::zero()));
    for (&(i, j), entry) in PAIRS.iter().zip(v) {
        skew[i][j] = entry.clone();
        skew[j][i] = C::zero().sub(entry);
    }
    skew
}

pub(crate) fn quadric_matrix(coefficients: &[C]) -> Result<Matrix, String> {
    if coefficients.len() != 10 {
        return Err("unsupported: ten quadric coefficients required".into());
    }
    let mut q: Matrix = from_fn(|i| {
        from_fn(|j| {
            if i == j {
                coefficients[i].clone()
            } else {
                C::zero()
            }
        })
    });
    let two = C::one().add(&C::one());
    // The file format stores polynomial coefficients, not matrix entries.
    for (&(i, j), c) in PAIRS.iter().zip(&coefficients[4..]) {
        q[i][j] = c.div(&two)?;
        q[j][i] = q[i][j].clone();
    }

    Ok(q)
}

/// Coefficients of Q(Mx), with mixed entries written once, without a factor 2.
pub fn pullback(coefficients: &[C], m: &Matrix) -> Result<Vec<C>, String> {
    let q = quadric_matrix(coefficients)?;
    let columns = transpose(m);
    let images = columns.clone().map(|x| apply(&q, &x));
    let mut result = (0..4)
        .map(|i| dot(&columns[i], &images[i]))
        .collect::<Vec<_>>();
    for (i, j) in PAIRS {
        let x = dot(&columns[i], &images[j]);
        result.push(x.add(&x));
    }
    Ok(result)
}

pub struct Polarity {
    q: Matrix,
    dual: Matrix,
}
impl Polarity {
    pub fn new(coefficients: &[C]) -> Result<Self, String> {
        let q = quadric_matrix(coefficients)?;
        let dual = inverse(&q).map_err(|_| "undefined: singular polarity")?;
        Ok(Self { q, dual })
    }
    pub fn plane(&self, p: &Point) -> Result<Plane, String> {
        Plane::new(apply(&self.q, p.coordinates()))
    }
    pub fn pole(&self, pi: &Plane) -> Result<Point, String> {
        Point::new(apply(&self.dual, pi.coordinates()))
    }
    pub fn line(&self, l: &Line) -> Result<Line, String> {
        let (a, b) = l.basis();
        meet_pair(&self.plane(a)?, &self.plane(b)?)
    }
}

pub fn meet_pair(a: &Plane, b: &Plane) -> Result<Line, String> {
    let basis = crate::constructions::nullspace(
        vec![a.coordinates().to_vec(), b.coordinates().to_vec()],
        4,
    );
    if basis.len() != 2 {
        return Err("non-unique: coincident planes".into());
    }
    Line::through(
        Point::new(basis[0].clone().try_into().unwrap())?,
        Point::new(basis[1].clone().try_into().unwrap())?,
    )
}

/// If X = s A + t B then its harmonic conjugate is s A - t B.
pub fn harmonic(a: &Point, b: &Point, x: &Point) -> Result<Point, String> {
    let l = Line::through(a.clone(), b.clone())?;
    if !l.contains(x) || x.equivalent(a) || x.equivalent(b) {
        return Err("undefined: harmonic triple must be distinct and collinear".into());
    }
    let (i, j) = PAIRS[l.plucker().iter().position(|p| !p.is_zero()).unwrap()];
    let (a, b, x) = (a.coordinates(), b.coordinates(), x.coordinates());
    let s = x[i].mul(&b[j]).sub(&x[j].mul(&b[i]));
    let t = a[i].mul(&x[j]).sub(&a[j].mul(&x[i]));
    Point::new(from_fn(|k| s.mul(&a[k]).sub(&t.mul(&b[k]))))
}

/// Diagonal signs commute with the scaling of each basis column, so this
/// extends the barycentric construction to ideal and complex vertices.
pub fn correspondent(vertices: [&Point; 4], x: &Point, flip: &[usize]) -> Result<Point, String> {
    let basis = from_fn(|i| from_fn(|j| vertices[j].coordinates()[i].clone()));
    let inverse = inverse(&basis).map_err(|error| {
        if error == "undefined: singular matrix" {
            "undefined: tetrahedron vertices are coplanar".into()
        } else {
            error
        }
    })?;
    let mut weights = apply(&inverse, x.coordinates());
    for &i in flip {
        weights[i] = C::zero().sub(&weights[i]);
    }
    Point::new(apply(&basis, &weights))
}

/// For skew axes the ambient vector space splits as U + V. The two nonzero
/// components of X = u + v give the transversal's intersections. Its harmonic
/// conjugate is -u + v. Points on an axis have no unique transversal.
pub fn skew_harmonic(x: &Point, a: &Line, b: &Line) -> Result<Point, String> {
    let (u, v) = a.basis();
    let (s, t) = b.basis();
    let image = correspondent([u, v, s, t], x, &[0, 1]).map_err(|error| {
        if error == "undefined: tetrahedron vertices are coplanar" {
            "undefined: harmonic requires skew lines".into()
        } else {
            error
        }
    })?;
    if image.equivalent(x) {
        return Err("undefined: harmonic point on axis".into());
    }
    Ok(image)
}

/// Ordered (A,B;C,D). Restrict to two coordinates giving an invertible
/// projection on AB. Each scale and the determinant of the chart cancel.
pub fn cross_ratio(a: &Point, b: &Point, c: &Point, d: &Point) -> Result<C, String> {
    let invalid = "undefined: cross ratio requires distinct collinear points";
    let line = Line::through(a.clone(), b.clone()).map_err(|_| invalid)?;
    if !line.contains(c) || !line.contains(d) || c.equivalent(d) {
        return Err(invalid.into());
    }
    let (i, j) = PAIRS[line
        .plucker()
        .iter()
        .position(|p| !p.is_zero())
        .ok_or(invalid)?];
    let bracket = |x: &Point, y: &Point| {
        let (x, y) = (x.coordinates(), y.coordinates());
        x[i].mul(&y[j]).sub(&x[j].mul(&y[i]))
    };
    let numerator = bracket(a, c).mul(&bracket(b, d));
    let denominator = bracket(a, d).mul(&bracket(b, c));
    if numerator.is_zero() || denominator.is_zero() {
        return Err(invalid.into());
    }
    numerator.div(&denominator)
}
