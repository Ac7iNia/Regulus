//! Residual point of a reduced (2,2,2) intersection in projective 3-space.
use super::*;
use crate::scalar::Complex as C;
use std::array::from_fn;

type Products = [C; 6];
fn products(x: &Vector4) -> Products {
    proj::PAIRS.map(|(i, j)| x[i].mul(&x[j]))
}

// At least three nonzero coordinates determine the point from its six
// off-diagonal products. With only two, a whole coordinate line is in the base.
fn recover(z: &Products) -> Option<Vector4> {
    let entry = |i: usize, j: usize| {
        &z[proj::PAIRS
            .iter()
            .position(|&(a, b)| (i == a && j == b) || (i == b && j == a))
            .unwrap()]
    };
    for (i, j) in proj::PAIRS {
        let ij = entry(i, j);
        if ij.is_zero() {
            continue;
        }
        for k in 0..4 {
            if k == i || k == j || entry(i, k).is_zero() || entry(j, k).is_zero() {
                continue;
            }
            let ik = entry(i, k);
            // x_i : x_j : x_l = 1 : z_jk/z_ik : z_jl/z_ij.
            let x = from_fn(|l| {
                if l == i {
                    ij.mul(ik)
                } else if l == j {
                    ij.mul(entry(j, k))
                } else {
                    ik.mul(entry(j, l))
                }
            });
            return proportional(&products(&x), z).then_some(x);
        }
    }
    None
}

pub(super) fn eighth(points: &[Point]) -> Result<Point, String> {
    if points.len() != 7 {
        return Err("undefined: Cayley needs seven points".into());
    }
    let degenerate = "non-unique: expected eight distinct isolated Cayley points";
    // A basis in P^3 need not be an affine frame. In particular, the first
    // four inputs may be coplanar, and any of the seven may be at infinity.
    let mut basis = Vec::new();
    let mut extra = Vec::new();
    for p in points {
        let x = p.coordinates();
        if basis.len() < 4
            && c::nullspace(basis.clone(), 4).iter().any(|v| {
                !v.iter()
                    .zip(x)
                    .fold(C::zero(), |s, (a, b)| s.add(&a.mul(b)))
                    .is_zero()
            })
        {
            basis.push(x.to_vec());
        } else {
            extra.push(x);
        }
    }
    if basis.len() != 4 {
        return Err(degenerate.into());
    }
    let frame: proj::Matrix = from_fn(|i| from_fn(|j| basis[j][i].clone()));
    let inverse = proj::inverse(&frame)?;
    // All quadrics through the four coordinate points have zero diagonal.
    // Thus z(P) lies in the span of the three remaining product vectors.
    let b: [Products; 3] = from_fn(|i| products(&proj::apply(&inverse, extra[i])));
    if b.iter()
        .any(|row| row.iter().filter(|v| !v.is_zero()).count() < 3)
        || c::nullspace(b.iter().map(|v| v.to_vec()).collect(), 6).len() != 3
    {
        return Err(degenerate.into());
    }
    // For z=sum t_i b_i, z01*z23=z02*z13=z03*z12 gives two linear
    // equations in (t0*t1,t0*t2,t1*t2). The square terms cancel.
    let mixed = |j: usize| {
        [(0, 1), (0, 2), (1, 2)]
            .map(|(r, s)| b[r][j].mul(&b[s][5 - j]).add(&b[s][j].mul(&b[r][5 - j])))
    };
    let a = mixed(0);
    let [u, v, w] = c::cross(&c::sub(&a, &mixed(1)), &c::sub(&a, &mixed(2)));
    if u.is_zero() || v.is_zero() || w.is_zero() {
        return Err(degenerate.into());
    }
    // Zero mixed products give precisely the three known points. Otherwise
    // the null direction gives one possible new point. Verify all six entries.
    let t = [u.mul(&v), u.mul(&w), v.mul(&w)];
    let z = from_fn(|i| (0..3).fold(C::zero(), |s, j| s.add(&t[j].mul(&b[j][i]))));
    let x = recover(&z).ok_or(degenerate)?;
    let p = Point::new(proj::apply(&frame, &x))?;
    if points.iter().any(|q| q.equivalent(&p)) {
        return Err(degenerate.into());
    }
    Ok(p)
}
