use crate::scalar::Complex;

pub type Vector4 = [Complex; 4];

pub fn proportional(a: &[Complex], b: &[Complex]) -> bool {
    if a.len() != b.len() || a.iter().all(Complex::is_zero) || b.iter().all(Complex::is_zero) {
        return false;
    }
    (0..a.len()).all(|i| (i + 1..a.len()).all(|j| a[i].mul(&b[j]) == a[j].mul(&b[i])))
}

pub(crate) fn canonical(a: &[Complex]) -> Vec<Complex> {
    // A nonzero vector is enforced by each public geometric constructor.
    let index = a
        .iter()
        .position(|v| !v.is_zero())
        .expect("nonzero geometric vector");
    let mut result = a.to_vec();
    if a[index].im.is_zero() && a[index].re.is_one() {
        return result;
    }
    let reciprocal = Complex::one().div(&a[index]).expect("nonzero pivot");
    result[index] = Complex::one();
    for entry in &mut result[index + 1..] {
        if !entry.is_zero() {
            *entry = entry.mul(&reciprocal);
        }
    }
    result
}

pub fn dot(a: &Vector4, b: &Vector4) -> Complex {
    // Complex bilinear incidence; deliberately no conjugation.
    (0..4).fold(Complex::zero(), |sum, i| sum.add(&a[i].mul(&b[i])))
}

#[derive(Clone, Debug)]
pub struct Point(pub(crate) Vector4);

#[derive(Clone, Debug)]
pub struct Plane(pub(crate) Vector4);

fn nonzero(v: &Vector4) -> Result<(), String> {
    if v.iter().all(Complex::is_zero) {
        Err("undefined: all-zero homogeneous vector".into())
    } else {
        Ok(())
    }
}

impl Point {
    pub fn new(v: Vector4) -> Result<Self, String> {
        nonzero(&v)?;
        Ok(Self(v))
    }
    pub fn coordinates(&self) -> &Vector4 {
        &self.0
    }
    pub fn equivalent(&self, other: &Self) -> bool {
        proportional(&self.0, &other.0)
    }
    pub fn is_real(&self) -> bool {
        self.0.iter().all(|z| z.im.is_zero())
            || proportional(&self.0, &self.0.clone().map(|v| v.conjugate()))
    }
    pub fn is_at_infinity(&self) -> bool {
        self.0[3].is_zero()
    }
    pub fn affine_display(&self) -> Result<[f64; 3], String> {
        if !self.is_real() {
            return Err("non-real".into());
        }
        if self.is_at_infinity() {
            return Err("at-infinity".into());
        }
        // Expand W^-1 once. Form each ratio exactly before rounding it.
        let affine = crate::constructions::affine(self)?;
        let mut result = [0.0; 3];
        for (value, output) in affine.iter().zip(&mut result) {
            if !value.im.is_zero() {
                return Err("non-real".into());
            }
            *output = value
                .re
                .to_f64()
                .filter(|v| v.is_finite())
                .ok_or("out-of-display-range")?;
            if *output == 0.0 && !value.re.is_zero() {
                return Err("out-of-display-range".into());
            }
        }
        Ok(result)
    }
}

impl Plane {
    pub fn new(v: Vector4) -> Result<Self, String> {
        nonzero(&v)?;
        Ok(Self(v))
    }
    pub fn coordinates(&self) -> &Vector4 {
        &self.0
    }
    pub fn contains(&self, p: &Point) -> bool {
        dot(&self.0, &p.0).is_zero()
    }
    pub fn equivalent(&self, other: &Self) -> bool {
        proportional(&self.0, &other.0)
    }
}

/// Nullspace over Q(i). Only exact zero is used in pivot decisions.
fn nullspace(mut rows: Vec<Vector4>) -> Vec<Vector4> {
    let mut pivots = Vec::new();
    for column in 0..4 {
        let rank = pivots.len();
        let Some(pivot) = (rank..rows.len()).find(|&r| !rows[r][column].is_zero()) else {
            continue;
        };
        rows.swap(rank, pivot);
        let value = rows[rank][column].clone();
        for entry in &mut rows[rank] {
            *entry = entry.div(&value).expect("nonzero pivot");
        }
        let pivot_row = rows[rank].clone();
        for (r, row) in rows.iter_mut().enumerate() {
            if r == rank {
                continue;
            }
            let factor = row[column].clone();
            for j in 0..4 {
                row[j] = row[j].sub(&factor.mul(&pivot_row[j]));
            }
        }
        pivots.push(column);
    }
    (0..4)
        .filter(|j| !pivots.contains(j))
        .map(|free| {
            let mut v = std::array::from_fn(|_| Complex::zero());
            v[free] = Complex::one();
            for (r, &pivot) in pivots.iter().enumerate() {
                v[pivot] = Complex::zero().sub(&rows[r][free]);
            }
            v
        })
        .collect()
}

fn radical_dual(rows: [&Vector4; 3]) -> Option<Vector4> {
    if !rows
        .iter()
        .flat_map(|row| row.iter())
        .any(|x| x.re.has_multiple_radicals())
        || !rows
            .iter()
            .flat_map(|row| row.iter())
            .all(|x| x.im.is_zero())
    {
        return None;
    }
    let inputs = std::array::from_fn(|i| &rows[i / 4][i % 4].re);
    let vector = crate::radical::Real::dual_of_three(&inputs)?;
    Some(vector.map(|re| Complex {
        re,
        im: crate::radical::Real::zero(),
    }))
}

pub fn plane_through(a: &Point, b: &Point, c: &Point) -> Result<Plane, String> {
    if let Some(v) = radical_dual([&a.0, &b.0, &c.0]) {
        return Plane::new(v).map_err(|_| "non-unique: points do not determine a plane".into());
    }
    let basis = nullspace(vec![a.0.clone(), b.0.clone(), c.0.clone()]);
    if basis.len() != 1 {
        return Err("non-unique: points do not determine a plane".into());
    }
    Plane::new(basis[0].clone())
}

pub fn meet_planes(a: &Plane, b: &Plane, c: &Plane) -> Result<Point, String> {
    if let Some(v) = radical_dual([&a.0, &b.0, &c.0]) {
        return Point::new(v).map_err(|_| "non-unique: planes do not determine a point".into());
    }
    let basis = nullspace(vec![a.0.clone(), b.0.clone(), c.0.clone()]);
    if basis.len() != 1 {
        return Err("non-unique: planes do not determine a point".into());
    }
    Point::new(basis[0].clone())
}

#[derive(Clone, Debug)]
pub struct Line {
    a: Point,
    b: Point,
}

pub enum LineIntersection {
    Point(Box<Point>),
    Coincident,
    Skew,
}
pub enum LinePlaneIntersection {
    Point(Box<Point>),
    Contained,
}

impl Line {
    pub fn basis(&self) -> (&Point, &Point) {
        (&self.a, &self.b)
    }
    pub fn through(a: Point, b: Point) -> Result<Self, String> {
        if a.equivalent(&b) {
            return Err("non-unique: coincident points do not determine a line".into());
        }
        Ok(Self { a, b })
    }
    pub fn plucker(&self) -> Vec<Complex> {
        [(0, 1), (0, 2), (0, 3), (1, 2), (1, 3), (2, 3)]
            .iter()
            .map(|&(i, j)| {
                self.a.0[i]
                    .mul(&self.b.0[j])
                    .sub(&self.a.0[j].mul(&self.b.0[i]))
            })
            .collect()
    }
    pub fn contains(&self, point: &Point) -> bool {
        nullspace(vec![self.a.0.clone(), self.b.0.clone(), point.0.clone()]).len() == 2
    }
    pub fn intersect(&self, other: &Self) -> LineIntersection {
        let rows = (0..4)
            .map(|i| {
                [
                    self.a.0[i].clone(),
                    self.b.0[i].clone(),
                    Complex::zero().sub(&other.a.0[i]),
                    Complex::zero().sub(&other.b.0[i]),
                ]
            })
            .collect();
        let basis = nullspace(rows);
        match basis.len() {
            0 => LineIntersection::Skew,
            1 => {
                let v = &basis[0];
                let p =
                    std::array::from_fn(|i| self.a.0[i].mul(&v[0]).add(&self.b.0[i].mul(&v[1])));
                LineIntersection::Point(Box::new(Point::new(p).expect("independent line basis")))
            }
            _ => LineIntersection::Coincident,
        }
    }
    pub fn intersect_plane(&self, plane: &Plane) -> LinePlaneIntersection {
        let u = dot(&plane.0, &self.a.0);
        let v = dot(&plane.0, &self.b.0);
        if u.is_zero() && v.is_zero() {
            return LinePlaneIntersection::Contained;
        }
        let p = std::array::from_fn(|i| v.mul(&self.a.0[i]).sub(&u.mul(&self.b.0[i])));
        LinePlaneIntersection::Point(Box::new(Point::new(p).expect("independent line basis")))
    }
}

/// Standard real structure, affine chart W != 0 and Euclidean bilinear form.
/// This is a named context, not an implicit metric on all projective spaces.
pub struct StandardContext;
impl StandardContext {
    pub fn infinity_plane() -> Plane {
        Plane::new([
            Complex::zero(),
            Complex::zero(),
            Complex::zero(),
            Complex::one(),
        ])
        .unwrap()
    }
    // In the standard chart the absolute is the restriction of this
    // quadratic form to W=0. Its complexification has no conjugation.
    pub fn absolute_form() -> [Complex; 10] {
        std::array::from_fn(|i| {
            if i < 3 {
                Complex::one()
            } else {
                Complex::zero()
            }
        })
    }
    pub fn absolute_contains(p: &Point) -> bool {
        p.is_at_infinity() && crate::constructions::quadric_at(&Self::absolute_form(), p).is_zero()
    }
}

/// Affine midpoint in the explicitly selected chart W != 0, including Q(i).
pub fn midpoint(a: &Point, b: &Point) -> Result<Point, String> {
    if a.is_at_infinity() || b.is_at_infinity() {
        return Err("undefined: affine midpoint requires W!=0".into());
    }
    let two = Complex::parse("2", "0")?;
    let mut value = std::array::from_fn(|_| Complex::zero());
    for (i, coordinate) in value.iter_mut().take(3).enumerate() {
        *coordinate = a.coordinates()[i]
            .div(&a.coordinates()[3])?
            .add(&b.coordinates()[i].div(&b.coordinates()[3])?)
            .div(&two)?;
    }
    value[3] = Complex::one();
    Point::new(value)
}

pub fn validate_tetrahedron(points: &[Point; 4]) -> Result<(), String> {
    let plane = plane_through(&points[0], &points[1], &points[2])
        .map_err(|_| "undefined: tetrahedron vertices are coplanar".to_string())?;
    if plane.contains(&points[3]) {
        return Err("undefined: tetrahedron vertices are coplanar".into());
    }
    Ok(())
}
