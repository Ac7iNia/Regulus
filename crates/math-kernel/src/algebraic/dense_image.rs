//! Bounded proposal for P(x)=y Q(x) in two selected real embeddings.
//! A small dyadic residual is never used as an equality decision.
use super::*;

#[path = "local_image.rs"]
mod local_image;

const BITS: usize = 192;
const MAX_COLUMNS: usize = 20;
const PRIMES: [i64; 12] = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37];

// A simple root of f modulo p lifts to Q_p. Any map in Q[X]/f
// sends it to a root of g. When g is monic and p-integral, that
// image is integral too and must reduce to a root modulo p.
fn incompatible(f: &[Q], g: &[Q]) -> bool {
    let (Some((f, d)), Some((g, e))) = (integer::clear(f), integer::clear(g)) else {
        return false;
    };
    PRIMES.into_iter().any(|p| {
        let root = |poly: &[BigInt], simple: bool| {
            let coefficients = poly
                .iter()
                .rev()
                .map(|v| (v % p).to_i64().unwrap())
                .collect::<Vec<_>>();
            (0..p).any(|x| {
                let (v, derivative) = coefficients
                    .iter()
                    .fold((0, 0), |(v, t), c| ((v * x + c) % p, (t * x + v) % p));
                v == 0 && (!simple || derivative != 0)
            })
        };
        !(&d % p).is_zero() && !(&e % p).is_zero() && !root(&g, false) && root(&f, true)
    })
}

// An independent sufficient certificate of irreducibility is needed
// before a global obstruction can exclude the legacy local search.
fn eisenstein(f: &[Q]) -> bool {
    let Some((coefficients, lead)) = integer::clear(f) else {
        return false;
    };
    PRIMES.into_iter().any(|p| {
        !(&lead % p).is_zero()
            && !(&coefficients[0] % (p * p)).is_zero()
            && coefficients[..f.len() - 1]
                .iter()
                .all(|c| (c % p).is_zero())
    })
}

// Round down on a fixed grid regardless of previously cached refinements.
fn sample(g: &Generator) -> Option<BigInt> {
    let width = &g.hi - &g.lo;
    let extra = width.numer().bits().saturating_sub(width.denom().bits());
    if extra > 512 {
        return None;
    }
    let (lo, hi) = g.refine(BITS + extra as usize + 4)?;
    let floor = |q: &Q| (q.numer() << BITS).div_floor(q.denom());
    let a = floor(&lo);
    let b = floor(&hi);
    if a == b {
        return Some(a);
    }
    if &b - &a != BigInt::one() {
        return None;
    }
    let t = Q::new(b.clone(), BigInt::one() << BITS);
    Some(if g.sign(&[-t, Q::one()]) == Ordering::Less {
        a
    } else {
        b
    })
}

// PSLQ on either the original 1,...,x^7,y,xy,x²y or a trace-centered
// basis. Each value remains the dot product of its integer row with
// the original dyadic samples. Six to the nineteenth fits in i64.
struct Proposal {
    h: Vec<Vec<BigInt>>,
    rows: Vec<Vec<i64>>,
    values: Vec<BigInt>,
}
impl Proposal {
    fn new(x: BigInt, y: BigInt) -> Option<Self> {
        let unit = BigInt::one() << BITS;
        if x.abs() > (&unit << 4usize)
            || x.abs() < (&unit >> 16usize)
            || y.abs() > (&unit << 20usize)
            || y.abs() < (&unit >> 64usize)
        {
            return None;
        }
        let mut values = vec![unit.clone()];
        for i in 1..8 {
            values.push(&values[i - 1] * &x / &unit);
        }
        for i in 0..3 {
            values.push(&values[i] * &y / &unit);
        }
        Self::from_values(values)
    }

    fn from_values(values: Vec<BigInt>) -> Option<Self> {
        let size = values.len();
        if !(2..=MAX_COLUMNS).contains(&size) || values.last()?.is_zero() {
            return None;
        }
        let mut norms = vec![BigInt::zero(); size];
        let mut sum = BigInt::zero();
        for i in (0..size).rev() {
            sum += &values[i] * &values[i];
            norms[i] = sum.sqrt();
        }
        let mut h = vec![vec![BigInt::zero(); size - 1]; size];
        let mut rows = vec![vec![0; size]; size];
        for i in 0..size {
            rows[i][i] = 1;
            for j in 0..i {
                h[i][j] = (-&values[i] * &values[j] << BITS) / (&norms[j] * &norms[j + 1]);
            }
            if i + 1 < size {
                h[i][i] = (&norms[i + 1] << BITS) / &norms[i];
            }
        }
        Some(Self { h, rows, values })
    }

    fn reduce(&mut self, i: usize, j: usize) -> Option<()> {
        let p = &self.h[i][j];
        let q = &self.h[j][j];
        if q.is_zero() {
            return None;
        }
        if (p.abs() << 1usize) < q.abs() {
            return Some(());
        }
        let t = (((p << 1usize) + if p.sign() == q.sign() { q.clone() } else { -q })
            / (q << 1usize))
            .to_i64()?;
        if t.unsigned_abs() >= 1 << 24 {
            return None;
        }
        for k in 0..=j {
            let delta = &self.h[j][k] * t;
            self.h[i][k] -= delta;
            if self.h[i][k].bits() > 256 {
                return None;
            }
        }
        let delta = &self.values[i] * t;
        self.values[j] += delta;
        for k in 0..self.values.len() {
            let c = t
                .checked_mul(self.rows[i][k])?
                .checked_add(self.rows[j][k])?;
            if c.unsigned_abs() >= 1 << 48 {
                return None;
            }
            self.rows[j][k] = c;
        }
        Some(())
    }

    fn candidate(self) -> Option<(Poly, Poly)> {
        let row = self.relation(768)?;
        let mut p: Poly = row[..8]
            .iter()
            .map(|&a| Q::from_integer(a.into()))
            .collect();
        let mut q: Poly = row[8..]
            .iter()
            .map(|&b| Q::from_integer((-b).into()))
            .collect();
        trim(&mut p);
        trim(&mut q);
        (!p.is_empty() && !q.is_empty()).then_some((p, q))
    }

    fn relation(mut self, steps: usize) -> Option<Vec<i64>> {
        let size = self.values.len();
        for i in 1..size {
            for j in (0..i).rev() {
                self.reduce(i, j)?;
            }
        }
        let weight = |i: usize| 6i64.pow(i as u32) * 5i64.pow((size - 1 - i) as u32);
        for _ in 0..steps {
            if let Some(i) = self.values.iter().position(|v| v.bits() <= 48) {
                let row = &self.rows[i];
                if row.iter().any(|v| v.unsigned_abs() >= 1 << 15) {
                    return None;
                }
                return Some(row.clone());
            }
            let mut j = 0;
            for i in 1..size - 1 {
                if self.h[i][i].abs() * weight(i) > self.h[j][j].abs() * weight(j) {
                    j = i;
                }
            }
            self.h.swap(j, j + 1);
            self.rows.swap(j, j + 1);
            self.values.swap(j, j + 1);
            if j < size - 2 {
                let a = self.h[j][j].clone();
                let b = self.h[j][j + 1].clone();
                let r = (&a * &a + &b * &b).sqrt();
                if r.is_zero() {
                    return None;
                }
                for row in &mut self.h[j..] {
                    let u = (&row[j] * &a + &row[j + 1] * &b) / &r;
                    let v = (&row[j + 1] * &a - &row[j] * &b) / &r;
                    row[j] = u;
                    row[j + 1] = v;
                }
            }
            for i in j + 1..size {
                for k in (0..i.min(j + 2)).rev() {
                    self.reduce(i, k)?;
                }
            }
        }
        None
    }
}

impl Generator {
    // Sparse maps are verified at the selected root. A local obstruction
    // elsewhere only rules them out when the source is irreducible.
    pub(super) fn excludes_sparse_image(&self, child: &Self) -> bool {
        self.degree() == child.degree()
            && self.degree() <= 64
            && self.degree() * child.degree() > EXTENDED_JOIN_LIMIT
            && eisenstein(&self.f)
            && incompatible(&self.f, &child.f)
    }

    pub(super) fn filtered_image(&self, child: &Self) -> Option<Poly> {
        if self.degree() > 64 || self.degree() * child.degree() <= EXTENDED_JOIN_LIMIT {
            return self.short_fractional_image(child);
        }
        if incompatible(&self.f, &child.f) {
            if self.degree() == child.degree() && eisenstein(&self.f) {
                return None;
            }
            return self.short_fractional_image(child);
        }
        self.short_fractional_image(child)
            .or_else(|| self.dense_image(child))
            .or_else(|| {
                (self.degree() == child.degree())
                    .then(|| self.trace_image(child))
                    .flatten()
            })
    }

    // For f=H(P) and U=P(x), Tr(y)=sum c_i Tr(U^i) determines c_0.
    // Search for the remaining coefficients in the m-dimensional basis
    // m*U^i-Tr(U^i), m*y-Tr(y). The trace is only a proposal: check the
    // full original equation and the selected embedding after composition.
    pub(in super::super) fn trace_image(&self, child: &Self) -> Option<Poly> {
        let (n, m) = (self.degree(), child.degree());
        if !(2..=MAX_COLUMNS).contains(&m)
            || n > 64
            || n * m <= EXTENDED_JOIN_LIMIT
            || n % m != 0
            || !small(&self.f, INPUT_BITS)
            || !small(&child.f, INPUT_BITS)
            || incompatible(&self.f, &child.f)
        {
            return None;
        }
        let (p, h) = if n == m {
            (vec![Q::zero(), Q::one()], self.f.clone())
        } else {
            decomposition(&self.f, m)?
        };
        if h.len() != m + 1 {
            return None;
        }
        let unit = BigInt::one() << BITS;
        let fixed = |q: &Q| (q.numer() << BITS) / q.denom();
        let x = sample(self)?;
        if x.abs() > (&unit << 4usize) {
            return None;
        }
        let u = p
            .iter()
            .rev()
            .fold(BigInt::zero(), |v, a| v * &x / &unit + fixed(a));
        if u.is_zero() || u.abs() > (&unit << 4usize) {
            return None;
        }
        let traces = sums(&h, m - 1);
        if !small(&traces, 512) {
            return None;
        }
        let mut t = u.clone();
        let mut values = Vec::with_capacity(m);
        for trace in &traces[1..] {
            values.push(m * &t - fixed(trace));
            t = t * &u / &unit;
        }
        let mut constant = -&child.f[m - 1];
        values.push(m * sample(child)? - fixed(&constant));
        if values.iter().any(|v| v.bits() > BITS as u64 + 28) {
            return None;
        }
        let row = Proposal::from_values(values)?.relation(3072.min(800000 / (m * m)))?;
        if row[m - 1] == 0 {
            return None;
        }
        let mut image = Vec::new();
        for i in (1..m).rev() {
            let a = Q::new(row[i - 1].into(), (-row[m - 1]).into());
            constant -= &a * &traces[i];
            if image.is_empty() {
                image.push(a);
            } else {
                image[0] += a;
            }
            image = product(&image, &p);
            if !small(&image, 512) {
                return None;
            }
        }
        image.resize(n, Q::zero());
        image[0] += constant / integer(m);
        self.checked_image(child, image)
    }

    fn dense_image(&self, child: &Self) -> Option<Poly> {
        let x = sample(self)?;
        if x.abs() > (BigInt::one() << (BITS + 4)) {
            return None;
        }
        let (p, q) = Proposal::new(x, sample(child)?)?.candidate()?;
        if integer::possible_map(&self.f, &child.f, &p, &q) == Some(false) {
            return None;
        }
        let inv = integer::integral_inverse(&self.f, &q)?;
        if !small(&inv, 8192) {
            return None;
        }
        let check = self.mul(&q, &inv);
        if !check[0].is_one() || check[1..].iter().any(|v| !v.is_zero()) {
            return None;
        }
        self.checked_image(child, self.mul(&p, &inv))
    }

    fn checked_image(&self, child: &Self, mut image: Poly) -> Option<Poly> {
        if !small(&image, 8192 / child.degree() as u64)
            || self.compose(&child.f, &image).iter().any(|c| !c.is_zero())
        {
            return None;
        }
        // The original child certificate isolates a single real root.
        image[0] -= &child.lo;
        if self.sign(&image) != Ordering::Greater {
            return None;
        }
        image[0] += &child.lo - &child.hi;
        if self.sign(&image) != Ordering::Less {
            return None;
        }
        image[0] += &child.hi;
        Some(image)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn incompatible_irreducible_pairs_need_no_sparse_root_refinement() {
        for n in [31, 61] {
            let f =
                Generator::checked(&format!("extended;-2,-2,{}1;1;2", "0,".repeat(n - 2))).unwrap();
            let g = Generator::checked(&format!("extended;-3,0,-3,{}1;1;2", "0,".repeat(n - 3)))
                .unwrap();
            for (main, child) in [(&f, &g), (&g, &f)] {
                assert!(eisenstein(&main.f) && incompatible(&main.f, &child.f));
                BRACKETS.with(|c| c.borrow_mut().clear());
                assert!(main.sparse_image(child).is_none());
                assert!(BRACKETS.with(|c| c.borrow().is_empty()));
            }
        }
    }

    #[test]
    fn sparse_maps_remain_local_on_reducible_sources() {
        let f = Generator::checked(&format!(
            "extended;-4,6,-2,{}2,-3,1;101/100;3/2",
            "0,".repeat(13)
        ))
        .unwrap();
        let g = Generator::checked(&format!(
            "extended;-10,6,-2,{}5,-3,1;101/100;3/2",
            "0,".repeat(13)
        ))
        .unwrap();
        // Both selected roots equal 2^(1/16). The source also has simple
        // rational roots, so it cannot send all components to roots of g.
        assert!(incompatible(&f.f, &g.f));
        let image = f.sparse_image(&g).unwrap();
        assert!(f.verifies(&image, &g));
    }

    #[test]
    fn an_obstruction_on_another_component_must_not_cancel_a_local_map() {
        // (X^16-2)(X^2-3X+c). The second factors agree modulo 65537
        // but only the first has roots modulo 3. Both brackets select
        // the positive sixteenth root, whose local map is the identity.
        let generator = |c: i64| {
            Generator::checked(&format!(
                "extended;{},6,-2,{}{c},-3,1;101/100;3/2",
                -2 * c,
                "0,".repeat(13)
            ))
            .unwrap()
        };
        let f = generator(2);
        let g = generator(2 + 65537);
        assert!(incompatible(&f.f, &g.f));
        assert!(!eisenstein(&f.f));
        let image = f.fractional_image(&g).unwrap();
        assert!(f.verifies(&image, &g));
        assert_ne!(f.compose(&g.f, &image), vec![Q::zero(); f.degree()]);
    }

    #[test]
    fn an_eisenstein_source_has_only_the_global_component() {
        let f = Generator::checked(&format!("extended;-2,-2,{}1;1;2", "0,".repeat(15))).unwrap();
        let g = Generator::checked(&format!("extended;-3,0,-3,{}1;1;2", "0,".repeat(14))).unwrap();
        assert!(eisenstein(&f.f));
        assert!(incompatible(&f.f, &g.f));
        assert!(f.fractional_image(&g).is_none());
    }
}
