//! Gibert catalog numbers. Construct the homogeneous equation in the triangle
//! frame, then substitute the same three world linear forms for every family.
use super::*;
use crate::radical::Real;
use num_bigint::BigInt;
use num_traits::Zero;
use std::collections::BTreeMap;

mod catalog;
mod geometric;
mod images;
mod inversion;
mod pencils;
mod weights;

// Each triple lists the factors of a monomial, e.g. [0, 1, 1] denotes xy².
type Cubic = Vec<([usize; 3], C)>;

enum AsymptoteLocus {
    Pivot,
    CommonPoint,
    Root,
}
type World = BTreeMap<[u8; 4], C>;

// Collect before further substitutions, keeping at most ten local terms.
fn collect_terms(f: Cubic) -> Cubic {
    let mut coefficients = BTreeMap::new();
    for (mut factors, c) in f {
        factors.sort_unstable();
        let t = coefficients.entry(factors).or_insert_with(C::zero);
        *t = t.add(&c);
    }
    coefficients
        .into_iter()
        .filter(|(_, c)| !c.is_zero())
        .collect()
}

// pK(W,P) = det(M, (W_a yz : W_b zx : W_c xy), P).
// Expanding the determinant also retains its zeros at the vertices.
fn pivotal(pole: &V3, pivot: &V3) -> Cubic {
    isocubic(pole, pivot, true)
}

fn non_pivotal(pole: &V3, root: &V3) -> Cubic {
    isocubic(pole, root, false)
}

// For a non-pivotal cubic the antisymmetric difference becomes a sum.
// The independent xyz coefficient is set separately by the family.
fn isocubic(pole: &V3, pivot: &V3, pivotal: bool) -> Cubic {
    let mut terms = Cubic::with_capacity(6);
    for i in 0..3 {
        let j = (i + 1) % 3;
        let k = (i + 2) % 3;
        terms.push(([i, j, j], pivot[i].mul(&pole[k])));
        let second = pivot[i].mul(&pole[j]);
        terms.push((
            [i, k, k],
            if pivotal {
                C::zero().sub(&second)
            } else {
                second
            },
        ));
    }
    terms
}

fn product(p: &V3) -> C {
    p[0].mul(&p[1]).mul(&p[2])
}

fn square(p: &V3) -> V3 {
    from_fn(|i| p[i].mul(&p[i]))
}

// nK(W,R,M). Fix the xyz coefficient by incidence at M. Do not divide
// through a vanishing product when M lies on the reference triangle.
fn through(pole: &V3, root: &V3, m: &V3) -> Result<Cubic, String> {
    through_point(non_pivotal(pole, root), m)
}

// Both nK and psK are pencils with xyz as their second generator.
fn through_point(mut f: Cubic, m: &V3) -> Result<Cubic, String> {
    let scale = product(m);
    if scale.is_zero() {
        return Err("undefined: xyz pencil needs a point off the sidelines".into());
    }
    let mut xyz = C::zero();
    for ([i, j, k], coefficient) in &mut f {
        xyz = xyz.sub(&coefficient.mul(&m[*i]).mul(&m[*j]).mul(&m[*k]));
        *coefficient = coefficient.mul(&scale);
    }
    f.push(([0, 1, 2], xyz));
    Ok(f)
}

// Gibert CL064. Substitute (x/u,y/v,z/w) in
// (x+y+z)(xy+yz+zx) - k xyz and clear denominators.
fn tucker(p: &V3, k: i32) -> Cubic {
    let mut f = non_pivotal(&square(p), p);
    let unit = product(p);
    let xyz = (0..(3 - k).abs()).fold(
        C::zero(),
        |x, _| {
            if k < 3 {
                x.add(&unit)
            } else {
                x.sub(&unit)
            }
        },
    );
    f.push(([0, 1, 2], xyz));
    f
}

// Each ordered pair of distinct factors gives one second derivative.
// h[i][j] is the coefficient row of x_j in row i of the Hessian matrix.
fn hessian(f: Cubic) -> Cubic {
    let mut h: [[V3; 3]; 3] = from_fn(|_| from_fn(|_| from_fn(|_| C::zero())));
    for (m, c) in f {
        for i in 0..3 {
            for j in 0..3 {
                if i != j {
                    let entry = &mut h[m[i]][m[3 - i - j]][m[j]];
                    *entry = entry.add(&c);
                }
            }
        }
    }
    determinant(&h)
}

// Each row h[i] encodes a vector of three linear forms, with
// h[i][j] the three coefficients of the variable x_j in that row.
fn determinant(h: &[[V3; 3]; 3]) -> Cubic {
    let mut det = Cubic::with_capacity(27);
    for i in 0..3 {
        for j in 0..3 {
            let v = c::cross(&h[0][i], &h[1][j]);
            for k in 0..3 {
                det.push(([i, j, k], c::dot(&v, &h[2][k])));
            }
        }
    }
    det
}

impl Triangle {
    pub fn cubic(&self, number: usize) -> Result<World, String> {
        let local = match number {
            48 => hessian(self.base_cubic(3)?),
            193 => hessian(self.base_cubic(24)?),
            957 => hessian(self.base_cubic(49)?),
            958 => hessian(self.base_cubic(37)?),
            _ => match self.cubic_image(number)? {
                Some(f) => f,
                None => self.base_cubic(number)?,
            },
        };
        self.world_cubic(local)
    }

    fn base_cubic(&self, number: usize) -> Result<Cubic, String> {
        Ok(match number {
            9 => self.generalized_lemoine(3)?,
            41 => self.generalized_lemoine(20)?,
            54 => self.generalized_lemoine(5)?,
            55 => self.generalized_lemoine(6)?,
            56 => self.generalized_lemoine(76)?,
            295 => self.generalized_lemoine(2)?,
            360 => self.generalized_lemoine(1)?,
            926 => self.generalized_lemoine(40)?,
            1325 => self.generalized_lemoine(98)?,
            10 => {
                // Simson: sum S_a x(y-z)^2. Its node is G.
                let s = self.conway();
                let mut f = non_pivotal(&self.center(2)?, &s);
                f.push(([0, 1, 2], C::zero().sub(&twice(&sum(&s)))));
                f
            }
            11..=14 => {
                let g = self.center(2)?;
                let m = self.center(match number {
                    11 => 4,
                    12 => 6,
                    13 => 8,
                    _ => 1,
                })?;
                through(&g, &g, &m)?
            }
            15 => tucker(&self.center(2)?, 9),
            16 => tucker(&self.center(2)?, 3),
            22 => {
                let o = self.circumcenter();
                if o.iter().any(C::is_zero) {
                    return Err("undefined: circumcenter on a sideline".into());
                }
                through(&o, &self.weight(524)?, &self.center(2)?)?
            }
            228 => tucker(&self.center(1)?, 9),
            229 => tucker(&self.squares, 9),
            327 => tucker(&self.center(2)?, 2),
            23 => self.orthopivotal(1316)?,
            58 => self.orthopivotal(1)?,
            59 => self.orthopivotal(4)?,
            60 => self.orthopivotal(5)?,
            62 => self.orthopivotal(51)?,
            63 => self.orthopivotal(111)?,
            64 => self.orthopivotal(523)?,
            65 => self.orthopivotal(524)?,
            67 => self.orthopivotal(195)?,
            112 => self.orthopivotal(54)?,
            263 => self.orthopivotal(511)?,
            290 => self.orthopivotal(39)?,
            291 => self.orthopivotal(32)?,
            292 => self.orthopivotal(182)?,
            313 => self.orthopivotal(20)?,
            442 => self.orthopivotal(69)?,
            808 => self.orthopivotal(376)?,
            952 => self.orthopivotal(30)?,
            1051 => self.orthopivotal(11)?,
            25 => self.droz_farny(4)?,
            209 => self.droz_farny(193)?,
            273 => self.droz_farny(6)?,
            298 => self.droz_farny(23)?,
            299 => self.droz_farny(100)?,
            305 => self.droz_farny(511)?,
            809 => self.droz_farny(20)?,
            854 => self.droz_farny(3)?,
            452 => self.orthopivotal(1992)?,
            479 => self.orthopivotal(858)?,
            936 => self.orthopivotal(11422)?,
            937 => self.orthopivotal(5012)?,
            938 => self.orthopivotal(1993)?,
            939 => self.orthopivotal(2979)?,
            941 => self.orthopivotal(1994)?,
            943 => self.orthopivotal(11402)?,
            945 => self.orthopivotal(5968)?,
            1251 => self.orthopivotal(1995)?,
            26 => self.sympivotal(3, 140)?,
            28 => self.sympivotal(3, 5)?,
            47 => self.sympivotal(2, 376)?,
            49 => self.sympivotal(3, 389)?,
            71 => self.sympivotal(3, 1216)?,
            80 => self.sympivotal(3, 550)?,
            115 => self.sympivotal(3, 52)?,
            358 => self.sympivotal(3, 2)?,
            361 => self.sympivotal(5, 140)?,
            376 => self.sympivotal(20, 3)?,
            405 => self.sympivotal(20, 550)?,
            525 => self.sympivotal(3, 4)?,
            526 => self.sympivotal(54, 5)?,
            527 => self.sympivotal(6, 5)?,
            615 => self.sympivotal(20, 376)?,
            762 => self.sympivotal(2, 5)?,
            810 => self.sympivotal(376, 3)?,
            841 => self.sympivotal(20, 4)?,
            846 => self.sympivotal(20, 5)?,
            847 => self.sympivotal(20, 2)?,
            851 => self.sympivotal(2, 3)?,
            852 => self.sympivotal(3, 20)?,
            72 => self.sympivotal(542, 5)?,
            84 => self.sympivotal(512, 99)?,
            188 => self.sympivotal(542, 6)?,
            189 => self.sympivotal(523, 6)?,
            190 => self.sympivotal(525, 6)?,
            259 => self.sympivotal(145, 1)?,
            287 => self.sympivotal(6, 2)?,
            314 => self.sympivotal(2, 6)?,
            353 => self.sympivotal(385, 2)?,
            516 => self.sympivotal(3, 39)?,
            594 => self.sympivotal(3, 1)?,
            643 => self.sympivotal(3, 182)?,
            708 => self.sympivotal(3, 6)?,
            710 => self.sympivotal(7, 9)?,
            915 => self.sympivotal(10, 1)?,
            916 => self.sympivotal(69, 193)?,
            932 => self.sympivotal(523, 5)?,
            1093 => self.sympivotal(1992, 6)?,
            1282 => self.sympivotal(512, 5)?,
            1338 => self.sympivotal(52, 5)?,
            1345 => self.sympivotal(1, 5)?,
            1366 => self.sympivotal(1, 10)?,
            280 => self.sympivotal(6, 597)?,
            281 => self.sympivotal(2, 597)?,
            566 => self.sympivotal(5, 548)?,
            581 => self.sympivotal(3, 549)?,
            582 => self.sympivotal(3, 597)?,
            664 => self.sympivotal(550, 548)?,
            665 => self.sympivotal(3, 548)?,
            759 => self.sympivotal(381, 5)?,
            804 => self.sympivotal(4, 381)?,
            848 => self.sympivotal(20, 548)?,
            850 => self.sympivotal(382, 5)?,
            1434 => self.sympivotal(2, 549)?,
            1435 => self.sympivotal(2, 381)?,
            32 | 116..=127 => self.euler_pencil(number)?,
            51 => self.allardice(4)?,
            203 => self.allardice(115)?,
            219 => self.allardice(2)?,
            220 => self.deleham(9)?,
            260 => self.deleham(6)?,
            315 => self.nodal_net(376, -1)?,
            518 => self.nodal_net(230, 1)?,
            519 => self.nodal_net(1147, 1)?,
            520 => self.nodal_net(578, 1)?,
            521 => self.nodal_net(14986, 1)?,
            522 => self.nodal_net(631, 1)?,
            948 => self.nodal_net(3628, 1)?,
            569 => self.sympivotal(5, 3628)?,
            754 => self.sympivotal(3629, 6)?,
            755 => self.sympivotal(141, 6)?,
            757 => self.sympivotal(385, 6)?,
            849 => self.sympivotal(140, 3628)?,
            75 => self.concurrent_asymptotes(32, AsymptoteLocus::Pivot)?,
            76 => self.concurrent_asymptotes(32, AsymptoteLocus::CommonPoint)?,
            77 => self.concurrent_asymptotes(6, AsymptoteLocus::Pivot)?,
            78 => self.concurrent_asymptotes(6, AsymptoteLocus::CommonPoint)?,
            79 => self.concurrent_asymptotes(115, AsymptoteLocus::Pivot)?,
            138 => self.concurrent_asymptotes(6, AsymptoteLocus::Root)?,
            142 => self.equilateral_pseudo()?,
            39 | 903 | 904 | 1300 | 1436 => self.invert_hyperbola(number)?,
            81 => self.pedal_circle_through(4)?,
            94 => {
                // X(599) is the concurrence point N. Evaluate D_N F
                // at the three side directions and sum to solve for
                // the xyz coefficient: lambda sum N = 6 N.R - 2 sum N sum R.
                let n = self.weight(599)?;
                let r = self.weight(11059)?;
                let t = sum(&n);
                let mut f = non_pivotal(&self.center(2)?, &c::scale(&r, &t));
                let d = c::dot(&n, &r);
                f.push(([0, 1, 2], twice(&d.add(&twice(&d)).sub(&t.mul(&sum(&r))))));
                f
            }
            98 => self.pedal_circle_through(5)?,
            100 => self.pedalsix(),
            113 => self.inversible(2373)?,
            114 => self.inversible(74)?,
            336 => self.inversible(98)?,
            191 => self.orthogonal_pedal_circle(true),
            634 => self.orthogonal_pedal_circle(false),
            _ => self.catalog_cubic(number)?,
        })
    }

    // Twice Conway's S_A, S_B, S_C. This represents X(69) without
    // dividing by the coordinates of H, even in a right triangle.
    fn conway(&self) -> V3 {
        let total = sum(&self.squares);
        from_fn(|i| total.sub(&twice(&self.squares[i])))
    }

    fn droussent_pivot(&self) -> Result<V3, String> {
        // Require the restriction to x+y+z=0 to be divisible by the
        // absolute quadratic a²yz+b²zx+c²xy. The pivot is X(316).
        let p: V3 = from_fn(|i| {
            let a = &self.squares[i];
            let b = &self.squares[(i + 1) % 3];
            let c = &self.squares[(i + 2) % 3];
            b.mul(b).add(&c.mul(c)).sub(&a.mul(a)).sub(&b.mul(c))
        });
        if p.iter().all(C::is_zero) {
            return Err("non-unique: equilateral Droussent pivot".into());
        }
        Ok(p)
    }

    // Clear the common denominator of the three linear forms once.
    // Every degree-three product has denominator d^3. Keep integer
    // coefficients of the substitution matrix until the final sum.
    fn rational_substitution(&self, local: &Cubic) -> Option<World> {
        if local.is_empty() || local.iter().any(|(_, z)| !z.im.is_zero()) {
            return None;
        }
        let forms = self.inv[..3]
            .iter()
            .flatten()
            .map(|c| {
                if c.im.is_zero() {
                    c.re.rational()
                } else {
                    None
                }
            })
            .collect::<Option<Vec<_>>>()?;
        let (matrix, d) = crate::algebraic::clear_denominators(&forms)?;
        if d.bits() > 2048 {
            return None;
        }
        let mut map = BTreeMap::new();
        let row = |i: usize| {
            matrix[4 * i..4 * i + 4]
                .iter()
                .enumerate()
                .filter(|(_, x)| !x.is_zero())
        };
        for (col, ([i, j, k], _)) in local.iter().enumerate() {
            for (r, x) in row(*i) {
                for (s, y) in row(*j) {
                    let xy = x * y;
                    for (t, z) in row(*k) {
                        let mut powers = [0u8; 4];
                        powers[r] += 1;
                        powers[s] += 1;
                        powers[t] += 1;
                        let coefficients = map
                            .entry(powers)
                            .or_insert_with(|| vec![BigInt::zero(); local.len()]);
                        coefficients[col] += &xy * z;
                    }
                }
            }
        }
        let inputs = local.iter().map(|(_, z)| &z.re).collect::<Vec<_>>();
        let values = Real::rational_map(&inputs, map.values().map(Vec::as_slice), d.pow(3))?;
        Some(
            map.into_keys()
                .zip(values)
                .filter(|(_, v)| !v.is_zero())
                .map(|(powers, re)| {
                    (
                        powers,
                        C {
                            re,
                            im: Real::zero(),
                        },
                    )
                })
                .collect(),
        )
    }

    fn world_cubic(&self, local: Cubic) -> Result<World, String> {
        let local = collect_terms(local);
        if let Some(terms) = self.rational_substitution(&local) {
            return if terms.is_empty() {
                Err("non-unique: zero triangle cubic".into())
            } else {
                Ok(terms)
            };
        }
        let mut terms = World::new();
        for ([i, j, k], coefficient) in local {
            for (r, x) in self.inv[i].iter().enumerate().filter(|(_, x)| !x.is_zero()) {
                let cx = coefficient.mul(x);
                for (s, y) in self.inv[j].iter().enumerate().filter(|(_, y)| !y.is_zero()) {
                    let cxy = cx.mul(y);
                    for (t, z) in self.inv[k].iter().enumerate().filter(|(_, z)| !z.is_zero()) {
                        let mut powers = [0u8; 4];
                        powers[r] += 1;
                        powers[s] += 1;
                        powers[t] += 1;
                        let entry = terms.entry(powers).or_insert_with(C::zero);
                        *entry = entry.add(&cxy.mul(z));
                    }
                }
            }
        }
        terms.retain(|_, c| !c.is_zero());
        if terms.is_empty() {
            return Err("non-unique: zero triangle cubic".into());
        }
        Ok(terms)
    }
}
