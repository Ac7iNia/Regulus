//! Ordered affine frame. The column representatives have W=1 even if
//! their original homogeneous representatives have complex scale.
use crate::constructions::{self as c, V3};
use crate::geometry::{Line, Plane, Point, Vector4};
use crate::projective::{apply, inverse, transform_line, transpose, Matrix};
use crate::radical::Real;
use crate::scalar::Complex as C;
use std::array::from_fn;

pub struct Frame {
    pub vertices: [V3; 4],
    pub h: Matrix,
    pub dual: Matrix,
    pub inv: Matrix,
}

pub struct Angle {
    pub numerator: Real,
    pub denominator_squared: Real,
}
impl Angle {
    fn between(u: &V3, v: &V3) -> Self {
        Self {
            numerator: c::dot(u, v).re,
            denominator_squared: c::dot(u, u).re.mul(&c::dot(v, v).re),
        }
    }
}

impl Frame {
    pub fn new(points: &[Point]) -> Result<Self, String> {
        if points.len() != 4 || points.iter().any(|p| !p.is_real() || p.is_at_infinity()) {
            return Err("undefined: frame requires four finite real vertices".into());
        }
        let vertices = [
            c::affine(&points[0])?,
            c::affine(&points[1])?,
            c::affine(&points[2])?,
            c::affine(&points[3])?,
        ];
        let h = transpose(&from_fn(|i| {
            c::point(vertices[i].clone()).coordinates().clone()
        }));
        let inv = inverse(&h).map_err(|_| "undefined: tetrahedron vertices are coplanar")?;
        Ok(Self {
            vertices,
            h,
            dual: transpose(&inv),
            inv,
        })
    }
    pub fn point(&self, v: &Vector4) -> Result<Point, String> {
        Point::new(apply(&self.h, v))
    }
    pub fn plane(&self, v: &Vector4) -> Result<Plane, String> {
        Plane::new(apply(&self.dual, v))
    }
    pub fn line(&self, l: &Line) -> Result<Line, String> {
        transform_line(&self.h, l)
    }
    pub fn point_coordinates(&self, p: &Point) -> Vector4 {
        apply(&self.inv, p.coordinates())
    }
    /// Columns of H have W=1, so the weight sum is exactly world W.
    /// Division is in the complex field, including for non-real points.
    pub fn normalized_weights(weights: &Vector4) -> Result<Option<Vector4>, String> {
        if weights.iter().all(C::is_zero) {
            return Err("undefined: all-zero homogeneous vector".into());
        }
        let sum = weights.iter().fold(C::zero(), |s, x| s.add(x));
        if sum.is_zero() {
            return Ok(None);
        }
        let mut normalized = weights.clone();
        let reciprocal = C::one().div(&sum)?;
        for weight in &mut normalized {
            *weight = weight.mul(&reciprocal).checked()?;
        }
        Ok(Some(normalized))
    }
    pub fn plane_coordinates(&self, p: &Plane) -> Vector4 {
        apply(&transpose(&self.h), p.coordinates())
    }
    pub fn line_coordinates(&self, l: &Line) -> Result<Vec<C>, String> {
        Ok(transform_line(&self.inv, l)?.plucker())
    }
    fn edge(&self, i: usize, j: usize) -> V3 {
        c::sub(&self.vertices[j], &self.vertices[i])
    }
    pub fn length_squared(&self, i: usize, j: usize) -> Real {
        let u = self.edge(i, j);
        c::dot(&u, &u).re
    }
    pub fn area_squared(&self, i: usize) -> Real {
        let [j, k, l] = opposite(i);
        let n = c::cross(&self.edge(j, k), &self.edge(j, l));
        c::dot(&n, &n).re.mul(&Real::parse("1/4").unwrap())
    }
    pub fn signed_volume(&self) -> Real {
        c::dot(
            &self.edge(0, 1),
            &c::cross(&self.edge(0, 2), &self.edge(0, 3)),
        )
        .re
        .mul(&Real::parse("1/6").unwrap())
    }
    pub fn face_angle(&self, i: usize, j: usize, k: usize) -> Angle {
        Angle::between(&self.edge(j, i), &self.edge(j, k))
    }
    // Both normals use the same oriented edge. Their angle equals the angle
    // of the two inward half-planes in a section perpendicular to that edge.
    pub fn dihedral(&self, i: usize, j: usize) -> Angle {
        let d = self.edge(i, j);
        let [k, l] = remaining(i, j);
        Angle::between(
            &c::cross(&d, &self.edge(i, k)),
            &c::cross(&d, &self.edge(i, l)),
        )
    }
    pub fn altitude(&self, i: usize) -> Result<Line, String> {
        c::perpendicular_line_plane(
            &c::point(self.vertices[i].clone()),
            &Plane::new(self.inv[i].clone())?,
        )
    }
    pub fn face_center(&self, i: usize) -> Result<Point, String> {
        self.point(&from_fn(|j| if i == j { C::zero() } else { C::one() }))
    }
    pub fn centroid(&self) -> Result<Point, String> {
        self.point(&from_fn(|_| C::one()))
    }
    pub fn circumsphere(&self) -> Result<c::Sphere, String> {
        c::sphere_four_points(&self.vertices.clone().map(c::point))
    }
    pub fn incenter(&self) -> Result<Point, String> {
        let mut weights = from_fn(|_| C::zero());
        for (i, w) in weights.iter_mut().enumerate() {
            w.re = self.area_squared(i).sqrt_checked()?;
        }
        // Four independent face radicals may exceed the common field limit.
        Real::common_field(
            self.vertices
                .iter()
                .flatten()
                .chain(weights.iter())
                .map(|z| &z.re),
        )?;
        self.point(&weights)
    }
    pub fn insphere(&self) -> Result<c::Sphere, String> {
        let center = self.incenter()?;
        let normal: V3 = from_fn(|i| self.inv[0][i].clone());
        let offset = self.point_coordinates(&c::point(c::affine(&center)?))[0].clone();
        c::sphere_squared(&center, offset.mul(&offset).div(&c::dot(&normal, &normal))?)
    }
    pub fn monge(&self) -> Result<Point, String> {
        // The midpoint of the circumcenter and Monge point is the centroid.
        let g = c::affine(&self.centroid()?)?;
        Ok(c::point(c::sub(
            &c::add(&g, &g),
            &c::affine(&self.circumsphere()?.center)?,
        )))
    }
}
pub fn opposite(i: usize) -> [usize; 3] {
    let mut it = (0..4).filter(|&j| i != j);
    from_fn(|_| it.next().unwrap())
}
pub fn remaining(i: usize, j: usize) -> [usize; 2] {
    let mut it = (0..4).filter(|&k| k != i && k != j);
    from_fn(|_| it.next().unwrap())
}
pub fn index(value: &C) -> Result<usize, String> {
    (0..4)
        .find(|i| value == &C::parse(&(i + 1).to_string(), "0").unwrap())
        .ok_or_else(|| "undefined: vertex index must be 1..4".into())
}
