//! A line family is K ∩ P(ker A). The basis is returned verbatim because the
//! coefficients in a movable section refer to these particular vectors.
use super::*;
use crate::radical::Real;

pub(super) fn polar(p: &[C]) -> Row {
    vec![
        p[5].clone(),
        neg(&p[4]),
        p[3].clone(),
        p[2].clone(),
        neg(&p[1]),
        p[0].clone(),
    ]
}
pub(super) fn q(p: &[C]) -> C {
    p[0].mul(&p[5]).sub(&p[1].mul(&p[4])).add(&p[2].mul(&p[3]))
}
pub(super) fn dot(p: &[C], r: &[C]) -> C {
    p.iter()
        .zip(r)
        .fold(C::zero(), |s, (x, y)| s.add(&x.mul(y)))
}
pub(super) fn combine(p: &[C], s: &C, r: &[C], t: &C) -> Row {
    p.iter()
        .zip(r)
        .map(|(x, y)| x.mul(s).add(&y.mul(t)))
        .collect()
}
pub(super) fn square_root(d: &C, rows: &[Row]) -> Result<C, String> {
    let root = c::complex_sqrt(d).ok_or("unsupported: Klein square root extension")?;
    Real::common_field(
        rows.iter()
            .flatten()
            .chain([&root])
            .flat_map(|x| [&x.re, &x.im]),
    )?;
    Ok(root)
}

fn real(p: &[C]) -> bool {
    p.iter().all(|v| v.im.is_zero())
}
pub(super) fn preview_real(p: &[C]) -> Option<Vec<f64>> {
    if real(p) {
        preview(p)
    } else {
        None
    }
}
fn preview(p: &[C]) -> Option<Vec<f64>> {
    p.iter()
        .map(|v| v.re.to_f64().filter(|n| n.is_finite()))
        .collect()
}
fn encode(rows: &[Row]) -> Vec<Vec<Value>> {
    rows.iter()
        .map(|row| row.iter().map(raw_complex).collect())
        .collect()
}
fn member(p: Row, multiplicity: usize) -> Result<Value, String> {
    for x in &p {
        x.clone().checked()?;
    }
    proj::plucker_line(&p)?;
    let v = canonical(&p);
    let is_real = real(&v);
    let mut data = json!({"plucker":v.iter().map(raw_complex).collect::<Vec<_>>(),"real":is_real,"multiplicity":multiplicity});
    if is_real {
        if let Some(nums) = preview(&v) {
            data["preview"] = json!(nums);
        }
    }
    Ok(data)
}

// Solve the homogeneous binary quadratic. Never discard the root t=0.
pub(super) fn roots(v: &[Row]) -> Result<Vec<(Row, usize)>, String> {
    let [u, w] = v else {
        return Ok(match v {
            [p] if q(p).is_zero() => vec![(p.clone(), 1)],
            _ => vec![],
        });
    };
    let (a, b, c) = (q(u), dot(&polar(u), w), q(w));
    if a.is_zero() {
        if !b.is_zero() {
            return Ok(vec![(u.clone(), 1), (combine(u, &neg(&c), w, &b), 1)]);
        }
        return Ok(if c.is_zero() {
            vec![]
        } else {
            vec![(u.clone(), 2)]
        });
    }
    let two_a = a.add(&a);
    let d = b.mul(&b).sub(&two_a.mul(&c.add(&c))).checked()?;
    if d.is_zero() {
        return Ok(vec![(combine(u, &neg(&b), w, &two_a), 2)]);
    }
    let root = square_root(&d, v)?;
    Ok(vec![
        (combine(u, &root.sub(&b), w, &two_a), 1),
        (combine(u, &neg(&root).sub(&b), w, &two_a), 1),
    ])
}

pub(super) fn restricted(basis: &[Row]) -> Matrix {
    Matrix {
        rows: basis
            .iter()
            .map(|p| {
                let row = polar(p);
                basis.iter().map(|r| dot(&row, r)).collect()
            })
            .collect(),
    }
}
pub(super) fn reduce(rows: Rows) -> Result<Rows, String> {
    if rows.is_empty() {
        return Ok(rows);
    }
    if rows.iter().any(|r| r.len() != 6) {
        return Err(BAD.into());
    }
    let mut independent = Matrix { rows }.rref()?.rows;
    independent.retain(|p| p.iter().any(|x| !x.is_zero()));
    Ok(independent)
}
pub(super) fn axes(rows: &[Row]) -> Rows {
    if matches!(rows.len(), 1 | 2) {
        rows.iter().map(|r| polar(r)).collect()
    } else {
        vec![]
    }
}

fn classify(basis: &[Row], rank: usize, dim: i32) -> Result<&'static str, String> {
    Ok(match (dim, basis.len(), rank) {
        (-1, ..) => "empty",
        (0, ..) => "finite",
        (_, 6, _) => "klein",
        (_, 5, 4) => "special",
        (_, 5, _) => "complex",
        (_, 4, _) => "congruence",
        (_, 3, 3) => "regulus",
        (_, 3, 0) => {
            let a = proj::plucker_line(&basis[0])?;
            let b = proj::plucker_line(&basis[1])?;
            let c = proj::plucker_line(&basis[2])?;
            let LineIntersection::Point(x) = a.intersect(&b) else {
                return Err(BAD.into());
            };
            if c.contains(&x) {
                "star"
            } else {
                "field"
            }
        }
        (_, 3, _) => "series",
        (_, 2, 0) => "pencil",
        _ => return Err(BAD.into()),
    })
}

fn attach_solutions(data: &mut Value, key: &str, v: &[Row]) -> Result<(), String> {
    match roots(v).and_then(|lines| {
        lines
            .into_iter()
            .map(|(p, n)| member(p, n))
            .collect::<Result<Vec<_>, _>>()
    }) {
        Ok(list) => data[key] = json!(list),
        Err(message) if message.starts_with("unsupported") => {
            data[format!("{key}Unsupported")] = json!(true);
        }
        Err(message) => return Err(message),
    }
    Ok(())
}

pub(super) fn describe(rows: Rows, klein: bool) -> Result<Value, String> {
    let rows = reduce(rows)?;
    let basis = c::nullspace(rows.clone(), 6);
    let n = basis.len();
    let gram = restricted(&basis);
    let rank = if n == 0 { 0 } else { gram.rank()? };
    let dim = n as i32 - 1 - i32::from(rank != 0);
    let kind = classify(&basis, rank, dim)?;
    let is_real = rows.iter().all(|r| real(r));
    let mut data = json!({
        "type":kind,"dimension":dim,"rank":rank,"constraints":encode(&rows),"basis":encode(&basis),
        "real":is_real,"degenerate":rank>0&&rank<n,"members":[],"axes":[]
    });
    // The polar plane cuts out the opposite ruling. A failed normalization
    // should only suppress the optional lookup key, never the ruling itself.
    if kind == "regulus" {
        if let Ok(opposite) = reduce(basis.iter().map(|p| polar(p)).collect()) {
            data["oppositeConstraints"] = json!(encode(&opposite));
        }
    }
    // A rank-one section is a double hyperplane. Keep the original
    // scheme (including multiplicity), but span only actual Klein points.
    if rank == 1 && dim >= 0 {
        let mut support = rows.clone();
        let v = basis.iter().find(|p| !q(p).is_zero()).ok_or(BAD)?;
        support.push(polar(v));
        let span = c::nullspace(reduce(support)?, 6);
        data["supportBasis"] = json!(encode(&span));
    }
    if is_real {
        if n != 0 {
            data["inertia"] = json!(gram.inertia()?);
        }
        if let (Some(b), Some(c)) = (
            basis.iter().map(|p| preview(p)).collect::<Option<Vec<_>>>(),
            rows.iter().map(|p| preview(p)).collect::<Option<Vec<_>>>(),
        ) {
            data["preview"] = json!({"basis":b,"constraints":c});
        }
    }
    if dim == 0 {
        attach_solutions(&mut data, "members", &basis)?;
    }
    attach_solutions(&mut data, "axes", &axes(&rows))?;
    Ok(json!({"kind":if klein{"kleinQuadric"}else{"lineFamily"},"points":[],"lineFamily":data}))
}
