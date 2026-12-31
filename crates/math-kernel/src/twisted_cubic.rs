//! Rational normal cubic X(s,t) = M (s^3,s^2t,st^2,t^3)^T.
//! The parameter is projective, including [0:1]. Never divide by world w here.
use crate::geometry::{proportional, Line, Plane, Point, Vector4};
use crate::projective::{apply, inverse, meet_pair, product, transpose, Matrix};
use crate::radical::Real;
use crate::scalar::Complex as C;
use crate::tetrahedron::Frame;
use std::array::from_fn;

const POSITION: &str = "undefined: cubic requires six points with no four coplanar";
const OFF: &str = "undefined: point off twisted cubic";
type Parameter = [C; 2];

pub struct Cubic {
    pub matrix: Matrix,
    inv: Matrix,
}

fn triple(z: &C) -> C {
    z.add(z).add(z)
}

fn veronese([s, t]: &Parameter) -> Vector4 {
    let a = s.mul(s);
    let b = t.mul(t);
    [a.mul(s), a.mul(t), b.mul(s), b.mul(t)]
}

impl Cubic {
    pub fn new(matrix: Matrix) -> Result<Self, String> {
        let inv = inverse(&matrix).map_err(|_| POSITION)?;
        Ok(Self { matrix, inv })
    }

    pub fn through(points: &[Point]) -> Result<Self, String> {
        let [a, b, c, d, e, f] = points else {
            return Err(POSITION.into());
        };
        let basis = transpose(&[a, b, c, d].map(|p| p.coordinates().clone()));
        let dual = inverse(&basis).map_err(|_| POSITION)?;
        let v = apply(&dual, e.coordinates());
        let u = apply(&dual, f.coordinates());
        // In frame coordinates take E at infinity and F at zero. The first
        // four parameters r_i=v_i/u_i must be distinct and nonzero. These
        // tests are precisely the remaining 4-column minors of the six points.
        let mut r = from_fn::<_, 4, _>(|_| C::zero());
        for i in 0..4 {
            if v[i].is_zero() || u[i].is_zero() {
                return Err(POSITION.into());
            }
            r[i] = v[i].div(&u[i])?;
            if r[..i].contains(&r[i]) {
                return Err(POSITION.into());
            }
        }
        let weights: Matrix = from_fn(|i| {
            // v_i times the three factors (t - r_j s), j != i.
            let mut p = from_fn(|_| C::zero());
            p[0] = v[i].clone();
            for (j, root) in r.iter().enumerate() {
                if j == i {
                    continue;
                }
                for k in (1..4).rev() {
                    p[k] = p[k - 1].sub(&p[k].mul(root));
                }
                p[0] = C::zero().sub(&p[0].mul(root));
            }
            p
        });
        let mut m = product(&basis, &weights);
        // Only a single overall scale can be cancelled, never one per row.
        // Prefer w so an otherwise rational infinity section retains its
        // rational coefficients even after an irrational spatial rescaling.
        let pivot = m[3].iter().find(|z| !z.is_zero()).ok_or(POSITION)?.clone();
        for z in m.iter_mut().flatten() {
            *z = z.div(&pivot)?;
        }
        Self::new(m)
    }

    // For saved v1 definitions only. Keep their original domain and parameter order.
    pub fn from_legacy_frame(points: &[Point]) -> Result<Self, String> {
        let [a, b, c, d, p] = points else {
            return Err("undefined: orthocentric vertices and point required".into());
        };
        let frame = Frame::new(&points[..4])?;
        let h = frame.monge()?;
        for i in 0..4 {
            if !frame.altitude(i)?.contains(&h) {
                return Err("undefined: expected orthocentric tetrahedron".into());
            }
            if points[i].equivalent(&h) {
                return Err("non-unique: orthocenter coincides with vertex".into());
            }
        }
        if !p.is_real() {
            return Err("undefined: real sixth point required".into());
        }
        let curve = Self::through(&[a.clone(), b.clone(), c.clone(), d.clone(), h, p.clone()])?;
        if curve.affine_type() != Some("hyperbola") || !curve.orthogonal_directions() {
            return Err("undefined: expected orthogonal cubic".into());
        }
        Ok(curve)
    }

    pub fn point(&self, parameter: &Parameter) -> Result<Point, String> {
        Point::new(apply(&self.matrix, &veronese(parameter)))
    }

    pub fn parameter(&self, p: &Point) -> Result<Parameter, String> {
        let x = apply(&self.inv, p.coordinates());
        let [s, t] = if x[0].is_zero() {
            [C::zero(), C::one()]
        } else {
            [x[0].clone(), x[1].clone()]
        };
        let st = [s, t];
        if !proportional(&x, &veronese(&st)) {
            return Err(OFF.into());
        }
        Ok(st)
    }

    pub fn tangent(&self, p: &Point) -> Result<Line, String> {
        let st = self.parameter(p)?;
        let [s, t] = &st;
        let v = if s.is_zero() {
            [C::zero(), C::zero(), C::one(), C::zero()]
        } else {
            let u = s.mul(t);
            [C::zero(), s.mul(s), u.add(&u), triple(&t.mul(t))]
        };
        Line::through(p.clone(), Point::new(apply(&self.matrix, &v))?)
    }

    // For X on the curve the pullback of this plane is (t u - s v)^3
    // at the running parameter [u:v]. On all of P^3 this is alternating.
    pub fn plane(&self, p: &Point) -> Result<Plane, String> {
        let [a, b, c, d] = apply(&self.inv, p.coordinates());
        let covector = [d, C::zero().sub(&triple(&c)), triple(&b), C::zero().sub(&a)];
        Plane::new(apply(&transpose(&self.inv), &covector))
    }

    pub fn pole(&self, plane: &Plane) -> Result<Point, String> {
        let [a, b, c, d] = apply(&transpose(&self.matrix), plane.coordinates());
        let v = [C::zero().sub(&triple(&d)), c, C::zero().sub(&b), triple(&a)];
        Point::new(apply(&self.matrix, &v))
    }

    pub fn polar_line(&self, line: &Line) -> Result<Line, String> {
        let (p, q) = line.basis();
        meet_pair(&self.plane(p)?, &self.plane(q)?)
    }

    pub fn cross_ratio(&self, points: &[Point]) -> Result<C, String> {
        let parameters = points
            .iter()
            .map(|p| self.parameter(p))
            .collect::<Result<Vec<_>, _>>()?;
        if parameters.len() != 4 {
            return Err("undefined: cubic ratio needs four distinct points".into());
        }
        let det = |i: usize, j: usize| {
            let [a, b] = &parameters[i];
            let [c, d] = &parameters[j];
            a.mul(d).sub(&b.mul(c))
        };
        if crate::projective::PAIRS
            .iter()
            .any(|&(i, j)| det(i, j).is_zero())
        {
            return Err("undefined: cubic ratio needs four distinct points".into());
        }
        det(0, 2).mul(&det(1, 3)).div(&det(0, 3).mul(&det(1, 2)))
    }

    pub fn affine_type(&self) -> Option<&'static str> {
        // For a complex parametrization we do not infer a real structure
        // from the signs of the (possibly complex) discriminant.
        if self.matrix.iter().flatten().any(|x| !x.im.is_zero()) {
            return None;
        }
        let [a, b, c, d] = self.matrix[3].clone();
        // Hessian of the binary cubic, up to scale. Its discriminant has
        // the opposite sign to that of the cubic.
        let u = triple(&a.mul(&c)).sub(&b.mul(&b));
        let v = triple(&triple(&a.mul(&d))).sub(&b.mul(&c));
        let w = triple(&b.mul(&d)).sub(&c.mul(&c));
        if u.is_zero() && v.is_zero() && w.is_zero() {
            return Some("parabola");
        }
        let k = u.mul(&w);
        let sign = k.add(&triple(&k)).sub(&v.mul(&v));
        Some(match sign.re.cmp(&Real::zero()) {
            std::cmp::Ordering::Greater => "hyperbola",
            std::cmp::Ordering::Less => "ellipse",
            std::cmp::Ordering::Equal => "hyperbolic-parabola",
        })
    }

    // The three Hankel minors cut out the cubic scheme-theoretically.
    // On w=0 they span all conics through the three independent directions.
    // These directions are mutually orthogonal iff every such conic is
    // traceless: I lies in the span of the three rank-one direction dyads.
    fn orthogonal_directions(&self) -> bool {
        let gram = |i: usize, j: usize| {
            (0..3).fold(C::zero(), |s, k| {
                s.add(&self.inv[i][k].mul(&self.inv[j][k]))
            })
        };
        gram(0, 2) == gram(1, 1) && gram(0, 3) == gram(1, 2) && gram(1, 3) == gram(2, 2)
    }

    pub fn quadric(&self, index: usize) -> Result<Vec<C>, String> {
        let (plus, minus) = match index {
            1 => (5, 1), // xz-y²
            2 => (6, 7), // xw-yz
            3 => (8, 2), // yw-z²
            _ => return Err("undefined: invalid cubic index".into()),
        };
        let mut q = vec![C::zero(); 10];
        q[plus] = C::one();
        q[minus] = C::zero().sub(&C::one());
        crate::projective::pullback(&q, &self.inv)
    }
}
