//! Homogeneous coefficients from the definitions of the Gibert cubics.
//! Numbers refer to ETC points. Only X(1)..X(10) use Triangle::center,
//! so this table does not depend on extra centers being installed.
use super::*;

fn reciprocal(x: &V3) -> V3 {
    from_fn(|i| x[(i + 1) % 3].mul(&x[(i + 2) % 3]))
}

impl Triangle {
    // Put two finite points on the same affine scale without division.
    fn pair(&self, first: usize, second: usize) -> Result<(V3, V3), String> {
        let a = self.weight(first)?;
        let b = self.weight(second)?;
        let u = sum(&a);
        let v = sum(&b);
        if u.is_zero() || v.is_zero() {
            return Err("undefined: finite cubic parameters required".into());
        }
        Ok((from_fn(|i| a[i].mul(&v)), from_fn(|i| b[i].mul(&u))))
    }

    pub(super) fn weight(&self, id: usize) -> Result<V3, String> {
        let q = &self.squares;
        let result: V3 = match id {
            1..=10 => self.center(id)?,
            22 => {
                let u = sum(q);
                let v = twice(&product(q));
                let o = self.circumcenter();
                from_fn(|i| u.mul(&o[i]).sub(&v))
            }
            50 | 394 => {
                // sin A sin(3A) and cos² A, respectively. Use the common
                // denominators to keep the coordinates polynomial.
                let s = self.conway();
                from_fn(|i| {
                    let a = s[i].mul(&s[i]);
                    if id == 50 {
                        q[i].mul(&q[i])
                            .mul(&a.sub(&q[(i + 1) % 3].mul(&q[(i + 2) % 3])))
                    } else {
                        q[i].mul(&a)
                    }
                })
            }
            63 | 65 | 603 => {
                // Trilinears cot A, cos B + cos C, cos A(1-cos A).
                let (a, b) = match id {
                    63 => (self.center(1)?, self.conway()),
                    65 => (self.weight(57)?, self.center(10)?),
                    _ => (self.weight(63)?, self.weight(56)?),
                };
                from_fn(|i| a[i].mul(&b[i]))
            }
            74 => self.isogonal(&self.weight(30)?)?,
            186 => {
                // Inverse of H in the circumcircle, 4 cos A - sec A.
                let s = self.conway();
                let h = reciprocal(&s);
                from_fn(|i| {
                    let bc = q[(i + 1) % 3].mul(&q[(i + 2) % 3]);
                    q[i].mul(&h[i]).mul(&s[i].mul(&s[i]).sub(&bc))
                })
            }
            648 => {
                // Trilinear pole of the Euler line.
                let l = c::cross(&self.circumcenter(), &self.center(2)?);
                reciprocal(&l)
            }
            67 => self.isogonal(&self.weight(23)?)?,
            216 => {
                let g = self.weight(51)?;
                let s = self.conway();
                from_fn(|i| g[i].mul(&s[i]))
            }
            264 => reciprocal(&self.circumcenter()),
            476 | 1989 => {
                // X(476) is the isotomic conjugate of X(50) ÷ K²
                // multiplied by the reciprocal side-square differences.
                let d = self.conway();
                let denominator: V3 = from_fn(|i| {
                    let b = &q[(i + 1) % 3];
                    let c = &q[(i + 2) % 3];
                    let a = d[i].mul(&d[i]).sub(&b.mul(c));
                    if id == 476 {
                        a.mul(&b.sub(c))
                    } else {
                        a
                    }
                });
                if denominator.iter().any(C::is_zero) {
                    return Err("undefined: singular Tixier coordinates".into());
                }
                reciprocal(&denominator)
            }
            1990 => {
                let s = self.conway();
                if s.iter().any(C::is_zero) {
                    return Err("undefined: orthic axis in a right triangle".into());
                }
                let h = reciprocal(&s);
                let d = self.weight(523)?;
                let v = self.weight(524)?;
                from_fn(|i| h[i].mul(&d[i].mul(&d[i]).sub(&q[i].mul(&v[i]))))
            }
            11 => {
                let sides = self.center(1)?;
                let n = self.center(8)?;
                from_fn(|i| {
                    let d = sides[(i + 1) % 3].sub(&sides[(i + 2) % 3]);
                    n[i].mul(&d).mul(&d)
                })
            }
            20 | 30 | 376 | 5059 => {
                let o = self.circumcenter();
                let total = sum(&o);
                // L = 2O-H. X(376) is the midpoint of G and L.
                // OX(5059) = -5 OH. X(30) is the Euler direction.
                let direction: V3 = from_fn(|i| twice(&o[i]).add(&o[i]).sub(&total));
                if id == 30 && direction.iter().all(C::is_zero) {
                    return Err("non-unique: equilateral Euler direction".into());
                }
                from_fn(|i| {
                    let d = &direction[i];
                    match id {
                        20 => o[i].add(d),
                        30 => d.clone(),
                        376 => twice(&twice(&o[i])).add(&twice(&o[i])).sub(&total),
                        _ => o[i].add(&twice(&twice(d))).add(d),
                    }
                })
            }
            23 => {
                let v = self.weight(316)?;
                from_fn(|i| q[i].mul(&v[i]))
            }
            // Products K·H, K·K and K·O in barycentric coordinates.
            25 | 32 | 184 => {
                let v = self.center(match id {
                    25 => 4,
                    32 => 6,
                    _ => 3,
                })?;
                from_fn(|i| q[i].mul(&v[i]))
            }
            27 | 226 => {
                // tan A/(b+c), respectively (b+c)/(b+c-a).
                let (u, v) = if id == 27 {
                    (self.center(4)?, self.weight(86)?)
                } else {
                    (self.center(7)?, self.center(10)?)
                };
                from_fn(|i| u[i].mul(&v[i]))
            }
            171 | 238 => {
                let a = self.center(1)?;
                let t = product(&a);
                from_fn(|i| {
                    let u = a[i].mul(&q[i]);
                    if id == 171 {
                        u.add(&t)
                    } else {
                        u.sub(&t)
                    }
                })
            }
            291 | 292 | 894 | 1911 => {
                let a = self.center(1)?;
                let p = reciprocal(&a);
                if id == 894 {
                    from_fn(|i| q[i].add(&p[i]))
                } else {
                    // a^k / (a²-bc), k=1,2,3. Exclude the singular
                    // geometric-progression case before clearing denominators.
                    let d = from_fn(|i| q[i].sub(&p[i]));
                    if d.iter().any(C::is_zero) {
                        return Err("undefined: zero Sharygin denominator".into());
                    }
                    let r = reciprocal(&d);
                    from_fn(|i| match id {
                        291 => r[i].mul(&a[i]),
                        292 => r[i].mul(&q[i]),
                        _ => r[i].mul(&q[i]).mul(&a[i]),
                    })
                }
            }
            322 => {
                // Isotomic of the isogonal image of the Bevan point.
                let b = self.weight(40)?;
                let r = reciprocal(q);
                from_fn(|i| b[i].mul(&r[i]))
            }
            5889 => {
                // Circumorthic orthocenter: reflection of H about X(52).
                let (p, h) = self.pair(52, 4)?;
                from_fn(|i| twice(&p[i]).sub(&h[i]))
            }
            10996 => {
                // Ariadne pivot on the Euler line. Retain the polynomial
                // representative even if its two defining lines coincide.
                let s = self.conway();
                from_fn(|i| {
                    let b = &q[(i + 1) % 3];
                    let c = &q[(i + 2) % 3];
                    let d = b.sub(c);
                    let e = q[i].mul(&q[i]).sub(&d.mul(&d));
                    let t = twice(&twice(&q[i]));
                    s[i].mul(&e.mul(&e).add(&t.mul(&t).mul(b).mul(c)))
                })
            }
            309 => reciprocal(&self.weight(40)?),
            4563 => {
                let d = self.weight(523)?;
                if d.iter().any(C::is_zero) {
                    return Err("undefined: Steiner parameter requires a scalene triangle".into());
                }
                let r = reciprocal(&d);
                let s = self.conway();
                from_fn(|i| r[i].mul(&s[i]))
            }
            31 => {
                let sides = self.center(1)?;
                from_fn(|i| q[i].mul(&sides[i]))
            }
            37 => {
                let a = self.center(1)?;
                let u = sum(&a);
                from_fn(|i| a[i].mul(&u.sub(&a[i])))
            }
            39 => from_fn(|i| q[i].mul(&q[(i + 1) % 3].add(&q[(i + 2) % 3]))),
            56 => self.isogonal(&self.center(8)?)?,
            51 => from_fn(|i| {
                let b = &q[(i + 1) % 3];
                let c = &q[(i + 2) % 3];
                let d = b.sub(c);
                q[i].mul(&q[i].mul(&b.add(c)).sub(&d.mul(&d)))
            }),
            // In the orthic triangle the centroid is X(51) and the
            // circumcenter is N, hence its orthocenter is 3 X(51)-2N.
            52 => {
                let (g, n) = self.pair(51, 5)?;
                from_fn(|i| g[i].add(&twice(&g[i].sub(&n[i]))))
            }
            54 => self.isogonal(&self.center(5)?)?,
            57 => self.isogonal(&self.center(9)?)?,
            69 => self.conway(),
            75 => reciprocal(&self.center(1)?),
            76 => reciprocal(q),
            // Pseudo-pivot of a CL067 cubic: isotomic conjugate
            // of the complement of the node. ETC X(83), X(85),
            // X(86), X(95) correspond to K, Ge, I, O respectively.
            83 => reciprocal(&self.weight(141)?),
            85 => reciprocal(&self.center(9)?),
            86 => reciprocal(&self.center(10)?),
            95 => reciprocal(&self.center(5)?),
            141 => {
                let u = sum(q);
                from_fn(|i| u.sub(&q[i]))
            }
            98 | 511 => {
                // Tarry point: reciprocal of b^4+c^4-a²(b²+c²), cyclic.
                let d: V3 = from_fn(|i| {
                    q.iter()
                        .fold(C::zero(), |s, t| s.add(&t.mul(&t.sub(&q[i]))))
                });
                if id == 511 {
                    // This ideal point has polynomial coordinates even
                    // if one of the Tarry denominators vanishes.
                    from_fn(|i| q[i].mul(&d[i]))
                } else {
                    if d.iter().any(C::is_zero) {
                        return Err("undefined: singular Tarry coordinates".into());
                    }
                    reciprocal(&d)
                }
            }
            99 => {
                let d = self.weight(523)?;
                if d.iter().any(C::is_zero) {
                    return Err("undefined: Steiner pivot requires a scalene triangle".into());
                }
                reciprocal(&d)
            }
            // These circumcircle points are defined by their ideal
            // isogonal conjugates. At a vertex the conjugate is not unique.
            100 => self.isogonal(&self.weight(513)?)?,
            101 => self.isogonal(&self.weight(514)?)?,
            110 => self.isogonal(&self.weight(523)?)?,
            111 => self.isogonal(&self.weight(524)?)?,
            115 => square(&self.weight(523)?),
            140 | 182 | 381 | 389 | 548 | 549 | 550 | 597 => {
                let (a, b) = match id {
                    140 => self.pair(3, 5)?,
                    182 => self.pair(3, 6)?,
                    381 => self.pair(2, 4)?,
                    389 => self.pair(3, 52)?,
                    548 => self.pair(5, 20)?,
                    549 => self.pair(2, 3)?,
                    550 => self.pair(3, 20)?,
                    _ => self.pair(2, 6)?,
                };
                from_fn(|i| a[i].add(&b[i]))
            }
            40 | 145 | 195 | 382 | 1216 => {
                let (a, b) = match id {
                    40 => self.pair(3, 1)?, // Bevan point, 2O-I
                    145 => self.pair(1, 8)?,
                    195 => self.pair(54, 3)?,
                    382 => self.pair(4, 3)?,
                    _ => self.pair(140, 389)?,
                };
                from_fn(|i| twice(&a[i]).sub(&b[i]))
            }
            187 => {
                let d = self.weight(524)?;
                from_fn(|i| q[i].mul(&d[i]))
            }
            193 => {
                let u = sum(q);
                from_fn(|i| twice(&twice(&q[i])).sub(&u))
            }
            230 => {
                let d = self.weight(524)?;
                from_fn(|i| {
                    let e = q[(i + 1) % 3].sub(&q[(i + 2) % 3]);
                    q[i].mul(&d[i]).add(&e.mul(&e))
                })
            }
            578 => {
                // Trilinears sin A + cos A cot A cot B cot C.
                // cot A = (b²+c²-a²)/(4 area).
                let s = self.conway();
                let d = sum(&self.circumcenter());
                let d2 = d.mul(&d);
                let t = product(&s);
                from_fn(|i| q[i].mul(&d2.add(&t.mul(&s[i]))))
            }
            631 | 3628 => {
                // O + 3/5 OG and the centroid of A,B,C,N.
                let o = self.circumcenter();
                let d = sum(&o);
                from_fn(|i| {
                    if id == 631 {
                        twice(&o[i]).add(&d)
                    } else {
                        twice(&d).add(&d).sub(&o[i])
                    }
                })
            }
            1147 => {
                // sin 4A, cyclic. Clear the common side product.
                let s = self.conway();
                from_fn(|i| {
                    let bc = q[(i + 1) % 3].mul(&q[(i + 2) % 3]);
                    q[i].mul(&q[i])
                        .mul(&s[i])
                        .mul(&s[i].mul(&s[i]).sub(&twice(&bc)))
                })
            }
            14986 => {
                let a = self.center(1)?;
                let t = twice(&twice(&twice(&product(&a))));
                let d = sum(&self.circumcenter());
                from_fn(|i| t.mul(&a[i]).sub(&d))
            }
            316 => self.droussent_pivot()?,
            // First and fourth Brocard cubics. Both combinations of
            // the fourth powers and the pair products are polynomial.
            384 | 385 => from_fn(|i| {
                let p = q[i].mul(&q[i]);
                let r = q[(i + 1) % 3].mul(&q[(i + 2) % 3]);
                if id == 384 {
                    p.add(&r)
                } else {
                    p.sub(&r)
                }
            }),
            // H has coordinates proportional to tan A. Divide its
            // barycentric square by K to obtain sec² A up to scale.
            393 => square(&self.center(4)?),
            2052 => {
                let h2 = self.weight(393)?;
                let inv = reciprocal(q);
                from_fn(|i| h2[i].mul(&inv[i]))
            }
            // Ideal points. X(512) lies on the Lemoine axis. X(524) lies on GK.
            512 => from_fn(|i| q[i].mul(&q[(i + 1) % 3].sub(&q[(i + 2) % 3]))),
            514 | 523 | 525 => {
                let v = self.center(match id {
                    514 => 1,
                    523 => 6,
                    _ => 3,
                })?;
                from_fn(|i| v[(i + 1) % 3].sub(&v[(i + 2) % 3]))
            }
            524 => from_fn(|i| twice(&q[i]).sub(&q[(i + 1) % 3]).sub(&q[(i + 2) % 3])),
            542 => {
                let t = self.weight(98)?;
                let s = sum(&t);
                from_fn(|i| t[i].add(&twice(&t[i])).sub(&s))
            }
            // Euler line coefficients multiplied by the isogonal pole.
            647 => {
                let s = self.conway();
                from_fn(|i| q[i].mul(&s[i]).mul(&q[(i + 1) % 3].sub(&q[(i + 2) % 3])))
            }
            // Roots with trilinears proportional to differences of sides,
            // cosines or cotangents, respectively.
            513 | 650 | 661 => {
                let sides = self.center(1)?;
                from_fn(|i| {
                    let a = &sides[i];
                    let b = &sides[(i + 1) % 3];
                    let c = &sides[(i + 2) % 3];
                    let t = a.mul(&b.sub(c));
                    match id {
                        513 => t,
                        650 => t.mul(&b.add(c).sub(a)),
                        _ => t.mul(&b.add(c)),
                    }
                })
            }
            850 => {
                let d = self.weight(523)?;
                let r = reciprocal(q);
                from_fn(|i| d[i].mul(&r[i]))
            }
            2373 => reciprocal(&self.weight(858)?),
            858 => {
                let p = self.weight(23)?;
                let u = sum(&p);
                from_fn(|i| u.sub(&p[i]))
            }
            1316 => from_fn(|i| {
                // Orthopivot through both Brocard points.
                let a = &q[i];
                let b = &q[(i + 1) % 3];
                let c = &q[(i + 2) % 3];
                let d = b.sub(c);
                b.mul(c)
                    .mul(&d)
                    .mul(&d)
                    .add(&a.mul(a).mul(&a.sub(b)).mul(&a.sub(c)))
            }),
            3629 => {
                let u = sum(q);
                from_fn(|i| twice(&twice(&q[i])).add(&q[i]).sub(&u))
            }
            1992 => {
                let s = sum(q);
                from_fn(|i| s.sub(&twice(&q[i].add(&twice(&q[i])))))
            }
            1993 | 1994 => {
                // Clear R² = a² b² c² / (16 area²).
                let d = sum(&self.circumcenter());
                let r = if id == 1993 {
                    twice(&product(q))
                } else {
                    product(q)
                };
                from_fn(|i| q[i].mul(&d).sub(&r))
            }
            1995 | 2979 | 5012 | 11402 | 11422 => from_fn(|i| {
                // Cyclic quartics in a,b,c, multiplied by a² to
                // convert trilinears and supply the common factor.
                let a = &q[i];
                let b = &q[(i + 1) % 3];
                let c = &q[(i + 2) % 3];
                let aa = a.mul(a);
                let bc = b.mul(c);
                let t = a.mul(&b.add(c));
                let u = b.mul(b).add(&c.mul(c));
                let v = match id {
                    1995 => u.sub(&aa).sub(&twice(&twice(&bc))),
                    2979 => u.add(&bc).sub(&t),
                    5012 => aa.sub(&t).sub(&bc),
                    11402 => aa
                        .add(&twice(&aa))
                        .sub(&twice(&twice(&t)))
                        .add(&u)
                        .sub(&twice(&bc)),
                    _ => twice(&aa).sub(&t).sub(&twice(&t)).sub(&bc).add(&u),
                };
                a.mul(&v)
            }),
            7757 | 11053..=11057 | 11064 => {
                // ETC 7757 and 11053-11057, 11064. Work in the elementary
                // symmetric functions of the other two squared side lengths.
                let u = sum(q);
                from_fn(|i| {
                    let a = &q[i];
                    let b = &q[(i + 1) % 3];
                    let c = &q[(i + 2) % 3];
                    let d = b.sub(c);
                    let d2 = d.mul(&d);
                    let bc = b.mul(c);
                    let p = b.add(c);
                    let ap = a.mul(&p);
                    let aa = a.mul(a);
                    let e = twice(a).sub(&p);
                    match id {
                        7757 => bc.sub(&twice(&ap)),
                        11053 => e.mul(&aa.sub(&ap).sub(&d2).add(&bc)),
                        11054 => u.mul(&u).sub(&twice(&twice(&twice(&bc)))).sub(&bc),
                        11055 => twice(&twice(&ap.sub(&bc))).sub(&bc),
                        11056 => aa
                            .mul(&a.sub(&p))
                            .sub(&a.mul(&p.mul(&p).sub(&bc)))
                            .add(&p.mul(&d2.sub(&bc))),
                        11057 => twice(&a.mul(&e).sub(&d2)).sub(&twice(&bc)).sub(&bc),
                        _ => p.sub(a).mul(&a.mul(&e).sub(&d2)),
                    }
                })
            }
            11058 => reciprocal(&self.weight(11057)?),
            7712 | 11060 | 11062 => {
                // K·X(11057), K·X(1989), N·X(186), respectively.
                let (a, b) = match id {
                    7712 => (self.center(6)?, self.weight(11057)?),
                    11060 => (self.center(6)?, self.weight(1989)?),
                    _ => (self.center(5)?, self.weight(186)?),
                };
                from_fn(|i| a[i].mul(&b[i]))
            }
            11061 => {
                let p = self.weight(67)?;
                let s = sum(&p);
                from_fn(|i| s.sub(&twice(&p[i])))
            }
            265 => self.isogonal(&self.weight(186)?)?,
            36597 => {
                // ETC: G X(249) meets X(6036) X(20304). The latter
                // two are Tarry and X(265) scaled by 1/4 about G.
                let toward_g = |v: V3| -> V3 {
                    let s = sum(&v);
                    from_fn(|i| v[i].add(&s))
                };
                let first = c::cross(&self.center(2)?, &self.isogonal(&self.weight(115)?)?);
                let second = c::cross(&toward_g(self.weight(98)?), &toward_g(self.weight(265)?));
                c::cross(&first, &second)
            }
            2160 => {
                // sin² A/(1+2 cos A) is proportional to a/(bc+2 S_A).
                let a = self.center(1)?;
                let s = self.conway();
                let d = from_fn(|i| s[i].add(&a[(i + 1) % 3].mul(&a[(i + 2) % 3])));
                if d.iter().any(C::is_zero) {
                    return Err("undefined: 120 degree angle in X(2160)".into());
                }
                let r = reciprocal(&d);
                from_fn(|i| a[i].mul(&r[i]))
            }
            4383 => {
                let a = self.center(1)?;
                let u = sum(&a);
                let t = twice(&product(&a));
                from_fn(|i| q[i].mul(&u).sub(&t))
            }
            11059 => {
                let d = self.weight(1992)?;
                let r = reciprocal(q);
                from_fn(|i| d[i].mul(&r[i]))
            }
            599 => {
                let u = twice(&sum(q));
                from_fn(|i| twice(&q[i]).add(&q[i]).sub(&u))
            }
            14566 => {
                let a = c::cross(&self.center(2)?, &self.weight(525)?);
                let b = c::cross(&self.center(5)?, &self.weight(523)?);
                c::cross(&a, &b)
            }
            14567 => {
                let d = self.weight(524)?;
                from_fn(|i| q[i].mul(&q[i]).mul(&d[i]))
            }
            2501 | 3569 => {
                // Multiply H or X(511) by (b²-c², c²-a², a²-b²).
                let p = if id == 2501 {
                    self.center(4)?
                } else {
                    self.weight(511)?
                };
                let d = self.weight(523)?;
                from_fn(|i| p[i].mul(&d[i]))
            }
            10015 => {
                let a = self.center(1)?;
                let v = twice(&product(&a));
                from_fn(|i| {
                    let b = &a[(i + 1) % 3];
                    let c = &a[(i + 2) % 3];
                    let d = b.sub(c);
                    d.mul(&b.add(c).mul(&q[i].sub(&d.mul(&d))).sub(&v))
                })
            }
            1249 => {
                // X(1249) has denominator 2 S_A in its first entry.
                let s = self.conway();
                if s.iter().any(C::is_zero) {
                    return Err("undefined: orthic pole requires a non-right triangle".into());
                }
                let r = reciprocal(&s);
                from_fn(|i| {
                    let d = q[(i + 1) % 3].sub(&q[(i + 2) % 3]);
                    let t = q[i].mul(&q[i].sub(&twice(&s[i]))).sub(&d.mul(&d));
                    t.mul(&r[i])
                })
            }
            206 | 5596 => {
                // X(206) is the G-Ceva conjugate of X(32). X(5596)
                // has directed ratio 4 from G toward this center.
                let p = square(q);
                let u = sum(&p);
                let v = from_fn(|i| p[i].mul(&u.sub(&twice(&p[i]))));
                if id == 206 {
                    v
                } else {
                    let s = sum(&v);
                    from_fn(|i| twice(&twice(&v[i])).sub(&s))
                }
            }
            5968 => {
                // Intersection of G X(523) and K X(110).
                let line = c::cross(&self.center(2)?, &self.weight(523)?);
                let other = c::cross(q, &self.weight(110)?);
                c::cross(&line, &other)
            }
            _ => return Err("unsupported: unknown cubic parameter".into()),
        };
        if result.iter().all(C::is_zero) {
            return Err(format!("non-unique: triangle cubic parameter X({id})"));
        }
        Ok(result)
    }
}
