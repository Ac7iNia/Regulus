//! Optional dense integer input, still returning the ABI v1 JSON result.
//! Zero from the export means "use the general protocol". No approximate
//! output, no partial result on budget failure or on a missing certificate.
use super::{factors, solve_rows, BigInt, Budget, Gaussian, One, Zero, Q};
use crate::matrix::{
    COEFFICIENT_BITS, DENSE_LIMIT, EXTENDED_BYTES, EXTENDED_WORK_LIMIT, LIMIT, WORK_LIMIT,
};
use std::fmt::Write;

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
    let op = words.next()?;
    let n = words.next()? as usize;
    let w = words.next()? as usize;
    let d = i64::from(words.next()?);
    let e = i64::from(words.next()?);
    if !(1..=5).contains(&op)
        || !(32..=DENSE_LIMIT).contains(&n)
        || w > DENSE_LIMIT
        || (op >= 4) != (w != 0)
        || d.abs() > 128
        || e.abs() > 128
        || words.len() != n * (n + w)
    {
        return None;
    }
    let mut read = |width| -> Option<Vec<Vec<i64>>> {
        (0..n)
            .map(|_| {
                words
                    .by_ref()
                    .take(width)
                    .map(|x| (x.unsigned_abs() < 1 << 27).then_some(i64::from(x)))
                    .collect()
            })
            .collect()
    };
    let a = read(n)?;
    // Same dispatch boundary as matrices::construct for a sparse support.
    if n > LIMIT && a.iter().flatten().filter(|&&x| x != 0).count() * 8 <= n * n {
        return None;
    }
    if op <= 2 {
        let factors = factors::factor(&a)?;
        let (number, unit) = if op == 1 {
            (BigInt::from(n), 0)
        } else {
            (factors.determinant(), n as i64 * d)
        };
        if unit.abs() > 1024 {
            return None;
        }
        let z = Gaussian::real(number).value(BigInt::one()).ok()?;
        return serde_json::to_vec(&crate::protocol::exact(crate::protocol::measure(z, unit))).ok();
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
    if op == 5 {
        let b = read(w)?;
        let mut row = vec![0i64; w];
        // |Aij|, |Bij| < 2^27 and n <= 256, hence every partial sum fits i64.
        return encode(n, width, dimension, false, |i, j, s| {
            if j == 0 {
                row.fill(0);
                for (&x, source) in a[i].iter().zip(&b) {
                    if x != 0 {
                        for (out, &y) in row.iter_mut().zip(source) {
                            *out += x * y;
                        }
                    }
                }
            }
            write!(s, "{}", row[j]).ok()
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
    encode(n, width, dimension, op == 4, |i, j, s| {
        let x = &values[i][j];
        if x.is_zero() {
            s.push('0');
            return Some(());
        }
        let q = Q::new(x.clone(), den.clone());
        if q.numer().bits().max(q.denom().bits()) > COEFFICIENT_BITS {
            return None;
        }
        write!(s, "{q}").ok()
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
