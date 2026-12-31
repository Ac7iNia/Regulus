//! Two different roots of one equation. Work on unordered pairs before
//! choosing a sign for the difference. This avoids adjoining the diagonal
//! and may separate much smaller factors over a common coefficient field.
use super::*;
use num_bigint::BigInt;
use num_integer::Integer;

struct Pairs {
    source: Poly,
    polynomial: Poly,
    numerator: Poly,
    sequence: integer::Sturm,
}

// These data are independent of root order and isolation intervals. Retain
// one polynomial, not unverified answers for individual real embeddings.
thread_local! {
    static PAIRS: RefCell<Option<Arc<Pairs>>>=const {RefCell::new(None)};
    static IMAGES: RefCell<Option<(Poly, Poly, Vec<Poly>)>>=const {RefCell::new(None)};
}

fn even(p: &[Q]) -> Poly {
    let mut out = vec![Q::zero(); 2 * p.len() - 1];
    for (v, c) in out.iter_mut().step_by(2).zip(p) {
        *v = c.clone();
    }
    out
}

fn difference(a: &[Q], b: &[Q]) -> Poly {
    a.iter().zip(b).map(|(x, y)| x - y).collect()
}

// A cubic over a quadratic field can present all six roots by one norm.
// A six-edge orbit of pairs on six vertices has two neighbours per root.
// Recover H(x) = sum of x's neighbours by interpolating its moments
// sum x^k H(x) = sum_{edges {x,y}} (x^k y + y^k x). This only proposes
// a third image. Both the polynomial and chosen interval are checked later.
fn neighbours(source: &Generator, square: &Generator, trace: &[Q]) -> Option<Poly> {
    let powers = sums(&square.f, square.degree() - 1);
    let sum = |p: &[Q]| -> Q { p.iter().zip(&powers).map(|(a, b)| a * b).sum() };
    let mut xy = difference(&square.mul(trace, trace), &square.variable());
    for v in &mut xy {
        *v /= integer(4);
    }
    let mut moments = vec![sum(trace)];
    let mut prev = vec![Q::zero(); square.degree()];
    prev[0] = integer(2);
    let mut current = trace.to_vec();
    for _ in 1..source.degree() {
        let term = square.mul(&xy, &prev);
        moments.push(sum(&term));
        let next = difference(&square.mul(trace, &current), &term);
        (prev, current) = (current, next);
    }
    source.interpolate(&moments)
}

impl Pairs {
    fn for_source(source: &Generator) -> Option<Arc<Self>> {
        let n = source.degree();
        if !(3..=6).contains(&n) || !small(&source.f, INPUT_BITS) {
            return None;
        }
        if let Some(data) = PAIRS.with(|cache| {
            cache
                .borrow()
                .as_ref()
                .filter(|p| p.source == source.f)
                .cloned()
        }) {
            return Some(data);
        }
        if integer::clear(&source.f)?.1.bits() > INPUT_BITS {
            return None;
        }
        let d = n * (n - 1) / 2;
        let powers = sums(&source.f, 2 * d);
        let negative: Poly = powers
            .iter()
            .enumerate()
            .map(|(i, v)| if i % 2 == 0 { v.clone() } else { -v })
            .collect();
        // For k>0 the diagonal vanishes. Every unordered pair contributes
        // twice to the power sums of T=(x-y)^2, and once to (x+y) T^k
        // when we weight each ordered pair by its first coordinate.
        let mut traces = vec![integer(d)];
        let mut sums = vec![&powers[1] * integer(n - 1)];
        for k in 1..=d {
            traces.push(moment(&powers, &negative, 2 * k) / integer(2));
            if k < d {
                sums.push(moment(&powers[1..], &negative, 2 * k));
            }
        }
        let polynomial = from_sums(&traces);
        if !small(&polynomial, COMPOSITE_BITS) {
            return None;
        }
        let sequence = integer::Sturm::new(&polynomial, &derivative(&polynomial))?;
        if sequence.last_size() != 1 {
            return None;
        }
        let numerator = Generator::numerator(&polynomial, &sums);
        let data = Arc::new(Self {
            source: source.f.clone(),
            polynomial,
            numerator,
            sequence,
        });
        PAIRS.with(|cache| *cache.borrow_mut() = Some(data.clone()));
        Some(data)
    }

    fn difference(&self, a: &Generator, b: &Generator) -> Option<Generator> {
        let (mut l, mut h) = (a.lo.clone(), a.hi.clone());
        let (mut u, mut v) = (b.lo.clone(), b.hi.clone());
        for _ in 0..=64 {
            let (lo, hi) = (&u - &h, &v - &l);
            if lo.is_positive() {
                let (p, q) = (&lo * &lo, &hi * &hi);
                if self.sequence.count(&p, &q) == Some(1) {
                    let f = integer::selected_factor(&self.polynomial, &p, &q)?;
                    if 2 * (f.len() - 1) > MAX_PRODUCT || !small(&f, COMPOSITE_BITS) {
                        return None;
                    }
                    return Some(Generator {
                        f: even(&f),
                        extended: a.extended || b.extended,
                        lo,
                        hi,
                    });
                }
            }
            (l, h) = integer::bracket(&a.f, &l, &h, 8, true)?;
            (u, v) = integer::bracket(&b.f, &u, &v, 8, true)?;
        }
        None
    }

    fn images(&self, field: &Generator, source: &Generator) -> Option<Vec<Poly>> {
        if let Some(maps) = IMAGES.with(|cache| {
            cache
                .borrow()
                .as_ref()
                .filter(|(s, t, _)| s == &source.f && t == &field.f)
                .map(|(_, _, maps)| maps.clone())
        }) {
            return Some(maps);
        }
        let f: Poly = field.f.iter().step_by(2).cloned().collect();
        if !div_rem(self.polynomial.clone(), &f).1.is_empty() {
            return None;
        }
        // D(T) is square-free. Its derivative is invertible modulo the
        // selected factor. Interpolate x+y there, rather than in degree 2d.
        let square = Generator {
            f,
            extended: field.extended,
            lo: &field.lo * &field.lo,
            hi: &field.hi * &field.hi,
        };
        let den = square.reduced(derivative(&self.polynomial));
        let trace = square.mul(
            &square.reduced(self.numerator.clone()),
            &square.inverse(&den),
        );
        let mut a = even(&trace);
        a.push(Q::zero());
        for c in &mut a {
            *c /= integer(2);
        }
        a[1] -= Q::new(1.into(), 2.into());
        let mut b = a.clone();
        b[1] += Q::one();
        if !small(&a, IMAGE_BITS) {
            return None;
        }
        let mut out = vec![a, b];
        if source.degree() == 3 {
            let mut c = even(&trace);
            c.push(Q::zero());
            c[0] += &source.f[2];
            out.push(c.into_iter().map(|x| -x).collect());
        } else if source.degree() == 6 && square.degree() == 6 {
            let h = neighbours(source, &square, &trace)?;
            if small(&h, IMAGE_BITS) {
                let c = difference(&field.compose(&h, &out[0]), &out[1]);
                if small(&c, IMAGE_BITS) {
                    out.push(c);
                }
            }
        }
        IMAGES.with(|cache| {
            *cache.borrow_mut() = Some((source.f.clone(), field.f.clone(), out.clone()))
        });
        Some(out)
    }
}

impl Generator {
    // Symmetric sets often have repeated differences. For x -> c/x we
    // must have X^n f(c/X) = f(0) f(X), hence c^n = f(0)^2.
    pub(super) fn reciprocal_image(&self, child: &Generator) -> Option<Poly> {
        let n = self.degree() as u32;
        let f0 = &self.f[0];
        if self.f != child.f || n < 3 || f0.is_zero() || !small(&self.f, INPUT_BITS) {
            return None;
        }
        let square = f0 * f0;
        let c = Q::new(square.numer().nth_root(n), square.denom().nth_root(n));
        if c.pow(n as i32) != square {
            return None;
        }
        for scale in [c.clone(), -c] {
            let mut power = Q::one();
            if !self.f.iter().zip(self.f.iter().rev()).all(|(a, b)| {
                let matched = a * &power == b * f0;
                power *= &scale;
                matched
            }) {
                continue;
            }
            let image: Poly = self.f[1..].iter().map(|v| -(v * &scale) / f0).collect();
            if small(&image, IMAGE_BITS) && self.verifies(&image, child) {
                return Some(image);
            }
        }
        None
    }

    // Disc(f) = f'(x)^2 (y-z)^2 for a monic cubic with roots x,y,z.
    // A rational square discriminant therefore avoids another extension.
    pub(super) fn cyclic_cubic_image(&self, child: &Generator) -> Option<Poly> {
        if self.degree() != 3 || self.f != child.f || !small(&self.f, INPUT_BITS) {
            return None;
        }
        let (d, c, b) = (&self.f[0], &self.f[1], &self.f[2]);
        let p = integer(3) * c - b * b;
        let q = integer(2) * b * b * b - integer(9) * b * c + integer(27) * d;
        let disc = -(integer(4) * p.pow(3) + q.pow(2)) / integer(27);
        let r = crate::radical::rational_sqrt(&disc)?;
        let reciprocal = self.inverse(&derivative(&self.f));
        for sign in [r.clone(), -r] {
            let mut y: Poly = reciprocal.iter().map(|v| v * &sign).collect();
            y[0] -= b;
            y[1] -= Q::one();
            for v in &mut y {
                *v /= integer(2);
            }
            if small(&y, IMAGE_BITS) && self.verifies(&y, child) {
                return Some(y);
            }
        }
        None
    }

    // For a triangle of real conjugates use the longest positive distance
    // regardless of which pair is joined first. Prove membership in the
    // same difference factor and re-isolate before reusing its images.
    fn diameter(&self, images: &[Poly]) -> Option<Generator> {
        let [a, b, c] = images else {
            return None;
        };
        let outer = if self.sign(&difference(c, a)) == Ordering::Less {
            difference(b, c)
        } else if self.sign(&difference(c, b)) == Ordering::Greater {
            difference(c, a)
        } else {
            return None;
        };
        if !self.compose(&self.f, &outer).iter().all(Zero::is_zero) {
            return None;
        }
        let seq = integer::Sturm::new(&self.f, &derivative(&self.f))?;
        let (mut l, mut h) = (self.lo.clone(), self.hi.clone());
        for _ in 0..16 {
            (l, h) = integer::bracket(&self.f, &l, &h, 16, true)?;
            let (lower, upper) = bounds(&outer, &l, &h);
            // Horner bounds can have very large denominators. Round
            // outwards onto a dyadic grid, rechecking the open bracket.
            let d = BigInt::one() << 96usize;
            let lo = Q::new((lower.numer() * &d).div_floor(lower.denom()), d.clone());
            let hi = Q::new((upper.numer() * &d).div_ceil(upper.denom()), d);
            if lo.is_positive() && seq.count(&lo, &hi) == Some(1) {
                return Some(Generator {
                    f: self.f.clone(),
                    extended: self.extended,
                    lo,
                    hi,
                });
            }
        }
        None
    }
    // Recover inputs even if the serialized result is reloaded into a
    // fresh kernel. Test divisibility and simplicity before any inversion.
    pub(super) fn pair_projection(&self, child: &Generator) -> Option<Poly> {
        let n = child.degree();
        if !(3..=6).contains(&n)
            || self.f == child.f
            || self.degree() < n
            || self.degree() > n * (n - 1)
            || self.degree() > MAX_PRODUCT
            || self.f.iter().skip(1).step_by(2).any(|x| !x.is_zero())
            || !self.lo.is_positive()
            || !small(&self.f, COMPOSITE_BITS)
        {
            return None;
        }
        let pairs = Pairs::for_source(child)?;
        pairs
            .images(self, child)?
            .into_iter()
            .find(|p| self.verifies(p, child))
    }

    pub(super) fn conjugate_pair(&self, other: &Generator) -> Option<Join> {
        let pairs = Pairs::for_source(self)?;
        let mut field = pairs.difference(self, other)?;
        let images = pairs.images(&field, self)?;
        if let Some(diameter) = field.diameter(&images) {
            field = diameter;
        }
        (field.lo, field.hi) = integer::bracket(&field.f, &field.lo, &field.hi, 64, true)?;
        let left = images.iter().find(|p| field.verifies(p, self))?.clone();
        let right = images.into_iter().find(|p| field.verifies(p, other))?;
        Some(Join {
            field: Arc::new(field),
            left,
            right,
        })
    }
}
