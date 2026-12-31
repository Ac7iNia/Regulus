//! Constructions using the positive half angles of a real triangle.
use super::*;

// Only ratios are needed. This avoids adjoining a common square root
// that would disappear from every homogeneous coordinate afterwards.
fn root_ratios(squares: &V3) -> Result<V3, String> {
    Ok([
        C::one(),
        positive_root(&squares[1].div(&squares[0])?)?,
        positive_root(&squares[2].div(&squares[0])?)?,
    ])
}

fn half_cosine_ratios(sides: &V3, defects: &V3) -> Result<V3, String> {
    // cos²(A/2) = p · a · (p-2a) / (4abc), p = a+b+c.
    root_ratios(&from_fn(|i| sides[i].mul(&defects[i])))
}

fn half_sines(sides: &V3, defects: &V3) -> Result<V3, String> {
    let sine = |j: usize, k: usize| {
        let num = defects[j].mul(&defects[k]);
        positive_root(&num.div(&twice(&twice(&sides[j].mul(&sides[k]))))?)
    };
    Ok([sine(1, 2)?, sine(2, 0)?, sine(0, 1)?])
}

fn half_cosines(sides: &V3, defects: &V3) -> Result<V3, String> {
    let p = sum(sides);
    let cosine = |i: usize, j: usize, k: usize| {
        let bc4 = twice(&twice(&sides[j].mul(&sides[k])));
        positive_root(&p.mul(&defects[i]).div(&bc4)?)
    };
    Ok([cosine(0, 1, 2)?, cosine(1, 2, 0)?, cosine(2, 0, 1)?])
}

impl Triangle {
    pub(super) fn subtriangle_incenter_point(&self, number: usize) -> Result<V3, String> {
        let a = root_ratios(&self.squares)?;
        let defects = side_defects(&a);
        // sin(3x)/sin x = 1 + 2cos(2x), at x = A/4 or (π-A)/4.
        // This also avoids removable singularities at 60° and 120°.
        let t = match number {
            1127 | 1129 => half_cosines(&a, &defects)?.map(|x| C::one().add(&twice(&x))),
            1128 | 1130 => half_sines(&a, &defects)?.map(|x| C::one().add(&twice(&x))),
            1488 => half_sines(&a, &defects)?.map(|x| C::one().add(&x)),
            1489 => {
                // 1 - sin(A/2) - cos(A/2) = -sin A / (1 + sin(A/2) + cos(A/2)).
                let u = half_cosines(&a, &defects)?;
                let v = half_sines(&a, &defects)?;
                from_fn(|i| C::one().add(&u[i]).add(&v[i]))
            }
            2089 => half_sines(&a, &defects)?.map(|x| C::one().sub(&x)),
            _ => unreachable!(),
        };
        let trilinears = if matches!(number, 1129 | 1130) {
            t
        } else {
            reciprocals(&t)
        };
        Ok(from_fn(|i| a[i].mul(&trilinears[i])))
    }

    pub(super) fn isoscelizer_center(&self, number: usize) -> Result<V3, String> {
        let a = root_ratios(&self.squares)?;
        let d = side_defects(&a);
        // A line through X perpendicular to AI cuts out an isosceles
        // triangle at A. Its leg length is (y+z)/sin A in signed distances
        // (x,y,z). If y+z is proportional to t_A, then x ~ t_B+t_C-t_A.
        let t = match number {
            258 => half_cosine_ratios(&a, &d)?,
            362 => {
                let u = half_cosine_ratios(&a, &d)?;
                from_fn(|i| a[i].mul(&u[i]))
            }
            363 => {
                let v = half_sines(&a, &d)?.map(|x| C::one().add(&x));
                let inv = reciprocals(&v);
                from_fn(|i| a[i].mul(&inv[i]))
            }
            364 | 365 => root_ratios(&a)?,
            503 => reciprocals(&half_cosine_ratios(&a, &d)?),
            504 | 505 => {
                // sin(A/2) is proportional to a / cos(A/2).
                let inv = reciprocals(&half_cosine_ratios(&a, &d)?);
                from_fn(|i| {
                    let sine = a[i].mul(&inv[i]);
                    if number == 504 {
                        a[i].mul(&sine)
                    } else {
                        sine
                    }
                })
            }
            510 => {
                let roots = root_ratios(&a)?;
                from_fn(|i| a[i].mul(&roots[i]))
            }
            _ => unreachable!(),
        };
        let trilinears = match number {
            258 | 505 => reciprocals(&side_defects(&t)),
            365 => t,
            _ => side_defects(&t),
        };
        Ok(from_fn(|i| a[i].mul(&trilinears[i])))
    }

    pub(super) fn malfatti_center(&self, number: usize) -> Result<V3, String> {
        let sides = root_ratios(&self.squares)?;
        let defects = side_defects(&sides);
        // v = 2 cos²(A/4) for the interior circles, or 2 sin²(A/4) for
        // Yff's exterior configuration. Both are strictly positive.
        let v = half_cosines(&sides, &defects)?.map(|x| {
            if number == 400 {
                C::one().sub(&x)
            } else {
                C::one().add(&x)
            }
        });
        let trilinears = match number {
            179 | 400 => reciprocals(&v.map(|x| square(&x))),
            180 => {
                // t_A = 1 + v_B v_C / v_A. Put u_A = 1/t_A in a
                // common scale before forming u_B + u_C - u_A.
                let inv = reciprocals(&cyclic(|i, j, k| v[i].add(&v[j].mul(&v[k]))));
                let u: V3 = from_fn(|i| v[i].mul(&inv[i]));
                cyclic(|i, j, k| u[j].add(&u[k]).sub(&u[i]))
            }
            483 => reciprocals(&v),
            1142 => {
                // Crossed lines to the other two Malfatti centers.
                let inv = reciprocals(&v);
                from_fn(|i| v[i].sub(&twice(&inv[i])).mul(&inv[i]))
            }
            // tan(A/4) = sin(A/2)/v_A is proportional to a/(cos(A/2) v_A).
            1143 => reciprocals(&v.map(|x| x.mul(&x.sub(&C::one())))),
            _ => unreachable!(),
        };
        Ok(from_fn(|i| sides[i].mul(&trilinears[i])))
    }

    pub(super) fn half_angle_center(&self, number: usize) -> Result<V3, String> {
        let sides = root_ratios(&self.squares)?;
        let u = half_cosine_ratios(&sides, &side_defects(&sides))?;
        let pair = cyclic(|_, j, k| u[j].add(&u[k]));
        // Each expression is homogeneous in the ratios u_A : u_B : u_C.
        Ok(match number {
            173 => from_fn(|i| sides[i].mul(&pair[i].sub(&u[i]))),
            174 | 177 => {
                let inv = reciprocals(&u);
                from_fn(|i| {
                    let weight = sides[i].mul(&inv[i]);
                    if number == 174 {
                        weight
                    } else {
                        weight.mul(&pair[i])
                    }
                })
            }
            178 => pair,
            188 => u,
            _ => unreachable!(),
        })
    }

    pub(super) fn excentral_center(&self, number: usize) -> Result<V3, String> {
        let sides = root_ratios(&self.squares)?;
        let defects = side_defects(&sides);
        let local = if number == 165 {
            from_fn(|_| C::one())
        } else {
            // |I_B I_C| = 4R cos(A/2).
            let ext = half_cosine_ratios(&sides, &defects)?;
            contact_weights(number, &ext, &side_defects(&ext))
        };
        // Excenter I_A has affine barycentrics (-a,b,c)/(p-2a), and
        // similarly for I_B,I_C. Clear the three positive denominators.
        let inv = reciprocals(&defects);
        let scaled: V3 = from_fn(|i| local[i].mul(&inv[i]));
        let total = sum(&scaled);
        Ok(from_fn(|i| sides[i].mul(&total.sub(&twice(&scaled[i])))))
    }
}
