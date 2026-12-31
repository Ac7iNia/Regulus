//! Points defined by regular polygons erected on the three sides.
use super::*;

impl Triangle {
    pub(super) fn grebe_center(&self, number: usize) -> Result<V3, String> {
        let s = &self.squares;
        let total = sum(s);
        let area = self.area()?;
        let area2 = twice(&area);
        let outer = matches!(number, 1160 | 1162);
        let signed = |x: &C, y: &C| if outer { x.add(y) } else { x.sub(y) };
        if number <= 1161 {
            // Each opposite square edge has A-coordinate ∓ a²/(2 area).
            // The three edges form the image under the homothety about K
            // with ratio 1 ± (a²+b²+c²)/(2 area). It sends O to the new
            // circumcenter. This also fixes the inconsistent sign on the
            // second printed trilinear for X1161.
            let o = self.circumcenter();
            let u = signed(&area2, &total);
            let v = if outer {
                C::zero().sub(&sum(&o))
            } else {
                sum(&o)
            };
            return Ok(from_fn(|i| o[i].mul(&u).add(&s[i].mul(&v))));
        }
        let inv = reciprocals(&self.cos_numerators());
        Ok(cyclic(|i, j, k| {
            let u = signed(&area, &s[i]);
            let v = signed(&area2, &s[j].add(&s[k]));
            u.mul(&v).mul(&inv[i])
        }))
    }

    pub(super) fn golden_center(&self, number: usize) -> Result<V3, String> {
        let three = triple(&C::one());
        let five = three.add(&twice(&C::one()));
        let root = positive_root(&five)?;
        // For any isosceles apex of height m·base/2 the perspector has
        // weights 1/(m q_A ± D). In a regular pentagon both diagonals
        // have length φ·base. The arbelos circle has height base/φ².
        let m = match number {
            1139 | 1140 => positive_root(&five.add(&twice(&root)))?,
            2671 | 2672 => three.sub(&root),
            _ => unreachable!(),
        };
        let d = twice(&twice(&self.area()?));
        let factors = self.cos_numerators().map(|q| {
            let x = m.mul(&q);
            if number % 2 == 1 {
                x.add(&d)
            } else {
                x.sub(&d)
            }
        });
        Ok(reciprocals(&factors))
    }

    pub(super) fn square_center(&self, number: usize) -> Result<V3, String> {
        let area2 = twice(&self.area()?);
        let d = twice(&area2);
        let s = &self.squares;
        if matches!(number, 1131 | 1132 | 1321 | 1322 | 1327 | 1328) {
            let q = self.cos_numerators();
            // Kiepert angle arctan(±m) gives 1/(m q_A ± D).
            let m: V3 = q.each_ref().map(|v| match number {
                1327 | 1328 => triple(v),
                _ => twice(v),
            });
            let signed = |v: &C| {
                if number % 2 == 1 {
                    v.add(&d)
                } else {
                    v.sub(&d)
                }
            };
            if matches!(number, 1321 | 1322) {
                // Yiu squares: (2q_A ± D) / (q_A (q_A ± D)).
                let inv = reciprocals(&from_fn(|i| q[i].mul(&signed(&q[i]))));
                return Ok(from_fn(|i| signed(&m[i]).mul(&inv[i])));
            }
            return Ok(reciprocals(&m.each_ref().map(signed)));
        }
        if matches!(number, 591 | 1991) {
            // At each vertex, equate distances to the two adjacent
            // corners of the erected squares. Reverse both quarter turns
            // for inward squares, changing the sign of the area term.
            let base = if number == 591 {
                sum(s).add(&d)
            } else {
                sum(s).sub(&d)
            };
            return Ok(from_fn(|i| triple(&s[i]).sub(&base)));
        }
        if matches!(number, 493 | 494 | 585 | 586) {
            // The line parallel to BC at the opposite edge of the square
            // has normalized A coordinate a²/(a² ± 2 area).
            let t: V3 = from_fn(|i| match number {
                493 | 585 => s[i].add(&area2),
                _ => s[i].sub(&area2),
            });
            if matches!(number, 493 | 494) {
                let inv = reciprocals(&t);
                return Ok(from_fn(|i| s[i].mul(&inv[i])));
            }
            // The signed square sides are 2 area · a / t_A. The sums
            // of two weights are proportional to their reciprocals.
            let inv = reciprocals(&self.side_lengths()?);
            return Ok(side_defects(&from_fn(|i| t[i].mul(&inv[i]))));
        }
        // q_A ± D = 2bc (cos A ± sin A), D = 4 area.
        let factors = match number {
            588 | 589 => self.squares.clone(),
            _ => self.cos_numerators(),
        }
        .map(|t| match number {
            371 | 485 | 588 => t.add(&d),
            _ => t.sub(&d),
        });
        Ok(match number {
            371 | 372 => from_fn(|i| self.squares[i].mul(&factors[i])),
            485 | 486 => reciprocals(&factors),
            588 | 589 => {
                let inv = reciprocals(&factors);
                from_fn(|i| self.squares[i].mul(&inv[i]))
            }
            _ => unreachable!(),
        })
    }

    pub(super) fn equilateral_centers(&self, number: usize) -> Result<V3, String> {
        let u = positive_root(&triple(&sum(&self.circumcenter())))?;
        if matches!(number, 1276 | 1277) {
            // Evans perspectors of the excentral triangle and the outer
            // or inner equilateral apices. Expand sin(A ± π/3), divide out
            // √3 and clear 12abc. The area enters only through u.
            let a = self.side_lengths()?;
            let q = self.cos_numerators();
            let abc2 = twice(&a[0].mul(&a[1]).mul(&a[2]));
            let t = side_defects(&from_fn(|i| a[i].mul(&q[i])));
            let d = side_defects(&a);
            return Ok(from_fn(|i| {
                let base = triple(&abc2.sub(&t[i]));
                let delta = u.mul(&d[i]);
                let weight = if number == 1276 {
                    base.sub(&delta)
                } else {
                    base.add(&delta)
                };
                a[i].mul(&weight)
            }));
        }
        // 4bc sin(A ± 60°) times sqrt(3) is u ± 3q_A.
        // 4bc sin(A ± 30°) is u ± q_A. Multiplying the trilinears
        // by a cancels abc for cosecants, or leaves a² for sines.
        let d = self.cos_numerators().map(|q| {
            let term = if number <= 16 { triple(&q) } else { q };
            if number % 2 == 1 {
                u.add(&term)
            } else {
                u.sub(&term)
            }
        });
        Ok(match number {
            15 | 16 => from_fn(|i| self.squares[i].mul(&d[i])),
            _ => reciprocals(&d),
        })
    }
}
