//! Reduce a single extended coordinate only if both the original equation
//! and the projection from the original chart are certified exactly.
use super::*;
use num_bigint::BigInt;
use num_integer::Integer;

fn small(p: &[Q], bits: u64) -> bool {
    p.iter()
        .all(|q| q.numer().bits().max(q.denom().bits()) <= bits)
}

// For F=H(B), deg H=d, the monic inner polynomial B with B(0)=0
// is uniquely determined by F and d. Take the leading coefficients
// of the formal d-th root at infinity. Affine shifts and other maps
// in B will therefore share the same certificate after serialization.
fn inner(f: &[Q], d: usize) -> Poly {
    let n = f.len() - 1;
    let mut b = vec![Q::one()];
    for k in 1..n / d {
        let mut q = Q::zero();
        for j in 1..=k {
            if !f[n - j].is_zero() && !b[k - j].is_zero() {
                let a = ((d + 1) * j) as i32 - (d * k) as i32;
                q += &f[n - j] * &b[k - j] * Q::new(a.into(), (d * k).into());
            }
        }
        b.push(q);
    }
    b.push(Q::zero());
    b.reverse();
    b
}

// Constant remainders at every step prove an exact composition identity.
fn outer(mut p: Poly, b: &[Q]) -> Option<Poly> {
    let mut result = vec![];
    while !p.is_empty() {
        let (q, r) = div_rem(p, b);
        if r.len() > 1 {
            return None;
        }
        result.push(r.into_iter().next().unwrap_or_default());
        p = q;
    }
    Some(result)
}

impl Generator {
    // Every pair in this family uses common_power. Its degree is the
    // LCM of the input degrees, so all intermediate joins are covered
    // by the same largest binomial chart, including opposite signs.
    pub(crate) fn one_power_family(fields: &[Arc<Self>]) -> bool {
        let Some(main) = fields.iter().max_by_key(|g| g.degree()) else {
            return false;
        };
        fields.iter().all(|g| {
            g.extended
                && g.degree() > 1
                && main.degree() % g.degree() == 0
                && !g.f[0].is_zero()
                && g.f[0] == main.f[0]
                && small(&g.f[..1], 32)
                && g.f[1..g.degree()].iter().all(Zero::is_zero)
        })
    }

    // Round every Horner step outward on a fixed dyadic grid and then
    // open the interval by one unit. Ambiguity falls back to the source.
    fn value_interval(&self, p: &[Q]) -> Option<(Q, Q)> {
        let unit = BigInt::one() << 96usize;
        let (lo, hi) = self.refine(96)?;
        let lo = (lo.numer() * &unit).div_floor(lo.denom());
        let hi = (hi.numer() * &unit).div_ceil(hi.denom());
        let (mut a, mut b) = (BigInt::zero(), BigInt::zero());
        for c in p.iter().rev() {
            let products = [&a * &lo, &a * &hi, &b * &lo, &b * &hi];
            let x = c.numer() * &unit;
            a = products.iter().min()?.div_floor(&unit) + x.div_floor(c.denom());
            b = products.iter().max()?.div_ceil(&unit) + x.div_ceil(c.denom());
        }
        Some((Q::new(a - 1, unit.clone()), Q::new(b + 1, unit)))
    }

    fn verified_chart(self: &Arc<Self>, b: &[Q], f: &[Q], map: Poly) -> Option<(Arc<Self>, Poly)> {
        let (lo, hi) = if self.degree() > 20 {
            // Here B=T^k and B^d=c. The sign of B selects the only
            // root on that half-axis, with |B| strictly below 1+|c|.
            let radius = f[0].abs() + Q::one();
            if b.len() % 2 == 0 && self.sign(&[Q::zero(), Q::one()]) == Ordering::Less {
                (-radius, Q::zero())
            } else {
                (Q::zero(), radius)
            }
        } else {
            self.value_interval(b)?
        };
        self.verified_image(b, f, map, (lo, hi))
    }

    pub(super) fn verified_image(
        self: &Arc<Self>,
        b: &[Q],
        f: &[Q],
        mut map: Poly,
        (lo, hi): (Q, Q),
    ) -> Option<(Arc<Self>, Poly)> {
        if f.len() >= self.f.len() || !small(&map, 8192) || !small(f, 256) {
            return None;
        }
        let child = Self::checked(&format!("{EXTENDED_PREFIX}{};{lo};{hi}", encoded(f))).ok()?;
        // Rejoining a later occurrence of the original generator must
        // recover this exact coordinate without expanding the old chart.
        let back = Self::joined(self, &child).ok()?;
        if back.field.degree() != self.degree()
            || !small(&back.left, 256)
            || back.field.compose(b, &back.left) != back.right
        {
            return None;
        }
        map.resize(child.degree(), Q::zero());
        Some((child, map))
    }

    pub(crate) fn selected_value(self: &Arc<Self>, p: &[Q]) -> Option<(Arc<Self>, Poly)> {
        let n = self.degree();
        if !self.extended || n < 4 {
            return None;
        }
        let m = p.iter().rposition(|x| !x.is_zero())?;
        if m < 2 || !small(p, 8192) {
            return None;
        }
        let p = &p[..=m];
        let low = small(&self.f, 32);
        if self.f[1..n].iter().any(|c| !c.is_zero()) {
            let image = self.reciprocal_value(p, low && n <= 20);
            if image.is_some() || n > 20 {
                return image;
            }
        }
        if !low {
            return None;
        }
        if n > 20 {
            // For T^n=c, divide all exponents by their common divisor.
            let mut k = n;
            for (i, _) in p.iter().enumerate().skip(1).filter(|(_, q)| !q.is_zero()) {
                k = k.gcd(&i);
                if k == 1 {
                    return None;
                }
            }
            let mut b = vec![Q::zero(); k + 1];
            b[k] = Q::one();
            let compress = |v: &[Q]| v.iter().step_by(k).cloned().collect::<Poly>();
            return self.verified_chart(&b, &compress(&self.f), compress(p));
        }
        if !(2..=n / 2).any(|d| n % d == 0) {
            return None;
        }
        let direct = (2..=n / 2)
            .filter(|&d| n % d == 0 && m % (n / d) == 0)
            .find_map(|d| {
                let b = inner(&self.f, d);
                if !small(&b, 64) {
                    return None;
                }
                let map = outer(p.to_vec(), &b)?;
                let f = outer(self.f.clone(), &b)?;
                self.verified_chart(&b, &f, map)
            });
        // A compositional image can itself contain a smaller hidden
        // algebra. Verify that image directly against the original root.
        let bound = direct.as_ref().map_or(n, |(g, _)| g.degree());
        if bound >= 4 {
            if let Some((b, f, map)) = basis::coordinate_algebra(self, p) {
                if f.len() <= bound {
                    return self.verified_chart(&b, &f, map).or(direct);
                }
            }
        }
        direct
    }
}
