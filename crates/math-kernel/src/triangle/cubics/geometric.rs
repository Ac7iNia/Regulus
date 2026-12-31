//! Families defined by Euclidean conditions in the reference plane.
use super::*;

impl Triangle {
    // CL014-016. A common point Z of the asymptotes makes the polar
    // D_Z F_P vanish identically on the line at infinity. Test its binary
    // quadratic at the three side directions, starting with (0,1,-1).
    // Each equation is bilinear in P,Z. Eliminate Z for Kp or P for Kc.
    pub(super) fn concurrent_asymptotes(
        &self,
        pole: usize,
        locus: AsymptoteLocus,
    ) -> Result<Cubic, String> {
        let w = self.weight(pole)?;
        if w.iter().any(C::is_zero) {
            return Err("undefined: isoconjugation pole on a sideline".into());
        }
        let h = from_fn(|i| {
            let j = (i + 1) % 3;
            let k = (i + 2) % 3;
            let mut m: [[C; 3]; 3] = from_fn(|_| from_fn(|_| C::zero()));
            m[i][i] = w[k].sub(&w[j]);
            m[j][j] = w[i].clone();
            m[k][k] = C::zero().sub(&w[i]);
            let off = twice(&w[i]);
            match locus {
                AsymptoteLocus::Root => {
                    // For the nK0 root locus, the two terms in each
                    // summand have equal signs, unlike the pivotal case.
                    m[i][i] = w[k].add(&w[j]);
                    m[k][k] = w[i].clone();
                    m[j][k] = C::zero().sub(&off);
                    m[k][j] = m[j][k].clone();
                }
                AsymptoteLocus::Pivot | AsymptoteLocus::CommonPoint => {
                    let (p, q) = if matches!(locus, AsymptoteLocus::Pivot) {
                        (j, k)
                    } else {
                        (k, j)
                    };
                    m[p][q] = C::zero().sub(&off);
                    m[q][p] = off;
                }
            }
            m
        });
        Ok(determinant(&h))
    }

    // K142, Table 41. In psK(X512,G) the homogeneous leading
    // part must be harmonic. Using 4 area² grad(y)·grad(z) = -S_A,
    // this fixes the xyz coefficient to -2 sum a² b² for our X512.
    pub(super) fn equilateral_pseudo(&self) -> Result<Cubic, String> {
        let w = self.weight(512)?;
        if w.iter().any(C::is_zero) {
            return Err("undefined: K142 requires a scalene triangle".into());
        }
        let mut f = pivotal(&w, &self.center(2)?);
        let a = &self.squares;
        let t = (0..3).fold(C::zero(), |s, i| s.add(&a[i].mul(&a[(i + 1) % 3])));
        f.push(([0, 1, 2], C::zero().sub(&twice(&t))));
        Ok(f)
    }

    // CL036. Project M to each side, obtaining D_i. For D_i to lie on
    // one circle through P, the rows [D_i-P, |D_i-P|²] must be dependent.
    // Subtract (M-P)·(D_i-P) in the last column. Perpendicular projection
    // leaves x_i p_i times the squared altitude. Clear 2 a_i² and remove
    // the common area factor. The first two columns use affine coordinates
    // in the plane, with the third barycentric difference implicit.
    pub(super) fn pedal_circle_through(&self, point: usize) -> Result<Cubic, String> {
        let p = self.weight(point)?;
        let total = sum(&p);
        if total.is_zero() {
            return Err("undefined: finite pedal-circle point required".into());
        }
        let s = self.conway();
        let h = from_fn(|i| {
            let scale = twice(&self.squares[i]);
            from_fn(|j| {
                from_fn(|k| {
                    if k == 2 {
                        return if j == i { p[i].clone() } else { C::zero() };
                    }
                    let projection = if j == i && k != i {
                        s[3 - i - k].clone()
                    } else if j != i && k == j {
                        scale.clone()
                    } else {
                        C::zero()
                    };
                    total.mul(&projection).sub(&p[k].mul(&scale))
                })
            })
        });
        Ok(determinant(&h))
    }

    // K100. The signed areas along BC have sum x times the reference
    // area. Their difference is given by the projection of M on BC.
    pub(super) fn pedalsix(&self) -> Cubic {
        let a = &self.squares;
        let scale = product(a);
        let mut f = Cubic::with_capacity(9);
        for i in 0..3 {
            let j = (i + 1) % 3;
            let k = (i + 2) % 3;
            f.push(([i, i, k], scale.clone()));
            f.push(([i, i, j], C::zero().sub(&scale)));
            f.push(([i, i, i], a[k].sub(&a[j]).mul(&a[j]).mul(&a[k])));
        }
        f
    }

    // Table 44. Orthogonality to a circle in the Euler pencil.
    // Four times the squared doubled area is sum(circumcenter()).
    pub(super) fn orthogonal_pedal_circle(&self, circumcircle: bool) -> Cubic {
        let mut f = non_pivotal(&self.squares, &self.squares);
        for (_, c) in &mut f {
            *c = twice(&twice(c));
        }
        let s = sum(&self.circumcenter());
        f.push(([0, 1, 2], if circumcircle { twice(&s) } else { s }));
        f
    }

    // K_lambda(Q), Gibert, A Remarkable Rational Transformation §4.
    // Combine the three nodal cubics by collecting the two terms
    // supported on each side. Here s_i is twice Conway's S_i.
    pub(super) fn nodal_net(&self, point: usize, lambda: i32) -> Result<Cubic, String> {
        let p = self.weight(point)?;
        let s = self.conway();
        let mut f = Cubic::with_capacity(6);
        for i in 0..3 {
            let j = (i + 1) % 3;
            let k = (i + 2) % 3;
            let a = twice(&self.squares[i]);
            let term = |j: usize, k: usize| {
                let g = p[i].mul(&s[j]);
                let h = p[k].mul(&a);
                match lambda {
                    1 => g.sub(&h),                  // Orion
                    -1 => C::zero().sub(&g.add(&h)), // Thomson centroidal
                    _ => unreachable!(),
                }
            };
            f.push(([j, j, k], term(j, k)));
            f.push(([j, k, k], C::zero().sub(&term(k, j))));
        }
        Ok(f)
    }

    // Allardice A1(P), CL010. Subtract the product of the three
    // coordinate lines from the bicevian conic times x+y+z, with
    // the scale fixed by the double point P. This is not generally
    // a circumcubic: keep x³, y³ and z³.
    pub(super) fn allardice(&self, node: usize) -> Result<Cubic, String> {
        let p = self.weight(node)?;
        if sum(&p).is_zero() {
            return Err("undefined: Allardice node at infinity".into());
        }
        let mut f = Cubic::with_capacity(10);
        for i in 0..3 {
            let j = (i + 1) % 3;
            let k = (i + 2) % 3;
            let a = p[j].mul(&p[k]);
            f.push(([i, j, j], a.clone()));
            f.push(([i, k, k], a.clone()));
            f.push(([i, i, i], C::zero().sub(&a)));
        }
        f.push(([0, 1, 2], C::zero().sub(&sum(&square(&p)))));
        Ok(f)
    }

    // Del(P), CL033. The midpoints force opposite coefficients of
    // y²z and yz². At P the three partial derivatives vanish, giving
    // p²(-p+q+r) and cyclic shifts up to a common factor.
    pub(super) fn deleham(&self, node: usize) -> Result<Cubic, String> {
        let p = self.weight(node)?;
        let total = sum(&p);
        let mut f = Cubic::with_capacity(7);
        let mut mixed = C::zero();
        for i in 0..3 {
            let j = (i + 1) % 3;
            let k = (i + 2) % 3;
            let t = p[i].mul(&total.sub(&twice(&p[i])));
            let a = t.mul(&p[i]);
            f.push(([j, j, k], a.clone()));
            f.push(([j, k, k], C::zero().sub(&a)));
            mixed = mixed.sub(&t.mul(&p[j].sub(&p[k])));
        }
        f.push(([0, 1, 2], mixed));
        Ok(f)
    }

    // A point M is on spK(P,Q) when M* and the reflection of M
    // about Q are collinear with P. Expand
    // det(M*, 2 sum(M) Q - sum(Q) M, P) by its middle column.
    pub(super) fn sympivotal(&self, point: usize, center: usize) -> Result<Cubic, String> {
        let p = self.weight(point)?;
        let q = self.weight(center)?;
        let total = sum(&q);
        if total.is_zero() {
            return Err("undefined: sympivotal reflection needs a finite center".into());
        }
        let mut f = pivotal(&self.squares, &p);
        for (_, t) in &mut f {
            *t = t.mul(&total);
        }
        let axis = c::cross(&q, &p);
        for i in 0..3 {
            let a = twice(&self.squares[i].mul(&axis[i]));
            for l in 0..3 {
                f.push(([(i + 1) % 3, (i + 2) % 3, l], a.clone()));
            }
        }
        Ok(f)
    }

    // Gibert CL039: for M=(x,y,z), T=x+y+z and Q=sum a² yz,
    // the Droz-Farny pole has coordinates (2 S_A x T - Q, ...).
    // Collect det(M, pole(M), P) by the three side products yz,zx,xy.
    pub(super) fn droz_farny(&self, point: usize) -> Result<Cubic, String> {
        let p = self.weight(point)?;
        let s = self.conway();
        let d: V3 = from_fn(|i| p[(i + 1) % 3].sub(&p[(i + 2) % 3]));
        let mut f = Cubic::with_capacity(9);
        for i in 0..3 {
            let j = (i + 1) % 3;
            let k = (i + 2) % 3;
            let factor = p[i].mul(&s[k].sub(&s[j]));
            for (l, t) in d.iter().enumerate() {
                f.push(([j, k, l], factor.add(&self.squares[i].mul(t))));
            }
        }
        Ok(f)
    }

    // O(P) is linear in P. Expand collinearity of M, P and the
    // trilinear pole of the orthotransversal of M. This polynomial
    // construction also handles an ideal orthopivot without division.
    pub(super) fn orthopivotal(&self, pivot: usize) -> Result<Cubic, String> {
        let p = self.weight(pivot)?;
        let s = self.conway();
        let mut f = Cubic::with_capacity(6);
        for i in 0..3 {
            let j = (i + 1) % 3;
            let k = (i + 2) % 3;
            let term = |u: usize, v: usize| self.squares[v].mul(&p[i]).sub(&s[u].mul(&p[v]));
            f.push(([i, j, j], term(j, k)));
            f.push(([i, k, k], C::zero().sub(&term(k, j))));
        }
        Ok(f)
    }

    // K(P), Gibert, Forum Geometricorum 2 (2002), §3. On BC the
    // perpendicular projection of P divides the side in the ratio
    // (a² r + S_B p) : (a² q + S_C p). Cyclically this gives the
    // ratios of the six coefficients. Impose a double point at P.
    // Use the polynomial form so a projection can coincide with a
    // vertex, and keep all three altitudes in the specialization P=H.
    pub(super) fn generalized_lemoine(&self, node: usize) -> Result<Cubic, String> {
        let p = self.weight(node)?;
        let s = self.conway();
        let mut f = Cubic::with_capacity(7);
        let mut mixed = C::zero();
        for i in 0..3 {
            let j = (i + 1) % 3;
            let k = (i + 2) % 3;
            let coeff = |u: usize, v: usize| {
                p[v].mul(&twice(&self.squares[v].mul(&p[i])).add(&s[u].mul(&p[v])))
            };
            f.push(([i, j, j], coeff(j, k)));
            f.push(([i, k, k], C::zero().sub(&coeff(k, j))));
            mixed = mixed.add(&self.squares[i].mul(&p[i]).mul(&p[j].sub(&p[k])));
        }
        f.push(([0, 1, 2], twice(&mixed)));
        Ok(f)
    }
}
