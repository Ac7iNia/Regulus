//! Gibert, On two Remarkable Pencils of Cubics, §§1-3.
//! Write X(t) = O + t(H-O). Keep the restriction to the Euler line
//! homogeneous, including coincidences of its intersection points.
use super::*;

fn combine(a: Cubic, m: &C, b: Cubic, n: &C) -> Cubic {
    a.into_iter()
        .map(|(k, v)| (k, v.mul(m)))
        .chain(b.into_iter().map(|(k, v)| (k, v.mul(n))))
        .collect()
}

fn integer(n: i32) -> C {
    let unit = if n < 0 {
        C::zero().sub(&C::one())
    } else {
        C::one()
    };
    (0..n.abs()).fold(C::zero(), |s, _| s.add(&unit))
}

impl Triangle {
    pub(super) fn euler_pencil(&self, number: usize) -> Result<Cubic, String> {
        // C(t) intersects the Euler line in H, X(t), X(1/t).
        // With our normalization of K001 and s_i = 2 S_i, multiply
        // K001 by t+1/t-2, then subtract the Vandermonde of s_i x_i.
        // Even the conjugate irrational pairs of K119 and K120 give
        // rational coefficients. The product of altitudes stays intact.
        if number <= 120 {
            let (m, n) = match number {
                32 => (4, -1),
                116 => (1, 2),
                117 => (4, 3),
                118 => (9, -2),
                119 => (3, 2),
                120 => (2, 1),
                _ => return Err("unsupported: unknown C pencil parameter".into()),
            };
            let o = self.circumcenter();
            let total = sum(&o);
            let d = from_fn(|i| twice(&o[i]).add(&o[i]).sub(&total));
            let neuberg = pivotal(&self.squares, &d);
            let s = self.conway();
            let g = self.center(2)?;
            let altitudes = pivotal(&g, &g)
                .into_iter()
                .map(|(f, t)| (f, f.iter().fold(t, |a, &i| a.mul(&s[i]))))
                .collect();
            return Ok(combine(neuberg, &integer(m), altitudes, &integer(-n)));
        }

        // D(t) = K005 - t K060 at the chosen scales. The Exeter
        // parameter R²/(3R²-(a²+b²+c²)/2) is used as a pair, so D(∞)
        // remains meaningful when the Exeter point is ideal.
        let (m, n) = match number {
            121 => (integer(-2), C::one()),
            122 => (integer(-1), C::one()),
            123 => (integer(-1), integer(2)),
            124 => (C::one(), integer(3)),
            125 => (C::one(), integer(2)),
            126 => {
                let r = twice(&product(&self.squares));
                let u = sum(&self.squares).mul(&sum(&self.circumcenter()));
                (r.clone(), r.add(&twice(&r)).sub(&u))
            }
            127 => (integer(3), C::one()),
            _ => return Err("unsupported: unknown D pencil parameter".into()),
        };
        let napoleon = pivotal(&self.squares, &self.center(5)?);
        let kn = self.orthopivotal(5)?;
        Ok(combine(napoleon, &n, kn, &C::zero().sub(&m)))
    }
}
