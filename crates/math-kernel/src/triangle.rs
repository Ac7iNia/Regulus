//! A real affine triangle in P³. The fourth column is a normal direction,
//! used only to invert the embedding. Its coordinate must vanish on input.
use crate::constructions::{self as c, V3};
use crate::geometry::{Line, Plane, Point};
use crate::projective::{apply, inverse, transpose, Matrix};
use crate::scalar::Complex as C;
use std::array::from_fn;

mod centers;
mod cubics;

pub struct Triangle {
    basis: Matrix,
    inv: Matrix,
    pub plane: Plane,
    pub squares: V3,
}

fn sum(a: &V3) -> C {
    a[0].add(&a[1]).add(&a[2])
}
fn twice(x: &C) -> C {
    x.add(x)
}

impl Triangle {
    pub fn new(points: &[Point]) -> Result<Self, String> {
        let [a, b, d] = points else {
            return Err("undefined: expected three vertices".into());
        };
        if points.iter().any(|p| p.is_at_infinity() || !p.is_real()) {
            return Err("undefined: triangle needs finite real vertices".into());
        }
        let vertices = [c::affine(a)?, c::affine(b)?, c::affine(d)?];
        let normal = c::cross(
            &c::sub(&vertices[1], &vertices[0]),
            &c::sub(&vertices[2], &vertices[0]),
        );
        let mut columns: Matrix = from_fn(|i| {
            if i == 3 {
                from_fn(|_| C::zero())
            } else {
                c::point(vertices[i].clone()).coordinates().clone()
            }
        });
        columns[3][..3].clone_from_slice(&normal);
        let basis = transpose(&columns);
        let inv = inverse(&basis).map_err(|_| "undefined: collinear triangle vertices")?;
        let plane = Plane::new(inv[3].clone())?;
        let squares = from_fn(|i| {
            let u = c::sub(&vertices[(i + 1) % 3], &vertices[(i + 2) % 3]);
            c::dot(&u, &u)
        });
        Ok(Self {
            basis,
            inv,
            plane,
            squares,
        })
    }
    pub fn point(&self, x: &V3) -> Result<Point, String> {
        Point::new(apply(
            &self.basis,
            &[x[0].clone(), x[1].clone(), x[2].clone(), C::zero()],
        ))
    }
    pub fn coordinates(&self, p: &Point) -> Result<V3, String> {
        let [x, y, z, h] = apply(&self.inv, p.coordinates());
        if !h.is_zero() {
            return Err("undefined: point outside triangle plane".into());
        }
        Ok([x, y, z])
    }
    pub fn line(&self, l: &V3) -> Result<Line, String> {
        let basis = c::nullspace(vec![l.to_vec()], 3);
        if basis.len() != 2 {
            return Err("undefined: all-zero triangle line".into());
        }
        let point = |i: usize| self.point(&from_fn(|j| basis[i][j].clone()));
        Line::through(point(0)?, point(1)?)
    }
    pub fn isogonal(&self, x: &V3) -> Result<V3, String> {
        let y: V3 = from_fn(|i| self.squares[i].mul(&x[(i + 1) % 3]).mul(&x[(i + 2) % 3]));
        if y.iter().all(C::is_zero) {
            return Err("undefined: triangle vertex has no single conjugate".into());
        }
        Ok(y)
    }
    pub fn side(&self, i: usize) -> Result<C, String> {
        Ok(C {
            re: self.squares[i].re.sqrt_checked()?,
            im: crate::radical::Real::zero(),
        })
    }
    pub fn oriented_normal(&self) -> V3 {
        // The last basis column is AB x AC, before plane normalization.
        from_fn(|i| self.basis[i][3].clone())
    }
    pub fn area(&self) -> Result<C, String> {
        let n = self.oriented_normal();
        let area = C {
            re: c::dot(&n, &n).re.sqrt_checked()?,
            im: crate::radical::Real::zero(),
        };
        area.div(&twice(&C::one()))
    }
    fn circumcenter(&self) -> V3 {
        let total = sum(&self.squares);
        from_fn(|i| self.squares[i].mul(&total.sub(&twice(&self.squares[i]))))
    }
}
