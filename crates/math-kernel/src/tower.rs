//! Exact real values in a quadratic tower over Q or one isolated real root.
//! Over Q we certify nonsquares. Over a selected algebraic embedding a root
//! may already be present: sign, equality and inversion always concern that
//! embedding, even when the coefficient algebra has zero divisors.
mod enclosure;
mod multiquadratic;
mod radical_products;
use crate::algebraic::{Generator, EXTENDED_LIMIT, EXTENDED_PREFIX};
pub(crate) use enclosure::INTERVAL_BITS;
use num_bigint::BigInt;
use num_rational::BigRational as Q;
use num_traits::{One, ToPrimitive, Zero};
use std::{
    cmp::Ordering,
    fmt,
    sync::{Arc, OnceLock},
};

// Two square roots over a degree-twelve chart (focal distances, then
// the vertex parameter). A general tower over Q fits at most 5 layers.
// Over independent rational radicals, allow one further selected root.
pub(crate) const MAX_DEGREE: usize = 48;
pub(crate) const RATIONAL_LIMIT: usize = 32;
pub(crate) const MULTIQUADRATIC_ROOT_LIMIT: usize = 2 * RATIONAL_LIMIT;
fn degree_error(limit: usize) -> String {
    format!("unsupported-field: common quadratic tower field degree exceeds {limit}")
}
#[derive(Clone, Debug, PartialEq, Eq)]
struct Field {
    roots: Vec<Vec<Q>>,
    generator: Option<Arc<Generator>>,
}
impl Field {
    fn width(&self) -> usize {
        self.generator.as_ref().map_or(1, |g| g.degree())
    }
    fn size(&self) -> usize {
        self.width() << self.roots.len()
    }
    fn extension_limit(&self, radicand: &[Q]) -> usize {
        if let Some(g) = &self.generator {
            return if g.extended() {
                EXTENDED_LIMIT
            } else {
                MAX_DEGREE
            };
        }
        if self.size() == MULTIQUADRATIC_ROOT_LIMIT {
            return MULTIQUADRATIC_ROOT_LIMIT;
        }
        if self.size() < RATIONAL_LIMIT {
            return RATIONAL_LIMIT;
        }
        // The nested root can occur before some of the rational roots
        // when aligning operands or reopening a saved expression. Those
        // independent rational layers commute with the selected extension.
        let nested = self
            .roots
            .iter()
            .map(Vec::as_slice)
            .chain(std::iter::once(radicand))
            .filter(|d| !zero(&d[1..]))
            .count();
        if nested == 1 {
            return MULTIQUADRATIC_ROOT_LIMIT;
        }
        RATIONAL_LIMIT
    }
}
#[derive(Clone, Debug)]
struct Value {
    field: Arc<Field>,
    coefficients: Vec<Q>,
}
#[derive(Clone, Debug)]
pub struct Real(Result<Value, String>);

fn rational_field() -> Arc<Field> {
    static Q_FIELD: OnceLock<Arc<Field>> = OnceLock::new();
    Q_FIELD
        .get_or_init(|| {
            Arc::new(Field {
                roots: vec![],
                generator: None,
            })
        })
        .clone()
}
fn zero(v: &[Q]) -> bool {
    v.iter().all(Zero::is_zero)
}
fn plus(a: &[Q], b: &[Q]) -> Vec<Q> {
    a.iter()
        .zip(b)
        .map(|(a, b)| {
            if a.is_zero() {
                b.clone()
            } else if b.is_zero() {
                a.clone()
            } else {
                a + b
            }
        })
        .collect()
}
fn minus(a: &[Q], b: &[Q]) -> Vec<Q> {
    a.iter()
        .zip(b)
        .map(|(a, b)| {
            if a.is_zero() {
                -b
            } else if b.is_zero() {
                a.clone()
            } else {
                a - b
            }
        })
        .collect()
}
// A single reduction is cheaper than two cross-cancellations followed by
// a third GCD for the short coordinates typical of a mouse gesture.
fn rational_product(a: &Q, b: &Q) -> Q {
    if a.denom().bits() + b.denom().bits() <= 1024 {
        Q::new(a.numer() * b.numer(), a.denom() * b.denom())
    } else {
        a * b
    }
}
fn scale(a: &[Q], b: &Q) -> Vec<Q> {
    if b.is_one() {
        return a.to_vec();
    }
    if b == &-Q::one() {
        return a.iter().map(|x| -x).collect();
    }
    a.iter()
        .map(|a| {
            if a.is_zero() {
                Q::zero()
            } else {
                rational_product(a, b)
            }
        })
        .collect()
}
fn mul(field: &Field, level: usize, a: &[Q], b: &[Q]) -> Vec<Q> {
    if zero(a) || zero(b) {
        return vec![Q::zero(); a.len()];
    }
    if a.len() == 1 {
        return vec![rational_product(&a[0], &b[0])];
    }
    if zero(&a[1..]) {
        return scale(b, &a[0]);
    }
    if zero(&b[1..]) {
        return scale(a, &b[0]);
    }
    if level == 0 {
        return field.generator.as_ref().unwrap().mul(a, b);
    }
    if let Some(product) = multiquadratic::multiply(field, level, a, b) {
        return product;
    }
    let h = a.len() / 2;
    let (ac, ad) = a.split_at(h);
    let (bc, bd) = b.split_at(h);
    let lo = plus(
        &mul(field, level - 1, ac, bc),
        &mul(
            field,
            level - 1,
            &mul(field, level - 1, ad, bd),
            &field.roots[level - 1],
        ),
    );
    let hi = plus(
        &mul(field, level - 1, ac, bd),
        &mul(field, level - 1, ad, bc),
    );
    [lo, hi].concat()
}
// (a+b√d)(a-b√d) in the preceding layer.
fn norm(field: &Field, level: usize, a: &[Q], b: &[Q]) -> Vec<Q> {
    let lower = level - 1;
    minus(
        &mul(field, lower, a, a),
        &mul(field, lower, &mul(field, lower, b, b), &field.roots[lower]),
    )
}
fn inverse(field: &Field, level: usize, x: &[Q]) -> Vec<Q> {
    debug_assert!(!zero(x));
    if level == 0 {
        if zero(&x[1..]) {
            let mut inv = vec![Q::zero(); x.len()];
            inv[0] = x[0].recip();
            return inv;
        }
        return field.generator.as_ref().unwrap().inverse(x);
    }
    let h = x.len() / 2;
    let (a, b) = x.split_at(h);
    if zero(b) {
        return [inverse(field, level - 1, a), vec![Q::zero(); h]].concat();
    }
    if let Some(inv) = multiquadratic::reciprocal(field, level, x) {
        return inv;
    }
    let norm = norm(field, level, a, b);
    // x = a + b sqrt(d) is nonzero at the selected embedding. If its norm
    // vanishes there, *the other factor* is zero, hence x = 2a there.
    if field.generator.is_some() && sign(field, level - 1, &norm) == Ordering::Equal {
        let twice = plus(a, a);
        return [inverse(field, level - 1, &twice), vec![Q::zero(); h]].concat();
    }
    let inv = inverse(field, level - 1, &norm);
    [
        mul(field, level - 1, a, &inv),
        scale(&mul(field, level - 1, b, &inv), &-Q::one()),
    ]
    .concat()
}
fn sign(field: &Field, level: usize, x: &[Q]) -> Ordering {
    if zero(&x[1..]) {
        return x[0].cmp(&Q::zero());
    }
    if level == 0 {
        return match &field.generator {
            Some(g) => g.sign(x),
            None => x[0].cmp(&Q::zero()),
        };
    }
    let (a, b) = x.split_at(x.len() / 2);
    if level == 1 {
        if let Some(order) = field
            .generator
            .as_ref()
            .and_then(|g| g.radical_sign(a, b, &field.roots[0]))
        {
            return order;
        }
    }
    let sa = sign(field, level - 1, a);
    let sb = sign(field, level - 1, b);
    if sb == Ordering::Equal {
        return sa;
    }
    if sa == Ordering::Equal || sa == sb {
        return sb;
    }
    match sign(field, level - 1, &norm(field, level, a, b)) {
        Ordering::Greater => sa,
        Ordering::Less => sb,
        Ordering::Equal => Ordering::Equal,
    }
}

fn vanishes(field: &Field, level: usize, x: &[Q]) -> bool {
    zero(x) || field.generator.is_some() && sign(field, level, x) == Ordering::Equal
}

// Evaluate only for display. If two terms nearly cancel, use the exact
// lower-layer norm divided by the noncancelling conjugate instead.
fn approximate(field: &Field, roots: &[f64], x: &[Q]) -> Option<f64> {
    if zero(&x[1..]) {
        // A tiny coefficient or norm may later be rescaled into range.
        return if x[0].is_zero() {
            Some(0.)
        } else {
            x[0].to_f64().filter(|v| v.is_normal())
        };
    }
    let Some((root, lower)) = roots.split_last() else {
        let g = field.generator.as_ref()?;
        return g
            .approximate(x)
            .filter(|v| v.is_normal())
            .or_else(|| (g.sign(x) == Ordering::Equal).then_some(0.));
    };
    let (a, b) = x.split_at(x.len() / 2);
    let u = approximate(field, lower, a)?;
    let coefficient = approximate(field, lower, b)?;
    let v = coefficient * root;
    if coefficient != 0. && !v.is_normal() {
        return None;
    }
    let sum = u + v;
    // The threshold chooses a display evaluation strategy only.
    let value = if sum.abs() * 1024. < u.abs().max(v.abs()) {
        let n = norm(field, roots.len(), a, b);
        let conjugate = u - v;
        if !conjugate.is_finite() {
            return None;
        }
        let numerator = approximate(field, lower, &n)?;
        let quotient = numerator / conjugate;
        if numerator != 0. && !quotient.is_normal() {
            return None;
        }
        quotient
    } else {
        sum
    };
    value.is_finite().then_some(value)
}

/// Complete over Q, a sufficient test over an isolated root. If
/// (u+v*alpha)^2=a+b*alpha, its norm is (u²-v²*d)² in the lower field.
/// Both possible norm-root signs must be tried; b=0 also allows u=0.
fn square_root(field: &Field, level: usize, x: &[Q]) -> Option<Vec<Q>> {
    if vanishes(field, level, x) {
        return Some(vec![Q::zero(); x.len()]);
    }
    if level == 0 {
        if let Some(g) = &field.generator {
            return g.represented_sqrt(x);
        }
        return crate::radical::rational_sqrt(&x[0]).map(|q| vec![q]);
    }
    if field.generator.is_none() && field.roots[..level].iter().all(|d| zero(&d[1..])) {
        // This field is totally real. The trace of a nonzero square is
        // positive, and only the rational coefficient contributes to it.
        if x[0] <= Q::zero() {
            return None;
        }
        if zero(&x[1..]) {
            if let Some(weights) = multiquadratic::factors(field, level) {
                return multiquadratic::rational_root(&x[0], &weights);
            }
        }
    }
    let h = x.len() / 2;
    let (a, b) = x.split_at(h);
    let d = &field.roots[level - 1];
    if vanishes(field, level - 1, b) {
        if let Some(u) = square_root(field, level - 1, a) {
            return Some([u, vec![Q::zero(); h]].concat());
        }
        let quotient = mul(field, level - 1, a, &inverse(field, level - 1, d));
        return square_root(field, level - 1, &quotient).map(|v| [vec![Q::zero(); h], v].concat());
    }
    let norm = norm(field, level, a, b);
    let norm_root = square_root(field, level - 1, &norm)?;
    let half = Q::new(1.into(), 2.into());
    for polarity in [Q::one(), -Q::one()] {
        let u_squared = scale(&plus(a, &scale(&norm_root, &polarity)), &half);
        if let Some(u) = square_root(field, level - 1, &u_squared) {
            if vanishes(field, level - 1, &u) {
                continue;
            }
            let v = scale(
                &mul(field, level - 1, b, &inverse(field, level - 1, &u)),
                &half,
            );
            let candidate = [u, v].concat();
            let square = mul(field, level, &candidate, &candidate);
            if square == x
                || field.generator.is_some() && vanishes(field, level, &minus(&square, x))
            {
                return Some(candidate);
            }
        }
    }
    None
}
// A sufficient square test over an isolated base. Reuse even a differently
// written radicand if it is equal in the selected component. A failed test
// only costs a quadratic layer. It never establishes irreducibility.
fn represented_root(field: &Field, x: &[Q]) -> Option<Vec<Q>> {
    if field.generator.is_none() {
        for d in &field.roots {
            if d == &x[..d.len()] && zero(&x[d.len()..]) {
                let mut root = vec![Q::zero(); x.len()];
                root[d.len()] = Q::one();
                return Some(root);
            }
        }
        return square_root(field, field.roots.len(), x);
    }
    for d in &field.roots {
        let i = d.iter().position(|c| !c.is_zero())?;
        let ratio = &x[i] / &d[i];
        if !ratio.is_zero() && zero(&x[d.len()..]) && scale(d, &ratio) == x[..d.len()] {
            if let Some(c) = crate::radical::rational_sqrt(&ratio) {
                let mut root = vec![Q::zero(); x.len()];
                root[d.len()] = c;
                return Some(root);
            }
        }
        let mut difference = x.to_vec();
        for (v, c) in difference.iter_mut().zip(d) {
            *v -= c;
        }
        if sign(field, field.roots.len(), &difference) == Ordering::Equal {
            let mut root = vec![Q::zero(); x.len()];
            root[d.len()] = Q::one();
            return Some(root);
        }
    }
    radical_products::represented(field, x).or_else(|| square_root(field, field.roots.len(), x))
}
fn positive_root(field: &Arc<Field>, x: &[Q]) -> Result<(Arc<Field>, Vec<Q>), String> {
    match sign(field, field.roots.len(), x) {
        Ordering::Less => {
            return Err("unsupported: negative real square root; use a complex component".into())
        }
        Ordering::Equal => return Ok((field.clone(), vec![Q::zero(); x.len()])),
        Ordering::Greater => {}
    }
    if let Some(root) = represented_root(field, x) {
        return Ok((
            field.clone(),
            if sign(field, field.roots.len(), &root) == Ordering::Less {
                scale(&root, &-Q::one())
            } else {
                root
            },
        ));
    }
    // Keep a rational radical explicit even when its input is q*z².
    // Otherwise aligning sqrt(q)*z with the same field in a different
    // order could disagree with common-field preflight at the boundary.
    let mut radicand = x.to_vec();
    let mut coefficients = vec![Q::zero(); x.len() * 2];
    coefficients[x.len()] = Q::one();
    if field.generator.is_none() && !zero(&x[1..]) && x.len() < MULTIQUADRATIC_ROOT_LIMIT {
        let level = field.roots.len();
        if let Some(q) = multiquadratic::rational_class(field, level, x) {
            let square = scale(x, &q.recip());
            let mut z = square_root(field, level, &square)
                .ok_or("unsupported-field: rational square class not certified")?;
            if sign(field, level, &z) == Ordering::Less {
                z = scale(&z, &-Q::one());
            }
            radicand.fill(Q::zero());
            radicand[0] = q;
            coefficients[x.len()..].clone_from_slice(&z);
        }
    }
    let bound = field.extension_limit(&radicand);
    if x.len() * 2 > bound {
        return Err(degree_error(bound));
    }
    let mut roots = field.roots.clone();
    roots.push(radicand);
    Ok((
        Arc::new(Field {
            roots,
            generator: field.generator.clone(),
        }),
        coefficients,
    ))
}
fn evaluate(field: &Field, level: usize, coefficients: &[Q], images: &[Vec<Q>]) -> Vec<Q> {
    // A pure tower can be mapped into a field with a wider algebraic base.
    let source_width = coefficients.len() >> images.len();
    if images.is_empty() || zero(&coefficients[source_width..]) {
        let mut result = vec![Q::zero(); field.width() << level];
        result[..source_width].clone_from_slice(&coefficients[..source_width]);
        return result;
    }
    let h = coefficients.len() / 2;
    plus(
        &evaluate(
            field,
            level,
            &coefficients[..h],
            &images[..images.len() - 1],
        ),
        &mul(
            field,
            level,
            &evaluate(
                field,
                level,
                &coefficients[h..],
                &images[..images.len() - 1],
            ),
            images.last().unwrap(),
        ),
    )
}
type Aligned = (Arc<Field>, Vec<Q>, Vec<Q>);
// The base embedding acts on every coefficient block, including the
// radicands. The choice of the positive real root at each level is unchanged.
fn lift(v: &Value, g: &Arc<Generator>, image: &[Q]) -> Result<Value, String> {
    let old = v.field.generator.as_ref().unwrap();
    if old.same_root(g) {
        let mut lifted = v.clone();
        // Keep the verified parent of a mixed join in either operand
        // order. A coincident root alone cannot grant extended status.
        if !old.extended() && g.extended() {
            if let Some(parent) = old.checked_as_extended().filter(|checked| checked == g) {
                Arc::make_mut(&mut lifted.field).generator = Some(parent);
            }
        }
        return Ok(lifted);
    }
    let limit = if g.extended() {
        EXTENDED_LIMIT
    } else {
        MAX_DEGREE
    };
    if !v.field.roots.is_empty() && g.degree() << v.field.roots.len() > limit {
        return Err(degree_error(limit));
    }
    let map = |p: &[Q]| {
        p.chunks_exact(old.degree())
            .flat_map(|c| g.compose(c, image))
            .collect()
    };
    Ok(Value {
        field: Arc::new(Field {
            roots: v.field.roots.iter().map(|d| map(d)).collect(),
            generator: Some(g.clone()),
        }),
        coefficients: map(&v.coefficients),
    })
}

// A coordinate preflight and its fallback may contain the same expensive
// pair. Replay only that exact failed join, at its original position in
// the check. Each ordinary common_field call starts with a fresh state.
#[derive(Default)]
pub(crate) struct FieldPreflight {
    rejected: Option<(Arc<Generator>, Arc<Generator>, String)>,
}

// Validate every possible intermediate embedding, independently of the
// order in which a determinant, line construction or comparison uses them.
fn algebraic_closure(fields: &[Arc<Field>], check: &mut FieldPreflight) -> Result<(), String> {
    let mut known: Vec<Arc<Generator>> = vec![];
    for g in fields.iter().filter_map(|f| f.generator.as_ref()) {
        if !known.iter().any(|x| x.same_root(g)) {
            known.push(g.clone());
        }
    }
    let mut i = 1;
    while i < known.len() {
        if known.len() > 6 {
            if fields.iter().all(|f| f.roots.is_empty()) && Generator::one_power_family(&known) {
                return Ok(());
            }
            return Err("unsupported-field: algebraic compositum exceeds budget".into());
        }
        for j in 0..i {
            let (x, y) = (&known[i], &known[j]);
            if let Some((a, b, err)) = &check.rejected {
                if (a == x && b == y) || (a == y && b == x) {
                    return Err(err.clone());
                }
            }
            let joint = Generator::joined(x, y)
                .inspect_err(|err| check.rejected = Some((x.clone(), y.clone(), err.clone())))?
                .field;
            if !known.iter().any(|x| x.same_root(&joint)) {
                known.push(joint);
            }
        }
        i += 1;
    }
    Ok(())
}
fn align(a: &Value, b: &Value) -> Result<Aligned, String> {
    if Arc::ptr_eq(&a.field, &b.field) || a.field == b.field {
        return Ok((
            a.field.clone(),
            a.coefficients.clone(),
            b.coefficients.clone(),
        ));
    }
    if b.coefficients.len() == 1 {
        let mut coefficients = b.coefficients.clone();
        coefficients.resize(a.coefficients.len(), Q::zero());
        return Ok((a.field.clone(), a.coefficients.clone(), coefficients));
    }
    if a.coefficients.len() == 1 {
        let mut coefficients = a.coefficients.clone();
        coefficients.resize(b.coefficients.len(), Q::zero());
        return Ok((b.field.clone(), coefficients, b.coefficients.clone()));
    }
    // A coefficient vector from a prefix of the same tower embeds by
    // padding with zeroes. This is common in sums of square roots.
    if a.field.generator == b.field.generator {
        if a.field.roots.starts_with(&b.field.roots) {
            let mut v = b.coefficients.clone();
            v.resize(a.coefficients.len(), Q::zero());
            return Ok((a.field.clone(), a.coefficients.clone(), v));
        }
        if b.field.roots.starts_with(&a.field.roots) {
            let mut v = a.coefficients.clone();
            v.resize(b.coefficients.len(), Q::zero());
            return Ok((b.field.clone(), v, b.coefficients.clone()));
        }
    }
    match (&a.field.generator, &b.field.generator) {
        (Some(x), Some(y)) if !x.same_root(y) => {
            // Mixed products such as (x²-c)y and (y²-d)x must reuse the
            // common original chart. Projecting just one side can create
            // two unrelated presentations that cannot be joined later.
            let plain = a.field.roots.is_empty() && b.field.roots.is_empty();
            let both = plain && !zero(&a.coefficients[2..]) && !zero(&b.coefficients[2..]);
            let mut projected = None;
            if both {
                // Prefer a shared subfield if both coordinates descend.
                projected = projected_pair(a, b);
                if let Some((true, pair)) = projected {
                    return Ok(pair);
                }
            }
            let joined = Generator::joined(x, y);
            // A full product necessarily shrinks under either projection.
            // If the original join fails, keep all certified fallbacks.
            if plain
                && joined
                    .as_ref()
                    .map_or(true, |j| j.field.degree() == x.degree() * y.degree())
            {
                if !both {
                    projected = projected_pair(a, b);
                }
                if let Some((_, pair)) = projected {
                    return Ok(pair);
                }
            }
            let joined = joined?;
            return align(
                &lift(a, &joined.field, &joined.left)?,
                &lift(b, &joined.field, &joined.right)?,
            );
        }
        (None, Some(_)) => return align(b, a).map(|(f, v, u)| (f, u, v)),
        _ => {}
    }
    let (field, right) = adjoin(a.field.clone(), b)?;
    let mut left = a.coefficients.clone();
    left.resize(right.len(), Q::zero());
    Ok((field, left, right))
}
fn projected_pair(a: &Value, b: &Value) -> Option<(bool, Aligned)> {
    let left = a.coordinate_image();
    let right = b.coordinate_image();
    if left.is_none() && right.is_none() {
        return None;
    }
    let u = left.as_ref().unwrap_or(a);
    let v = right.as_ref().unwrap_or(b);
    // Every projection strictly lowers one degree, so recursion terminates.
    let pair = align(u, v).ok()?;
    let shared =
        left.is_some() && right.is_some() && pair.0.width() <= u.field.width().max(v.field.width());
    Some((shared, pair))
}
fn adjoin(mut field: Arc<Field>, b: &Value) -> Result<(Arc<Field>, Vec<Q>), String> {
    if let Some(right) = multiquadratic::reindex(&field, b) {
        return Ok((field, right));
    }
    let mut images: Vec<Vec<Q>> = vec![];
    for radicand in &b.field.roots {
        let value = evaluate(&field, field.roots.len(), radicand, &images);
        let (next, root) = positive_root(&field, &value)?;
        if next.roots.len() != field.roots.len() {
            for image in &mut images {
                image.resize(root.len(), Q::zero());
            }
        }
        field = next;
        images.push(root);
    }
    let right = evaluate(&field, field.roots.len(), &b.coefficients, &images);
    Ok((field, right))
}
impl Value {
    fn coordinate_image(&self) -> Option<Self> {
        let (generator, coefficients) = self
            .field
            .generator
            .as_ref()?
            .selected_value(&self.coefficients)?;
        Some(Self {
            coefficients,
            field: Arc::new(Field {
                generator: Some(generator),
                roots: vec![],
            }),
        })
    }

    fn normalized(self) -> Self {
        self.reduce(true)
    }
    fn reduce(mut self, check_cancellation: bool) -> Self {
        if zero(&self.coefficients[1..]) {
            self.coefficients.truncate(1);
            self.field = rational_field();
            return self;
        }
        let n = self.field.roots.len();
        if check_cancellation
            && self.field.generator.is_some()
            && sign(&self.field, n, &self.coefficients) == Ordering::Equal
        {
            self.coefficients = vec![Q::zero()];
            self.field = rational_field();
            return self;
        }
        // Remove unused generators, including dependencies of all used roots.
        let width = self.field.width();
        let mut used = vec![false; n];
        let mut base = false;
        let mut mark = |values: &[Q], used: &mut [bool]| {
            for (mask, c) in values.chunks_exact(width).enumerate() {
                if !zero(c) {
                    base |= !zero(&c[1..]);
                    for (i, u) in used.iter_mut().enumerate() {
                        *u |= mask & (1 << i) != 0;
                    }
                }
            }
        };
        mark(&self.coefficients, &mut used);
        for i in (0..n).rev() {
            if used[i] {
                mark(&self.field.roots[i], &mut used[..i]);
            }
        }
        if used.iter().all(|u| *u) && (base || width == 1) {
            return self;
        }
        let compress = |values: &[Q], used: &[bool]| {
            let keep = if base { width } else { 1 };
            let mut result = Vec::with_capacity(keep << used.iter().filter(|u| **u).count());
            for (mask, c) in values.chunks_exact(width).enumerate() {
                if used
                    .iter()
                    .enumerate()
                    .all(|(i, u)| *u || mask & (1 << i) == 0)
                {
                    result.extend_from_slice(&c[..keep]);
                }
            }
            result
        };
        let roots = (0..n)
            .filter(|i| used[*i])
            .map(|i| compress(&self.field.roots[i], &used[..i]))
            .collect();
        let candidate = Value {
            coefficients: compress(&self.coefficients, &used),
            field: Arc::new(Field {
                roots,
                generator: if base {
                    self.field.generator.clone()
                } else {
                    None
                },
            }),
        };
        if !base && width > 1 {
            // Dropping alpha also drops permission to use reducible layers.
            // Re-admit any remaining radicals using the complete Q-tower test.
            return match adjoin(rational_field(), &candidate) {
                Ok((field, coefficients)) => Value {
                    field,
                    coefficients,
                }
                .normalized(),
                Err(_) => self,
            };
        }
        candidate
    }
}
impl From<Q> for Real {
    fn from(q: Q) -> Self {
        Self(Ok(Value {
            field: rational_field(),
            coefficients: vec![q],
        }))
    }
}
impl Real {
    pub(crate) fn algebraic(body: &str) -> Result<Self, String> {
        if body
            .strip_prefix(EXTENDED_PREFIX)
            .unwrap_or(body)
            .match_indices(';')
            .nth(3)
            .is_some()
        {
            return Self::algebraic_tower(body);
        }
        let (generator, coefficients) = Generator::parse(body)?;
        let field = Arc::new(Field {
            roots: vec![],
            generator: Some(generator),
        });
        Ok(Self(Ok(Value {
            field,
            coefficients,
        }
        .normalized())))
    }

    // alg(f;lo;hi;d0;...;d{k-1};value) shares the original certificate.
    // Block i has n * 2^i coefficients (trailing zeros omitted), indexed
    // first by radical mask, then by ascending powers of the base root.
    // Re-admit the positive roots in order. No input can assert independence
    // of a redundant layer, or smuggle in a negative or oversized radicand.
    fn algebraic_tower(body: &str) -> Result<Self, String> {
        const INVALID: &str = "unsupported: invalid algebraic tower certificate";
        let prefix = usize::from(body.starts_with(EXTENDED_PREFIX));
        let (end, _) = body.match_indices(';').nth(2 + prefix).ok_or(INVALID)?;
        let generator = Generator::checked(&body[..end])?;
        let limit = if generator.extended() {
            EXTENDED_LIMIT
        } else {
            MAX_DEGREE
        };
        let mut field = Arc::new(Field {
            roots: vec![],
            generator: Some(generator),
        });
        let mut width = field.width();
        let mut images = Vec::new();
        let mut blocks = body[end + 1..].split(';').peekable();
        while let Some(block) = blocks.next() {
            if width > limit || block.split(',').count() > width {
                return Err(INVALID.into());
            }
            let mut data = block
                .split(',')
                .map(crate::scalar::rational)
                .collect::<Result<Vec<_>, _>>()?;
            if limit == EXTENDED_LIMIT {
                crate::algebraic::check_height(&data)?;
            }
            data.resize(width, Q::zero());
            let coefficients = evaluate(&field, field.roots.len(), &data, &images);
            if blocks.peek().is_none() {
                return Ok(Self(Ok(Value {
                    field,
                    coefficients,
                }
                .normalized())));
            }
            width *= 2;
            if width > limit || vanishes(&field, field.roots.len(), &coefficients) {
                return Err(INVALID.into());
            }
            let (next, root) = positive_root(&field, &coefficients)?;
            for image in &mut images {
                image.resize(root.len(), Q::zero());
            }
            field = next;
            images.push(root);
        }
        Err(INVALID.into())
    }
    pub fn zero() -> Self {
        Q::zero().into()
    }
    pub fn one() -> Self {
        Q::one().into()
    }
    pub(crate) fn checked(self) -> Result<Self, String> {
        self.0.as_ref().map_err(Clone::clone)?;
        Ok(self)
    }
    pub fn is_zero(&self) -> bool {
        self.0.as_ref().is_ok_and(|v| zero(&v.coefficients))
    }
    pub(crate) fn is_one(&self) -> bool {
        self.0
            .as_ref()
            .is_ok_and(|v| v.coefficients.len() == 1 && v.coefficients[0].is_one())
    }
    pub(crate) fn has_algebraic_base(&self) -> bool {
        self.0.as_ref().is_ok_and(|v| v.field.generator.is_some())
    }
    pub(crate) fn extended_base(&self) -> bool {
        self.0
            .as_ref()
            .is_ok_and(|v| v.field.generator.as_ref().is_some_and(|g| g.extended()))
    }
    pub(crate) fn has_multiple_radicals(&self) -> bool {
        self.0
            .as_ref()
            .is_ok_and(|v| v.field.generator.is_none() && v.field.roots.len() >= 2)
    }
    pub(crate) fn cacheable(&self) -> bool {
        self.0.as_ref().is_ok_and(|v| {
            let bits = |x: &Q| x.numer().bits() + x.denom().bits();
            let scalars = v.coefficients.iter().chain(v.field.roots.iter().flatten());
            scalars.map(bits).sum::<u64>() + v.field.generator.as_ref().map_or(0, |g| g.bits())
                <= 65536
        })
    }
    // Matrix arithmetic charges the actual reduced representation. Include
    // all radicands, even when the element has just one nonzero coefficient.
    pub(crate) fn matrix_cost(&self) -> Result<(usize, u64), String> {
        let v = self.0.as_ref().map_err(Clone::clone)?;
        let bits = v
            .coefficients
            .iter()
            .chain(v.field.roots.iter().flatten())
            .map(|x| x.numer().bits().max(x.denom().bits()))
            .max()
            .unwrap_or(0);
        Ok((v.coefficients.len(), bits))
    }
    pub fn rational(&self) -> Option<Q> {
        let v = self.0.as_ref().ok()?;
        (v.coefficients.len() == 1).then(|| v.coefficients[0].clone())
    }
    // Candidate generation only. This coordinate is not a homomorphism
    // and may change when an element is represented in another field.
    pub(crate) fn matrix_constant(&self) -> Option<Q> {
        Some(self.0.as_ref().ok()?.coefficients[0].clone())
    }
    // A coordinate-wise identity in exactly the same presentation is
    // sufficient even for a reducible defining polynomial. A miss is
    // inconclusive: distinct coefficient vectors can still agree at a root.
    pub(crate) fn rational_ratio(&self, divisor: &Self) -> Option<Q> {
        if divisor.is_zero() {
            return None;
        }
        if self.is_zero() {
            return Some(Q::zero());
        }
        let a = self.0.as_ref().ok()?;
        let b = divisor.0.as_ref().ok()?;
        if !Arc::ptr_eq(&a.field, &b.field) && a.field != b.field {
            return None;
        }
        let i = b.coefficients.iter().position(|q| !q.is_zero())?;
        let ratio = &a.coefficients[i] / &b.coefficients[i];
        a.coefficients
            .iter()
            .zip(&b.coefficients)
            .enumerate()
            .all(|(j, (x, y))| {
                i == j
                    || if y.is_zero() {
                        x.is_zero()
                    } else {
                        &ratio * y == *x
                    }
            })
            .then_some(ratio)
    }
    fn integral_columns(inputs: &[&Self]) -> Option<(Arc<Field>, Vec<BigInt>, BigInt)> {
        let mut field = rational_field();
        let mut columns = Vec::with_capacity(inputs.len());
        for x in inputs {
            let v = x.0.as_ref().ok()?;
            if v.field.generator.is_some() {
                return None;
            }
            let base = Value {
                coefficients: vec![Q::zero(); field.size()],
                field,
            };
            let (next, _, column) = align(&base, v).ok()?;
            debug_assert!(next.roots.starts_with(&base.field.roots));
            columns.push(column);
            field = next;
        }
        let width = field.size();
        for column in &mut columns {
            column.resize(width, Q::zero());
        }
        let (data, d) = crate::algebraic::clear_denominators(&columns.concat())?;
        Some((field, data, d))
    }
    fn from_integral(field: &Arc<Field>, exact: Vec<BigInt>, d: &BigInt) -> Self {
        let coefficients = exact.into_iter().map(|n| Q::new(n, d.clone())).collect();
        Self(Ok(Value {
            field: field.clone(),
            coefficients,
        }
        .normalized()))
    }
    // Apply a rational matrix to coefficients in a common tower over Q.
    // Align the columns once and reduce fractions only at row boundaries.
    // If the presentation would grow too large, use ordinary scalar operations.
    pub(crate) fn rational_map<'a>(
        inputs: &[&Self],
        rows: impl Iterator<Item = &'a [BigInt]>,
        denominator: BigInt,
    ) -> Option<Vec<Self>> {
        let (field, data, d) = Self::integral_columns(inputs)?;
        let width = field.size();
        let d = d * denominator;
        let mut result = Vec::new();
        for row in rows {
            debug_assert_eq!(row.len(), inputs.len());
            let mut exact = vec![BigInt::zero(); width];
            for (a, c) in row.iter().zip(data.chunks_exact(width)) {
                if !a.is_zero() {
                    for (x, b) in exact.iter_mut().zip(c) {
                        if !b.is_zero() {
                            *x += a * b;
                        }
                    }
                }
            }
            result.push(Self::from_integral(&field, exact, &d));
        }
        Some(result)
    }
    pub(crate) fn sqrt_checked(&self) -> Result<Self, String> {
        let v = self.0.as_ref().map_err(Clone::clone)?;
        let (field, coefficients) = positive_root(&v.field, &v.coefficients)?;
        Ok(Self(Ok(Value {
            field,
            coefficients,
        }
        .normalized())))
    }
    pub fn sqrt(&self) -> Option<Self> {
        self.sqrt_checked().ok()
    }
    fn binary(
        &self,
        b: &Self,
        check_cancellation: bool,
        operation: fn(&Field, usize, &[Q], &[Q]) -> Vec<Q>,
    ) -> Self {
        Self((|| {
            let a = self.0.as_ref().map_err(Clone::clone)?;
            let b = b.0.as_ref().map_err(Clone::clone)?;
            if a.coefficients.len() == 1 && b.coefficients.len() == 1 {
                return Ok(Value {
                    field: rational_field(),
                    coefficients: operation(&a.field, 0, &a.coefficients, &b.coefficients),
                });
            }
            let compute = |field: Arc<Field>, u: &[Q], v: &[Q]| {
                let coefficients = operation(&field, field.roots.len(), u, v);
                Value {
                    field,
                    coefficients,
                }
                .reduce(check_cancellation)
            };
            if Arc::ptr_eq(&a.field, &b.field) || a.field == b.field {
                return Ok(compute(a.field.clone(), &a.coefficients, &b.coefficients));
            }
            let (field, a, b) = align(a, b)?;
            Ok(compute(field, &a, &b))
        })())
    }
    pub fn add(&self, b: &Self) -> Self {
        if self.is_zero() {
            return b.clone();
        }
        if b.is_zero() {
            return self.clone();
        }
        self.binary(b, true, |_, _, a, b| plus(a, b))
    }
    pub fn sub(&self, b: &Self) -> Self {
        if b.is_zero() {
            return self.clone();
        }
        if self.is_zero() {
            return b.neg();
        }
        self.binary(b, true, |_, _, a, b| minus(a, b))
    }
    pub fn mul(&self, b: &Self) -> Self {
        // Do not discard an unsupported field error even for 0*x.
        if self.is_one() || (self.0.is_ok() && b.is_zero()) {
            return b.clone();
        }
        if b.is_one() || (b.0.is_ok() && self.is_zero()) {
            return self.clone();
        }
        if let (Ok(a), Ok(b)) = (&self.0, &b.0) {
            let (x, y) = if a.coefficients.len() < b.coefficients.len() {
                (b, a)
            } else {
                (a, b)
            };
            if y.coefficients.len() == 1 && x.coefficients.len() > 1 {
                return Self(Ok(Value {
                    field: x.field.clone(),
                    coefficients: scale(&x.coefficients, &y.coefficients[0]),
                }));
            }
        }
        // Each operand is nonzero at its selected real embedding. Their
        // product stays nonzero there even if the polynomial is reducible.
        // Unused layers can still disappear, e.g. sqrt(x) * sqrt(x).
        self.binary(b, false, mul)
    }
    pub fn neg(&self) -> Self {
        Self(
            self.0
                .as_ref()
                .map(|v| Value {
                    field: v.field.clone(),
                    coefficients: scale(&v.coefficients, &-Q::one()),
                })
                .map_err(Clone::clone),
        )
    }
    pub fn div(&self, b: &Self) -> Result<Self, String> {
        if b.is_zero() {
            return Err("undefined: division by zero".into());
        }
        let a = self.0.as_ref().map_err(Clone::clone)?;
        let b = b.0.as_ref().map_err(Clone::clone)?;
        if b.coefficients.len() == 1 {
            // A nonzero rational scale preserves the normalized field.
            // Avoid recursive inversion in a padded extension tower.
            let divisor = &b.coefficients[0];
            if divisor.is_one() {
                return Ok(self.clone());
            }
            return Ok(Self(Ok(Value {
                field: a.field.clone(),
                coefficients: a.coefficients.iter().map(|c| c / divisor).collect(),
            })));
        }
        let (field, a, b) = align(a, b)?;
        let coefficients = mul(
            &field,
            field.roots.len(),
            &a,
            &inverse(&field, field.roots.len(), &b),
        );
        Ok(Self(Ok(Value {
            field,
            coefficients,
        }
        .normalized())))
    }
    // Above degree 20 selected_value only tries structured power and
    // reciprocal maps. This hint changes the order of the two checks.
    pub(crate) fn large_coordinate(&self) -> bool {
        self.0.as_ref().is_ok_and(|v| {
            v.field.roots.is_empty()
                && v.field
                    .generator
                    .as_ref()
                    .is_some_and(|g| g.extended() && g.degree() > 20)
                && !zero(&v.coefficients[2..])
        })
    }
    fn coordinate_groups(values: &[&mut Self]) -> Option<Vec<(Arc<Generator>, Vec<usize>)>> {
        let mut groups: Vec<(Arc<Generator>, Vec<usize>)> = vec![];
        for (i, x) in values.iter().enumerate() {
            let g = x.0.as_ref().ok()?.field.generator.as_ref()?;
            if let Some((_, indices)) = groups.iter_mut().find(|(h, _)| h.same_root(g)) {
                indices.push(i);
            } else {
                groups.push((g.clone(), vec![i]));
            }
        }
        Some(groups)
    }
    // The caller discards both local vectors on any failure. Share work
    // only for identical coefficient vectors in identical presentations,
    // never for matching polynomials alone or for approximate values.
    pub(crate) fn project_coordinates<'a>(
        coordinates: impl Iterator<Item = &'a mut Self>,
        preflight: &mut FieldPreflight,
    ) -> Option<()> {
        let mut values: Vec<&mut Self> = vec![];
        let mut copies = vec![];
        for x in coordinates {
            let v = x.0.as_ref().ok()?;
            if !v.field.roots.is_empty() {
                return None;
            }
            if v.field.generator.is_none() {
                continue;
            }
            if let Some(i) = values.iter().position(|y| {
                y.0.as_ref()
                    .is_ok_and(|w| w.field == v.field && w.coefficients == v.coefficients)
            }) {
                copies.push((i, x));
            } else {
                values.push(x);
            }
        }
        let groups = Self::coordinate_groups(&values)?;
        if groups.len() < 2 {
            return None;
        }
        let mut changed = false;
        for (_, indices) in groups {
            // Every component from this embedding must descend into one
            // verified chart, including imaginary parts of either point.
            let images = indices
                .iter()
                .map(|&i| values[i].0.as_ref().ok()?.coordinate_image())
                .collect::<Option<Vec<_>>>();
            let Some(images) = images else { continue };
            let child = images.first()?.field.generator.as_ref()?;
            if !images.iter().all(|v| {
                v.field
                    .generator
                    .as_ref()
                    .is_some_and(|g| child.same_root(g))
            }) {
                continue;
            }
            for (i, v) in indices.into_iter().zip(images) {
                *values[i] = Self(Ok(v));
            }
            changed = true;
        }
        if !changed {
            return None;
        }
        preflight.check(values.iter().map(|x| &**x)).ok()?;
        // Materialize a single chart before any cross product. Even a
        // different pairwise reduction cannot then create a new field.
        let groups = Self::coordinate_groups(&values)?;
        let mut joint = groups.first()?.0.clone();
        for (g, _) in &groups[1..] {
            if !joint.same_root(g) {
                joint = Generator::joined(&joint, g).ok()?.field;
            }
        }
        for (g, indices) in groups {
            if joint.same_root(&g) {
                continue;
            }
            let map = Generator::joined(&g, &joint).ok()?;
            if !joint.same_root(&map.field) {
                return None;
            }
            for i in indices {
                let v = values[i].0.as_ref().ok()?;
                *values[i] = Self(Ok(lift(v, &joint, &map.left).ok()?));
            }
        }
        for (i, x) in copies {
            *x = values[i].clone();
        }
        Some(())
    }
    pub fn common_field<'a>(values: impl IntoIterator<Item = &'a Self>) -> Result<(), String> {
        FieldPreflight::default().check(values)
    }
}
impl FieldPreflight {
    pub(crate) fn check<'a>(
        &mut self,
        values: impl IntoIterator<Item = &'a Real>,
    ) -> Result<(), String> {
        let mut fields: Vec<Arc<Field>> = Vec::new();
        for value in values {
            let v = value.0.as_ref().map_err(Clone::clone)?;
            if v.coefficients.len() > 1 && !fields.contains(&v.field) {
                fields.push(v.field.clone());
            }
        }
        if fields.len() <= 1 {
            return Ok(());
        }
        if fields.iter().any(|f| f.generator.is_some()) {
            algebraic_closure(&fields, self)?;
            if fields.iter().all(|f| f.roots.is_empty()) {
                return Ok(());
            }
            // Preflight the mixed presentation regardless of input order.
            // Pure towers alone can remove additional dependent layers.
            fields.sort_by_key(|f| f.generator.is_none());
        }
        let mut field = rational_field();
        for f in fields {
            let v = Value {
                coefficients: vec![Q::zero(); f.size()],
                field: f,
            };
            let a = Value {
                coefficients: vec![Q::zero(); field.size()],
                field,
            };
            field = align(&a, &v)?.0;
        }
        Ok(())
    }
}
impl Real {
    fn sign(&self) -> Ordering {
        let v = self
            .0
            .as_ref()
            .expect("supported coefficient field checked at ABI boundary");
        sign(&v.field, v.field.roots.len(), &v.coefficients)
    }
    pub fn abs(&self) -> Self {
        if self.sign() == Ordering::Less {
            self.neg()
        } else {
            self.clone()
        }
    }
    pub fn to_f64(&self) -> Option<f64> {
        let v = self.0.as_ref().ok()?;
        if v.coefficients.len() == 1 {
            return v.coefficients[0].to_f64().filter(|v| v.is_finite());
        }
        if self.outside_display() {
            return None;
        }
        // Only the final display value may round to zero. Within a tower
        // a later radical or multiplier can bring a tiny term back in range.
        if v.field.roots.is_empty() {
            if let Some(z) = v
                .field
                .generator
                .as_ref()?
                .display_underflow(&v.coefficients)
            {
                return Some(z);
            }
        }
        self.fast_approximation(v)
            .or_else(|| self.refined_display())
    }
    fn fast_approximation(&self, v: &Value) -> Option<f64> {
        let mut roots = Vec::with_capacity(v.field.roots.len());
        for root in &v.field.roots {
            let value = approximate(&v.field, &roots, root)?;
            if value <= 0. {
                return None;
            }
            roots.push(value.sqrt());
        }
        approximate(&v.field, &roots, &v.coefficients)
    }
}
impl PartialEq for Real {
    fn eq(&self, b: &Self) -> bool {
        self.sub(b).is_zero()
    }
}
impl Eq for Real {}
impl Ord for Real {
    fn cmp(&self, b: &Self) -> Ordering {
        self.sub(b).sign()
    }
}
impl PartialOrd for Real {
    fn partial_cmp(&self, b: &Self) -> Option<Ordering> {
        Some(self.cmp(b))
    }
}
fn expression(field: &Field, level: usize, x: &[Q]) -> String {
    if zero(&x[1..]) {
        return x[0].to_string();
    }
    if level == 0 {
        return field.generator.as_ref().unwrap().encode(x);
    }
    let (a, b) = x.split_at(x.len() / 2);
    if zero(b) {
        return expression(field, level - 1, a);
    }
    let root = format!(
        "sqrt({})",
        expression(field, level - 1, &field.roots[level - 1])
    );
    let term = if b[0].is_one() && zero(&b[1..]) {
        root
    } else {
        format!("({})*{}", expression(field, level - 1, b), root)
    };
    if zero(a) {
        term
    } else {
        format!("({})+{}", expression(field, level - 1, a), term)
    }
}
impl fmt::Display for Real {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match &self.0 {
            Ok(v) => {
                if v.field.roots.is_empty() {
                    if let Some(image) = v.coordinate_image() {
                        return f.write_str(&expression(&image.field, 0, &image.coefficients));
                    }
                }
                let text = expression(&v.field, v.field.roots.len(), &v.coefficients);
                if let Some(g) = &v.field.generator {
                    if text.matches("alg(").nth(1).is_some() {
                        let compact = g.encode_tower(&v.field.roots, &v.coefficients);
                        if compact.len() < text.len() {
                            return f.write_str(&compact);
                        }
                    }
                }
                f.write_str(&text)
            }
            Err(_) => Err(fmt::Error),
        }
    }
}
