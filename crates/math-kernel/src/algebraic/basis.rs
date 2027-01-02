//! Exact subfield intersection in an already certified common field.
//! The defining polynomial of a real chart need not be irreducible, so
//! all dimension arguments below start from a proved selected factor.
use super::*;
use num_bigint::BigInt;
use num_integer::Integer;

const LIMIT: &str =
    "unsupported-field: intersection basis or primitive element not certified within budget";
// 0, 1, -1, 2, -2, ... without allocating a candidate list.
fn weight(i: usize) -> i32 {
    let k = i.div_ceil(2) as i32;
    if i % 2 == 0 {
        -k
    } else {
        k
    }
}

/// Two ascending polynomials with the same value at x and y.
#[derive(Clone, Debug)]
pub struct CommonImage {
    pub left: Poly,
    pub right: Poly,
}

/// A primitive element t=x+weight*y and both ascending inverse maps in t.
#[derive(Clone, Debug)]
pub struct JointEmbedding {
    pub weight: i32,
    pub minimal: Poly,
    pub left: Poly,
    pub right: Poly,
}

/// Polynomial coefficients are rational in ascending degree order.
/// The primitive element of the intersection is given in both bases.
#[derive(Clone, Debug)]
pub struct IntersectionCertificate {
    pub left_minimal: Poly,
    pub right_minimal: Poly,
    pub basis: Vec<CommonImage>,
    pub primitive: CommonImage,
    pub minimal: Poly,
    pub joint: JointEmbedding,
}

struct Meter {
    work: u64,
    storage: u64,
}
fn height(p: &[Q]) -> u64 {
    p.iter()
        .map(|q| q.numer().bits().max(q.denom().bits()))
        .max()
        .unwrap_or(0)
}
impl Meter {
    fn charge(&mut self, operations: u64) -> Option<()> {
        self.work = self.work.checked_sub(operations)?;
        Some(())
    }
    fn keep(&mut self, p: &[Q]) -> Option<()> {
        let bits = p
            .iter()
            .map(|q| q.numer().bits() + q.denom().bits())
            .sum::<u64>();
        self.storage = self.storage.checked_sub(bits)?;
        Some(())
    }
    // Count nonzero products and potential long-division rows at actual
    // widths. A binomial cannot introduce new high terms.
    fn multiply(&mut self, field: &Generator, a: &[Q], b: &[Q]) -> Option<Poly> {
        let n = field.degree() as u64;
        let limbs = (height(&field.f) + height(a) + height(b)).div_ceil(64);
        let support = |p: &[Q]| p.iter().filter(|c| !c.is_zero()).count() as u64;
        let size = |p: &[Q]| {
            p.iter()
                .rposition(|c| !c.is_zero())
                .map_or(0, |i| i as u64 + 1)
        };
        let products = support(a) * support(b);
        let rows = (size(a) + size(b)).saturating_sub(n + 1);
        let reductions = if field.f[1..field.degree()].iter().all(Zero::is_zero) {
            rows.min(products)
        } else {
            rows
        };
        self.charge((n + products + n * reductions) * (1 + limbs))?;
        Some(field.mul(a, b))
    }
}
struct Pivot {
    index: usize,
    row: Vec<BigInt>,
    bits: u64,
}
struct Echelon {
    n: usize,
    count: usize,
    pivots: Vec<Pivot>,
}
enum Residual {
    Independent,
    Relation(Poly),
}
fn measure(row: &[BigInt]) -> Option<u64> {
    let bits = row.iter().map(BigInt::bits).max()?;
    (bits <= 16384).then_some(bits)
}
fn checked(p: &[Q]) -> Option<(Vec<BigInt>, BigInt)> {
    check_height(p).ok()?;
    integer::clear(p)
}
// Each substitution drops the degree by at least n - deg(f - X^n).
// Bound the generic rational fallback before evaluating powers.
fn check_reduction(field: &Generator, max_degree: usize) -> Option<()> {
    let n = field.degree();
    let (_, denominator) = checked(&field.f)?;
    let low = &field.f[..n];
    let last = low.iter().rposition(|q| !q.is_zero()).unwrap_or(0);
    let height = low.iter().map(|q| q.numer().bits()).max()?;
    let depth = (max_degree + 1).saturating_sub(n).div_ceil(n - last) as u64;
    (depth * (height + denominator.bits() + 9) <= 65536).then_some(())
}
impl Echelon {
    fn new(n: usize, count: usize) -> Self {
        Self {
            n,
            count,
            pivots: vec![],
        }
    }
    // Keep an integral linear combination of the original columns next
    // to each residual. Reduce both by the same content after each pivot.
    fn reduce(&mut self, p: &[Q], j: usize, insert: bool, budget: &mut Meter) -> Option<Residual> {
        let n = self.n;
        budget.charge((n + self.count + self.pivots.len()) as u64)?;
        let (mut row, d) = checked(p)?;
        row.resize(n + self.count, BigInt::zero());
        row[n + j] = d;
        let mut bits = measure(&row)?;
        for pivot in &self.pivots {
            let u = &row[pivot.index];
            if u.is_zero() {
                continue;
            }
            let charge = row.len() as u64 * (1 + (bits + pivot.bits).div_ceil(64));
            budget.work = budget.work.checked_sub(charge)?;
            let v = &pivot.row[pivot.index];
            let g = u.gcd(v);
            let (a, b) = (v / &g, u / &g);
            let mut content = BigInt::zero();
            for (x, y) in row.iter_mut().zip(&pivot.row) {
                *x = &*x * &a - y * &b;
                if !content.is_one() {
                    content = content.gcd(x);
                }
            }
            if !content.is_one() {
                for x in &mut row {
                    *x /= &content;
                }
            }
            bits = measure(&row)?;
        }
        let index = row.iter().position(|x| !x.is_zero())?;
        if index >= n {
            let relation: Poly = row[n..=n + j]
                .iter()
                .map(|x| Q::new(x.clone(), row[n + j].clone()))
                .collect();
            checked(&relation)?;
            return Some(Residual::Relation(relation));
        }
        if insert {
            budget.storage = budget
                .storage
                .checked_sub(row.iter().map(BigInt::bits).sum())?;
            self.pivots.push(Pivot { index, row, bits });
        }
        Some(Residual::Independent)
    }
    fn project(&mut self, v: &[Q], budget: &mut Meter) -> Option<Option<Poly>> {
        if let Residual::Relation(mut r) = self.reduce(v, self.n, false, budget)? {
            r.pop();
            trim(&mut r);
            Some(Some(r.into_iter().map(|c| -c).collect()))
        } else {
            Some(None)
        }
    }
}

struct Powers {
    columns: Vec<Poly>,
    minimal: Poly,
    echelon: Echelon,
}
fn powers(field: &Generator, x: &[Q], budget: &mut Meter) -> Option<Powers> {
    let n = field.degree();
    let mut echelon = Echelon::new(n, n + 1);
    let mut columns = vec![];
    let mut p = vec![Q::zero(); n];
    p[0] = Q::one();
    for j in 0..=n {
        if let Residual::Relation(minimal) = echelon.reduce(&p, j, true, budget)? {
            return Some(Powers {
                columns,
                minimal,
                echelon,
            });
        }
        budget.keep(&p)?;
        let next = budget.multiply(field, &p, x)?;
        columns.push(p);
        p = next;
    }
    None
}
fn intersection(
    n: usize,
    left: &[Poly],
    right: &[Poly],
    budget: &mut Meter,
) -> Option<Vec<CommonImage>> {
    let a = left.len();
    let mut echelon = Echelon::new(n, a + right.len());
    for (i, p) in left.iter().enumerate() {
        if let Residual::Relation(_) = echelon.reduce(p, i, true, budget)? {
            return None;
        }
    }
    let mut basis = vec![];
    // Every new relation has a distinct monic pivot in the y basis.
    // These are independent and exhaust the kernel of [X | Y].
    for (j, p) in right.iter().enumerate() {
        if let Residual::Relation(mut relation) = echelon.reduce(p, a + j, true, budget)? {
            let right = relation.split_off(a);
            trim(&mut relation);
            basis.push(CommonImage {
                left: relation.into_iter().map(|c| -c).collect(),
                right,
            });
        }
    }
    (!basis.is_empty() && a % basis.len() == 0 && right.len() % basis.len() == 0).then_some(basis)
}

fn accumulate(p: &mut Poly, c: &Q, q: &[Q]) {
    if c.is_zero() {
        return;
    }
    if p.len() < q.len() {
        p.resize(q.len(), Q::zero());
    }
    for (v, u) in p.iter_mut().zip(q) {
        *v += c * u;
    }
}

// Compute the algebra generated by a coordinate in the *whole* quotient.
// The closure and the inverse map below do not assume irreducibility.
pub(super) fn coordinate_algebra(field: &Generator, p: &[Q]) -> Option<(Poly, Poly, Poly)> {
    let n = field.degree();
    let mut budget = Meter {
        work: 500_000,
        storage: 500_000,
    };
    check_reduction(field, 2 * n - 2)?;
    // Remove affine content before taking powers. Its full height will
    // only enter the final projection.
    let mut x = p.to_vec();
    x[0] = Q::zero();
    for c in &mut x {
        *c /= p.last()?;
    }
    if height(&x) > 64 {
        return None;
    }
    let mut rows = vec![vec![]; n];
    rows[0] = vec![Q::one()];
    let mut order = vec![0];
    let eliminate = |v: &mut Poly, row: &[Q], budget: &mut Meter| -> Option<()> {
        if !row.is_empty() && !v[row.len() - 1].is_zero() {
            budget.charge(n as u64 * (1 + (height(v) + height(row)).div_ceil(64)))?;
            let c = -&v[row.len() - 1];
            accumulate(v, &c, row);
            if height(v) > 512 {
                return None;
            }
        }
        Some(())
    };
    let mut i = 0;
    while i < order.len() {
        let mut v = budget.multiply(field, &rows[order[i]], &x)?;
        i += 1;
        for row in rows.iter().rev() {
            eliminate(&mut v, row, &mut budget)?;
        }
        trim(&mut v);
        if let Some(top) = v.last().cloned() {
            if 2 * (order.len() + 1) > n {
                return None;
            }
            for c in &mut v {
                *c /= &top;
            }
            if height(&v) > 256 {
                return None;
            }
            budget.keep(&v)?;
            order.push(v.len() - 1);
            let k = v.len() - 1;
            rows[k] = v;
        }
    }
    let d = order.len();
    if d < 2 || n % d != 0 {
        return None;
    }
    // Canonical descending-degree pivots make different generators of
    // the same subfield serialize in the same basis.
    for k in 1..n {
        let (lower, upper) = rows.split_at_mut(k);
        if !upper[0].is_empty() {
            for row in lower.iter().rev() {
                eliminate(&mut upper[0], row, &mut budget)?;
            }
        }
    }
    for trial in 0..=(d - 1) * (d - 2) {
        budget.charge((d * n) as u64)?;
        let w = Q::from_integer(weight(trial).into());
        let mut b = vec![];
        let mut c = Q::one();
        for row in rows[1..].iter().filter(|r| !r.is_empty()) {
            accumulate(&mut b, &c, row);
            c *= &w;
        }
        if height(&b) > 64 {
            return None;
        }
        let mut data = powers(field, &b, &mut budget)?;
        if data.minimal.len() == d + 1 {
            let map = data.echelon.project(p, &mut budget)??;
            return Some((b, data.minimal, map));
        }
    }
    None
}

// For v in the d-dimensional intersection E inside K, each power trace
// over E is its trace over K divided by [K:E]. Thus the characteristic
// polynomial is min(v)^[E:Q(v)]. A simple root proves the full degree
// without constructing the very tall minors of an integer power matrix.
fn primitive_polynomial(
    field: &Generator,
    v: &[Q],
    d: usize,
    budget: &mut Meter,
) -> Option<Option<Poly>> {
    let n = field.degree();
    if d < 8
        || n as u64 * (height(&field.f) + 1) > 8192
        || field.f.iter().chain(v).any(|c| !c.is_integer())
    {
        let minimal = powers(field, v, budget)?.minimal;
        return Some((minimal.len() == d + 1).then_some(minimal));
    }
    let trace_bits = n as u64 * (height(&field.f) + 1);
    budget.charge((n * n) as u64 * (1 + trace_bits.div_ceil(64)))?;
    let traces = join::sums(&field.f, n - 1);
    checked(&traces)?;
    if traces.iter().any(|c| !c.is_integer()) {
        return None;
    }
    let mut cols = vec![vec![Q::zero(); n]];
    cols[0][0] = Q::one();
    let mut moments = vec![Q::from_integer(d.into())];
    for j in 1..=d {
        let p = budget.multiply(field, &cols[j - 1], v)?;
        checked(&p)?;
        if p.iter().any(|c| !c.is_integer()) {
            return None;
        }
        budget.keep(&p)?;
        let trace = p
            .iter()
            .zip(&traces)
            .map(|(x, y)| x.numer() * y.numer())
            .sum::<BigInt>();
        let (t, rem) = trace.div_rem(&BigInt::from(n / d));
        if !rem.is_zero() || (1 + t.bits().div_ceil(j as u64)) * d as u64 > 65536 {
            return None;
        }
        cols.push(p);
        moments.push(Q::from_integer(t));
    }
    budget.charge((d * d + 3 * d * n) as u64 * (1 + height(&moments).div_ceil(64)))?;
    let h = join::from_sums(&moments);
    checked(&h)?;
    let mut value = vec![BigInt::zero(); n];
    let mut derivative = vec![BigInt::zero(); n];
    for (j, c) in h.iter().enumerate() {
        if !c.is_integer() {
            return None;
        }
        if c.is_zero() {
            continue;
        }
        let slope = c.numer() * j;
        for i in 0..n {
            value[i] += c.numer() * cols[j][i].numer();
            if j > 0 {
                derivative[i] += &slope * cols[j - 1][i].numer();
            }
        }
    }
    if value.iter().any(|x| !x.is_zero()) {
        return None;
    }
    Some(derivative.iter().any(|x| !x.is_zero()).then_some(h))
}

fn primitive_element(
    field: &Generator,
    basis: &[CommonImage],
    columns: &[Poly],
    budget: &mut Meter,
) -> Option<(CommonImage, Poly)> {
    let start = usize::from(basis.len() > 1);
    // Fix one embedding. Any nonprimitive value has the same image
    // under another embedding. For each of the d-1 other embeddings
    // equality is a nonzero polynomial of degree <= d-2 in k because
    // 1,b1,...,b_(d-1) is a basis. One extra test exhausts all bad k.
    let d = basis.len();
    for k in (0..=(d - 1) * d.saturating_sub(2)).map(weight) {
        budget.charge((3 * d * field.degree()) as u64)?;
        let s = Q::from_integer(k.into());
        let (mut left, mut right) = (vec![], vec![]);
        let mut c = Q::one();
        for b in &basis[start..] {
            accumulate(&mut left, &c, &b.left);
            accumulate(&mut right, &c, &b.right);
            checked(&left)?;
            checked(&right)?;
            c *= &s;
        }
        trim(&mut left);
        trim(&mut right);
        checked(&left)?;
        checked(&right)?;
        let mut v = vec![Q::zero(); field.degree()];
        for (c, column) in left.iter().zip(columns) {
            if !c.is_zero() {
                accumulate(&mut v, c, column);
                checked(&v)?;
            }
        }
        if let Some(minimal) = primitive_polynomial(field, &v, d, budget)? {
            return Some((CommonImage { left, right }, minimal));
        }
    }
    None
}

fn compositum(field: &Generator, x: &[Q], y: &[Q], budget: &mut Meter) -> Option<JointEmbedding> {
    // Distinct embeddings of Q(x,y) differ on x or y, hence each
    // excludes at most one weight. Its degree is at most [K:Q].
    for weight in (1..=field.degree()).map(weight) {
        budget.charge(field.degree() as u64)?;
        let mut t = x.to_vec();
        accumulate(&mut t, &Q::from_integer(weight.into()), y);
        checked(&t)?;
        let mut data = powers(field, &t, budget)?;
        // Both preimages are required. Individual field degrees and
        // intersection degree alone do not determine the joint degree.
        if let (Some(left), Some(right)) = (
            data.echelon.project(x, budget)?,
            data.echelon.project(y, budget)?,
        ) {
            return Some(JointEmbedding {
                weight,
                minimal: data.minimal,
                left,
                right,
            });
        }
    }
    None
}

// Convert the shared radical basis to the same monic right pivots as
// general column elimination. Apply every row operation to both maps.
fn radical_certificate(
    field: &Generator,
    x: &[Q],
    y: &[Q],
    budget: &mut Meter,
) -> Option<IntersectionCertificate> {
    let mut proof = join::radical_sum::certificate(field, x, y)?;
    let mut pivots: Vec<Option<CommonImage>> = vec![None; proof.right_minimal.len() - 1];
    for mut row in proof.basis {
        loop {
            let c = row.right.last()?.clone();
            let i = row.right.len() - 1;
            budget.charge(
                (row.left.len() + row.right.len()) as u64
                    * (1 + (height(&row.left) + height(&row.right)).div_ceil(64)),
            )?;
            if let Some(pivot) = pivots.get(i)?.as_ref() {
                accumulate(&mut row.left, &(-&c), &pivot.left);
                accumulate(&mut row.right, &(-c), &pivot.right);
                trim(&mut row.left);
                trim(&mut row.right);
                checked(&row.left)?;
                checked(&row.right)?;
            } else {
                for x in row.left.iter_mut().chain(&mut row.right) {
                    *x /= &c;
                }
                pivots[i] = Some(row);
                break;
            }
        }
    }
    proof.basis = pivots.into_iter().flatten().collect();
    let all = [
        &proof.left_minimal,
        &proof.right_minimal,
        &proof.minimal,
        &proof.joint.minimal,
        &proof.joint.left,
        &proof.joint.right,
    ];
    for p in all.into_iter().chain(
        proof
            .basis
            .iter()
            .chain([&proof.primitive])
            .flat_map(|b| [&b.left, &b.right]),
    ) {
        checked(p)?;
        budget.keep(p)?;
    }
    Some(proof)
}

fn certify(
    field: &Arc<Generator>,
    x: Poly,
    y: Poly,
    budget: &mut Meter,
) -> Option<IntersectionCertificate> {
    if matches!(field.degree(), 64 | 128) {
        let mut candidate = Meter {
            work: budget.work,
            storage: budget.storage,
        };
        if let Some(proof) = radical_certificate(field, &x, &y, &mut candidate) {
            return Some(proof);
        }
    }
    let base = field.minimal().or_else(|| {
        integer::prove_irreducible(&field.f, &field.lo, &field.hi).then(|| field.clone())
    })?;
    check_reduction(&base, (2 * base.degree() - 2).max(field.degree() - 1))?;
    let x = base.reduced(x);
    let y = base.reduced(y);
    checked(&x)?;
    checked(&y)?;
    let a = powers(&base, &x, budget)?;
    let b = powers(&base, &y, budget)?;
    let basis = intersection(base.degree(), &a.columns, &b.columns, budget)?;
    let (primitive, minimal) = primitive_element(&base, &basis, &a.columns, budget)?;
    let joint = compositum(&base, &x, &y, budget)?;
    Some(IntersectionCertificate {
        left_minimal: a.minimal,
        right_minimal: b.minimal,
        basis,
        primitive,
        minimal,
        joint,
    })
}

/// Prove the intersection and compositum of two real alg(...) literals.
/// Each literal may use a nontrivial coordinate map. The resulting
/// certificate concerns those values, not their ambient generators.
pub fn intersection_certificate(
    left: &str,
    right: &str,
) -> Result<IntersectionCertificate, String> {
    fn parse(source: &str) -> Result<(Arc<Generator>, Poly), String> {
        crate::check_scalar_size(source.len())?;
        let body = source
            .strip_prefix("alg(")
            .and_then(|s| s.strip_suffix(')'))
            .ok_or(INVALID)?;
        Generator::parse(body)
    }
    let (a, u) = parse(left)?;
    let (b, v) = parse(right)?;
    let joined = Generator::joined(&a, &b)?;
    let field = &joined.field;
    check_reduction(field, 2 * field.degree() - 2).ok_or(LIMIT)?;
    let mut budget = Meter {
        work: 64_000_000,
        storage: 64_000_000,
    };
    let mut compose = |p: &[Q], image: &[Q]| -> Option<Poly> {
        checked(p)?;
        checked(image)?;
        if image == field.reduced(vec![Q::zero(), Q::one()]) {
            return Some(p.to_vec());
        }
        let mut value = vec![Q::zero(); field.degree()];
        for c in p.iter().rev().skip_while(|c| c.is_zero()) {
            value = budget.multiply(field, &value, image)?;
            value[0] += c;
            checked(&value)?;
        }
        Some(value)
    };
    let x = compose(&u, &joined.left).ok_or(LIMIT)?;
    let y = compose(&v, &joined.right).ok_or(LIMIT)?;
    certify(&joined.field, x, y, &mut budget).ok_or_else(|| LIMIT.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn primitive_search_survives_fifteen_consecutive_proper_subfields() {
        // K=Q(z), z^32=2. Together with 1, the 31 coefficients of
        // P(t) = sum_{i<15} t^i z^(2i+2) + prod_{j=-7..7}(t-j)
        //        * sum_{i<16} t^i z^(2i+1)
        // form a basis by triangularity in even then odd exponents.
        // Every t in [-7,7] gives a value in the proper field Q(z^2).
        let mut f = vec![Q::zero(); 33];
        f[0] = Q::from_integer((-2).into());
        f[32] = Q::one();
        let field = Generator {
            f,
            lo: Q::one(),
            hi: Q::from_integer(2.into()),
            extended: true,
        };
        let mut p = vec![Q::one()];
        for j in -7i32..=7 {
            p = product(&p, &[Q::from_integer((-j).into()), Q::one()]);
        }
        let mut columns = vec![vec![Q::zero(); 32]; 32];
        for (i, v) in columns.iter_mut().enumerate() {
            v[i] = Q::one();
        }
        let mut maps = vec![vec![Q::zero(); 32]; 32];
        maps[0][0] = Q::one();
        for i in 0..15 {
            maps[i + 1][2 * i + 2] = Q::one();
        }
        for i in 0..16 {
            for (j, v) in p.iter().enumerate() {
                maps[i + j + 1][2 * i + 1] = v.clone();
            }
        }
        let basis = maps
            .into_iter()
            .map(|left| CommonImage {
                right: left.clone(),
                left,
            })
            .collect::<Vec<_>>();
        let mut budget = Meter {
            work: 64_000_000,
            storage: 64_000_000,
        };
        let (_, minimal) = primitive_element(&field, &basis, &columns, &mut budget).unwrap();
        assert_eq!(minimal.len(), 33);
    }
}
