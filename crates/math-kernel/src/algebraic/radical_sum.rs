//! Selected signed sums of independent square roots. The polynomial and
//! its isolating interval must suffice to reconstruct the maps after reload.
use super::super::basis::{CommonImage, IntersectionCertificate, JointEmbedding};
use super::*;

const MAX_SUM: usize = 4096;
const BITS: usize = 128;
const NORM_BITS: u64 = 131072;
const CUMULANTS: [i64; 7] = [1, -2, 16, -272, 7936, -353792, 22368256];

// A sum of the seven smallest independent prime radicals already has
// 289-bit coefficients. Use the compositum bound only for this largest
// chart and its reopens. Full reconstruction and both maps are mandatory.
fn chart_bits(n: usize) -> u64 {
    if n == 128 {
        COMPOSITE_BITS
    } else {
        INPUT_BITS
    }
}

#[derive(Clone, Copy)]
struct Term {
    class: usize,
    scale: i64,
}

// For S = sum e_i sqrt(r_i), average over all independent signs e_i.
// The 2j-th cumulant is the sign cumulant times sum r_i^j. Recover the
// r_i by Newton identities; these moments alone do not certify the model.
fn radicands(g: &Generator) -> Option<Vec<Term>> {
    let n = g.degree();
    if !g.f[n].is_one()
        || !g.f[n - 2].is_negative()
        || g.f[n - 2] < -integer(n * MAX_SUM / 2)
        || !small(&g.f, chart_bits(n))
        || g.f.iter().any(|a| !a.is_integer())
        || g.f.iter().skip(1).step_by(2).any(|a| !a.is_zero())
    {
        return None;
    }
    let k = n.trailing_zeros() as usize;
    let traces = sums(&g.f, 2 * k);
    let moments: Poly = traces.iter().step_by(2).map(|q| q / integer(n)).collect();
    let total = moments[1].to_usize()?;
    let mut cumulants = vec![Q::zero()];
    let mut powers = vec![integer(k)];
    for j in 1..=k {
        let mut v = moments[j].clone();
        for i in 1..j {
            v -= choose(2 * j - 1, 2 * i - 1) * &cumulants[i] * &moments[j - i];
        }
        let power = &v / Q::from_integer(CUMULANTS[j - 1].into());
        if !power.is_positive() || !power.is_integer() || power > integer(total).pow(j as i32) {
            return None;
        }
        powers.push(power);
        cumulants.push(v);
    }
    let f = from_sums(&powers)
        .iter()
        .map(|q| {
            if q.is_integer() {
                q.numer().to_i128()
            } else {
                None
            }
        })
        .collect::<Option<Vec<_>>>()?;
    let mut terms = vec![];
    for r in 2..=total {
        if f[0] % r as i128 != 0 {
            continue;
        }
        let value = f
            .iter()
            .rev()
            .try_fold(0i128, |a, &b| a.checked_mul(r as i128)?.checked_add(b))?;
        if value != 0 {
            continue;
        }
        let (mut class, mut scale) = (r, 1);
        let mut p = 2;
        while p * p <= class {
            while class % (p * p) == 0 {
                class /= p * p;
                scale *= p as i64;
            }
            p += 1;
        }
        terms.push(Term { class, scale });
    }
    terms.sort_by_key(|t| t.class);
    (terms.len() == k && independent(&terms)).then_some(terms)
}

// Even a single product of square classes can exceed 64 bits.
fn independent(terms: &[Term]) -> bool {
    (1..1usize << terms.len()).all(|mask| {
        let mut product = 1u128;
        for (i, t) in terms.iter().enumerate() {
            if mask & (1 << i) != 0 {
                product *= t.class as u128;
            }
        }
        product.isqrt().pow(2) != product
    })
}

// Enumerate products P of a basis in mask order. A class q belongs to
// its span exactly when P*q is square for some mask. Independence makes
// that mask unique. P*q is bounded by 4096^(rank+1), so use u128.
fn coordinate(products: &[u128], q: usize) -> Option<(usize, i64)> {
    products.iter().enumerate().find_map(|(mask, p)| {
        let v = p * q as u128;
        let root = v.isqrt();
        (root * root == v).then_some((mask, root as i64))
    })
}

fn extend(products: &mut Vec<u128>, q: usize) {
    for i in 0..products.len() {
        products.push(products[i] * q as u128);
    }
}

fn span(terms: &[Term]) -> Option<Vec<Term>> {
    bounded_span(terms, 5)
}

fn bounded_span(terms: &[Term], rank: usize) -> Option<Vec<Term>> {
    let mut basis = Vec::new();
    let mut products = vec![1];
    for t in terms {
        if coordinate(&products, t.class).is_some() {
            continue;
        }
        if basis.len() == rank {
            return None;
        }
        extend(&mut products, t.class);
        basis.push(*t);
    }
    Some(basis)
}

fn lower(t: Term) -> BigInt {
    let r = t.class as i64 * t.scale * t.scale;
    (BigInt::from(r) << (2 * BITS)).sqrt()
}

fn select_signs(g: &Generator, terms: &mut [Term]) -> Option<()> {
    let unit = BigInt::one() << BITS;
    let lower: Vec<_> = terms.iter().copied().map(lower).collect();
    let mut selected = None;
    for mask in 0..1usize << terms.len() {
        let mut lo = BigInt::zero();
        for (i, bound) in lower.iter().enumerate() {
            if mask & (1 << i) == 0 {
                lo += bound;
            } else {
                lo -= bound + 1;
            }
        }
        let hi = &lo + terms.len();
        if Q::new(lo, unit.clone()) < g.hi && Q::new(hi, unit.clone()) > g.lo {
            if selected.replace(mask).is_some() {
                return None;
            }
        }
    }
    let mask = selected?;
    for (i, t) in terms.iter_mut().enumerate() {
        if mask & (1 << i) != 0 {
            t.scale = -t.scale;
        }
    }
    Some(())
}

struct RadicalSum {
    terms: Vec<Term>,
    f: Poly,
    powers: Vec<Vec<BigInt>>,
}

// Basis products satisfy e_i e_j = P[i & j] e_(i xor j). Splitting
// a+b sqrt(d) in the last axis gives a norm in half the dimension.
fn multiply(a: &[BigInt], b: &[BigInt], products: &[u128]) -> Vec<BigInt> {
    let mut out = vec![BigInt::zero(); a.len()];
    for (i, x) in a.iter().enumerate().filter(|(_, x)| !x.is_zero()) {
        for (j, y) in b.iter().enumerate().filter(|(_, y)| !y.is_zero()) {
            out[i ^ j] += x * y * products[i & j];
        }
    }
    out
}

fn inverse(mut v: Vec<BigInt>, products: &[u128]) -> Option<(Vec<BigInt>, BigInt)> {
    let content = v.iter().fold(BigInt::zero(), |g, x| g.gcd(x));
    if content.is_zero() || content.bits() > NORM_BITS {
        return None;
    }
    if v.len() == 1 {
        return Some((vec![BigInt::one()], v.pop()?));
    }
    if !content.is_one() {
        for x in &mut v {
            *x /= &content;
        }
    }
    let half = v.len() / 2;
    let (a, b) = v.split_at(half);
    let mut norm = multiply(a, a, products);
    for (x, y) in norm.iter_mut().zip(multiply(b, b, products)) {
        *x -= y * products[half];
        if x.bits() > NORM_BITS {
            return None;
        }
    }
    let (u, d) = inverse(norm, products)?;
    let mut value = multiply(a, &u, products);
    value.extend(multiply(b, &u, products).into_iter().map(|x| -x));
    let mut denominator = d * content;
    if denominator.bits() > NORM_BITS || value.iter().any(|x| x.bits() > NORM_BITS) {
        return None;
    }
    let common = value.iter().fold(denominator.abs(), |g, x| g.gcd(x));
    if !common.is_one() {
        denominator /= &common;
        for x in &mut value {
            *x /= &common;
        }
    }
    Some((value, denominator))
}

struct Dual {
    products: Vec<u128>,
    inverse: Vec<BigInt>,
    denominator: BigInt,
}

impl RadicalSum {
    // Multiply powers of T in the basis indexed by subsets of square
    // classes. Keep each power for the mixed traces, at most 128^2 entries.
    fn new(terms: Vec<Term>) -> Option<Self> {
        let bits = chart_bits(1usize << terms.len());
        Self::independent_sum(terms, bits)
    }

    fn independent_sum(terms: Vec<Term>, bits: u64) -> Option<Self> {
        let steps = terms
            .iter()
            .enumerate()
            .map(|(i, t)| (1usize << i, t.scale))
            .collect::<Vec<_>>();
        Self::presentation(terms, &steps, bits)
    }

    // An intersection certificate may also need x+k y, whose support
    // need not be independent. The steps are integral basis coordinates.
    fn presentation(terms: Vec<Term>, steps: &[(usize, i64)], bits: u64) -> Option<Self> {
        let mut products = vec![1];
        for t in &terms {
            extend(&mut products, t.class);
        }
        let n = products.len();
        let mut p = vec![BigInt::zero(); n];
        p[0] = BigInt::one();
        let mut traces = vec![BigInt::from(n)];
        let mut powers = Vec::with_capacity(n);
        for _ in 0..n {
            let mut next = vec![BigInt::zero(); n];
            for &(mask, w) in steps {
                for (j, c) in p.iter().enumerate() {
                    if !c.is_zero() {
                        next[j ^ mask] += c * (w as i128 * products[j & mask] as i128);
                    }
                }
            }
            powers.push(p);
            traces.push(&next[0] * n);
            p = next;
        }
        // The trace and every coefficient are integral. Enforce exact
        // Newton division and reject at the first oversized coefficient.
        let mut f = vec![Q::zero(); n + 1];
        f[n] = Q::one();
        for k in 1..=n {
            let value: BigInt = traces[1..=k]
                .iter()
                .zip(&f[n - k + 1..])
                .map(|(t, c)| t * c.numer())
                .sum();
            let (coefficient, rem) = value.div_rem(&BigInt::from(k));
            if !rem.is_zero() || coefficient.bits() > bits {
                return None;
            }
            f[n - k] = Q::from_integer(-coefficient);
        }
        Some(Self { terms, f, powers })
    }

    fn checked(g: &Generator, mut terms: Vec<Term>) -> Option<Self> {
        select_signs(g, &mut terms)?;
        let sum = Self::new(terms)?;
        (sum.f == g.f).then_some(sum)
    }

    #[cfg(test)]
    fn recognize(g: &Generator) -> Option<Self> {
        Self::checked(g, radicands(g)?)
    }

    fn positive_root(&self) -> Option<Arc<Generator>> {
        let unit = BigInt::one() << BITS;
        let sum: BigInt = self.terms.iter().copied().map(lower).sum();
        let lo = Q::new(&sum - 1, unit.clone());
        let hi = Q::new(sum + self.terms.len() + 1, unit);
        Generator::checked(&format!("{EXTENDED_PREFIX}{};{lo};{hi}", encoded(&self.f))).ok()
    }

    fn dual(&self) -> Option<Dual> {
        let mut products = vec![1];
        for t in &self.terms {
            extend(&mut products, t.class);
        }
        let mut derivative = vec![BigInt::zero(); products.len()];
        for (j, row) in self.powers.iter().enumerate() {
            let c = self.f[j + 1].numer() * (j + 1);
            if !c.is_zero() {
                for (a, x) in derivative.iter_mut().zip(row) {
                    *a += &c * x;
                }
            }
        }
        let (inverse, denominator) = inverse(derivative, &products)?;
        Some(Dual {
            products,
            inverse,
            denominator,
        })
    }

    // Interpolate p(T)=X using Tr(X T^j / f'(T)). Work with one
    // denominator throughout, then independently replay p(T) in the
    // full square-class basis. This checks every coefficient, not just
    // the projections used to interpolate the proposed map.
    fn large_image(&self, source: &Self, dual: &Dual) -> Option<Poly> {
        let columns = source
            .terms
            .iter()
            .map(|t| {
                let (mask, root) = coordinate(&dual.products, t.class)?;
                Some((mask, i128::from(root) * i128::from(t.scale)))
            })
            .collect::<Option<Vec<_>>>()?;
        self.interpolate(&columns, dual, IMAGE_BITS)
    }

    fn interpolate(&self, columns: &[(usize, i128)], dual: &Dual, bits: u64) -> Option<Poly> {
        let Dual {
            products,
            inverse,
            denominator,
        } = dual;
        let n = products.len();
        let mut weights = vec![BigInt::zero(); n];
        let mut target = vec![BigInt::zero(); n];
        for &(mask, c) in columns {
            target[mask] += denominator * c;
            // Tr(e_i e_j sqrt(q)) is nonzero only if j=i xor mask.
            // Its rational factor before sqrt(P[mask]*q) is P[i & j].
            for (i, w) in weights.iter_mut().enumerate() {
                *w += &inverse[i ^ mask] * products[i & !mask] * c;
            }
        }
        let moments: Vec<BigInt> = self
            .powers
            .iter()
            .map(|row| row.iter().zip(&weights).map(|(x, w)| x * w).sum::<BigInt>() * n)
            .collect();
        let mut expanded = vec![BigInt::zero(); n];
        let mut image = Vec::with_capacity(n);
        for (i, row) in self.powers.iter().enumerate() {
            let c: BigInt = self.f[i + 1..]
                .iter()
                .zip(&moments)
                .map(|(a, b)| a.numer() * b)
                .sum();
            if !c.is_zero() {
                for (v, x) in expanded.iter_mut().zip(row) {
                    *v += x * &c;
                }
            }
            image.push(Q::new(c, denominator.clone()));
        }
        // e_i^2=P[i]. Multiplying both sides by P[i] avoids a
        // denominator for composite masks, e.g. sqrt(6*10)=2sqrt(15).
        if !small(&image, bits)
            || expanded
                .iter()
                .enumerate()
                .any(|(i, x)| x * products[i] != target[i])
        {
            return None;
        }
        Some(image)
    }

    fn image(
        &self,
        g: &Generator,
        child: &Generator,
        source: &Self,
        dual: Option<&Dual>,
    ) -> Option<Poly> {
        if g.same_root(child) {
            let identity = g.variable();
            return g.verifies(&identity, child).then_some(identity);
        }
        if let Some(dual) = dual {
            // checked() proved the complete child polynomial and the
            // unique signed root. Its basis vector is therefore an
            // independent certificate of both equation and embedding.
            return self.large_image(source, dual);
        }
        let mut products = vec![1];
        for t in &self.terms {
            extend(&mut products, t.class);
        }
        // In Tr(sqrt(q)*T^j) only the coefficient of sqrt(P) for the
        // matching mask contributes. Its multiplier is n*sqrt(P*q),
        // including the square factor even when the axes are not coprime.
        let columns = source
            .terms
            .iter()
            .map(|t| {
                let (mask, root) = coordinate(&products, t.class)?;
                Some((mask, root * t.scale * g.degree() as i64))
            })
            .collect::<Option<Vec<_>>>()?;
        let moments: Poly = self
            .powers
            .iter()
            .map(|row| Q::from_integer(columns.iter().map(|&(i, c)| &row[i] * c).sum()))
            .collect();
        let map = g.interpolate(&moments)?;
        (small(&map, IMAGE_BITS) && g.verifies(&map, child)).then_some(map)
    }
}

// In mask order, e_i = scale * sqrt(class). The order of axes in
// this table matters when clearing the denominators of x+k y.
type Classes = Vec<(u128, u128)>;
fn classes(axes: &[Term]) -> Classes {
    let mut table = vec![(1u128, 1u128)];
    for t in axes {
        let d = t.class as u128;
        for i in 0..table.len() {
            let (q, s) = table[i];
            let h = q.gcd(&d);
            table.push((q / h * (d / h), s * h));
        }
    }
    table
}

// Resolve the actual reduced coordinate, even after a cold reopen in
// an ambient field larger than either of the two generated subfields.
fn coordinate_terms(sum: &RadicalSum, p: &[Q]) -> Option<Vec<Term>> {
    if p.len() > sum.powers.len() {
        return None;
    }
    check_height(p).ok()?;
    let (row, d) = integer::clear(p)?;
    let mut terms = Vec::new();
    let mut total = 0u128;
    for (mask, (q, s)) in classes(&sum.terms).into_iter().enumerate() {
        let a: BigInt = row.iter().zip(&sum.powers).map(|(x, v)| x * &v[mask]).sum();
        if a.is_zero() {
            continue;
        }
        let (w, rem) = (a * s).div_rem(&d);
        if !rem.is_zero() || q == 1 || q > MAX_SUM as u128 || w.bits() > 7 {
            return None;
        }
        let scale = w.to_i64()?;
        total += q * (scale * scale) as u128;
        if total > MAX_SUM as u128 || terms.len() == CUMULANTS.len() {
            return None;
        }
        terms.push(Term {
            class: q as usize,
            scale,
        });
    }
    (!terms.is_empty() && independent(&terms)).then_some(terms)
}

// The square-free radicals of distinct classes are linearly independent.
// Hence a sum with no cancellations generates the field of its support:
// an automorphism fixing that sum must separately fix every summand.
fn joint(x: &[Term], y: &[Term]) -> Option<JointEmbedding> {
    struct Column {
        mask: usize,
        weight: i64,
        divisor: i64,
        trace: i128,
    }
    let mut all = x.to_vec();
    all.extend(y);
    let axes = bounded_span(&all, CUMULANTS.len())?;
    let table = classes(&axes);
    let coords = |terms: &[Term]| {
        terms
            .iter()
            .map(|t| {
                let i = table.iter().position(|&(q, _)| q == t.class as u128)?;
                let (q, s) = table[i];
                Some(Column {
                    mask: i,
                    weight: t.scale,
                    divisor: s as i64,
                    trace: (q * s) as i128 * t.scale as i128,
                })
            })
            .collect::<Option<Vec<_>>>()
    };
    let left = coords(x)?;
    let right = coords(y)?;
    let mut step = 1i64;
    for t in &right {
        step = step.lcm(&(t.divisor / t.divisor.gcd(&t.weight)));
        if step > 128 {
            return None;
        }
    }
    // Each shared literal excludes at most one weight. A multiple of
    // step ensures integral coordinates even on a composite mask.
    for j in 1..=x.len() + 1 {
        let k = step
            * if j % 2 == 1 {
                j.div_ceil(2) as i64
            } else {
                -(j as i64 / 2)
            };
        if k.abs() > 128 {
            return None;
        }
        // All X terms were inserted first, hence each has divisor one.
        let mut steps = left.iter().map(|t| (t.mask, t.weight)).collect::<Vec<_>>();
        for column in &right {
            let value = k * column.weight / column.divisor;
            if let Some(t) = steps.iter_mut().find(|t| t.0 == column.mask) {
                t.1 += value;
            } else {
                steps.push((column.mask, value));
            }
        }
        if steps.iter().any(|&(_, w)| w == 0) {
            continue;
        }
        let sum = RadicalSum::presentation(axes, &steps, 8192)?;
        let dual = sum.dual()?;
        let project = |terms: &[Column]| {
            let cols = terms.iter().map(|t| (t.mask, t.trace)).collect::<Vec<_>>();
            let mut p = sum.interpolate(&cols, &dual, 8192)?;
            trim(&mut p);
            Some(p)
        };
        return Some(JointEmbedding {
            weight: k as i32,
            left: project(&left)?,
            right: project(&right)?,
            minimal: sum.f,
        });
    }
    None
}

// A proportional pair needs no dense pivot construction. The basis is
// 1,y,...,y^(n-1), and x is already primitive for the intersection.
fn proportional(x: &RadicalSum, y: &RadicalSum) -> Option<IntersectionCertificate> {
    if x.terms.len() != y.terms.len() {
        return None;
    }
    let ratio = Q::new(y.terms[0].scale.into(), x.terms[0].scale.into());
    if x.terms
        .iter()
        .zip(&y.terms)
        .any(|(a, b)| a.class != b.class || Q::new(b.scale.into(), a.scale.into()) != ratio)
    {
        return None;
    }
    let weight = if ratio.is_positive() { 1 } else { -1 };
    let scale = Q::one() + ratio.abs();
    let n = x.f.len() - 1;
    let basis = (0..n)
        .map(|j| {
            let mut right = vec![Q::zero(); j + 1];
            right[j] = Q::one();
            let mut left = right.clone();
            left[j] = ratio.pow(j as i32);
            CommonImage { left, right }
        })
        .collect();
    let minimal =
        x.f.iter()
            .enumerate()
            .map(|(i, a)| a * scale.pow((n - i) as i32))
            .collect();
    let linear = |c| vec![Q::zero(), c];
    Some(IntersectionCertificate {
        left_minimal: x.f.clone(),
        right_minimal: y.f.clone(),
        basis,
        primitive: CommonImage {
            left: linear(Q::one()),
            right: linear(ratio.recip()),
        },
        minimal: x.f.clone(),
        joint: JointEmbedding {
            weight,
            minimal,
            left: linear(scale.recip()),
            right: linear(ratio / scale),
        },
    })
}

// Positive sum of the ascending greedy basis of the common classes.
// These classes may be much larger than any single input radicand.
fn primitive(common: &[u128]) -> Option<(Vec<u128>, Poly)> {
    let mut span = vec![1u128];
    let mut axes = Vec::new();
    for &q in common {
        if span.contains(&q) {
            continue;
        }
        axes.push(q);
        for i in 0..span.len() {
            let h = span[i].gcd(&q);
            span.push((span[i] / h).checked_mul(q / h)?);
        }
    }
    if span.len() != common.len() {
        return None;
    }
    if axes.is_empty() {
        return Some((vec![1], vec![-Q::one(), Q::one()]));
    }
    let n = span.len();
    let mut v = vec![BigInt::zero(); n];
    v[0] = BigInt::one();
    let mut traces = vec![integer(n)];
    for _ in 0..n {
        let mut next = vec![BigInt::zero(); n];
        for (i, &q) in axes.iter().enumerate() {
            let bit = 1 << i;
            for (j, c) in v.iter().enumerate() {
                next[j ^ bit] += c * if j & bit == 0 { 1 } else { q };
            }
        }
        traces.push(Q::from_integer(&next[0] * n));
        v = next;
    }
    Some((axes, from_sums(&traces)))
}

pub(in super::super) fn certificate(
    g: &Generator,
    left: &[Q],
    right: &[Q],
) -> Option<IntersectionCertificate> {
    if !matches!(g.degree(), 64 | 128) {
        return None;
    }
    let mut terms = radicands(g)?;
    // Match the ordered roots of the inverse Newton polynomial on
    // both runtimes. Mask traversal uses this order to choose k.
    terms.sort_by_key(|t| t.class * (t.scale * t.scale) as usize);
    let ambient = RadicalSum::checked(g, terms)?;
    let input = |p: &[Q]| RadicalSum::independent_sum(coordinate_terms(&ambient, p)?, 8192);
    let x = input(left)?;
    let y = input(right)?;
    if let Some(proof) = proportional(&x, &y) {
        return Some(proof);
    }
    // The intersection is the subspace on masks present in both fields.
    let a = classes(&x.terms);
    let b = classes(&y.terms);
    let mut common = a
        .iter()
        .map(|&(q, _)| q)
        .filter(|q| b.iter().any(|t| t.0 == *q))
        .collect::<Vec<_>>();
    if common.len() > 16 {
        return None;
    }
    common.sort_unstable();
    let (axes, minimal) = primitive(&common)?;
    let project = |sum: &RadicalSum, table: &Classes| {
        let dual = sum.dual()?;
        let map = |qs: &[u128]| {
            let cols = qs
                .iter()
                .map(|&q| {
                    let i = table.iter().position(|t| t.0 == q)?;
                    Some((i, (q * table[i].1) as i128))
                })
                .collect::<Option<Vec<_>>>()?;
            let mut p = sum.interpolate(&cols, &dual, 8192)?;
            trim(&mut p);
            Some(p)
        };
        common
            .iter()
            .map(|q| map(std::slice::from_ref(q)))
            .chain([map(&axes)])
            .collect::<Option<Vec<_>>>()
    };
    let mut rows = project(&x, &a)?
        .into_iter()
        .zip(project(&y, &b)?)
        .map(|(left, right)| CommonImage { left, right })
        .collect::<Vec<_>>();
    let primitive = rows.pop()?;
    let joint = joint(&x.terms, &y.terms)?;
    Some(IntersectionCertificate {
        left_minimal: x.f,
        right_minimal: y.f,
        basis: rows,
        primitive,
        minimal,
        joint,
    })
}

pub(super) fn pair(a: &Arc<Generator>, b: &Arc<Generator>) -> Option<Join> {
    join(a, b, false)
}

pub(super) fn dependent_pair(a: &Arc<Generator>, b: &Arc<Generator>) -> Option<Join> {
    join(a, b, true)
}

fn join(a: &Arc<Generator>, b: &Arc<Generator>, use_span: bool) -> Option<Join> {
    if !(a.extended || b.extended)
        || a.degree().max(b.degree()) < 8
        || [a, b]
            .iter()
            .any(|g| !matches!(g.degree(), 2 | 4 | 8 | 16 | 32 | 64 | 128))
    {
        return None;
    }
    // Check the proposed classes before rebuilding any power tables.
    // The literal and dependent routes are mutually exclusive.
    let x = radicands(a)?;
    let y = radicands(b)?;
    let mut union: Vec<_> = x
        .iter()
        .chain(&y)
        .map(|t| Term {
            class: t.class,
            scale: 1,
        })
        .collect();
    union.sort_by_key(|t| t.class);
    union.dedup_by_key(|t| t.class);
    let basis = if use_span {
        let basis = if union.len() <= 5 {
            span(&union)?
        } else {
            bounded_span(&union, CUMULANTS.len())?
        };
        if basis.len() == union.len() {
            return None;
        }
        basis
    } else {
        if union.len() > CUMULANTS.len() || !independent(&union) {
            return None;
        }
        union
    };
    // rank(A+B) < rank(A)+rank(B) certifies a nontrivial intersection.
    if basis.len() == x.len() + y.len() || basis.iter().map(|t| t.class).sum::<usize>() > MAX_SUM {
        return None;
    }
    let x = RadicalSum::checked(a, x)?;
    let y = RadicalSum::checked(b, y)?;
    // The dispatcher sorts by (degree, f, lo, hi), so b is the preferred
    // chart whenever it spans the join. In mixed pairs it may be ordinary.
    // Recheck a full extended certificate before reusing it in that role.
    let parent = if basis.len() != y.terms.len() {
        None
    } else if b.extended {
        Some(b.clone())
    } else {
        b.checked_as_extended()
    };
    let combined;
    let (field, sum) = if let Some(parent) = parent {
        (parent, &y)
    } else if a.extended && basis.len() == x.terms.len() {
        (a.clone(), &x)
    } else {
        // As in Generator::separated, one explicitly extended operand
        // authorizes an extended separator. Never relabel an ordinary
        // generator without validating a complete extended certificate.
        combined = RadicalSum::new(basis)?;
        (combined.positive_root()?, &combined)
    };
    let dual = if field.degree() > 32 {
        Some(sum.dual()?)
    } else {
        None
    };
    let left = sum.image(&field, a, &x, dual.as_ref())?;
    let right = sum.image(&field, b, &y, dual.as_ref())?;
    Some(Join { field, left, right })
}

#[test]
fn intersection_uses_actual_coordinates_and_rechecks_the_ambient_form() {
    let terms = [2, 3, 5, 7, 11, 13].map(|class| Term { class, scale: 1 });
    let sum = RadicalSum::new(terms.to_vec()).unwrap();
    let parent = sum.positive_root().unwrap();
    let dual = sum.dual().unwrap();
    let project = |v: &[Term]| {
        sum.large_image(&RadicalSum::new(v.to_vec()).unwrap(), &dual)
            .unwrap()
    };
    let mut left = project(&terms[2..4]);
    let right = project(&terms[4..]);
    let proof = certificate(&parent, &left, &right).unwrap();
    assert_eq!(proof.basis.len(), 1);
    assert_eq!(proof.minimal, vec![-Q::one(), Q::one()]);
    assert_eq!(proof.primitive.left, vec![Q::one()]);
    assert_eq!(proof.primitive.right, vec![Q::one()]);
    assert_eq!(proof.joint.minimal.len(), 17);
    let mut altered = parent.f.clone();
    altered[0] += Q::one();
    let wrong = Generator::checked(&format!("extended;{};14;15", encoded(&altered))).unwrap();
    assert!(radicands(&wrong).is_some());
    assert!(certificate(&wrong, &left, &right).is_none());
    left[0] += Q::new(1.into(), 65537.into());
    assert!(certificate(&parent, &left, &right).is_none());
}

#[test]
fn full_radical_replay_rejects_an_altered_dual_and_excess_rank() {
    let terms = [2, 3, 5, 7, 11, 13, 17, 19].map(|class| Term { class, scale: 1 });
    assert!(bounded_span(&terms, CUMULANTS.len()).is_none());
    let sum = RadicalSum::new(terms[..7].to_vec()).unwrap();
    let parent = sum.positive_root().unwrap();
    assert!(!small(&parent.f, INPUT_BITS));
    let child = Generator::checked("extended;-30,0,1;-6;-5").unwrap();
    let source = RadicalSum::recognize(&child).unwrap();
    let mut dual = sum.dual().unwrap();
    let p = sum.large_image(&source, &dual).unwrap();
    assert!(parent.verifies(&p, &child));
    let opposite = Generator::checked("extended;-30,0,1;5;6").unwrap();
    assert!(!parent.verifies(&p, &opposite));
    dual.inverse[1] += 1;
    assert!(sum.large_image(&source, &dual).is_none());
    let mut wrong = parent.f.clone();
    wrong[0] += Q::one();
    let near = Generator::checked(&format!("extended;{};19;20", encoded(&wrong))).unwrap();
    assert!(radicands(&near).is_some());
    assert!(RadicalSum::recognize(&near).is_none());
}

#[test]
fn dependent_mixed_traces_require_a_complete_signed_certificate() {
    let root = |s| Generator::checked(s).unwrap();
    let x = root("extended;576,0,-960,0,352,0,-40,0,1;5;6");
    let y = root("extended;25281,0,-12252,0,1798,0,-92,0,1;8;9");
    let wrong = root("extended;25282,0,-12252,0,1798,0,-92,0,1;8;9");
    // Changing the constant preserves the candidate classes and signs.
    assert!(radicands(&wrong).is_some());
    assert!(dependent_pair(&x, &wrong).is_none());
    let joined = dependent_pair(&x, &y).unwrap();
    assert_eq!(joined.field.degree(), 16);
    assert!(joined.field.verifies(&joined.left, &x));
    assert!(joined.field.verifies(&joined.right, &y));
    assert!(!joined.field.verifies(&joined.right, &wrong));
    let disjoint = root("extended;-7,0,1;2;3");
    assert!(dependent_pair(&x, &disjoint).is_none());
    let many = [2, 3, 5, 7, 11, 13].map(|class| Term { class, scale: 1 });
    assert!(span(&many).is_none());
}

#[test]
fn reject_partial_moment_matches_and_unsupported_class_sets() {
    let root = |s| Generator::checked(s).unwrap();
    let x = root("extended;576,0,-960,0,352,0,-40,0,1;5;6");
    // The first three even traces do not see this constant perturbation.
    let near = root("extended;577,0,-960,0,352,0,-40,0,1;5;6");
    assert!(radicands(&near).is_some());
    assert!(RadicalSum::recognize(&near).is_none());
    let independent = root("extended;-7,0,1;2;3");
    let dependent = root("extended;169,0,-34,0,1;5;6"); // sqrt(2)+sqrt(15)
    assert!(RadicalSum::recognize(&dependent).is_some());
    assert!(pair(&x, &independent).is_none());
    assert!(pair(&x, &dependent).is_none());
    let large = root("extended;-4097,0,1;64;65");
    assert!(radicands(&large).is_none());
    let y = root("400,0,-1728,0,536,0,-48,0,1;5;6");
    let ordinary = root("576,0,-960,0,352,0,-40,0,1;5;6");
    assert!(pair(&ordinary, &y).is_none());
    assert!(pair(&root("-2,0,1;1;2"), &y).is_none());
    for (a, degree) in [(x, 16), (root("extended;-2,0,1;1;2"), 8)] {
        let joined = pair(&a, &y).unwrap();
        assert!(joined.field.extended);
        assert_eq!(joined.field.degree(), degree);
        assert!(joined.field.verifies(&joined.left, &a));
        assert!(joined.field.verifies(&joined.right, &y));
    }
}
