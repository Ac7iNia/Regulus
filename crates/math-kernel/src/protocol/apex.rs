//! Fixed-base tetrahedra. All vectors are relative to A in the world
//! Euclidean chart. Display samples never serve as input to this solver.
use super::*;
use crate::radical::Real;
use c::{add, cross, dot, scale, sub, V3};

fn times(v: &V3, a: &Real) -> V3 {
    scale(
        v,
        &Complex {
            re: a.clone(),
            im: Real::zero(),
        },
    )
}
fn sq(x: &Real) -> Real {
    x.mul(x)
}
fn norm2(v: &V3) -> Result<Real, String> {
    dot(v, v).re.checked()
}
fn finite(p: &Point) -> Result<V3, String> {
    if !p.is_real() {
        return Err("undefined: real base required".into());
    }
    c::affine(p)
}

// The foot is P + q U. Height in longest-edge units satisfies
// h² = q + beta q². The signed parameter selects the side of the base.
// The quadratic chart avoids adjoining roots of a slope and of a slope
// offset. Older drawings keep the original slope at every parameter.
fn conic(
    beta: &Real,
    stretch2: &Real,
    t: &Real,
    quadratic: bool,
    height_scale: &Real,
) -> Result<(Real, Real), String> {
    let one = Real::one();
    let zero = Real::zero();
    let ratio = one.sub(&t.abs()).div(&t.abs())?;
    let q = if quadratic {
        let k = one.add(&beta.abs()).add(stretch2);
        let end = if beta < &zero {
            beta.neg()
        } else {
            zero.clone()
        };
        one.div(&sq(&ratio).mul(&k).add(&end))?
    } else {
        let b = if beta > &zero {
            beta.sqrt_checked()?
        } else {
            zero.clone()
        };
        let w = one
            .add(&b)
            .add(&b)
            .add(&stretch2.sqrt_checked()?)
            .add(&beta.abs());
        let slope2 = if ratio.is_one() {
            w
        } else {
            sq(&b.add(&ratio.mul(&w.sqrt_checked()?.sub(&b))))
        };
        one.div(&slope2.sub(beta))?
    };
    let h = sq(&q).mul(beta).add(&q).mul(height_scale).sqrt_checked()?;
    Ok((q, if t < &zero { h.neg() } else { h }))
}

pub(super) fn construct(
    kind: &str,
    points: &[Point],
    scalars: &[Complex],
) -> Result<Value, String> {
    let [a, b, c] = points else {
        return Err("unsupported: three base points required".into());
    };
    let one = Real::one();
    let two = one.add(&one);
    let three = two.add(&one);
    let zero = Real::zero();
    let (parameter, quadratic) = match scalars {
        [t] => (t, false),
        [t, version]
            if version.im.is_zero()
                && version.re == two
                && matches!(kind, "circumscriptible" | "isogonic") =>
        {
            (t, true)
        }
        _ => return Err("unsupported: invalid apex parameters".into()),
    };
    let t = &parameter.re;
    let discrete = matches!(kind, "equifacial" | "trirectangular");
    if !parameter.im.is_zero()
        || t.rational().is_none()
        || t.is_zero()
        || if discrete {
            t.abs() != one
        } else {
            t.abs() >= one
        }
    {
        return Err("undefined: invalid apex parameter".into());
    }
    let origin = finite(a)?;
    let u = sub(&finite(b)?, &origin);
    let v = sub(&finite(c)?, &origin);
    let n = cross(&u, &v);
    let g = norm2(&n)?;
    if g.is_zero() {
        return Err("undefined: collinear triangle".into());
    }
    let aa = norm2(&sub(&u, &v))?;
    let bb = norm2(&v)?;
    let cc = norm2(&u)?;
    let longest = aa.clone().max(bb.clone()).max(cc.clone());
    let sum = aa.add(&bb).add(&cc);
    let x = dot(&u, &v).re.checked()?;
    let y = cc.sub(&x).checked()?;
    let z = bb.sub(&x).checked()?;
    // solve(p,q) is the in-plane vector with dot products p,q against u,v.
    let solve = |p: &Real, q: &Real| -> Result<V3, String> {
        Ok(add(
            &times(&cross(&v, &n), &p.div(&g)?),
            &times(&cross(&n, &u), &q.div(&g)?),
        ))
    };
    let o = solve(&cc.div(&two)?, &bb.div(&two)?)?;
    let h = sub(&add(&u, &v), &times(&o, &two));
    let height_scale = longest.div(&g)?;
    let (foot, height) = match kind {
        "orthocentric" => {
            let slope = t.div(&one.sub(&t.abs()))?;
            (h, slope.mul(&height_scale.sqrt_checked()?))
        }
        "equifacial" | "trirectangular" => {
            if x <= zero || y <= zero || z <= zero {
                return Err("undefined: acute base required".into());
            }
            let k = x.mul(&y).mul(&z).sqrt_checked()?.mul(t).div(&g)?;
            if kind == "equifacial" {
                (sub(&times(&o, &two), &h), two.mul(&k))
            } else {
                (h, k)
            }
        }
        "isodynamic" => {
            // Projection O + V z with z = BC² AD². The smaller planar
            // root below remains regular when all three sides are equal.
            let d = |b: &Real| one.div(&aa)?.sub(&one.div(b)?).div(&two);
            let v = solve(&d(&bb)?, &d(&cc)?)?;
            let r = three.mul(&g).sqrt_checked()?;
            let z = two.mul(&aa).mul(&bb).mul(&cc).div(&sum.add(&two.mul(&r)))?;
            let beta = sq(&two)
                .mul(&g)
                .mul(&longest)
                .mul(&norm2(&v)?)
                .neg()
                .div(&three)?;
            let (q, k) = conic(&beta, &zero, t, false, &height_scale)?;
            let shift = two.mul(&longest).mul(&r).mul(&q).div(&three)?;
            (add(&o, &times(&v, &z.add(&shift))), k)
        }
        "isogonic" => {
            // X_i = FA_i * sum(FA_j), F the inner Fermat point.
            let m = g.div(&three)?.sqrt_checked()?;
            let x = x.add(&m).checked()?;
            let y = y.add(&m).checked()?;
            let z = z.add(&m).checked()?;
            if x <= zero || y <= zero || z <= zero {
                return Err("undefined: base angle at least 120 degrees".into());
            }
            let sum2 = sum.div(&two)?.add(&three.mul(&m));
            let product = three.mul(&x).mul(&y).mul(&z);
            let f = product.div(&x.mul(&y).add(&y.mul(&z)).add(&z.mul(&x)))?;
            let p = add(
                &times(&u, &f.div(&three.mul(&y))?),
                &times(&v, &f.div(&three.mul(&z))?),
            );
            let beta = sq(&sum2).mul(&longest).div(&product)?;
            let stretch2 = sum2.mul(&longest).div(&sq(&f))?;
            let (q, k) = conic(&beta, &stretch2, t, quadratic, &height_scale)?;
            (add(&p, &times(&sub(&h, &o), &longest.mul(&q).div(&f)?)), k)
        }
        "circumscriptible" => {
            // Use side ratios: one is 1, so only two independent lengths
            // need adjoining. The foot is the incenter plus a multiple of
            // the direction fixed by the three differences of side lengths.
            let a = aa.div(&longest)?.sqrt_checked()?;
            let b = bb.div(&longest)?.sqrt_checked()?;
            let c = cc.div(&longest)?.sqrt_checked()?;
            let s = a.add(&b).add(&c).div(&two)?;
            let j = two.mul(&longest).mul(&sq(&s)).sub(&sum);
            let root = g.sqrt_checked()?;
            let direction = solve(&b.sub(&a), &c.sub(&a))?;
            let p = add(&times(&u, &b), &times(&v, &c));
            let d = g.div(&j.add(&two.mul(&root)))?;
            let p = times(&add(&p, &times(&direction, &d)), &one.div(&two.mul(&s))?);
            let stretch = s.mul(&longest).div(&two.mul(&root))?;
            let beta = sq(&stretch)
                .mul(&sq(&two).sub(&sq(&j).div(&g)?))
                .checked()?;
            let (q, k) = conic(&beta, &sq(&stretch), t, quadratic, &height_scale)?;
            (
                add(&p, &times(&direction, &longest.mul(&stretch).mul(&q))),
                k,
            )
        }
        _ => return Err("unsupported: unknown special tetrahedron".into()),
    };
    let xyz = add(&origin, &add(&foot, &times(&n, &height)));
    Real::common_field(xyz.iter().map(|c| &c.re))?;
    // Keep w = 1. Canonicalizing by a radical coordinate can inflate all
    // other entries, including w, for no geometric benefit.
    let mut coords = Vec::new();
    for value in xyz {
        let s = value.re.checked()?.to_string();
        crate::check_scalar_size(s.len())?;
        coords.push(s);
    }
    coords.push("1".to_string());
    Ok(json!({"kind":"point","coordinates":coords,"points":[coords]}))
}
