//! With at most two nonzeros per row, cancelling a leading coefficient
//! removes one entry and can insert at most one. No fill growth is possible.
use super::{cost, scalar_reduction, Budget, Complex, Mode, Reduction, Sparse};
use num_rational::{BigRational, Ratio};
use num_traits::{One, ToPrimitive, Zero};

type Q = Ratio<i64>;
type Tail = Option<(usize, Q)>;

// Every operand is reduced and below 2^30 in numerator and denominator.
// Products and divisions stay below 2^60, differences below 2^61.
fn narrow(q: Q) -> Option<Q> {
    (q.numer().unsigned_abs() < 1 << 30 && *q.denom() < 1 << 30).then_some(q)
}

fn read(z: &Complex) -> Option<Q> {
    if cost(z).ok()? != 1 || !z.im.is_zero() {
        return None;
    }
    if z.re.is_one() {
        return Some(Q::one());
    }
    let q = z.re.rational()?;
    if q.is_zero() {
        return None;
    }
    narrow(Q::new_raw(q.numer().to_i64()?, q.denom().to_i64()?))
}

pub(super) fn eliminate(a: &Sparse, mode: Mode, work: &mut Budget) -> Option<Reduction> {
    if a.rows.iter().any(|row| row.len() > 2) {
        return None;
    }
    let mut queues: Vec<Vec<(usize, Q, Tail)>> = vec![Vec::new(); a.columns];
    for (i, row) in a.rows.iter().enumerate() {
        let mut entries = row.iter();
        if let Some((&j, x)) = entries.next() {
            let tail = match entries.next() {
                Some((&k, y)) => Some((k, read(y)?)),
                None => None,
            };
            queues[j].push((i, read(x)?, tail));
        }
    }
    let (mut pivots, mut order, mut det) = (Vec::new(), Vec::new(), Q::one());
    for j in 0..a.columns {
        let mut rows = std::mem::take(&mut queues[j]);
        if rows.is_empty() {
            continue;
        }
        // Match the general queue's first shortest pivot and swap order.
        let p = rows.iter().position(|r| r.2.is_none()).unwrap_or(0);
        let (i, lead, mut tail) = rows.swap_remove(p);
        pivots.push(j);
        order.push(i);
        if mode == Mode::Determinant {
            work.charge(1).ok()?;
            det = narrow(det * lead)?;
        }
        if let Some((_, x)) = &mut tail {
            if !rows.is_empty() && !lead.is_one() {
                work.charge(2).ok()?; // reciprocal and product
                *x = narrow(*x / lead)?;
            }
        }
        for (r, factor, other) in rows {
            // Same lookup charge as cancel(), plus one product per tail.
            work.charge(if tail.is_some() { 2 * 16 + 1 } else { 16 })
                .ok()?;
            match (other, tail) {
                (None, None) => {}
                (Some((k, x)), None) => queues[k].push((r, x, None)),
                (None, Some((k, y))) => queues[k].push((r, narrow(-factor * y)?, None)),
                (Some((k, x)), Some((l, y))) => {
                    let z = narrow(-factor * y)?;
                    if k < l {
                        queues[k].push((r, x, Some((l, z))));
                    } else if l < k {
                        queues[l].push((r, z, Some((k, x))));
                    } else if x != -z {
                        queues[k].push((r, narrow(x + z)?, None));
                    }
                }
            }
        }
    }
    let mut value = Complex::one();
    if !det.is_one() {
        value.re = BigRational::new((*det.numer()).into(), (*det.denom()).into()).into();
    }
    Some(scalar_reduction(a.columns, mode, pivots, order, value))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn real(x: &str) -> Complex {
        Complex::parse(x, "0").unwrap()
    }

    fn pair() -> Sparse {
        let mut a = Sparse::new(2, 2);
        a.rows[0].extend([(0, real("2")), (1, real("1"))]);
        a.rows[1].extend([(0, real("1")), (1, real("1"))]);
        a
    }

    #[test]
    fn same_charges_for_pivot_scale_cancellation_and_determinant() {
        let a = pair();
        // Reciprocal + scale, 16 per pivot entry, one cancellation product.
        for (mode, units) in [(Mode::Rank, 35), (Mode::Determinant, 37)] {
            let mut work = Budget(units);
            let r = eliminate(&a, mode, &mut work).unwrap();
            assert_eq!(r.pivots, [0, 1]);
            assert_eq!(r.det, real("1"));
            assert_eq!(work.0, 0);
            assert!(eliminate(&a, mode, &mut Budget(units - 1)).is_none());
        }
    }

    #[test]
    fn disconnected_blocks_and_a_last_row_change() {
        let mut a = Sparse::new(1024, 1024);
        for j in (0..1024).step_by(2) {
            a.rows[j].extend([(j, real("2")), (j + 1, real("-1"))]);
            a.rows[j + 1].extend([(j, real("3")), (j + 1, real("-1"))]);
        }
        let r = eliminate(&a, Mode::Determinant, &mut Budget(512 * 37)).unwrap();
        assert_eq!(r.pivots.len(), 1024);
        assert_eq!(r.det, real("1"));
        a.rows[1023].insert(1022, real("2"));
        assert_eq!(a.rank().unwrap(), 1023);
        assert_eq!(a.determinant().unwrap(), real("0"));
    }

    #[test]
    fn sparse_queue_matches_dense_with_missing_columns_and_singletons() {
        for columns in [4, 5, 6] {
            for shift in 0..columns {
                let mut a = Sparse::new(5, columns);
                for i in 0..5 {
                    let j = (i + shift) % columns;
                    a.rows[i].insert(j, real("-2/3"));
                    if i % 3 != 0 {
                        a.rows[i].insert((2 * i + 1) % columns, real("5/4"));
                    }
                }
                let dense = a.dense().unwrap();
                assert_eq!(a.rank().unwrap(), dense.rank().unwrap());
                if columns == 5 {
                    assert_eq!(a.determinant().unwrap(), dense.determinant().unwrap());
                } else {
                    assert!(a.determinant().is_err());
                }
            }
        }
    }

    #[test]
    fn pivot_reordering_cancellation_and_late_fallback() {
        let mut a = Sparse::new(4, 4);
        a.rows[0].extend([(0, real("3")), (3, real("2"))]);
        a.rows[1].extend([(0, real("-1/3")), (1, real("1"))]);
        a.rows[2].extend([(1, real("2")), (2, real("1"))]);
        a.rows[3].extend([(2, real("4")), (3, real("1"))]);
        let det = |a: &Sparse| eliminate(a, Mode::Determinant, &mut Budget(500)).map(|r| r.det);
        assert_eq!(det(&a), Some(real("25/3")));
        a.rows.swap(1, 2);
        assert_eq!(det(&a), Some(real("-25/3")));
        a.rows[3] = a.rows[0].clone();
        assert_eq!(det(&a), Some(real("0")));
        assert_eq!(a.rank().unwrap(), 3);
        a.rows[3].insert(2, real("1"));
        assert_eq!(det(&a), None);
        a.rows[3].clear();
        a.rows[3].insert(2, Complex::parse("1", "2").unwrap());
        assert_eq!(det(&a), None);
        let mut a = pair();
        a.rows[0].insert(0, real("1073741823"));
        a.rows[1].insert(1, real("3"));
        assert_eq!(det(&a), None);
        assert_eq!(a.determinant().unwrap(), real("3221225468"));
    }
}
