//! Restrict a separating interpolation to the selected irreducible factor.
use super::*;

impl Join {
    fn checked_component(
        field: Arc<Generator>,
        left: Poly,
        right: Poly,
        a: &Generator,
        b: &Generator,
    ) -> Option<Join> {
        if !small(&left, IMAGE_BITS)
            || !small(&right, IMAGE_BITS)
            || !field.verifies(&left, a)
            || !field.verifies(&right, b)
        {
            return None;
        }
        Some(Join { field, left, right })
    }

    // A ratio chart comes with both images already. Keep the original
    // verified chart whenever the selected reduction is inconclusive.
    pub(super) fn selected_ratio_component(self, a: &Generator, b: &Generator) -> Join {
        // Large automatic projections reconstruct a missing child from
        // the full support after serialization. Do not discard that data.
        if self.field.degree() > 128 {
            return self;
        }
        let Some(field) = self.field.smaller_factor(a, b) else {
            return self;
        };
        let left = field.reduced(self.left.clone());
        let right = field.reduced(self.right.clone());
        Self::checked_component(field, left, right, a, b).unwrap_or(self)
    }
}

impl Generator {
    fn smaller_factor(&self, a: &Generator, b: &Generator) -> Option<Arc<Generator>> {
        let n = self.degree();
        // The joint degree of two fields is a multiple of both input
        // degrees. Skip this optional search when already at that bound.
        if !self.extended || n <= a.degree().lcm(&b.degree()) {
            return None;
        }
        let field = Arc::new(self.clone()).minimal()?;
        if field.degree() >= n
            || !small(&field.f, COMPOSITE_BITS.min((32768 / n) as u64))
            || !div_rem(self.f.clone(), &field.f).1.is_empty()
        {
            return None;
        }
        Some(field)
    }

    pub(super) fn selected_component(
        &self,
        a: &Generator,
        b: &Generator,
        m: &[Q],
        weight: usize,
    ) -> Option<Join> {
        let field = self.smaller_factor(a, b)?;
        let (left, right) = field.component_images(&self.f, m, weight)?;
        Join::checked_component(field, left, right, a, b)
    }

    fn component_images(&self, f: &[Q], m: &[Q], weight: usize) -> Option<(Poly, Poly)> {
        if !small(m, 8192) {
            return None;
        }
        // For the full square-free polynomial F and moments sum X*T^i,
        // P(T)=X*F'(T) at every point, hence also modulo the selected
        // factor H. The denominator is the derivative of F, not H.
        let p = self.reduced(Self::numerator(f, m));
        let slope = self.reduced(derivative(f));
        if !small(&p, 8192) || !small(&slope, 8192) {
            return None;
        }
        let inverse = integer::integral_inverse(&self.f, &slope)?;
        if !small(&inverse, 8192) {
            return None;
        }
        let left = self.mul(&p, &inverse);
        let right: Poly = self
            .variable()
            .iter()
            .zip(&left)
            .map(|(t, x)| (t - x) / integer(weight))
            .collect();
        Some((left, right))
    }

    // One child equation suffices to reconstruct the full off-diagonal
    // projection for two conjugates. Modular divisibility only rejects;
    // verify a surviving image at the requested root before returning it.
    pub(super) fn component_projection(&self, child: &Generator) -> Option<Poly> {
        use integer::modular::{digit, div_rem as modular_remainder};
        let (d, m) = (self.degree(), child.degree());
        let n = m * (m - 1);
        if d <= m
            || d % m != 0
            || d >= n
            || n > 128
            || !small(&child.f, (8192 / n - 6) as u64)
            || !small(&self.f, 256)
            || self.f.iter().chain(&child.f).any(|x| !x.is_integer())
        {
            return None;
        }
        let s = sums(&child.f, n)
            .into_iter()
            .map(|q| q.to_integer())
            .collect::<Vec<_>>();
        let reduce = |f: &[Q]| {
            f.iter()
                .map(|q| digit(q.numer(), 65537))
                .collect::<Vec<_>>()
        };
        for k in 2..=WEIGHTS {
            let trace = |j: usize, shift: usize| {
                let mut t = -&s[j + shift] * BigInt::from(k + 1).pow(j as u32);
                let mut c = BigInt::one();
                for i in 0..=j {
                    t += &c * &s[i] * &s[j - i + shift];
                    c = c * k * (j - i) / (i + 1);
                }
                Q::from_integer(t)
            };
            let f = from_sums(&(0..=n).map(|j| trace(j, 0)).collect::<Poly>());
            if !small(&f, COMPOSITE_BITS)
                || !modular_remainder(reduce(&f), &reduce(&self.f), 65537)
                    .1
                    .is_empty()
                || !div_rem(f.clone(), &self.f).1.is_empty()
            {
                continue;
            }
            let moments = (0..n).map(|j| trace(j, 1)).collect::<Poly>();
            if let Some((left, right)) = self.component_images(&f, &moments, k) {
                for image in [left, right] {
                    if small(&image, IMAGE_BITS) && self.verifies(&image, child) {
                        return Some(image);
                    }
                }
            }
        }
        None
    }
}
