//! Exact operations on members of a family. The two chart planes are
//! coordinate planes at height zero and one, in world coordinates.
use super::*;
use section::{combine, dot, q, roots, square_root};

const NONE: &str = "undefined: no such family member";
const MANY: &str = "non-unique: multiple family members";
pub(super) fn index(x: &C, min: usize, max: usize) -> Result<usize, String> {
    for k in min..=max {
        if &C::parse(&k.to_string(), "0")? == x {
            return Ok(k);
        }
    }
    Err("undefined: invalid line geometry index".into())
}
fn at(s: &C, t: &C, height: C, chart: usize) -> Point {
    let (s, t) = (s.clone(), t.clone());
    c::point(match chart {
        1 => [height, s, t],
        2 => [s, height, t],
        _ => [s, t, height],
    })
}
fn free(s: &C, t: &C, u: &C, v: &C, chart: usize) -> Result<Line, String> {
    Line::through(at(s, t, C::zero(), chart), at(u, v, C::one(), chart))
}
fn through(rows: &[Row], p: &Point) -> Result<Line, String> {
    let mut conditions = rows.to_vec();
    conditions.extend(star(p));
    match c::nullspace(conditions, 6).as_slice() {
        [] => Err(NONE.into()),
        [v] => proj::plucker_line(v),
        _ => Err(MANY.into()),
    }
}
fn partial(rows: &[Row], s: &C, t: &C, x: &C, chart: usize, which: usize) -> Result<Line, String> {
    // With one coordinate free the Plücker vector depends affinely on it.
    // Both trial vectors must keep their original wedge scale.
    let trial = |z: &C| {
        if which == 0 {
            free(s, t, x, z, chart)
        } else {
            free(s, t, z, x, chart)
        }
    };
    let p = trial(&C::zero())?.plucker();
    let r = trial(&C::one())?.plucker();
    let mut solution = None;
    for row in rows {
        let a = dot(row, &p);
        let b = dot(row, &r).sub(&a);
        if !b.is_zero() {
            solution = Some(neg(&a).div(&b)?);
            break;
        }
        if !a.is_zero() {
            return Err(NONE.into());
        }
    }
    trial(&solution.ok_or(MANY)?)
}

fn section_line(rows: &[Row], scalars: &[C]) -> Result<(Line, usize), String> {
    let [i, j, k, x, y, branch] = scalars else {
        return Err(BAD.into());
    };
    let basis = c::nullspace(rows.to_vec(), 6);
    let n = basis.len();
    let [i, j, k] = [
        index(i, 1, n)? - 1,
        index(j, 1, n)? - 1,
        index(k, 1, n)? - 1,
    ];
    if i == j || j == k || i == k {
        return Err("undefined: distinct section indices required".into());
    }
    let h = (0..n)
        .find(|r| ![i, j, k].contains(r))
        .ok_or("undefined: insufficient section dimension")?;
    let base = combine(&basis[i], x, &basis[j], y);
    let base = combine(&base, &C::one(), &basis[h], &C::one());
    solve_affine(base, &basis[k], branch)
}

fn solve_affine(base: Row, u: &Row, branch: &C) -> Result<(Line, usize), String> {
    let (a, b, c) = (q(u), dot(&polar(u), &base), q(&base));
    let branch = index(branch, 1, 2)?;
    let (z, m) = if a.is_zero() {
        if b.is_zero() {
            return Err(if c.is_zero() { MANY } else { NONE }.into());
        }
        if branch != 1 {
            return Err(NONE.into());
        }
        (neg(&c).div(&b)?, 1)
    } else {
        let two_a = a.add(&a);
        let d = b.mul(&b).sub(&two_a.mul(&c.add(&c))).checked()?;
        let root = square_root(&d, &[base.clone(), u.clone()])?;
        let signed = if branch == 1 { root } else { neg(&root) };
        (signed.sub(&b).div(&two_a)?, if d.is_zero() { 2 } else { 1 })
    };
    Ok((proj::plucker_line(&combine(&base, &C::one(), u, &z))?, m))
}

pub(super) fn construct(
    op: &str,
    rows: Rows,
    points: &[Point],
    lines: &[Line],
    scalars: &[C],
) -> Result<Value, String> {
    let (line, multiplicity) = match (op, points, lines, scalars) {
        ("Axis" | "MemberLine", [], [], [] | [_]) => {
            let v = if op == "Axis" {
                section::axes(&rows)
            } else {
                c::nullspace(rows.clone(), 6)
            };
            let list = roots(&v)?;
            if list.is_empty() {
                return Err(if op == "Axis" {
                    "undefined: no isolated axis"
                } else {
                    "undefined: no isolated family member"
                }
                .into());
            }
            let i = match scalars {
                [k] => index(k, 1, list.len())?,
                _ => 1,
            };
            let (data, m) = &list[i - 1];
            (proj::plucker_line(data)?, *m)
        }
        ("MemberCheck", [], [l], []) => (l.clone(), 1),
        ("MemberThrough", [p], [], []) => (through(&rows, p)?, 1),
        ("MemberOnLine", [], [l], [t]) => {
            let p = match c::point_on_line(l, t) {
                Ok(p) => p,
                Err(_) if l.basis().0.is_at_infinity() && l.basis().1.is_at_infinity() => {
                    let (a, b) = l.basis();
                    let v = combine(a.coordinates(), &C::one().sub(t), b.coordinates(), t);
                    Point::new(v.try_into().map_err(|_| BAD)?)?
                }
                Err(e) => return Err(e),
            };
            (through(&rows, &p)?, 1)
        }
        ("MemberThroughXY", [], [], [s, t]) => (through(&rows, &at(s, t, C::zero(), 0))?, 1),
        ("MemberThroughChart", [], [], [s, t, chart]) => (
            through(&rows, &at(s, t, C::zero(), index(chart, 0, 2)?))?,
            1,
        ),
        ("MemberPartial", [], [], [s, t, x]) => (partial(&rows, s, t, x, 0, 0)?, 1),
        ("MemberPartialChart", [], [], [s, t, x, chart, which]) => (
            partial(&rows, s, t, x, index(chart, 0, 2)?, index(which, 0, 1)?)?,
            1,
        ),
        ("FreeLine" | "MemberCoordinates", [], [], [s, t, u, v]) => (free(s, t, u, v, 0)?, 1),
        ("FreeLineChart" | "MemberCoordinatesChart", [], [], [s, t, u, v, chart]) => {
            (free(s, t, u, v, index(chart, 0, 2)?)?, 1)
        }
        ("ComplexMember" | "GridMember" | "RingMember", [], [], _) => {
            (atlas::point(&rows, op, scalars)?, 1)
        }
        ("SectionLine", [], [], _) => section_line(&rows, scalars)?,
        ("ConicMember", [], [], [x, branch, swap]) => {
            let basis = c::nullspace(rows.clone(), 6);
            if basis.len() != 3 || restricted(&basis).rank()? == 0 {
                return Err("undefined: insufficient section dimension".into());
            }
            let i = index(swap, 0, 1)?;
            solve_affine(
                combine(&basis[i], x, &basis[2], &C::one()),
                &basis[1 - i],
                branch,
            )?
        }
        ("PencilMember", [], [], [x]) | ("PlaneMember", [], [], [x, _]) => {
            let basis = c::nullspace(rows.clone(), 6);
            if basis.len() != scalars.len() + 1 || restricted(&basis).rank()? != 0 {
                return Err("undefined: insufficient section dimension".into());
            }
            let mut p = combine(&basis[0], x, &basis[scalars.len()], &C::one());
            if scalars.len() == 2 {
                p = combine(&p, &C::one(), &basis[1], &scalars[1]);
            }
            (proj::plucker_line(&p)?, 1)
        }
        _ => return Err(BAD.into()),
    };
    let p = line.plucker();
    if op != "Axis" && rows.iter().any(|r| !dot(r, &p).is_zero()) {
        return Err(NONE.into());
    }
    let mut value = line_value(&line);
    value["multiplicity"] = json!(multiplicity);
    Ok(value)
}
