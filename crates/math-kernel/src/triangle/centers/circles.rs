//! Centers characterized by circles and their contacts.
use super::*;

impl Triangle {
    pub(super) fn schroeder_center(&self, number: usize) -> Result<V3, String> {
        // The three second-intersection problems use respectively
        // (incenter, intouch), (Bevan, extouch), (incenter, extouch).
        let a = self.side_lengths()?;
        let p = sum(&a);
        let t: V3 = from_fn(|i| p.sub(&triple(&a[i])));
        let d = side_defects(&a);
        Ok(match number {
            1155 => cyclic(|i, j, k| {
                let u = square(&a[j].sub(&a[k])).add(&a[i].mul(&t[i]));
                a[i].mul(&u)
            }),
            1319 => {
                let inv = reciprocals(&d);
                from_fn(|i| a[i].mul(&t[i]).mul(&inv[i]))
            }
            1339 => {
                // A single p=4a gives a vertex. Two such equalities
                // would force c=a+b, excluded by the triangle basis.
                let inv = reciprocals(&from_fn(|i| t[i].sub(&a[i])));
                let q = self.cos_numerators();
                cyclic(|i, j, k| {
                    let u = twice(&twice(&a[j].mul(&a[k]).mul(&d[i]))).sub(&p.mul(&q[i]));
                    a[i].mul(&t[i]).mul(&u).mul(&inv[i])
                })
            }
            _ => unreachable!(),
        })
    }

    pub(super) fn johnson_yff_center(&self, number: usize) -> Result<V3, String> {
        // The three centers C_A = (R I ± r A)/(R ± r) form a homothetic
        // copy of ABC. Their circumcenter is the common point, their
        // orthocenter is the fourth circle's center. C_A to the midpoint
        // of BC gives the perspector (R I ± 3r G)/(R ± 3r).
        let a = self.side_lengths()?;
        let s = &self.squares;
        let scale = twice(&a[0].mul(&a[1]).mul(&a[2]));
        let d2 = sum(&self.circumcenter());
        Ok(cyclic(|i, j, k| {
            let u = a[i].mul(&scale);
            let diff = square(&s[j].sub(&s[k]));
            let (base, term) = match number {
                // a(2 ± cos(B-C))
                495 | 496 => (twice(&u), s[i].mul(&s[j].add(&s[k])).sub(&diff)),
                // a(1 ± 2 sin B sin C)
                498 | 499 => (u, d2.clone()),
                // a(1 ± 2 cos B cos C)
                1478 | 1479 => (u, square(&s[i]).sub(&diff)),
                _ => unreachable!(),
            };
            if matches!(number, 495 | 498 | 1478) {
                base.add(&term)
            } else {
                base.sub(&term)
            }
        }))
    }

    pub(super) fn circle_center(&self, number: usize) -> Result<V3, String> {
        let s = &self.squares;
        Ok(match number {
            175 | 176 | 481 | 482 => {
                // Exradius r_A = 2 area / d_A. The outer center has
                // zero weight sum at the transition to a common tangent.
                let sides = self.side_lengths()?;
                let defects = side_defects(&sides);
                let inv = reciprocals(&defects);
                // The contact perspectors X481/X482 use twice the exradius.
                let area2 = twice(&self.area()?);
                let term = if number > 176 { twice(&area2) } else { area2 };
                from_fn(|i| {
                    let side = sides[i].mul(&defects[i]);
                    let t = if matches!(number, 175 | 481) {
                        side.sub(&term)
                    } else {
                        side.add(&term)
                    };
                    t.mul(&inv[i])
                })
            }
            181 => {
                let sides = self.side_lengths()?;
                let inv = reciprocals(&side_defects(&sides));
                cyclic(|i, j, k| {
                    self.squares[i]
                        .mul(&square(&sides[j].add(&sides[k])))
                        .mul(&inv[i])
                })
            }
            351 => {
                // For b=c the Parry circle degenerates into a line and
                // the projective center lies in the BC direction.
                let d = self.square_differences();
                let total = sum(s);
                from_fn(|i| s[i].mul(&d[i]).mul(&total.sub(&triple(&s[i]))))
            }
            354 => {
                let sides = self.side_lengths()?;
                cyclic(|i, j, k| {
                    let t = sides[i].mul(&sides[j].add(&sides[k]));
                    sides[i].mul(&t.sub(&square(&sides[j].sub(&sides[k]))))
                })
            }
            355 => midpoint(&self.center(4)?, &self.center(8)?),
            389 => {
                // a(cos A cot A cot B cot C - sin A), cleared by (4 area)³.
                let q = self.cos_numerators();
                let product = q[0].mul(&q[1]).mul(&q[2]);
                let d4 = square(&sum(&self.circumcenter()));
                from_fn(|i| s[i].mul(&q[i].mul(&product).sub(&d4)))
            }
            478 => {
                let a = self.side_lengths()?;
                let d = side_defects(&a);
                let inv = reciprocals(&d);
                let abc2 = twice(&a[0].mul(&a[1]).mul(&a[2]));
                let diff = self.square_differences();
                from_fn(|i| {
                    let t = square(&s[i]).sub(&square(&diff[i])).sub(&abc2.mul(&d[i]));
                    s[i].mul(&inv[i]).mul(&t)
                })
            }
            484 => {
                // 1 + 2(cos A - cos B - cos C) in trilinear coordinates.
                let a = self.side_lengths()?;
                let abc = a[0].mul(&a[1]).mul(&a[2]);
                let q = self.cos_numerators();
                let u: V3 = from_fn(|i| a[i].mul(&q[i]));
                cyclic(|i, j, k| a[i].mul(&abc.add(&u[i]).sub(&u[j]).sub(&u[k])))
            }
            593 => {
                // The A-circle is the circumcircle scaled about A by
                // 1 - a²/(b+c)². Its second intercepts span a parallel to BC.
                let a = self.side_lengths()?;
                let inv = reciprocals(&cyclic(|_, j, k| a[j].add(&a[k])));
                from_fn(|i| s[i].mul(&square(&inv[i])))
            }
            595 => {
                let a = self.side_lengths()?;
                let p = sum(&a);
                cyclic(|i, j, k| s[i].mul(&a[i].mul(&p).sub(&a[j].mul(&a[k]))))
            }
            600 | 5507 => {
                // The A-circle has powers (0, c(c ± R), b(b ± R)) at
                // the vertices. Differences of powers are affine. With
                // t_A = a(a ± R) their common radical center has weights
                // t_A(t_B+t_C-t_A). R = abc/(4 area).
                // For X5507 choose the near intercepts, so the minus sign
                // applies in BOTH factors. This agrees with ETC's geometric
                // definition and line X600 X4640, unlike the printed second sign.
                let a = self.side_lengths()?;
                let abc = a[0].mul(&a[1]).mul(&a[2]);
                let d = twice(&twice(&self.area()?));
                let t: V3 = from_fn(|i| {
                    let term = a[i].mul(&abc);
                    let scaled = s[i].mul(&d);
                    if number == 600 {
                        scaled.add(&term)
                    } else {
                        scaled.sub(&term)
                    }
                });
                let def = side_defects(&t);
                from_fn(|i| t[i].mul(&def[i]))
            }
            1116 => {
                // Lester circle, through O, N and both isogonic centers.
                // With x=a², y=b², z=c², multiply by D² to clear R².
                // The symmetric factor reduces to (y-z)²+(x-3R²)(y+z-2x).
                let d2 = sum(&self.circumcenter());
                let radius = triple(&s[0].mul(&s[1]).mul(&s[2]));
                let total = sum(s);
                let diff = self.square_differences();
                from_fn(|i| {
                    let t = total.sub(&triple(&s[i]));
                    let u = s[i].mul(&d2).sub(&radius);
                    diff[i].mul(&square(&diff[i]).mul(&d2).add(&t.mul(&u)))
                })
            }
            1118 | 1119 => {
                // Divide out 2abc in both trilinear-to-barycentric conversions.
                let a = self.side_lengths()?;
                let q = self.cos_numerators();
                let bc = reciprocals(&a).each_ref().map(twice);
                let inv = reciprocals(&from_fn(|i| match number {
                    1118 => square(&q[i]),
                    _ => q[i].mul(&bc[i].add(&q[i])),
                }));
                from_fn(|i| bc[i].sub(&q[i]).mul(&inv[i]))
            }
            1122 => {
                let a = self.side_lengths()?;
                let inv = reciprocals(&side_defects(&a));
                cyclic(|i, j, k| {
                    let t = a[i].mul(&a[j].add(&a[k])).add(&square(&a[j].sub(&a[k])));
                    a[i].mul(&t).mul(&inv[i])
                })
            }
            1123 => {
                // Paasche: a/(1 + sin A) is proportional to 1/(bc + 2 area).
                let a = self.side_lengths()?;
                let area2 = twice(&self.area()?);
                reciprocals(&cyclic(|_, j, k| a[j].mul(&a[k]).add(&area2)))
            }
            1153 => {
                // Center of the six circumcenters of the median subtriangles.
                // Use 4D² + 5a²(b²+c²) + 2b²c² - 6a⁴ to share D².
                let d4 = twice(&twice(&sum(&self.circumcenter())));
                cyclic(|i, j, k| {
                    let x = s[i].mul(&s[j].add(&s[k]));
                    let y = triple(&square(&s[i]));
                    d4.add(&twice(&s[j].mul(&s[k]).sub(&y)))
                        .add(&triple(&x))
                        .add(&twice(&x))
                })
            }
            1158 => {
                // Trilinears t_B + t_C - t_A, t_A = sin²(A/2) cos A.
                let a = self.side_lengths()?;
                let q = self.cos_numerators();
                let w = side_defects(&cyclic(|i, j, k| {
                    let u = twice(&a[j].mul(&a[k])).sub(&q[i]);
                    s[i].mul(&q[i]).mul(&u)
                }));
                from_fn(|i| a[i].mul(&w[i]))
            }
            1658 => {
                // a (cos(B-C) + 4 cos(2A) cos B cos C) scaled by 4(abc)³.
                let z = self.cosine_difference_weights();
                let q = reciprocals(&self.cos_numerators());
                let p = self.double_cosines();
                let scale = twice(&s[0].mul(&s[1]).mul(&s[2]));
                from_fn(|i| z[i].mul(&scale).add(&p[i].mul(&q[i])))
            }
            5506 => {
                // Wolk perspector: in terms of perimeter p and q_A the
                // quartic is proportional to p a q_A + abc(4p+a).
                let a = self.side_lengths()?;
                let p = sum(&a);
                let p4 = twice(&twice(&p));
                let q = self.cos_numerators();
                let abc = a[0].mul(&a[1]).mul(&a[2]);
                from_fn(|i| a[i].mul(&q[i]).mul(&p).add(&abc.mul(&p4.add(&a[i]))))
            }
            970 => {
                // Multiply (r² - semiperimeter²) cos A + 2 area sin A
                // by a, then clear 4p², where p is the perimeter.
                let p2 = square(&sum(&self.side_lengths()?));
                let q = self.cos_numerators();
                let d2 = sum(&self.circumcenter());
                let diff = d2.sub(&square(&p2));
                let common = twice(&p2.mul(&d2));
                from_fn(|i| s[i].mul(&diff.mul(&q[i]).add(&common)))
            }
            _ => unreachable!(),
        })
    }
}
