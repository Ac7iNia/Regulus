//! Sharygin's two triangles are formed by perpendicular bisectors of
//! internal and external angle bisector segments. See the definitions at
//! https://faculty.evansville.edu/ck6/encyclopedia/ETCpart2.html#X1281
use super::*;

impl Triangle {
    pub(super) fn sharygin_center(&self, number: usize) -> Result<V3, String> {
        let s = self.side_lengths()?;
        let a2 = &self.squares;
        let bc = reciprocals(&s);
        Ok(match number {
            // Intersections of AD, BE, CF and AD', BE', CF'. Keep their
            // homogeneous formulas if some external bisector meets BC at infinity.
            256 | 291 => {
                let inv = reciprocals(&from_fn(|i| {
                    if number == 256 {
                        a2[i].add(&bc[i])
                    } else {
                        a2[i].sub(&bc[i])
                    }
                }));
                from_fn(|i| s[i].mul(&inv[i]))
            }
            846 | 1054 => {
                let q = self.cos_numerators();
                let pair_sum = sum(&bc);
                from_fn(|i| {
                    let factor = q[i].add(&pair_sum);
                    let t = if number == 846 {
                        factor
                    } else {
                        factor.sub(&twice(&twice(&bc[i])))
                    };
                    s[i].mul(&t)
                })
            }
            1281 => {
                // DD', EE', FF'. A common abc cancels after converting
                // the trilinears, leaving a product of degrees 2 and 3.
                let cubes: V3 = from_fn(|i| a2[i].mul(&s[i]));
                let abc = s[0].mul(&bc[0]);
                cyclic(|i, j, k| {
                    let factor = cubes[j].add(&cubes[k]).sub(&cubes[i]).sub(&abc);
                    a2[i].sub(&bc[i]).mul(&factor)
                })
            }
            1282 | 1283 => cyclic(|i, j, k| {
                let a = &s[i];
                let u = s[j].add(&s[k]);
                let w = a2[j].add(&a2[k]);
                let v = &bc[i];
                let leading = a2[i].mul(&a2[i]);
                if number == 1282 {
                    // Perspector of the excentral and external triangles.
                    let odd = a.mul(&u).mul(&a2[i].add(&w));
                    let middle = a2[i].mul(&twice(&w).add(&triple(v)));
                    let last = square(&s[j].sub(&s[k])).mul(&w.add(v));
                    a.mul(&leading.add(&odd).sub(&middle).sub(&last))
                } else {
                    // The two bisector triangles are related by a direct
                    // similarity with a quarter turn. b³+c³ = u(w-v).
                    let odd = a.mul(&u).mul(&w.sub(v).sub(&a2[i]));
                    let last = triple(&square(v)).sub(&square(&w));
                    a2[i].mul(&leading.add(&odd).add(&last))
                }
            }),
            1284 => {
                let inv = reciprocals(&side_defects(&s));
                cyclic(|i, j, k| {
                    let factor = s[j].add(&s[k]).mul(&bc[i].sub(&a2[i]));
                    s[i].mul(&factor).mul(&inv[i])
                })
            }
            _ => unreachable!(),
        })
    }
}
