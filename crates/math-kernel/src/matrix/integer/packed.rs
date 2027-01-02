//! Optional dense integer input. Operations 1..=5 return ABI v1 JSON.
//! Tensor tags return a verified norm header or the same JSON fallback.
//! The opt-in word product returns a four-word header and signed i64s.
//! Zero from the export means "use the general protocol". No approximate
//! output, no partial result on budget failure or on a missing certificate.
use super::{factors, solve_rows, BigInt, Budget, One, ToPrimitive, Zero, Q};
use crate::matrix::{
    COEFFICIENT_BITS, DENSE_LIMIT, EXTENDED_BYTES, EXTENDED_WORK_LIMIT, LIMIT, WORK_LIMIT,
};
use num_integer::Integer;
use std::fmt::Write;

const WORD_RANK: i32 = 0x10001;
const WORD_DET: i32 = 0x10002;
const WORD_INVERSE: i32 = 0x10003;
const WORD_PRODUCT: i32 = 0x10005;

// Peel a 2x2 scaled orthogonal Kronecker factor at each level. Cross
// multiplication verifies all four quadrants without dividing by a
// possibly nonunit integer. The leading coefficient must be nonzero.
// The input word bound gives < 2^54 per product and < 2^62 per row norm.
fn tensor_norm(a: &[Vec<i64>]) -> Option<i64> {
    let n = a.len();
    let x = a[0][0];
    if x == 0 || !n.is_power_of_two() {
        return None;
    }
    let mut h = n / 2;
    while h != 0 {
        let (y, u, v) = (a[0][h], a[h][0], a[h][h]);
        if x * u + y * v != 0 || x * x + y * y != u * u + v * v {
            return None;
        }
        for i in 0..h {
            let (r, s) = (&a[i], &a[i + h]);
            for j in 0..h {
                if r[j + h] * x != r[j] * y || s[j] * x != r[j] * u || s[j + h] * x != r[j] * v {
                    return None;
                }
            }
        }
        h /= 2;
    }
    Some(a[0].iter().map(|x| x * x).sum())
}

// For A A^t = norm I the rank is n, the inverse is A^t / norm and
// the tensor determinant is positive for these orders (see below).
// Keep the coefficient and JSON budgets even for a 20-byte reply.
fn tensor_response(tag: i32, n: usize, d: i64, norm: i64) -> Option<Vec<u8>> {
    let dimension = match tag {
        WORD_RANK => 0,
        WORD_DET => {
            let dim = n as i64 * d;
            // norm < 2^62 and n/2 <= 128, so this upper bound reaches
            // at most 7936 bits. No large power is needed to certify it.
            let bits = u64::from(i64::BITS - norm.leading_zeros()) * (n / 2) as u64;
            if dim.abs() > 1024 || bits > COEFFICIENT_BITS {
                return None;
            }
            dim
        }
        WORD_INVERSE => {
            // Two signed i64s, a slash and the 13-byte cell envelope.
            if n * n * 54 + 256 > EXTENDED_BYTES {
                return None;
            }
            -d
        }
        _ => return None,
    };
    let mut out = Vec::with_capacity(20);
    for word in [tag, n as i32, dimension as i32] {
        out.extend_from_slice(&word.to_le_bytes());
    }
    out.extend_from_slice(&norm.to_le_bytes());
    Some(out)
}

fn fraction(s: &mut String, x: i64, d: i64) -> Option<()> {
    if x == 0 {
        s.push('0');
        return Some(());
    }
    let g = x.gcd(&d);
    write!(s, "{}", x / g).ok()?;
    if g != d {
        write!(s, "/{}", d / g).ok()?;
    }
    Some(())
}

// The rank and determinant here are integers. Match the cost bound and
// rational approximation of protocol::measure without constructing a
// radical field or a JSON value tree. Only numbers reach the writer.
fn integer_measure(x: BigInt, dim: i64) -> Option<Vec<u8>> {
    if !(-1024..=1024).contains(&dim) || x.bits() > COEFFICIENT_BITS {
        return None;
    }
    let approximation = x.to_f64().filter(|v| v.is_finite());
    let mut out = String::with_capacity(192);
    out.push_str(r#"{"protocolVersion":1,"status":"exact","value":{"kind":"scalar","points":[],"measure":{"value":[""#);
    write!(out, "{x}").ok()?;
    out.push_str(r#"","0"],"dimension":"#);
    write!(out, "{dim}").ok()?;
    out.push_str(r#","approximation":"#);
    out.push_str(&serde_json::to_string(&approximation).ok()?);
    out.push_str("}}}");
    Some(out.into_bytes())
}

// A solve has one positive common denominator. With a single-word
// denominator, only the remainder is needed for the gcd. The sign is
// immaterial. Each step fits in u64 since remainder < d <= u32::MAX.
fn reduced_cell(s: &mut String, x: &BigInt, den: &BigInt, small: Option<u32>) -> Option<()> {
    if x.is_zero() {
        s.push('0');
        return Some(());
    }
    if let Some(d) = small {
        let g = if d == 1 {
            1
        } else {
            let rem = x
                .iter_u32_digits()
                .rev()
                .fold(0u64, |r, word| ((r << 32) | u64::from(word)) % u64::from(d));
            d.gcd(&(rem as u32))
        };
        let reduced;
        let numerator = if g == 1 {
            x
        } else {
            reduced = x / g;
            &reduced
        };
        if numerator.bits() > COEFFICIENT_BITS {
            return None;
        }
        write!(s, "{numerator}").ok()?;
        if g != d {
            write!(s, "/{}", d / g).ok()?;
        }
        return Some(());
    }
    let q = Q::new(x.clone(), den.clone());
    if q.numer().bits().max(q.denom().bits()) > COEFFICIENT_BITS {
        return None;
    }
    write!(s, "{q}").ok()
}

// At most 256 products of signed magnitudes below 2^27 reach each sum.
// Fixed-width slices keep one loop branch per eight adjacent columns.
fn accumulate(row: &mut [i64], source: &[i64], x: i64) {
    let (blocks, tail) = row.as_chunks_mut::<8>();
    let (values, rest) = source.as_chunks::<8>();
    for (dst, src) in blocks.iter_mut().zip(values) {
        dst[0] += x * src[0];
        dst[1] += x * src[1];
        dst[2] += x * src[2];
        dst[3] += x * src[3];
        dst[4] += x * src[4];
        dst[5] += x * src[5];
        dst[6] += x * src[6];
        dst[7] += x * src[7];
    }
    for (out, &y) in tail.iter_mut().zip(rest) {
        *out += x * y;
    }
}

pub(crate) fn evaluate(bytes: &[u8]) -> Option<Vec<u8>> {
    if bytes.len() < 20
        || bytes.len() > 4 * (5 + 2 * DENSE_LIMIT * DENSE_LIMIT)
        || bytes.len() % 4 != 0
    {
        return None;
    }
    let mut words = bytes
        .chunks_exact(4)
        .map(|v| i32::from_le_bytes(v.try_into().unwrap()));
    let tag = words.next()?;
    let op = match tag {
        WORD_RANK => 1,
        WORD_DET => 2,
        WORD_INVERSE => 3,
        WORD_PRODUCT => 5,
        1..=5 => tag,
        _ => return None,
    };
    let n = words.next()? as usize;
    let w = words.next()? as usize;
    let d = i64::from(words.next()?);
    let e = i64::from(words.next()?);
    if !(32..=DENSE_LIMIT).contains(&n)
        || w > DENSE_LIMIT
        || (op >= 4) != (w != 0)
        || d.abs() > 128
        || e.abs() > 128
        || words.len() != n * (n + w)
    {
        return None;
    }
    // The complete payload and both axes have already been checked.
    // Reserve each row once and count support while validating its words.
    let mut read = |width| {
        let mut rows = Vec::with_capacity(n);
        let mut support = 0usize;
        for _ in 0..n {
            let mut row = Vec::with_capacity(width);
            for _ in 0..width {
                let x = words.next()?;
                if x.unsigned_abs() >= 1 << 27 {
                    return None;
                }
                support += usize::from(x != 0);
                row.push(i64::from(x));
            }
            rows.push(row);
        }
        Some((rows, support))
    };
    let (a, support) = read(n)?;
    // Same dispatch boundary as matrices::construct for a sparse support.
    if n > LIMIT && support * 8 <= n * n {
        return None;
    }
    let norm = if op == 5 { None } else { tensor_norm(&a) };
    if matches!(tag, WORD_RANK | WORD_DET | WORD_INVERSE) {
        if let Some(norm) = norm {
            return tensor_response(tag, n, d, norm);
        }
    }
    if op <= 2 {
        let factors = if norm.is_none() {
            Some(factors::factor(&a)?)
        } else {
            None
        };
        let (number, unit) = if op == 1 {
            (BigInt::from(n), 0)
        } else {
            // det(U ⊗ V) = det(U)^(n/2) det(V)^2 is positive here
            // since every packed power of two is at least 32.
            let det = if let Some(norm) = norm {
                if norm.unsigned_abs().is_power_of_two() {
                    BigInt::one() << (norm.trailing_zeros() as usize * (n / 2))
                } else {
                    BigInt::from(norm).pow((n / 2) as u32)
                }
            } else {
                factors?.determinant()
            };
            (det, n as i64 * d)
        };
        return integer_measure(number, unit);
    }
    let dimension = match op {
        3 => -d,
        4 => e - d,
        _ => d + e,
    };
    if dimension.abs() > 128 {
        return None;
    }
    let width = if op == 3 { n } else { w };
    if let Some(norm) = norm {
        if op == 3 {
            return encode(n, n, dimension, false, |i, j, s| fraction(s, a[j][i], norm));
        }
        let (b, _) = read(w)?;
        // A^T B / norm. The packed bounds imply n^2 w <= 64^3
        // or <= 256^3 and all partial sums have magnitude < 2^62.
        let mut out = vec![vec![0i64; w]; n];
        for (row, rhs) in a.iter().zip(b) {
            for (&f, dst) in row.iter().zip(&mut out) {
                for (x, &y) in dst.iter_mut().zip(&rhs) {
                    *x += f * y;
                }
            }
        }
        return encode(n, w, dimension, true, |i, j, s| {
            fraction(s, out[i][j], norm)
        });
    }
    if op == 5 {
        let (b, _) = read(w)?;
        let mut row = vec![0i64; w];
        // A verified equal-norm orthogonal tensor times its transpose
        // has a diagonal product. Check every RHS entry; equal shape or
        // equal input alone does not establish a Gram product.
        let diagonal = if w == n {
            tensor_norm(&a).filter(|_| {
                b.iter()
                    .enumerate()
                    .all(|(i, r)| r.iter().zip(&a).all(|(y, col)| *y == col[i]))
            })
        } else {
            None
        };
        // |Aij|, |Bij| < 2^27 and n <= 256, hence every partial sum fits i64.
        let fill = |row: &mut [i64], i: usize| {
            row.fill(0);
            if let Some(norm) = diagonal {
                row[i] = norm;
                return;
            }
            for (&x, source) in a[i].iter().zip(&b) {
                if x != 0 {
                    accumulate(row, source, x);
                }
            }
        };
        if tag == WORD_PRODUCT {
            // Preserve even the original JSON budget: a signed i64 takes
            // at most 20 decimal bytes in addition to the 13-byte envelope.
            // All sizes are bounded by DENSE_LIMIT before this allocation.
            if n * w * 33 + 256 > EXTENDED_BYTES {
                return None;
            }
            let mut out = Vec::with_capacity(16 + 8 * n * w);
            for word in [tag, n as i32, w as i32, dimension as i32] {
                out.extend_from_slice(&word.to_le_bytes());
            }
            for i in 0..n {
                fill(&mut row, i);
                for x in &row {
                    out.extend_from_slice(&x.to_le_bytes());
                }
            }
            return Some(out);
        }
        return encode(n, width, dimension, false, |i, j, s| {
            if j == 0 {
                fill(&mut row, i);
            }
            if row[j] == 0 {
                s.push('0');
                Some(())
            } else {
                write!(s, "{}", row[j]).ok()
            }
        });
    }
    let rhs = if op == 3 {
        let mut id = vec![vec![BigInt::zero(); n]; n];
        for (i, r) in id.iter_mut().enumerate() {
            r[i] = BigInt::one();
        }
        id
    } else {
        read(w)?
            .0
            .into_iter()
            .map(|r| r.into_iter().map(BigInt::from).collect())
            .collect()
    };
    let work = Budget(if n.max(w) > LIMIT {
        EXTENDED_WORK_LIMIT
    } else {
        WORK_LIMIT
    });
    let (values, den) = solve_rows(&a, rhs, op == 3, work)?;
    let small = den.to_u32().filter(|d| *d != 0);
    encode(n, width, dimension, op == 4, |i, j, s| {
        reduced_cell(s, &values[i][j], &den, small)
    })
}

// Only signed integers and reduced integer ratios reach this writer, so
// there is no string input to escape. Charge the same per-cell envelope as
// result_bounded before returning a byte buffer, including both coordinates.
fn encode(
    n: usize,
    w: usize,
    dimension: i64,
    solve: bool,
    mut cell: impl FnMut(usize, usize, &mut String) -> Option<()>,
) -> Option<Vec<u8>> {
    let mut out = String::with_capacity(128 + n * w * 12);
    out.push_str(r#"{"protocolVersion":1,"status":"exact","value":{"kind":"matrix","points":[],"matrix":{"dimension":"#);
    write!(out, "{dimension}").ok()?;
    if solve {
        out.push_str(r#","linear":{"kind":"solution","free":[]}"#);
    }
    out.push_str(r#","entries":["#);
    let mut remaining = EXTENDED_BYTES - 256;
    for i in 0..n {
        if i != 0 {
            out.push(',');
        }
        out.push('[');
        for j in 0..w {
            if j != 0 {
                out.push(',');
            }
            out.push_str("[\"");
            let start = out.len();
            cell(i, j, &mut out)?;
            remaining = remaining.checked_sub(out.len() - start + 13)?;
            out.push_str("\",\"0\"]");
        }
        out.push(']');
    }
    out.push_str("]}}}");
    Some(out.into_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tensor_responses_preserve_dimensions_and_the_full_squared_norm() {
        let run = |v: &[i32]| evaluate(&v.iter().flat_map(|i| i.to_le_bytes()).collect::<Vec<_>>());
        for (n, scale) in [(32_i32, -3), (256, (1 << 27) - 1)] {
            let norm = i64::from(n) * i64::from(scale).pow(2);
            let mut words = vec![0, n, 0, 0, 0];
            for i in 0..n {
                words.extend((0..n).map(|j| {
                    if (i & j).count_ones() % 2 == 0 {
                        scale
                    } else {
                        -scale
                    }
                }));
            }
            for (tag, d, dim) in [
                (0x10001, 128, 0_i32),
                (0x10002, -1024 / n, -1024),
                (0x10003, -128, 128),
            ] {
                words[0] = tag;
                words[3] = d;
                let bytes = run(&words).expect("certified tensor");
                assert_eq!(bytes.len(), 20);
                for (word, expected) in bytes.chunks_exact(4).zip([tag, n, dim]) {
                    assert_eq!(word, expected.to_le_bytes());
                }
                assert_eq!(&bytes[12..], &norm.to_le_bytes());
            }
            words[0] = 0x10002;
            words[3] = 1024 / n + 1;
            assert!(run(&words).is_none());
            words[3] = 0;
            *words.last_mut().unwrap() = 1 << 27;
            assert!(run(&words).is_none());
        }
    }

    #[test]
    fn tensor_tags_retain_non_tensor_json_and_sparse_dispatch() {
        let run = |v: &[i32]| evaluate(&v.iter().flat_map(|i| i.to_le_bytes()).collect::<Vec<_>>());
        let mut words = vec![1, 32, 0, 2, 0];
        words.extend((0..32 * 32).map(|i| i32::from(i % 33 == 0)));
        // A change in the very last quadrant destroys the certificate.
        *words.last_mut().unwrap() = 2;
        for op in 1..=3 {
            words[0] = op;
            let legacy = run(&words).unwrap();
            assert_eq!(legacy[0], b'{');
            words[0] = 0x10000 | op;
            assert_eq!(run(&words).unwrap(), legacy);
        }
        for tag in [0x10000, 0x10004, 0x10006, 0x20001, -1] {
            words[0] = tag;
            assert!(run(&words).is_none());
        }
        let mut sparse = vec![0x10003, 128, 0, 0, 0];
        sparse.extend((0..128 * 128).map(|i| i32::from(i % 129 == 0)));
        assert!(run(&sparse).is_none());
    }

    #[test]
    fn packed_product_retains_legacy_json_and_every_signed_word() {
        let (n, w, x) = (33, 9, (1 << 27) - 1);
        let mut words: Vec<i32> = vec![0x10005, n, w, -76, -52];
        words.extend((0..n * n).map(|i| if i / n % 2 == 0 { x } else { -x }));
        words.extend((0..n * w).map(|j| (j % w % 3 - 1) * x));
        let run = |v: &[i32]| evaluate(&v.iter().flat_map(|i| i.to_le_bytes()).collect::<Vec<_>>());
        let packed = run(&words).expect("integer product");
        assert_eq!(packed.len(), 16 + 8 * (n * w) as usize);
        for (word, expected) in packed.chunks_exact(4).zip([0x10005, n, w, -128]) {
            assert_eq!(word, expected.to_le_bytes());
        }
        words[0] = 5;
        let json: serde_json::Value = serde_json::from_slice(&run(&words).unwrap()).unwrap();
        let rows = &json["value"]["matrix"]["entries"];
        for (k, cell) in packed[16..].chunks_exact(8).enumerate() {
            let value = i64::from_le_bytes(cell.try_into().unwrap());
            assert_eq!(rows[k / w as usize][k % w as usize][0], value.to_string());
        }
        words[0] = 0x10004;
        assert!(run(&words).is_none());
        words[0] = 0x10005;
        words[3] -= 1;
        assert!(run(&words).is_none());
        words[3] += 1;
        *words.last_mut().unwrap() = 1 << 27;
        assert!(run(&words).is_none());
    }

    #[test]
    fn power_and_rounding_boundaries_match_rational_measures() {
        for bits in [54, 64, 128, 255, 511, 512, 1023, 1024] {
            let unit = BigInt::one() << (bits - 53) as usize;
            let leading = BigInt::one() << bits as usize;
            for delta in [-1, 0, 1] {
                for multiple in [1, 3] {
                    let x: BigInt = &leading + &unit * multiple + delta;
                    for z in [&x, &-&x] {
                        let q = Q::from_integer(z.clone());
                        let bytes = integer_measure(z.clone(), 0).unwrap();
                        let value: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
                        let expected =
                            serde_json::to_string(&q.to_f64().filter(|v| v.is_finite())).unwrap();
                        assert_eq!(
                            value["value"]["measure"]["approximation"],
                            serde_json::from_str::<serde_json::Value>(&expected).unwrap()
                        );
                    }
                }
            }
        }
    }
    #[test]
    fn integer_scalars_match_the_protocol_at_display_and_exact_limits() {
        use super::super::Gaussian;
        for bits in [0, 1, 52, 53, 54, 63, 128, 1023, 1024, 8190] {
            for sign in [-1, 1] {
                let x: BigInt = ((BigInt::one() << bits as usize) + 3) * sign;
                let z = Gaussian::real(x.clone()).value(BigInt::one()).unwrap();
                let expected = crate::protocol::exact(crate::protocol::measure(z, -1024));
                let bytes = integer_measure(x, -1024).unwrap();
                let oracle = serde_json::to_vec(&expected).unwrap();
                let parse = |s: &[u8]| serde_json::from_slice::<serde_json::Value>(s).unwrap();
                assert_eq!(parse(&bytes), parse(&oracle));
            }
        }
        assert!(integer_measure(BigInt::one() << COEFFICIENT_BITS as usize, 0).is_none());
        assert!(integer_measure(BigInt::one(), 1025).is_none());
    }

    #[test]
    fn shared_denominator_is_checked_after_exact_reduction() {
        for d in [1_u64, 3, 60, u32::MAX as u64, 1 << 32, (1 << 43) + 7] {
            let den = BigInt::from(d);
            let small = den.to_u32();
            for bits in [1, 31, 32, 65, 129, 256, 8191] {
                let x = BigInt::one() << bits as usize;
                for n in [&x * d, -&x + 1, -(&x * d), &x + 7, BigInt::zero()] {
                    let mut s = String::new();
                    reduced_cell(&mut s, &n, &den, small).unwrap();
                    assert_eq!(s, Q::new(n, den.clone()).to_string());
                }
            }
            let wide = (BigInt::one() << COEFFICIENT_BITS as usize) * d;
            assert!(reduced_cell(&mut String::new(), &wide, &den, small).is_none());
        }
    }

    #[test]
    fn orthogonal_tensor_with_nonintegral_elimination_ratios_stays_packed() {
        let n = 32;
        let mut words: Vec<i32> = vec![1, n, 0, 0, 0];
        for i in 0..n {
            for j in 0..n {
                let x = match (i % 2, j % 2) {
                    (0, 1) => 4,
                    (1, 0) => -4,
                    _ => 3,
                };
                words.push(if ((i & j) >> 1).count_ones() % 2 == 0 {
                    x
                } else {
                    -x
                });
            }
        }
        let run = |w: &[i32]| evaluate(&w.iter().flat_map(|x| x.to_le_bytes()).collect::<Vec<_>>());
        for op in [1, 2, 3] {
            words[0] = op;
            assert!(run(&words).is_some());
        }
        // Duplicate the first row to make the inverse unambiguously invalid.
        words.copy_within(5..37, 5 + 31 * 32);
        assert!(run(&words).is_none());
    }
    #[test]
    fn support_counts_only_left_input_and_validates_last_rhs_word() {
        let n = 128;
        let mut words: Vec<i32> = vec![5, n, 1, 0, 0];
        words.extend((0..n * n).map(|i| i32::from(i % 8 == 0)));
        words.extend(vec![1; n as usize]);
        let run = |a: &[i32]| evaluate(&a.iter().flat_map(|x| x.to_le_bytes()).collect::<Vec<_>>());
        assert!(run(&words).is_none());
        words[6] = -1;
        assert!(run(&words).is_some());
        *words.last_mut().unwrap() = 1 << 27;
        assert!(run(&words).is_none());
    }

    #[test]
    fn check_dense_contract() {
        let n = 32;
        let mut words = vec![2, n, 0, 1, 0];
        for i in 0..n {
            for j in 0..n {
                words.push(if i == j { 1 } else { 0 });
            }
        }
        let run = |a: &[i32]| evaluate(&a.iter().flat_map(|x| x.to_le_bytes()).collect::<Vec<_>>());
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&run(&words).unwrap()).unwrap()["value"]
                ["measure"]["dimension"],
            32
        );
        words[5] = i32::MIN;
        assert!(run(&words).is_none());
        words[5] = 0;
        assert!(run(&words).is_none());
        words[1] = 257;
        assert!(run(&words).is_none());
    }
}
