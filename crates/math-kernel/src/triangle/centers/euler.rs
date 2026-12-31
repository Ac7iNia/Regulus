//! Centers on the Euler line and constructions using its direction.
use super::*;

impl Triangle {
    pub(super) fn ehrmann_center(&self, number: usize) -> Result<V3, String> {
        Ok(match number {
            442 => {
                // Radical center in the excentral triangle. Its coordinates
                // are pairwise sums of the Schiffler weights of ABC.
                let t = self.center(21)?;
                cyclic(|_, j, k| t[j].add(&t[k]))
            }
            973 => {
                // Use powers, avoiding the malformed degree-10 print formula.
                // With origin A and B',C' the altitude feet of B,C, the
                // circle of AB'C' has diameter AH. Its nine-point center
                // is (2B'+2C'-H)/4, radius AH/4. Thus the power of A in
                // that circle is (AB·AC)^3/(2 b² c²). Store powers at
                // A,B,C scaled by 16(abc)². Row differences are affine.
                let s = &self.squares;
                let q = self.cos_numerators();
                let d2 = sum(&self.circumcenter());
                let powers: [V3; 3] = from_fn(|i| {
                    let base = s[i].mul(&q[i]).mul(&square(&q[i]));
                    from_fn(|j| {
                        if i == j {
                            return base.clone();
                        }
                        let k = 3 - i - j;
                        let t = d2.sub(&q[i].mul(&s[j]));
                        base.add(&twice(&twice(&s[i].mul(&s[k]).mul(&t))))
                    })
                });
                c::cross(
                    &c::sub(&powers[1], &powers[0]),
                    &c::sub(&powers[2], &powers[0]),
                )
            }
            // The pedal perspector is also the midpoint of X125 and X185.
            974 => midpoint(&self.center(125)?, &self.center(185)?),
            1145 => {
                let a = self.side_lengths()?;
                let abc2 = twice(&a[0].mul(&a[1]).mul(&a[2]));
                cyclic(|i, j, k| {
                    let t = a[j].add(&a[k]);
                    let u = self.squares[i].sub(&square(&a[j].sub(&a[k])));
                    t.sub(&twice(&a[i])).mul(&abc2.sub(&t.mul(&u)))
                })
            }
            _ => unreachable!(),
        })
    }

    pub(super) fn euler_center(&self, number: usize) -> Result<V3, String> {
        let o = self.circumcenter(); // proportional to sin(2A)
        let total = sum(&o); // 16 area²
        Ok(match number {
            // Affine Euler line relations remain valid at a right angle.
            4 | 5 | 20 | 30 | 376 => from_fn(|i| match number {
                4 => total.sub(&twice(&o[i])),            // H = 3G - 2O
                5 => total.sub(&o[i]),                    // N = (H + O) / 2
                20 => twice(&twice(&o[i])).sub(&total),   // 2O - H
                30 => triple(&o[i]).sub(&total),          // direction O - G
                376 => twice(&triple(&o[i])).sub(&total), // 2O - G
                _ => unreachable!(),
            }),
            399 => {
                let s = &self.squares;
                let q = self.cos_numerators();
                let product = s[0].mul(&s[1]).mul(&s[2]);
                // Clear the denominators of a times the trilinear
                // 5 cos A - 4 cos B cos C - 8 sin B sin C cos² A.
                cyclic(|i, j, k| {
                    let five = twice(&twice(&o[i])).add(&o[i]);
                    let first = five.sub(&twice(&q[j].mul(&q[k]))).mul(&product);
                    first.sub(&total.mul(&q[i]).mul(&o[i]))
                })
            }
            401 => cyclic(|i, j, k| o[j].mul(&o[k]).sub(&square(&o[i]))),
            402 => {
                // Group the symmetric pairs in the Zeeman-Gossard
                // polynomial in u=b²+c², v=b²c². First factor is -X30.
                let s = &self.squares;
                cyclic(|i, j, k| {
                    let x = &s[i];
                    let u = s[j].add(&s[k]);
                    let v = s[j].mul(&s[k]);
                    let d2 = square(&s[j].sub(&s[k]));
                    let t = triple(&triple(&v)).sub(&twice(&square(&u)));
                    let f = square(x).mul(&t.add(&x.mul(&x.sub(&u))));
                    let g = d2.mul(&u.mul(&triple(x).sub(&u)).sub(&v));
                    total.sub(&triple(&o[i])).mul(&f.add(&g))
                })
            }
            476 => {
                let q = self.cos_numerators();
                let d = self.square_differences();
                let bc2 = reciprocals(&self.squares);
                let t = from_fn(|i| d[i].mul(&square(&q[i]).sub(&bc2[i])));
                reciprocals(&t)
            }
            944 => {
                // H, Nagel and X944 have centroid G, giving X944=2O-Nagel.
                let n = self.center(8)?;
                let p = sum(&n);
                from_fn(|i| twice(&o[i]).mul(&p).sub(&n[i].mul(&total)))
            }
            _ => unreachable!(),
        })
    }
}
