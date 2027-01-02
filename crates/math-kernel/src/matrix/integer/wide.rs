//! Short certificates for wide Gaussian integer matrices. All residue
//! candidates are checked against the original lifted equations.
use super::{
    clear, cost, BigInt, Budget, Complex, Gaussian, Integer, Matrix, One, Reduction, ToPrimitive,
    Zero, INTERMEDIATE_BITS, Q, TOO_WIDE,
};
use num_traits::Signed;

// A 4000-bit multiple and a nearby multiple often differ by a tiny
// remainder. Bound the Euclidean prefix before the general binary gcd.
fn content_gcd(x: BigInt, y: &BigInt) -> BigInt {
    if x.is_one() || y.is_zero() {
        return x;
    }
    if x.is_zero() {
        return y.abs();
    }
    let (mut a, mut b) = (x, y.abs());
    for _ in 0..16 {
        if b.is_zero() {
            return a;
        }
        if b.is_one() {
            return b;
        }
        (a, b) = (b.clone(), a % b);
    }
    a.gcd(&b)
}

// If a line has too many independent denominators, avoid its LCM.
// Reduce every exact term and bound each partial sum before proceeding.
pub(super) fn product(a: &Matrix, b: &Matrix) -> Result<Matrix, String> {
    let mut work = Budget::dense(a, Some(b));
    let mut rows = Vec::new();
    for row in &a.rows {
        let mut cells = Vec::new();
        for j in 0..b.shape().1 {
            let (mut re, mut im) = (Q::zero(), Q::zero());
            for (x, y) in row.iter().zip(&b.rows) {
                let y = &y[j];
                if x.is_zero() || y.is_zero() {
                    continue;
                }
                let l = clear(std::iter::once(x))?;
                let r = clear(std::iter::once(y))?;
                let z = l.cells[0].product(&r.cells[0], &mut work)?;
                let d = l.denominator * r.denominator;
                re += Q::new(z.re, d.clone());
                im += Q::new(z.im, d);
                if [&re, &im]
                    .iter()
                    .any(|q| q.numer().bits().max(q.denom().bits()) > INTERMEDIATE_BITS)
                {
                    return Err(TOO_WIDE.into());
                }
            }
            let z = Complex {
                re: re.into(),
                im: im.into(),
            };
            cost(&z)?;
            cells.push(z);
        }
        rows.push(cells);
    }
    Ok(Matrix { rows })
}

pub(super) fn wide(a: &[Vec<Gaussian>]) -> bool {
    a.iter().flatten().any(|z| z.bits() >= 256)
}

// Removing row and column content prevents unrelated factors from
// appearing in every minor. A = D C diag(c), B = D E diag(1/s).
// Every nonzero of RHS j belongs to a row whose factor divides s[j].
pub(super) fn remove_content(a: &mut [Vec<Gaussian>], n: usize) -> Vec<BigInt> {
    let width = a[0].len();
    let mut c = vec![BigInt::one(); width];
    for j in 0..n {
        let mut d = BigInt::zero();
        for row in a.iter() {
            d = content_gcd(content_gcd(d, &row[j].re), &row[j].im);
            if d.is_one() {
                break;
            }
        }
        if d > BigInt::one() {
            for row in a.iter_mut() {
                row[j].re /= &d;
                row[j].im /= &d;
            }
            c[j] = d;
        }
    }
    let factors: Vec<_> = a
        .iter()
        .map(|row| {
            let mut d = BigInt::zero();
            for z in &row[..n] {
                d = content_gcd(content_gcd(d, &z.re), &z.im);
                if d.is_one() {
                    break;
                }
            }
            d.max(BigInt::one())
        })
        .collect();
    if factors.iter().all(One::is_one) {
        return c;
    }
    let mut s = c.clone();
    for j in n..width {
        for (row, d) in a.iter().zip(&factors) {
            if !row[j].zero() {
                s[j] = s[j].lcm(d);
                if s[j].bits() > INTERMEDIATE_BITS {
                    return c;
                }
            }
        }
        for (row, d) in a.iter().zip(&factors) {
            if !row[j].zero() {
                let k = &s[j] / d;
                if (&row[j].re * &k).bits().max((&row[j].im * &k).bits()) > INTERMEDIATE_BITS {
                    return c;
                }
            }
        }
    }
    for (row, d) in a.iter_mut().zip(factors) {
        for (j, z) in row.iter_mut().enumerate() {
            if z.zero() {
                continue;
            }
            if j < n {
                z.re /= &d;
                z.im /= &d;
            } else {
                let k = &s[j] / &d;
                z.re *= &k;
                z.im *= &k;
            }
        }
    }
    s
}

pub(super) fn restore(
    mut z: Gaussian,
    mut d: BigInt,
    scales: Option<&[BigInt]>,
    n: usize,
    p: usize,
    j: usize,
) -> Result<Complex, String> {
    if let Some(s) = scales {
        if j < n {
            z.re *= &s[j];
            z.im *= &s[j];
        } else {
            d *= &s[j];
        }
        d *= &s[p];
    }
    z.value(d)
}

// 2^19-1 is prime, 3 mod 4. The image is therefore a field with basis
// (1,i); unlike a split projection, it retains both components. Products
// and sums fit in 41 bits in both implementations.
const P: i64 = 524287;
#[derive(Clone, Copy)]
struct Residue(i64, i64);

fn euclid(x: i64, threshold: i64) -> (i64, i64) {
    let (mut a, mut b, mut r, mut s) = (P, x.rem_euclid(P), 0, 1);
    while b > threshold {
        let k = a / b;
        (a, b) = (b, a - k * b);
        (r, s) = (s, r - k * s);
    }
    (b, s)
}

impl Residue {
    fn new(z: &Gaussian) -> Option<Self> {
        Some(Self((&z.re % P).to_i64()?, (&z.im % P).to_i64()?))
    }
    fn zero(self) -> bool {
        self.0 == 0 && self.1 == 0
    }
    fn inverse(self) -> Self {
        let Self(x, y) = self;
        let (_, d) = euclid(x * x + y * y, 1);
        Self(x * d % P, -y * d % P)
    }
    fn product(self, b: Self) -> Self {
        Self(
            (self.0 * b.0 - self.1 * b.1) % P,
            (self.0 * b.1 + self.1 * b.0) % P,
        )
    }
    fn recover(self) -> Option<Complex> {
        let component = |x| {
            let (n, d) = euclid(x, 511);
            (d.abs() <= 511).then(|| Q::new(n.into(), d.into()).into())
        };
        Some(Complex {
            re: component(self.0)?,
            im: component(self.1)?,
        })
    }
}

pub(super) fn witness(
    a: &[Vec<Gaussian>],
    n: usize,
    rank_only: bool,
    scales: &[BigInt],
    work: &mut Budget,
) -> Option<Reduction> {
    let (m, width) = (a.len(), a[0].len());
    if (2 * m * n * width) as u64 >= work.0 {
        return None;
    }
    let mut image = a
        .iter()
        .map(|r| r.iter().map(Residue::new).collect::<Option<Vec<_>>>())
        .collect::<Option<Vec<_>>>()?;
    let mut pivots = Vec::new();
    for j in 0..n {
        let k = pivots.len();
        if k == m {
            break;
        }
        let Some(t) = (k..m).find(|&i| !image[i][j].zero()) else {
            continue;
        };
        image.swap(k, t);
        let (before, rest) = image.split_at_mut(k);
        let (pivot, after) = rest.split_first_mut()?;
        let inv = pivot[j].inverse();
        work.charge(2 * (width - j) as u64).ok()?;
        for z in &mut pivot[j..] {
            *z = z.product(inv);
        }
        for row in before.iter_mut().chain(after) {
            let f = row[j];
            if f.zero() {
                continue;
            }
            work.charge(2 * (width - j) as u64).ok()?;
            for (x, y) in row[j..].iter_mut().zip(&pivot[j..]) {
                let q = y.product(f);
                *x = Residue((x.0 - q.0) % P, (x.1 - q.1) % P);
            }
        }
        pivots.push(j);
    }
    let rank = pivots.len();
    let mut rows = Vec::new();
    if !rank_only || rank != m.min(n) {
        rows = vec![vec![Complex::zero(); width]; m];
        for (i, &p) in pivots.iter().enumerate() {
            rows[i][p] = Complex::one();
        }
        for j in (0..width).filter(|j| !pivots.contains(j)) {
            let candidate = image[..rank]
                .iter()
                .map(|r| r[j].recover())
                .collect::<Option<Vec<_>>>()?;
            let q = clear(candidate.iter()).ok()?;
            let d = Gaussian::real(q.denominator);
            // A_P is independent by its full modular rank. A_P R=[A|B]
            // then proves the upper bound and all affine equations.
            for row in a {
                let mut difference = row[j].product(&d, work).ok()?;
                for (&p, z) in pivots.iter().zip(&q.cells) {
                    difference.subtract(row[p].product(z, work).ok()?);
                }
                if !difference.zero() {
                    return None;
                }
            }
            for (i, (&p, z)) in pivots.iter().zip(q.cells).enumerate() {
                if !z.zero() {
                    rows[i][j] = restore(z, d.re.clone(), Some(scales), n, p, j).ok()?;
                }
            }
        }
    }
    Some(Reduction {
        pivots,
        det: Complex::zero(),
        rows,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn modular_fraction_must_hold_in_every_original_row() {
        let h = (BigInt::one() << 4200usize) + 1;
        let mut a = vec![
            vec![
                Gaussian::real(&h * 15),
                Gaussian {
                    re: &h * 5,
                    im: &h * 6,
                },
            ],
            vec![
                Gaussian::real(15.into()),
                Gaussian {
                    re: 5.into(),
                    im: 6.into(),
                },
            ],
        ];
        let scales = [BigInt::one(), BigInt::one()];
        let reduce = |a: &[Vec<Gaussian>]| witness(a, 1, false, &scales, &mut Budget(5000));
        let result = reduce(&a).unwrap();
        assert_eq!(result.rows[0][1], Complex::parse("1/3", "2/5").unwrap());
        a[1][1].im += P;
        assert!(reduce(&a).is_none());
    }

    #[test]
    fn scaled_pivot_and_free_columns_restore_both_orientations() {
        let mut a = vec![
            vec![
                Gaussian::real(6.into()),
                Gaussian::real(14.into()),
                Gaussian::real(1.into()),
            ],
            vec![
                Gaussian::real(9.into()),
                Gaussian::real(21.into()),
                Gaussian::real(0.into()),
            ],
        ];
        let s = remove_content(&mut a, 2);
        assert_eq!(s, vec![3.into(), 7.into(), 2.into()]);
        assert_eq!(
            restore(Gaussian::real(1.into()), 1.into(), Some(&s), 2, 0, 1).unwrap(),
            Complex::parse("7/3", "0").unwrap()
        );
        assert_eq!(
            restore(Gaussian::real(1.into()), 1.into(), Some(&s), 2, 0, 2).unwrap(),
            Complex::parse("1/6", "0").unwrap()
        );
    }
}
