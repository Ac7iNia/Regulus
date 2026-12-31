//! Circle inversion in the triangle plane. Use the signed squared radius
//! for the polar circle, including its negative value in acute triangles.
use super::*;

// Symmetric polar form of a circumconic, twice its value on the diagonal.
fn polar(q: &V3, u: &V3, v: &V3) -> C {
    (0..3).fold(C::zero(), |t, i| {
        let j = (i + 1) % 3;
        let k = (i + 2) % 3;
        t.add(&q[i].mul(&u[j].mul(&v[k]).add(&u[k].mul(&v[j]))))
    })
}

impl Triangle {
    // Inversible pK: pivot P on the circumcircle, isopivot O.
    // The pole of the conjugation that exchanges P and O is P·O.
    pub(super) fn inversible(&self, pivot: usize) -> Result<Cubic, String> {
        let p = self.weight(pivot)?;
        if !polar(&self.squares, &p, &p).is_zero() {
            return Err("undefined: inversible pivot off circumcircle".into());
        }
        let o = self.circumcenter();
        let w = from_fn(|i| o[i].mul(&p[i]));
        if w.iter().any(C::is_zero) {
            return Err("undefined: inversible pole on a sideline".into());
        }
        Ok(pivotal(&w, &p))
    }

    fn inversion_data(&self, orthic: bool) -> Result<(V3, C), String> {
        let d = sum(&self.circumcenter());
        let (point, r2) = if orthic {
            (
                self.center(4)?,
                C::zero().sub(&product(&self.conway())).div(&twice(&d))?,
            )
        } else {
            (self.circumcenter(), product(&self.squares).div(&d)?)
        };
        if r2.is_zero() {
            return Err("undefined: polar circle has zero radius".into());
        }
        Ok((c::scale(&point, &C::one().div(&sum(&point))?), r2))
    }

    // Let h=sum(X), u=X-hP, q=|u|². Inversion sends X to qP+r²hu.
    // The conic B passes through P, so after removing the factor r²h
    // the pullback is 2q B(P,u) + r²h B(u,u).
    pub(super) fn invert_hyperbola(&self, number: usize) -> Result<Cubic, String> {
        let (p, r2) = self.inversion_data(matches!(number, 1300 | 1436))?;
        let coeff = self.weight(match number {
            903 => 850,  // Thomson triangle
            1300 => 523, // Kiepert
            _ => 647,    // Jerabek: isogonal image of the Euler line
        })?;
        let b = |u: &V3, v: &V3| {
            match number {
                903 => {
                    // sum b²c²(b²-c²) x(h-3x), polarized.
                    let t = |p: &V3| -> V3 {
                        let h = sum(p);
                        from_fn(|i| h.sub(&p[i]).sub(&twice(&p[i])))
                    };
                    let a = t(u);
                    let d = t(v);
                    c::dot(&coeff, &from_fn(|i| u[i].mul(&d[i]).add(&v[i].mul(&a[i]))))
                }
                904 => {
                    let anti = |p: &V3| {
                        let s = sum(p);
                        from_fn(|i| s.sub(&twice(&p[i])))
                    };
                    polar(&coeff, &anti(u), &anti(v))
                }
                _ => polar(&coeff, u, v),
            }
        };
        if !b(&p, &p).is_zero() {
            return Err("unsupported: inversion center off the conic".into());
        }
        let directions: [V3; 3] = from_fn(|i| {
            from_fn(|j| {
                if i == j {
                    C::one().sub(&p[j])
                } else {
                    C::zero().sub(&p[j])
                }
            })
        });
        let tangent: V3 = from_fn(|i| b(&p, &directions[i]));
        if tangent.iter().all(C::is_zero) {
            return Err("undefined: hyperbola singular at inversion center".into());
        }
        let mut f = Cubic::with_capacity(27);
        for (i, u) in directions.iter().enumerate() {
            for (j, v) in directions.iter().enumerate() {
                // On sum=0 the Euclidean norm is -sum a² y z.
                let norm = polar(&self.squares, u, v);
                let quad = r2.mul(&b(u, v));
                for (k, t) in tangent.iter().enumerate() {
                    f.push(([i, j, k], quad.sub(&norm.mul(t))));
                }
            }
        }
        Ok(f)
    }
}
