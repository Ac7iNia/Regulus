//! Strict images in conjugations and affine images centered at G.
use super::*;

enum CentroidMap {
    Complement,
    Anti,
    Reflect,
}

// Substitute the inverse affine map. Complementation is the homothety
// of ratio -1/2 about G, and anticomplementation has ratio -2.
fn centroid_image(f: Cubic, map: CentroidMap) -> Cubic {
    let one = C::one();
    let minus = C::zero().sub(&one);
    let (diag, off) = match map {
        CentroidMap::Complement => (minus, one),
        CentroidMap::Anti => (C::zero(), one),
        CentroidMap::Reflect => (minus, twice(&one)),
    };
    let m = from_fn(|i| from_fn(|j| if i == j { diag.clone() } else { off.clone() }));
    linear_image(f, &m)
}

fn linear_image(f: Cubic, m: &[V3; 3]) -> Cubic {
    let a = |i: usize, j: usize| &m[i][j];
    let mut out = Cubic::new();
    for ([i, j, k], v) in collect_terms(f) {
        for r in 0..3 {
            let x = v.mul(a(i, r));
            for s in 0..3 {
                let xy = x.mul(a(j, s));
                for t in 0..3 {
                    out.push(([r, s, t], xy.mul(a(k, t))));
                }
            }
        }
    }
    collect_terms(out)
}

// A simple vertex contributes exactly one exceptional side to the
// pullback under (x,y,z) -> (W_a yz,W_b zx,W_c xy). After removing xyz
// a monomial with exponents e_i has exponents 2-e_i. Check the support
// *after* collecting terms, otherwise cancellation can hide a double vertex.
fn isoconjugate(f: Cubic, w: &V3) -> Result<Cubic, String> {
    if w.iter().any(C::is_zero) {
        return Err("undefined: isoconjugation pole on a sideline".into());
    }
    let coefficients = collect_terms(f);
    for i in 0..3 {
        let counts = coefficients
            .iter()
            .map(|(m, _)| m)
            .map(|m| m.iter().filter(|&&j| j == i).count());
        if counts.clone().max() != Some(2) || counts.min() != Some(0) {
            return Err("unsupported: cubic image has exceptional sideline or vertex".into());
        }
    }
    let mut image = Cubic::with_capacity(coefficients.len());
    for (factors, c) in coefficients {
        let mut result = [0; 3];
        let mut k = 0;
        for i in 0..3 {
            for _ in factors.iter().filter(|&&v| v == i).count()..2 {
                result[k] = i;
                k += 1;
            }
        }
        let scaled = factors.iter().fold(c, |t, &i| t.mul(&w[i]));
        image.push((result, scaled));
    }
    Ok(image)
}

impl Triangle {
    pub(super) fn cubic_image(&self, n: usize) -> Result<Option<Cubic>, String> {
        // Use only the base catalog or an explicit composition. Lookup
        // cannot recurse, even if two pages cite each other as images.
        use CentroidMap::*;
        if matches!(n, 725 | 905) {
            // K725 and K905 are homotheties of Stammler's K038
            // about O with ratios 2 and -2. Substitute the inverse.
            let o = self.circumcenter();
            let total = sum(&o);
            let m = from_fn(|i| {
                from_fn(|j| {
                    let v = if i == j { total.clone() } else { C::zero() };
                    if n == 725 {
                        o[i].add(&v)
                    } else {
                        o[i].add(&twice(&o[i])).sub(&v)
                    }
                })
            });
            let f = centroid_image(self.base_cubic(25)?, Complement);
            return Ok(Some(linear_image(f, &m)));
        }
        let affine = match n {
            38 => Some((self.base_cubic(25)?, Complement)),
            52 => Some((self.base_cubic(203)?, Anti)),
            258 => Some((self.base_cubic(28)?, Complement)),
            277 => Some((
                isoconjugate(self.base_cubic(1)?, &self.center(2)?)?,
                Complement,
            )),
            485 => Some((self.base_cubic(92)?, Complement)),
            752 => Some((
                isoconjugate(self.base_cubic(60)?, &self.center(2)?)?,
                Complement,
            )),
            753 => Some((self.base_cubic(60)?, Anti)),
            900 => Some((self.base_cubic(60)?, Complement)),
            1297 => Some((self.base_cubic(1)?, Complement)),
            1310 => Some((self.base_cubic(219)?, Reflect)),
            1315 => Some((self.base_cubic(260)?, Anti)),
            1360 => Some((self.base_cubic(7)?, Reflect)),
            1438 => Some((self.base_cubic(1303)?, Complement)),
            _ => None,
        };
        if let Some((f, map)) = affine {
            return Ok(Some(centroid_image(f, map)));
        }
        let (f, pole) = match n {
            108 => (self.base_cubic(8)?, 6),
            162 => (self.base_cubic(10)?, 6),
            257 => (self.base_cubic(28)?, 2),
            276 => (self.base_cubic(1)?, 2),
            297 => (self.base_cubic(295)?, 6),
            304 => (self.base_cubic(936)?, 6),
            435 => (self.base_cubic(63)?, 6),
            440 => (self.base_cubic(937)?, 6),
            441 => (self.base_cubic(938)?, 6),
            468 => (self.base_cubic(62)?, 6),
            491 => (self.base_cubic(500)?, 6),
            493 => (self.base_cubic(494)?, 6),
            499 => (self.base_cubic(497)?, 6),
            503 => (self.base_cubic(504)?, 6),
            523 => (self.base_cubic(313)?, 6),
            524 => (self.orthopivotal(23)?, 6),
            632 => (self.base_cubic(199)?, 6),
            633 => (self.base_cubic(122)?, 6),
            636 => (self.base_cubic(60)?, 2),
            640 => (self.base_cubic(65)?, 6),
            641 => (self.orthopivotal(542)?, 6),
            678 => (self.base_cubic(857)?, 6),
            705 => (self.base_cubic(353)?, 6),
            743 => (self.base_cubic(20)?, 2),
            756 => (self.base_cubic(757)?, 6),
            811 => (self.base_cubic(854)?, 6),
            856 => (self.base_cubic(95)?, 6),
            919 => (self.base_cubic(44)?, 6),
            940 => (self.base_cubic(939)?, 6),
            942 => (self.base_cubic(941)?, 6),
            944 => (self.base_cubic(943)?, 6),
            946 => (self.base_cubic(945)?, 6),
            959 => (self.base_cubic(140)?, 6),
            967 => (self.base_cubic(971)?, 6),
            969 => (isoconjugate(self.base_cubic(28)?, &self.center(2)?)?, 6),
            978 => (centroid_image(self.base_cubic(203)?, Anti), 6),
            1008 => (isoconjugate(self.base_cubic(20)?, &self.center(2)?)?, 6),
            1052 => (self.base_cubic(1051)?, 6),
            1143 => (self.base_cubic(22)?, 6),
            1320 => (self.base_cubic(27)?, 6),
            1391 => (self.base_cubic(298)?, 6),
            1400 => (self.base_cubic(5)?, 2),
            1402 => (isoconjugate(self.base_cubic(95)?, &self.center(6)?)?, 2),
            1423 => (self.base_cubic(612)?, 6),
            1425 => (self.base_cubic(879)?, 6),
            1426 => (self.base_cubic(1077)?, 6),
            1427 => (self.base_cubic(201)?, 6),
            1428 => (self.base_cubic(1429)?, 6),
            1446 => (self.base_cubic(852)?, 6),
            _ => return Ok(None),
        };
        let w = self.center(pole)?;
        Ok(Some(isoconjugate(f, &w)?))
    }
}
