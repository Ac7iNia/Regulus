//! Projective charts of linear sections. The screen reads a numerical copy
//! of these columns. A definition stores only the chart number and parameters.
use super::*;
use section::{combine, dot, q, roots};

const NO_CHART: &str = "undefined: incompatible line chart";
fn basis(p: &[C]) -> Result<(Vector4, Vector4), String> {
    let line = proj::plucker_line(p)?;
    let (a, b) = line.basis();
    Ok((a.coordinates().clone(), b.coordinates().clone()))
}
fn scale(a: &Vector4, t: &C) -> Vector4 {
    from_fn(|i| a[i].mul(t))
}
fn pair(row: &[C], a: &Vector4, b: &Vector4) -> C {
    dot(row, &wedge(a, b))
}

fn displacement(slot: usize) -> Result<[C; 3], String> {
    let k = C::parse(
        ["1", "-1", "1/2", "-1/2", "2", "-2", "1/3", "-1/3"][slot - 8],
        "0",
    )?;
    let k2 = k.mul(&k);
    Ok([k.clone(), k2.clone(), k.mul(&k2)])
}

fn axial_frame(h: &Row, chart: usize) -> Result<[Vector4; 4], String> {
    let (mut a, mut b) = basis(&polar(h))?;
    let ab = wedge(&a, &b);
    let (i, j) = proj::PAIRS
        .iter()
        .copied()
        .find(|&(i, j)| !dot(&polar(&ab), &wedge(&unit(i), &unit(j))).is_zero())
        .ok_or(BAD)?;
    let (mut c, mut d) = (unit(i), unit(j));
    if chart >= 8 {
        let [k, k2, _] = displacement(chart)?;
        b = from_fn(|i| b[i].add(&k.mul(&a[i])));
        d = from_fn(|i| d[i].add(&k2.mul(&c[i])).add(&k2.mul(&k2).mul(&a[i])));
        return Ok([a, b, c, d]);
    }
    if chart & 1 != 0 {
        std::mem::swap(&mut a, &mut b);
    }
    if chart & 2 != 0 {
        std::mem::swap(&mut c, &mut d);
    }
    Ok([a, b, c, d])
}

fn complex(h: &Row, chart: usize) -> Result<Rows, String> {
    if q(h).is_zero() {
        let [a, b, c, d] = axial_frame(h, chart)?;
        // (a+x b) ^ (c+y d+t b)
        return Ok(vec![
            wedge(&a, &c),
            wedge(&b, &c),
            wedge(&a, &d),
            wedge(&a, &b),
            wedge(&b, &d),
        ]);
    }
    if chart >= 8 {
        // Shear preserving h*u = t^2-x^2-y^2, fixing O and moving the pole U.
        let mut cols = complex(h, 0)?;
        let [x, y, t] = displacement(chart)?;
        let value = t.mul(&t).sub(&x.mul(&x)).sub(&y.mul(&y));
        let one = C::one();
        let mut pole = combine(&cols[4], &one, &cols[0], &value);
        for (i, v) in [x, y, t].iter().enumerate() {
            pole = combine(&pole, &one, &cols[i + 1], v);
            let delta = if i == 2 { v.add(v) } else { neg(&v.add(v)) };
            cols[i + 1] = combine(&cols[i + 1], &one, &cols[0], &delta);
        }
        cols[4] = pole;
        return Ok(cols);
    }
    // Symplectic Gram-Schmidt: h(u,z)=1, h(v,w)=-1.
    let i = chart % 4;
    let u = unit(i);
    let j = (0..4)
        .find(|&k| !pair(h, &u, &unit(k)).is_zero())
        .ok_or(NO_CHART)?;
    let z = scale(&unit(j), &C::one().div(&pair(h, &u, &unit(j)))?);
    let project = |x: Vector4| -> Vector4 {
        let a = pair(h, &z, &x);
        let b = pair(h, &u, &x);
        from_fn(|k| x[k].add(&u[k].mul(&a)).sub(&z[k].mul(&b)))
    };
    let mut rest = (0..4)
        .filter(|&k| k != i && k != j)
        .map(|k| project(unit(k)));
    let mut v = rest.next().ok_or(BAD)?;
    let mut w = rest.next().ok_or(BAD)?;
    if chart >= 4 {
        std::mem::swap(&mut v, &mut w);
    }
    let w = scale(&w, &neg(&C::one()).div(&pair(h, &v, &w))?);
    let a = wedge(&u, &w);
    let b = wedge(&v, &z);
    let one = C::one();
    Ok(vec![
        wedge(&u, &v),
        combine(&a, &one, &b, &neg(&one)),
        combine(&wedge(&u, &z), &one, &wedge(&v, &w), &one),
        combine(&a, &one, &b, &one),
        wedge(&w, &z),
    ])
}
// In the ordered basis (AC, BC, AD, AB, BD) the member is
// o + s*x + m*y + t*z + s*m*w. After fixing parameters, span its
// polynomial coefficients, including the leading (infinite) members.
pub(super) fn special_section(op: &str, rows: &Rows, args: &[C]) -> Result<Rows, String> {
    let [h] = rows.as_slice() else {
        return Err(NO_CHART.into());
    };
    if !q(h).is_zero() {
        return Err(NO_CHART.into());
    }
    let (slot, params) = args.split_last().ok_or(BAD)?;
    let index = members::index(slot, 0, 15)?;
    if (4..8).contains(&index) {
        return Err(NO_CHART.into());
    }
    let cols = complex(h, index)?;
    let [o, x, y, z, w] = cols.as_slice() else {
        return Err(NO_CHART.into());
    };
    let shift = |p: &Row, v: &Row, k: &C| combine(p, &C::one(), v, k);
    let generators = match (op, params) {
        ("AxisStar", [s]) => vec![shift(o, x, s), shift(y, w, s), z.clone()],
        ("AxialField", [m]) => vec![shift(o, y, m), shift(x, w, m), z.clone()],
        ("AxialPencil", [s, m]) => vec![shift(&shift(o, x, s), &shift(y, w, s), m), z.clone()],
        ("SectionPencil", [m, t]) => vec![shift(&shift(o, y, m), z, t), shift(x, w, m)],
        ("ChartCongruence", [t]) => vec![shift(o, z, t), x.clone(), y.clone(), w.clone()],
        ("SumRegulus" | "DifferenceRegulus", [k, t]) => {
            // s = a+b, m = a-b. At fixed a or b the quadratic
            // coefficient is +/-w, so both closures contain BD.
            let sum = shift(x, y, &C::one());
            let diff = shift(x, y, &neg(&C::one()));
            let (fixed, free) = if op == "SumRegulus" {
                (sum, diff)
            } else {
                (diff, sum)
            };
            vec![shift(&shift(o, z, t), &fixed, k), free, w.clone()]
        }
        _ => return Err(BAD.into()),
    };
    Ok(c::nullspace(generators, 6))
}

fn grid(rows: &Rows) -> Result<Rows, String> {
    let axes = roots(&section::axes(rows))?;
    let [(p, 1), (r, 1)] = axes.as_slice() else {
        return Err(NO_CHART.into());
    };
    let (a, b) = basis(p)?;
    let (c, d) = basis(r)?;
    if dot(p, &polar(r)).is_zero() {
        return Err(NO_CHART.into());
    }
    Ok(vec![
        wedge(&a, &c),
        wedge(&a, &d),
        wedge(&b, &c),
        wedge(&b, &d),
    ])
}
fn seed(b: &Rows) -> Result<Row, String> {
    let real = |p: &Row| p.iter().all(|v| v.im.is_zero());
    for p in b {
        if q(p).is_zero() {
            return Ok(p.clone());
        }
    }
    // Try coordinate sections first. If all three pairs are definite,
    // diagonalize to expose the missing sign before solving a binary form.
    let mut orthogonal = Rows::new();
    for (i, p) in b.iter().enumerate() {
        for r in &b[..i] {
            if let Ok(candidates) = roots(&[p.clone(), r.clone()]) {
                for (p, _) in candidates {
                    if real(&p) {
                        return Ok(p);
                    }
                }
            }
        }
        let mut v = p.clone();
        for u in &orthogonal {
            let coeff = dot(&polar(u), &v).div(&dot(&polar(u), u))?;
            v = combine(&v, &C::one(), u, &neg(&coeff));
        }
        if q(&v).is_zero() {
            return Ok(v);
        }
        orthogonal.push(v);
    }
    for v in &orthogonal[1..] {
        for (p, _) in roots(&[orthogonal[0].clone(), v.clone()])? {
            if real(&p) {
                return Ok(p);
            }
        }
    }
    Err(NO_CHART.into())
}
fn ring(rows: &Rows) -> Result<Rows, String> {
    let b = c::nullspace(rows.clone(), 6);
    if b.len() == 2 && restricted(&b).rank()? == 0 {
        return Ok(b);
    }
    if b.len() != 3 || restricted(&b).rank()? != 3 {
        return Err(NO_CHART.into());
    }
    let p = seed(&b)?;
    // Project the conic from p. q(d)p - B(p,d)d is the second point
    // on the secant, and is p itself for the tangent direction.
    let mut dirs = Rows::new();
    for v in b {
        let mut trial = vec![p.clone()];
        trial.extend(dirs.iter().cloned());
        trial.push(v.clone());
        if reduce(trial)?.len() > dirs.len() + 1 {
            dirs.push(v);
        }
    }
    let [a, b] = dirs.as_slice() else {
        return Err(NO_CHART.into());
    };
    let f = |d: &Row| combine(&p, &q(d), d, &neg(&dot(&polar(&p), d)));
    let one = C::one();
    let (u, v) = (f(a), f(b));
    let cross = combine(
        &f(&combine(a, &one, b, &one)),
        &one,
        &combine(&u, &one, &v, &one),
        &neg(&one),
    );
    Ok(vec![u, cross, v])
}
fn chart(rows: &Rows, slot: usize) -> Result<Rows, String> {
    match rows.as_slice() {
        [h] => complex(h, slot),
        [_, _] => grid(rows),
        _ => ring(rows),
    }
}
pub(super) fn point(rows: &Rows, op: &str, s: &[C]) -> Result<Line, String> {
    let (columns, weights) = match (op, s) {
        ("ComplexMember", [x, y, t, i]) if rows.len() == 1 => {
            let slot = members::index(i, 0, 15)?;
            let c = if q(&rows[0]).is_zero() {
                x.mul(y)
            } else {
                t.mul(t).sub(&x.mul(x)).sub(&y.mul(y))
            };
            (
                chart(rows, slot)?,
                vec![C::one(), x.clone(), y.clone(), t.clone(), c],
            )
        }
        ("GridMember", [s, t, u, v]) if rows.len() == 2 => {
            (grid(rows)?, vec![s.mul(u), s.mul(v), t.mul(u), t.mul(v)])
        }
        ("RingMember", [s, t]) => {
            let cols = ring(rows)?;
            let w = if cols.len() == 2 {
                vec![s.clone(), t.clone()]
            } else {
                vec![s.mul(s), s.mul(t), t.mul(t)]
            };
            (cols, w)
        }
        _ => return Err(NO_CHART.into()),
    };
    let mut p = vec![C::zero(); 6];
    for (column, k) in columns.iter().zip(&weights) {
        p = combine(&p, &C::one(), column, k);
    }
    proj::plucker_line(&p)
}

// The span in the quotient by U lifts to the span of U and the inputs.
// Its Klein section is the closure with all exceptional components retained.
pub(super) fn parameter_span(rows: Rows, lines: &[Line], args: &[C]) -> Result<Rows, String> {
    let ([h], [i]) = (rows.as_slice(), args) else {
        return Err(NO_CHART.into());
    };
    let pole = complex(h, members::index(i, 0, 15)?)?.remove(4);
    let dual = polar(&pole);
    let mut span = vec![pole];
    for line in lines {
        let p = line.plucker();
        if !dot(h, &p).checked()?.is_zero() || dot(&dual, &p).checked()?.is_zero() {
            return Err("undefined: outside parameter chart".into());
        }
        span.push(p);
    }
    if reduce(span.clone())?.len() != span.len() {
        return Err("undefined: dependent parameters".into());
    }
    Ok(c::nullspace(span, 6))
}

fn poles(h: &Row) -> Result<Rows, String> {
    (0..16).map(|i| Ok(complex(h, i)?.remove(4))).collect()
}
fn zero_mask(forms: &Rows, p: &Row) -> Result<u16, String> {
    let mut mask = 0u16;
    for (i, v) in forms.iter().enumerate() {
        if dot(v, p).checked()?.is_zero() {
            mask |= 1 << i;
        }
    }
    Ok(mask)
}
pub(super) fn centers(rows: Rows) -> Result<Value, String> {
    let (base, conditions) = rows.split_first().ok_or(BAD)?;
    let centers = poles(base)?;
    let masks = conditions
        .iter()
        .map(|r| zero_mask(&centers, r))
        .collect::<Result<Vec<_>, _>>()?;
    Ok(json!({"masks":masks}))
}

// Read-only worker queries. Classifications always use the exact field.
pub(super) fn report(rows: Rows, lines: &[Line], slot: usize) -> Result<Value, String> {
    let mut report = json!({});
    let mut dual: Option<Rows> = None;
    if let Ok(columns) = chart(&rows, slot) {
        let nums = columns
            .iter()
            .map(|p| section::preview_real(p))
            .collect::<Option<Vec<_>>>();
        if let Some(v) = nums {
            report["chart"] = json!(v);
            if rows.len() == 1 && q(&rows[0]).is_zero() {
                let frame = axial_frame(&rows[0], slot)?;
                report["frame"] = json!(frame
                    .iter()
                    .map(|p| section::preview_real(p))
                    .collect::<Option<Vec<_>>>());
            }
        }
    }
    let mut list = Vec::new();
    for l in lines {
        let p = canonical(&l.plucker());
        let inside = rows
            .iter()
            .map(|r| dot(r, &p).checked())
            .collect::<Result<Row, _>>()?
            .iter()
            .all(C::is_zero);
        let mut item = json!({"inside":inside,"point":section::preview_real(&p),"polar":polar(&p).iter().map(raw_complex).collect::<Vec<_>>()});
        if inside && rows.len() == 1 {
            if dual.is_none() {
                dual = Some(poles(&rows[0])?.iter().map(|u| polar(u)).collect());
            }
            let mask = !zero_mask(dual.as_ref().ok_or(BAD)?, &p)?;
            item["finiteMask"] = json!(mask);
            if q(&rows[0]).is_zero() {
                item["chartMask"] = json!(mask & 15);
            }
        }
        list.push(item);
    }
    report["lines"] = json!(list);
    Ok(report)
}
pub(super) fn groups(lines: &[Line]) -> Result<Value, String> {
    let [a, b, others @ ..] = lines else {
        return Err(BAD.into());
    };
    let (u, v) = (a.plucker(), b.plucker());
    if dot(&u, &polar(&v)).checked()?.is_zero() {
        return Err("undefined: skew pair required".into());
    }
    let mut groups: Vec<(Rows, Vec<usize>)> = Vec::new();
    for (i, l) in others.iter().enumerate() {
        let w = l.plucker();
        if dot(&u, &polar(&w)).checked()?.is_zero() || dot(&v, &polar(&w)).checked()?.is_zero() {
            continue;
        }
        if others[..i]
            .iter()
            .any(|prev| proportional(&prev.plucker(), &w))
        {
            continue;
        }
        let span = reduce(vec![u.clone(), v.clone(), w])?;
        if let Some((_, ids)) = groups.iter_mut().find(|(s, _)| *s == span) {
            ids.push(i);
        } else {
            groups.push((span, vec![i]));
        }
    }
    Ok(json!({"groups":groups.into_iter().map(|(_,ids)|ids).collect::<Vec<_>>()}))
}
pub(super) fn combination(data: Rows, args: &[C]) -> Result<Rows, String> {
    let [i, j, s, t] = args else {
        return Err(BAD.into());
    };
    let a = members::index(i, 1, data.len())? - 1;
    let b = members::index(j, 1, data.len())? - 1;
    let h = combine(&data[a], s, &data[b], t);
    if h.iter().all(C::is_zero) {
        return Err("undefined: zero complex coefficients".into());
    }
    Ok(vec![h])
}
