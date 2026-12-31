//! Kimberling ETC numbers, https://faculty.evansville.edu/ck6/encyclopedia/etc.html#X11
//! Work with homogeneous barycentrics throughout. The triangle basis maps the
//! resulting point, including a possible direction, to its ambient plane.
use super::*;
use crate::radical::Real;

mod circles;
mod euler;
mod half_angles;
mod polygons;
mod sharygin;

fn cyclic(f: impl Fn(usize, usize, usize) -> C) -> V3 {
    from_fn(|i| f(i, (i + 1) % 3, (i + 2) % 3))
}

fn square(x: &C) -> C {
    x.mul(x)
}

fn triple(x: &C) -> C {
    twice(x).add(x)
}

fn midpoint(a: &V3, b: &V3) -> V3 {
    let (u, v) = (sum(a), sum(b));
    from_fn(|i| a[i].mul(&v).add(&b[i].mul(&u)))
}

// Homogeneous reciprocals retain the vertex when just one denominator
// vanishes. Two zero denominators need a separate construction or fail.
fn reciprocals(x: &V3) -> V3 {
    cyclic(|_, j, k| x[j].mul(&x[k]))
}

fn positive_root(x: &C) -> Result<C, String> {
    Ok(C {
        re: x.re.sqrt_checked()?,
        im: Real::zero(),
    })
}

fn side_defects(sides: &V3) -> V3 {
    let perimeter = sum(sides);
    from_fn(|i| perimeter.sub(&twice(&sides[i])))
}

// The same construction in ABC and in the triangle of the three excenters.
fn contact_weights(number: usize, sides: &V3, defects: &V3) -> V3 {
    match number {
        1 | 164 => sides.clone(),
        7 | 166 => reciprocals(defects),
        8 | 167 => defects.clone(),
        9 | 168 => from_fn(|i| sides[i].mul(&defects[i])),
        _ => unreachable!(),
    }
}

impl Triangle {
    pub fn center(&self, number: usize) -> Result<V3, String> {
        let weights = match number {
            1
            | 7..=12
            | 21
            | 33..=37
            | 40
            | 46
            | 55..=58
            | 65
            | 72
            | 77
            | 79..=81
            | 84
            | 100
            | 190 => self.incircle_centers(number)?,
            2 => from_fn(|_| C::one()),
            3 => self.circumcenter(),
            4 | 5 | 20 | 30 | 376 | 399 | 401 | 402 | 476 | 944 => self.euler_center(number)?,
            6 => self.squares.clone(),
            13..=18 | 1276 | 1277 => self.equilateral_centers(number)?,
            1139 | 1140 | 2671 | 2672 => self.golden_center(number)?,
            19 | 24 | 25 => {
                let q = self.cos_numerators();
                let inv = reciprocals(&q);
                match number {
                    19 => {
                        let sides = self.side_lengths()?;
                        from_fn(|i| sides[i].mul(&inv[i])) // a tan A
                    }
                    // a sec A cos(2A) is proportional to cos(2A)/q_A.
                    24 => {
                        let p = self.double_cosines();
                        from_fn(|i| p[i].mul(&inv[i]))
                    }
                    25 => from_fn(|i| self.squares[i].mul(&inv[i])), // a sin A tan A
                    _ => unreachable!(),
                }
            }
            22 | 23 | 67 | 316 => {
                let s = &self.squares;
                let fourth: V3 = from_fn(|i| square(&s[i]));
                let factors = cyclic(|i, j, k| {
                    let t = fourth[j].add(&fourth[k]).sub(&fourth[i]);
                    if number == 22 {
                        t
                    } else {
                        t.sub(&s[j].mul(&s[k]))
                    }
                });
                match number {
                    316 => factors,
                    67 => reciprocals(&factors),
                    _ => from_fn(|i| s[i].mul(&factors[i])),
                }
            }
            26 => {
                // Each tangential vertex is obtained from a chord midpoint
                // by inversion. Use a² cos(2A) with a common scale so the
                // circumcenter has a direction even when a tangent pair is parallel.
                let p = self.double_cosines();
                let t: V3 = from_fn(|i| self.squares[i].mul(&p[i]));
                cyclic(|i, j, k| self.squares[i].mul(&t[j].add(&t[k]).sub(&t[i])))
            }
            31 | 560 => {
                let sides = self.side_lengths()?;
                from_fn(|i| {
                    let cube = self.squares[i].mul(&sides[i]);
                    if number == 31 {
                        cube
                    } else {
                        cube.mul(&self.squares[i])
                    }
                })
            }
            32 => from_fn(|i| square(&self.squares[i])),
            39 => {
                // Brocard points (a²c² : b²a² : c²b²) and its partner
                // have the same sum of weights, so we may add them.
                let s = &self.squares;
                cyclic(|i, j, k| s[i].mul(&s[j].add(&s[k])))
            }
            49 => {
                // a cos(3A) from 4cos³ A - 3cos A, clearing 2(abc)³.
                let q = self.cos_numerators();
                let s = &self.squares;
                cyclic(|i, j, k| {
                    let t = square(&q[i]).sub(&triple(&s[j].mul(&s[k])));
                    square(&s[i]).mul(&q[i]).mul(&t)
                })
            }
            51..=54 | 96 | 97 | 185 => self.orthic_centers(number),
            60 => {
                // a/(1+cos(B-C)). Clearing 2abc·a gives the denominator below.
                let a = self.side_lengths()?;
                let abc2 = twice(&a[0].mul(&a[1]).mul(&a[2]));
                let z = self.cosine_difference_weights();
                let inv = reciprocals(&from_fn(|i| z[i].add(&a[i].mul(&abc2))));
                from_fn(|i| self.squares[i].mul(&inv[i]))
            }
            64 | 74 => {
                // q_B q_C = D² - 2a² q_A. Thus the denominators for
                // cos A - k cos B cos C (k=1,2) share the same terms.
                let o = self.circumcenter();
                let d2 = sum(&o);
                let inv = reciprocals(&o.map(|v| {
                    let u = if number == 64 {
                        twice(&twice(&v))
                    } else {
                        triple(&v)
                    };
                    u.sub(&d2)
                }));
                from_fn(|i| self.squares[i].mul(&inv[i]))
            }
            68 => {
                // cos(A) / cos(2A) in trilinears, without divisions at 45°.
                let q = self.cos_numerators();
                let d2 = sum(&self.circumcenter());
                let inv = reciprocals(&from_fn(|i| square(&q[i]).sub(&d2)));
                from_fn(|i| q[i].mul(&inv[i]))
            }
            69 => self.cos_numerators(),
            76 => reciprocals(&self.squares),
            98 => {
                // tan(ω) = 4 area / (a²+b²+c²). Clearing the denominators
                // of a sec(A+ω) gives the reciprocal below.
                let s = &self.squares;
                let p =
                    cyclic(|i, j, k| s[j].mul(&s[j].sub(&s[i])).add(&s[k].mul(&s[k].sub(&s[i]))));
                reciprocals(&p)
            }
            99 | 110 | 111 => {
                let d = if number == 111 {
                    let total = sum(&self.squares);
                    from_fn(|i| triple(&self.squares[i]).sub(&total))
                } else {
                    self.square_differences()
                };
                let inv = reciprocals(&d);
                if number == 99 {
                    inv
                } else {
                    from_fn(|i| self.squares[i].mul(&inv[i]))
                }
            }
            115 | 125 => {
                // sin(B-C) = 4 area · (b²-c²) / (2a²bc).
                // Clearing (abc)³ from a cos(A) sin²(B-C) leaves q_A times
                // the Kiepert center's weight, including when q_A vanishes.
                let d = self.square_differences().map(|x| square(&x));
                if number == 115 {
                    d
                } else {
                    let q = self.cos_numerators();
                    from_fn(|i| q[i].mul(&d[i]))
                }
            }
            // N is the orthic triangle's circumcenter. At a right angle
            // this also gives the specialization through its limiting circle.
            143 => midpoint(&self.center(5)?, &self.orthic_centers(52)),
            155 => {
                // cos² A multiplied by 4(abc)² is a² q_A².
                let q = self.cos_numerators();
                let t: V3 = from_fn(|i| self.squares[i].mul(&square(&q[i])));
                cyclic(|i, j, k| {
                    let factor = t[j].add(&t[k]).sub(&t[i]);
                    self.squares[i].mul(&q[i]).mul(&factor)
                })
            }
            495 | 496 | 498 | 499 | 1478 | 1479 => self.johnson_yff_center(number)?,
            182 => midpoint(&self.circumcenter(), &self.squares),
            592 => {
                // For the Brocard angle ω, tan ω = D/T with D = 4 area.
                // 2ca √(T²+D²) cos(B-ω) = q_B T + D². Clear the
                // denominators of a/(cos A + 2 cos(B-ω) cos(C-ω)).
                let s = &self.squares;
                let t = sum(s);
                let d2 = sum(&self.circumcenter());
                let norm = square(&t).add(&d2);
                let q = self.cos_numerators();
                let j: V3 = from_fn(|i| q[i].mul(&t).add(&d2));
                let factors = cyclic(|i, b, c| s[i].mul(&q[i]).mul(&norm).add(&j[b].mul(&j[c])));
                let inv = reciprocals(&factors);
                from_fn(|i| s[i].mul(&inv[i]))
            }
            164..=168 => self.excentral_center(number)?,
            173 | 174 | 177 | 178 | 188 => self.half_angle_center(number)?,
            1127..=1130 | 1488 | 1489 | 2089 => self.subtriangle_incenter_point(number)?,
            179 | 180 | 400 | 483 | 1142 | 1143 => self.malfatti_center(number)?,
            175 | 176 | 181 | 351 | 354 | 355 | 389 | 478 | 481 | 482 | 484 | 593 | 595 | 600
            | 970 | 1116 | 1118 | 1119 | 1122 | 1123 | 1153 | 1158 | 1658 | 5506 | 5507 => {
                self.circle_center(number)?
            }
            256 | 291 | 846 | 1054 | 1281..=1284 => self.sharygin_center(number)?,
            258 | 362..=365 | 503..=505 | 510 => self.isoscelizer_center(number)?,
            371 | 372 | 485 | 486 | 493 | 494 | 585 | 586 | 588 | 589 | 591 | 1131 | 1132
            | 1321 | 1322 | 1327 | 1328 | 1991 => self.square_center(number)?,
            1160..=1163 => self.grebe_center(number)?,
            373..=375 => {
                let reference = match number {
                    373 => 2,
                    374 => 9,
                    _ => 10,
                };
                self.pedal_centroid(&self.center(reference)?)
            }
            1155 | 1319 | 1339 => self.schroeder_center(number)?,
            186 | 265 | 1141 => self.dean_perspector(number),
            442 | 973 | 974 | 1145 => self.ehrmann_center(number)?,
            962 => {
                // Trilinears 1 - 2 cos²(B/2) cos²(C/2). The latter
                // product is p² d_B d_C / (16 a² b c).
                let a = self.side_lengths()?;
                let abc8 = twice(&twice(&twice(&a[0].mul(&a[1]).mul(&a[2]))));
                let p2 = square(&sum(&a));
                let inv = reciprocals(&side_defects(&a));
                from_fn(|i| a[i].mul(&abc8).sub(&p2.mul(&inv[i])))
            }
            500 => {
                let s = self.side_lengths()?;
                let q = self.cos_numerators();
                let d = side_defects(&s);
                let abc2 = twice(&s[0].mul(&s[1]).mul(&s[2]));
                cyclic(|i, j, k| {
                    let t = abc2.add(&s[j].add(&s[k]).mul(&d[j]).mul(&d[k]));
                    self.squares[i].mul(&q[i].add(&s[j].mul(&s[k]))).mul(&t)
                })
            }
            1654 | 1655 => {
                // A parallel through weights (x,y,z) with sum 1 cuts
                // lengths b(1-x), c(1-x). Perpendicular distances
                // introduce a common 2 area times (1/b+1/c) instead.
                // Solve (1-x)t_A = (1-y)t_B = (1-z)t_C homogeneously.
                let sides = self.side_lengths()?;
                let a = if number == 1654 {
                    sides
                } else {
                    reciprocals(&sides)
                };
                let t = cyclic(|_, j, k| a[j].add(&a[k]));
                side_defects(&reciprocals(&t))
            }
            1285 => {
                let d = self.square_differences();
                from_fn(|i| square(&triple(&self.squares[i])).sub(&square(&d[i])))
            }
            _ => return Err("unsupported: unknown ETC center".into()),
        };
        Real::common_field(weights.iter().map(|w| &w.re))?;
        if weights.iter().all(C::is_zero) {
            return Err(format!(
                "undefined: X({number}) has no unique homogeneous point"
            ));
        }
        Ok(weights)
    }

    fn incircle_centers(&self, number: usize) -> Result<V3, String> {
        let sides = self.side_lengths()?;
        let perimeter = sum(&sides);
        let defects = side_defects(&sides);
        Ok(match number {
            1 | 7..=9 => contact_weights(number, &sides, &defects),
            10 => from_fn(|i| perimeter.sub(&sides[i])),
            // External and internal similitude centers of the incircle
            // and nine-point circle. At equal radii only X12 survives.
            11 => cyclic(|i, j, k| defects[i].mul(&square(&sides[j].sub(&sides[k])))),
            12 => {
                let inv = reciprocals(&defects);
                cyclic(|i, j, k| inv[i].mul(&square(&sides[j].add(&sides[k]))))
            }
            // cos B + cos C = (b+c) d_B d_C / (2abc).
            21 => {
                let inv = reciprocals(&from_fn(|i| perimeter.sub(&sides[i])));
                from_fn(|i| sides[i].mul(&defects[i]).mul(&inv[i]))
            }
            33 | 34 => {
                // 1 + sec A = p d_A / q_A, sec A - 1 = d_B d_C / q_A.
                let inv = reciprocals(&self.cos_numerators());
                let t = if number == 33 {
                    defects
                } else {
                    reciprocals(&defects)
                };
                from_fn(|i| sides[i].mul(&t[i]).mul(&inv[i]))
            }
            35 | 36 | 79 | 80 => {
                // a(1 ± 2 cos A) for the inverse perspectors. Reflections
                // give a/(1 ± 2 cos A), with a single pole giving a vertex.
                let q = self.cos_numerators();
                let bc = reciprocals(&sides);
                let t = from_fn(|i| match number {
                    35 | 79 => bc[i].add(&q[i]),
                    _ => bc[i].sub(&q[i]),
                });
                if number <= 36 {
                    from_fn(|i| self.squares[i].mul(&t[i]))
                } else {
                    reciprocals(&t)
                }
            }
            37 | 58 | 81 => {
                // A cevian subtriangle's centroid and symmedian point
                // give a(b+c) and a/(b+c). The four Brocard axes give a²/(b+c).
                let pair = from_fn(|i| perimeter.sub(&sides[i]));
                let factor = if number == 37 {
                    pair
                } else {
                    reciprocals(&pair)
                };
                let numerator = if number == 58 { &self.squares } else { &sides };
                from_fn(|i| numerator[i].mul(&factor[i]))
            }
            40 => {
                // The excentral triangle has orthocenter I and
                // nine-point center O, so its circumcenter is 2O-I.
                let o = self.circumcenter();
                let total = sum(&o);
                from_fn(|i| twice(&o[i]).mul(&perimeter).sub(&sides[i].mul(&total)))
            }
            46 | 84 => {
                // t_A = 2abc(cos B + cos C - cos A).
                let q = self.cos_numerators();
                let t = side_defects(&from_fn(|i| sides[i].mul(&q[i])));
                let f = if number == 84 {
                    let scale = twice(&sides[0].mul(&sides[1]).mul(&sides[2]));
                    reciprocals(&t.map(|v| v.sub(&scale)))
                } else {
                    t
                };
                from_fn(|i| sides[i].mul(&f[i]))
            }
            55 => from_fn(|i| self.squares[i].mul(&defects[i])),
            56 | 57 | 65 => {
                let inv = reciprocals(&defects);
                from_fn(|i| {
                    let factor = match number {
                        56 => self.squares[i].clone(),
                        57 => sides[i].clone(),
                        _ => sides[i].mul(&perimeter.sub(&sides[i])),
                    };
                    factor.mul(&inv[i])
                })
            }
            72 | 77 => {
                // q_A times b+c (reflections in the perpendicular
                // bisectors) or 1/d_A (Gergonne parallels).
                let q = self.cos_numerators();
                let t = if number == 72 {
                    from_fn(|i| perimeter.sub(&sides[i]))
                } else {
                    reciprocals(&defects)
                };
                from_fn(|i| sides[i].mul(&q[i]).mul(&t[i]))
            }
            100 | 190 => {
                let inv = reciprocals(&cyclic(|_, j, k| sides[j].sub(&sides[k])));
                if number == 100 {
                    from_fn(|i| sides[i].mul(&inv[i]))
                } else {
                    inv
                }
            }
            _ => unreachable!(),
        })
    }

    // Dean's double reflections, listed together under ETC X(1141).
    // The three perspectors share the numerator of 4cos²A-1.
    fn dean_perspector(&self, number: usize) -> V3 {
        let s = &self.squares;
        let q = self.cos_numerators();
        let factors = cyclic(|i, j, k| square(&q[i]).sub(&s[j].mul(&s[k])));
        match number {
            186 => {
                let inv = reciprocals(&q);
                from_fn(|i| s[i].mul(&factors[i]).mul(&inv[i]))
            }
            265 => {
                let inv = reciprocals(&factors);
                from_fn(|i| q[i].mul(&inv[i]))
            }
            1141 => {
                let z = self.cosine_difference_weights();
                reciprocals(&from_fn(|i| factors[i].mul(&z[i])))
            }
            _ => unreachable!(),
        }
    }

    fn orthic_centers(&self, number: usize) -> V3 {
        let s = &self.squares;
        // z_A = 2abc · a cos(B-C). The common factor permits using just
        // squared lengths, even when no side length lies in the input field.
        let z = self.cosine_difference_weights();
        match number {
            51 => from_fn(|i| s[i].mul(&z[i])),
            52 => {
                let p = self.double_cosines();
                from_fn(|i| p[i].mul(&z[i]))
            }
            53 => {
                let inv = reciprocals(&self.cos_numerators());
                from_fn(|i| inv[i].mul(&z[i]))
            }
            54 => {
                let inv = reciprocals(&z);
                from_fn(|i| s[i].mul(&inv[i]))
            }
            96 => {
                // Radical center for the projected diameters.
                let p = self.double_cosines();
                let inv = reciprocals(&from_fn(|i| p[i].mul(&z[i])));
                from_fn(|i| s[i].mul(&inv[i]))
            }
            97 => {
                let q = self.cos_numerators();
                let inv = reciprocals(&z);
                from_fn(|i| s[i].mul(&q[i]).mul(&inv[i]))
            }
            // Only the acute case coincides with the unsigned Nagel
            // construction on the feet. Preserve the signed ETC expression
            // cos A (1 - cos A cos(B-C)) for right and obtuse angles.
            185 => {
                let q = self.cos_numerators();
                let scale = twice(&twice(&s[0].mul(&s[1]).mul(&s[2])));
                from_fn(|i| s[i].mul(&q[i]).mul(&scale.sub(&q[i].mul(&z[i]))))
            }
            _ => unreachable!(),
        }
    }

    fn cosine_difference_weights(&self) -> V3 {
        let s = &self.squares;
        cyclic(|i, j, k| s[i].mul(&s[j].add(&s[k])).sub(&square(&s[j].sub(&s[k]))))
    }

    fn pedal_centroid(&self, x: &V3) -> V3 {
        // Projection onto AB sends C to A-weight q_B/(2c²) and preserves
        // A and B. Add the two contributions on AB and AC, clearing 2(abc)².
        let q = self.cos_numerators();
        let inv = reciprocals(&self.squares);
        let factor = twice(&twice(&self.squares[0].mul(&inv[0])));
        cyclic(|i, j, k| {
            x[i].mul(&factor)
                .add(&x[k].mul(&q[j]).mul(&inv[k]))
                .add(&x[j].mul(&q[k]).mul(&inv[j]))
        })
    }

    fn side_lengths(&self) -> Result<V3, String> {
        Ok([self.side(0)?, self.side(1)?, self.side(2)?])
    }

    fn square_differences(&self) -> V3 {
        cyclic(|_, j, k| self.squares[j].sub(&self.squares[k]))
    }

    // q_A = 2bc cos A. The sum of the circumcenter weights is (4 area)^2.
    fn cos_numerators(&self) -> V3 {
        let total = sum(&self.squares);
        from_fn(|i| total.sub(&twice(&self.squares[i])))
    }

    // 4(abc)^2 cos(2A) = a²(q_A² - 16 area²).
    fn double_cosines(&self) -> V3 {
        let q = self.cos_numerators();
        let d2 = sum(&self.circumcenter());
        from_fn(|i| self.squares[i].mul(&square(&q[i]).sub(&d2)))
    }
}
