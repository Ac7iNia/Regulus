//! The d pairs x=y collide at T=x/y=1. Subtract their Newton sums and
//! their contributions to the first-coordinate moments before inversion.
//! Negating both roots preserves this chart, including on a cold read.
use super::*;
#[path = "ratio/independent.rs"]
mod independent;

fn powers(f: &[BigInt], n: usize) -> Option<Vec<BigInt>> {
    let d = f.len() - 1;
    let mut p = vec![BigInt::from(d)];
    for k in 1..=n {
        let mut v = BigInt::zero();
        for j in 1..=k.min(d) {
            let c = &f[d - j];
            if !c.is_zero() {
                v -= if j == k { c * k } else { c * &p[k - j] };
            }
        }
        if v.bits() > 8192 {
            return None;
        }
        p.push(v);
    }
    Some(p)
}

// Compute the integer characteristic polynomial of U=c*x/y for c=g(0).
// Rescale coefficients once, then charge the actual primitive row in T.
fn resolvent(source: &[Q], denominator: &[Q], omit: bool) -> Option<(Poly, Poly)> {
    let d = source.len() - 1;
    let e = denominator.len() - 1;
    let n = d * (e - usize::from(omit));
    if n <= MAX_PRODUCT
        || n > EXTENDED_JOIN_LIMIT
        || source[0].is_zero()
        || denominator[0].is_zero()
        || !small(source, INPUT_BITS)
        || !small(denominator, INPUT_BITS)
        || source.iter().chain(denominator).any(|v| !v.is_integer())
    {
        return None;
    }
    let c = denominator[0].numer();
    let mut scales = vec![BigInt::one()];
    for i in 1..=n {
        let next = &scales[i - 1] * c;
        if next.bits() > 8192 {
            return None;
        }
        scales.push(next);
    }
    let f: Vec<_> = source.iter().map(|v| v.numer().clone()).collect();
    let mut reverse: Vec<_> = (1..=e)
        .rev()
        .map(|i| denominator[i].numer() * &scales[i - 1])
        .collect();
    reverse.push(BigInt::one());
    let x = powers(&f, n)?;
    let y = powers(&reverse, n)?;
    let traces: Vec<_> = (0..=n)
        .map(|k| &x[k] * &y[k] - &scales[k] * if omit { d } else { 0 })
        .collect();
    let mut h = vec![BigInt::zero(); n + 1];
    h[n] = BigInt::one();
    for k in 1..=n {
        let v: BigInt = (1..=k).map(|j| &traces[j] * &h[n - k + j]).sum();
        if v.bits() > 8192 || !(&v % k).is_zero() {
            return None;
        }
        h[n - k] = -v / k;
    }
    let f: Poly = h
        .into_iter()
        .zip(scales.iter().rev())
        .map(|(v, q)| Q::new(v, q.clone()))
        .collect();
    if !small(&f, COMPOSITE_BITS)
        || integer::clear(&f)?.0.iter().map(BigInt::bits).sum::<u64>() > 8192
    {
        return None;
    }
    let diagonal = if omit { x[1].clone() } else { BigInt::zero() };
    let moments: Poly = (0..n)
        .map(|k| {
            Q::new(
                &x[k + 1] * &y[k] - &diagonal * &scales[k],
                scales[k].clone(),
            )
        })
        .collect();
    small(&moments, 8192).then_some((f, moments))
}

impl Generator {
    fn ratio_images(&self, moments: &[Q]) -> Option<[Poly; 2]> {
        let left = self.interpolate(moments)?;
        if !small(&left, IMAGE_BITS) {
            return None;
        }
        // y=x/T. Remove the constant with a multiple of the modulus.
        let shift = &left[0] / &self.f[0];
        let right: Poly = (1..=self.degree())
            .map(|i| left.get(i).cloned().unwrap_or_default() - &shift * &self.f[i])
            .collect();
        small(&right, IMAGE_BITS).then_some([left, right])
    }

    pub(super) fn ratio_projection(&self, child: &Self) -> Option<Poly> {
        let d = child.degree();
        if !self.extended
            || self.degree() != d * (d - 1)
            || !self.f[0].is_one()
            || !self.f.iter().eq(self.f.iter().rev())
        {
            return independent::projection(self, child);
        }
        let (f, moments) = resolvent(&child.f, &child.f, true)?;
        if self.f != f {
            return None;
        }
        self.ratio_images(&moments)?
            .into_iter()
            .find(|image| self.verifies(image, child))
    }

    pub(super) fn ratio_pair(a: &Self, b: &Self) -> Option<Join> {
        if !(a.extended || b.extended) {
            return None;
        }
        let reflect = a.f != b.f;
        if reflect
            && (a.degree() != b.degree()
                || !a
                    .f
                    .iter()
                    .rev()
                    .zip(b.f.iter().rev())
                    .enumerate()
                    .all(|(i, (x, y))| if i % 2 == 0 { x == y } else { x == &-y }))
        {
            return independent::join(a, b);
        }
        Self::ratio_chart(a, b, reflect, true)
    }

    fn ratio_chart(a: &Self, b: &Self, reflect: bool, omit: bool) -> Option<Join> {
        let (f, moments) = resolvent(&a.f, if omit { &a.f } else { &b.f }, omit)?;
        let (l, h) = integer::bracket(&a.f, &a.lo, &a.hi, 96, true)?;
        let (u, v) = integer::bracket(&b.f, &b.lo, &b.hi, 96, true)?;
        if u.signum() != v.signum() || u.is_zero() {
            return None;
        }
        let (u, v) = if reflect { (-v, -u) } else { (u, v) };
        let ends = [&l / &u, &l / &v, &h / &u, &h / &v];
        let lo = ends.iter().min()?.clone();
        let hi = ends.iter().max()?.clone();
        if !small(&[lo.clone(), hi.clone()], 2048) {
            return None;
        }
        let sturm = integer::Sturm::new(&f, &derivative(&f))?;
        if sturm.last_size() != 1 {
            return None;
        }
        // Products of the two input denominators can make a Sturm count
        // needlessly expensive. Try a shorter enclosing dyadic certificate
        // first. Clustered roots still use the original tighter bracket.
        let (lo, hi) = if !omit && lo.denom().bits() + hi.denom().bits() > 224 {
            let unit = BigInt::one() << 112usize;
            let l = Q::new((lo.numer() * &unit).div_floor(lo.denom()), unit.clone());
            let h = Q::new((hi.numer() * &unit).div_ceil(hi.denom()), unit);
            if small(&[l.clone(), h.clone()], 2048) && isolates(&sturm, &f, &l, &h) {
                (l, h)
            } else if isolates(&sturm, &f, &lo, &hi) {
                (lo, hi)
            } else {
                return None;
            }
        } else {
            if !isolates(&sturm, &f, &lo, &hi) {
                return None;
            }
            (lo, hi)
        };
        let field = Arc::new(Self {
            f,
            lo,
            hi,
            extended: true,
        });
        let [left, mut right] = if omit {
            field.ratio_images(&moments)?
        } else {
            independent::short_maps(&field, &a.f, &b.f).or_else(|| field.ratio_images(&moments))?
        };
        if reflect {
            for x in &mut right {
                *x = -&*x;
            }
        }
        (field.verifies(&left, a) && field.verifies(&right, b)).then_some(Join {
            field,
            left,
            right,
        })
    }
}
