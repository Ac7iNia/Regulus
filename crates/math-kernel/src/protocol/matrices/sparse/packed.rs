//! Optional extended integer input. Keep the same one-based coordinates,
//! units, exact arithmetic and response limits as the JSON path.
use super::{compute, cost, Complex, Sparse, Value, SPARSE_ENTRIES, SPARSE_LIMIT};
use crate::matrix::EXTENDED_BYTES;
use crate::protocol::{exact, response};
use num_rational::BigRational;

pub(crate) fn evaluate(bytes: &[u8]) -> Option<Vec<u8>> {
    if bytes.len() % 4 != 0 || bytes.len() > 4 * (1 + 2 * (4 + 3 * SPARSE_ENTRIES)) {
        return None;
    }
    let mut words = bytes
        .chunks_exact(4)
        .map(|v| i32::from_le_bytes(v.try_into().unwrap()));
    let tool = match words.next()? {
        1 => "MatrixRank",
        2 => "MatrixDet",
        3 => "MatrixInverse",
        4 => "MatrixSolve",
        5 => "MatrixMultiply",
        _ => return None,
    };
    let mut matrices = Vec::new();
    // The bounded decimal coordinates and signed scalar pair, including
    // punctuation, use under 40 bytes per entry in the expanded request.
    let mut remaining = EXTENDED_BYTES - 1024;
    for _ in 0..super::super::matrix_count(tool) {
        let rows = words.next()? as usize;
        let columns = words.next()? as usize;
        let dimension = i64::from(words.next()?);
        let count = words.next()? as usize;
        if !(1..=SPARSE_LIMIT).contains(&rows)
            || !(1..=SPARSE_LIMIT).contains(&columns)
            || dimension.abs() > 128
            || count > SPARSE_ENTRIES.min(rows * columns)
            || words.len() < 3 * count
        {
            return None;
        }
        remaining = remaining.checked_sub(40 * count)?;
        let mut matrix = Sparse::new(rows, columns);
        let mut seen = vec![0u64; (rows * columns).div_ceil(64)];
        for _ in 0..count {
            let i = words.next()? as usize;
            let j = words.next()? as usize;
            let x = words.next()?;
            if !(1..=rows).contains(&i)
                || !(1..=columns).contains(&j)
                || x.unsigned_abs() >= 1 << 27
            {
                return None;
            }
            let offset = (i - 1) * columns + j - 1;
            let word = &mut seen[offset / 64];
            let mask = 1 << (offset % 64);
            if *word & mask != 0 {
                return None;
            }
            *word |= mask;
            if x != 0 {
                let z = Complex {
                    re: BigRational::from_integer(x.into()).into(),
                    im: crate::radical::Real::zero(),
                };
                cost(&z).ok()?;
                matrix.rows[i - 1].insert(j - 1, z);
            }
        }
        matrices.push((matrix, dimension));
    }
    if words.len() != 0 {
        return None;
    }
    let result = compute(tool, &matrices, &[], &Value::Null, EXTENDED_BYTES).ok()?;
    Some(response(Ok(exact(result)), EXTENDED_BYTES))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(words: &[i32]) -> Option<Vec<u8>> {
        evaluate(
            &words
                .iter()
                .flat_map(|x| x.to_le_bytes())
                .collect::<Vec<_>>(),
        )
    }

    #[test]
    fn check_header_shape_length_coordinates_and_last_value() {
        let good = [1, 1024, 3, -128, 2, 1024, 3, -(1 << 27) + 1, 1, 1, 0];
        assert!(read(&good).is_some());
        for (k, x) in [
            (0, 0),
            (0, 4),
            (0, 99),
            (1, 1025),
            (2, 0),
            (3, -129),
            (4, 65537),
            (4, -1),
            (4, 1),
            (4, 3),
            (5, 0),
            (6, 4),
            (7, i32::MIN),
            (8, -1),
            (9, 0),
            (10, 1 << 27),
        ] {
            let mut bad = good;
            bad[k] = x;
            assert!(read(&bad).is_none(), "{k} {x}");
        }
        assert!(read(&[1, 2, 2, 0, 2, 1, 1, 0, 1, 1, 2]).is_none());
        assert!(read(&[3, 2, 2, 0, 1, 1, 1, 1]).is_none());
        assert!(read(&[4, 1, 1, 0, 1, 1, 1, 1, 1, 1, 0, 1, 1, 1, 0]).is_some());
        assert!(read(&[4, 1, 1, 0, 1, 1, 1, 1, 1, 1, 0, 1, 1, 1, 1 << 27]).is_none());
        assert!(evaluate(&[0; 23]).is_none());
    }
}
