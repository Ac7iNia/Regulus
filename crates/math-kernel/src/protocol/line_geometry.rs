//! Exact linear sections of the Klein quadric in world Plücker coordinates.
//! The alternating form of a complex transforms by contragredient congruence.
mod atlas;
mod members;
mod section;

use super::*;
use crate::matrix::Matrix;
use crate::twisted_cubic::Cubic;
use section::{describe, polar, reduce, restricted};
use std::array::from_fn;

type C = Complex;
type Row = Vec<C>;
type Rows = Vec<Row>;
const BAD: &str = "unsupported: invalid line geometry arguments";

fn neg(v: &C) -> C {
    C::zero().sub(v)
}
fn unit(i: usize) -> Vector4 {
    from_fn(|k| if k == i { C::one() } else { C::zero() })
}
fn wedge(v: &Vector4, w: &Vector4) -> Row {
    proj::PAIRS
        .iter()
        .map(|&(i, j)| v[i].mul(&w[j]).sub(&v[j].mul(&w[i])))
        .collect()
}
fn star(p: &Point) -> Rows {
    (0..4)
        .map(|i| polar(&wedge(p.coordinates(), &unit(i))))
        .collect()
}
fn field(plane: &Plane) -> Rows {
    (0..4)
        .map(|i| wedge(plane.coordinates(), &unit(i)))
        .collect()
}
fn upper(m: &proj::Matrix) -> Row {
    proj::PAIRS.iter().map(|&(i, j)| m[i][j].clone()).collect()
}
fn matrix(data: &[C]) -> Result<proj::Matrix, String> {
    if data.len() != 16 {
        return Err(BAD.into());
    }
    Ok(from_fn(|i| from_fn(|j| data[i * 4 + j].clone())))
}
fn equations(data: &[C]) -> Result<Rows, String> {
    if data.len() % 6 != 0 {
        return Err(BAD.into());
    }
    Ok(data.chunks(6).map(|row| row.to_vec()).collect())
}
pub(super) fn axis_constraint(line: &Line) -> Row {
    polar(&line.plucker())
}
pub(super) fn pullback(row: &[C], h: &proj::Matrix) -> Row {
    upper(&proj::product(
        &proj::transpose(h),
        &proj::product(&proj::line_matrix(row), h),
    ))
}
pub(super) fn associated(data: &[C]) -> Result<Row, String> {
    // Use the cubic's own null system, including its basis change.
    let curve = Cubic::new(matrix(data)?)?;
    let columns = (0..4)
        .map(|i| curve.plane(&Point::new(unit(i))?))
        .collect::<Result<Vec<_>, String>>()?;
    Ok(proj::PAIRS
        .iter()
        .map(|&(i, j)| columns[j].coordinates()[i].clone())
        .collect())
}
fn polarity(
    op: &str,
    rows: Rows,
    points: &[Point],
    lines: &[Line],
    planes: &[Plane],
) -> Result<Value, String> {
    let [row] = rows.as_slice() else {
        return Err("undefined: single complex required".into());
    };
    if op == "FamilyMatrix" {
        let local = if points.is_empty() {
            row.clone()
        } else {
            canonical(&pullback(row, &Frame::new(points)?.h))
        };
        let form = proj::line_matrix(&local);
        return matrices::result(
            &Matrix {
                rows: form.iter().map(|r| r.to_vec()).collect(),
            },
            0,
        );
    }
    if section::q(row).is_zero() {
        return Err("undefined: special complex has no null polarity".into());
    }
    let form = proj::line_matrix(row);
    let plane = |x: &Point| Plane::new(proj::apply(&form, x.coordinates()));
    match (op, points, lines, planes) {
        ("FamilyNullPlane", [p], [], []) => plane_value(&plane(p)?),
        ("FamilyNullPole", [], [], [pi]) => Ok(point_geometry(
            &Point::new(proj::apply(&proj::inverse(&form)?, pi.coordinates()))?,
            1,
        )),
        ("FamilyNullLine", [], [l], []) => {
            let (a, b) = l.basis();
            Ok(line_value(&proj::meet_pair(&plane(a)?, &plane(b)?)?))
        }
        _ => Err(BAD.into()),
    }
}

// The polarity of a nonsingular quadric acts on Plücker space by the
// second compound followed by duality. Its two eigenspaces contain the
// rulings. The supplied line selects an eigenvalue without choosing a root.
fn ruling(data: &[C], l: &Line) -> Result<Rows, String> {
    let m = proj::quadric_matrix(data)?;
    proj::inverse(&m)?;
    let image = |p: &[C]| polar(&pullback(p, &m));
    let p = l.plucker();
    let r = image(&p);
    if !proportional(&p, &r) {
        return Err("undefined: line not on quadric".into());
    }
    let i = p.iter().position(|x| !x.is_zero()).ok_or(BAD)?;
    let lambda = r[i].div(&p[i])?;
    let mut rows = vec![vec![C::zero(); 6]; 6];
    for j in 0..6 {
        let mut e = vec![C::zero(); 6];
        e[j] = C::one();
        for (k, x) in image(&e).into_iter().enumerate() {
            rows[k][j] = if j == k { x.sub(&lambda) } else { x };
        }
    }
    Ok(rows)
}

pub(super) fn construct(
    op: &str,
    request: &Value,
    points: &[Point],
    lines: &[Line],
    planes: &[Plane],
    scalars: &[C],
) -> Result<Value, String> {
    let data = request["coefficients"]
        .as_array()
        .into_iter()
        .flatten()
        .map(parse_complex)
        .collect::<Result<Row, _>>()?;
    let rows = match (op, points, lines, planes) {
        ("Atlas", [], _, []) => {
            let slot = match scalars {
                [s] => members::index(s, 0, 15)?,
                [] => 0,
                _ => return Err(BAD.into()),
            };
            return atlas::report(reduce(equations(&data)?)?, lines, slot);
        }
        ("ProjectionCharts", [], [], []) => return atlas::centers(equations(&data)?),
        ("ParameterJoin", [], [_, _], []) | ("ParameterPlane", [], [_, _, _], []) => {
            atlas::parameter_span(equations(&data)?, lines, scalars)?
        }
        ("RegulusGroups", [], _, []) => return atlas::groups(lines),
        (
            "AxisStar" | "AxialField" | "AxialPencil" | "SectionPencil" | "ChartCongruence"
            | "SumRegulus" | "DifferenceRegulus",
            [],
            [],
            [],
        ) => atlas::special_section(op, &equations(&data)?, scalars)?,
        ("LineSpan", [], _, []) => {
            let mut generators = equations(&data)?;
            generators.extend(lines.iter().map(|l| l.plucker()));
            if generators.is_empty() {
                return Err(BAD.into());
            }
            c::nullspace(generators, 6)
        }
        ("ContainingComplex", [], [], []) => atlas::combination(equations(&data)?, scalars)?,
        ("KleinTest", [], [], []) if scalars.len() == 6 => {
            if scalars.iter().all(C::is_zero) {
                return Err("undefined: zero complex coefficients".into());
            }
            let value = section::q(scalars).checked()?;
            return Ok(
                json!({"q":raw_complex(&value),"line":value.is_zero(),"polar":polar(scalars).iter().map(raw_complex).collect::<Vec<_>>()}),
            );
        }
        ("KleinPair", [], [a, b], []) => {
            let value = section::dot(&polar(&a.plucker()), &b.plucker()).checked()?;
            return Ok(
                json!({"b":raw_complex(&value),"meet":value.is_zero(),"same":proportional(&a.plucker(),&b.plucker())}),
            );
        }
        ("KleinQuadric", [], [], []) => return describe(vec![], true),
        ("Plucker", _, [l], []) => {
            let local = if points.is_empty() {
                l.plucker()
            } else {
                proj::transform_line(&Frame::new(points)?.inv, l)?.plucker()
            };
            return matrices::result(
                &Matrix {
                    rows: canonical(&local).into_iter().map(|x| vec![x]).collect(),
                },
                0,
            );
        }
        ("LineStar", [p], [], []) => star(p),
        ("LineField", [], [], [pi]) => field(pi),
        ("LinePencil", [p], [], [pi]) => {
            if !pi.contains(p) {
                return Err("undefined: point outside pencil plane".into());
            }
            let mut rows = star(p);
            rows.extend(field(pi));
            rows
        }
        ("PencilLines", [], [a, b], []) => {
            if !matches!(a.intersect(b), LineIntersection::Point(_)) {
                return Err("undefined: pencil requires distinct intersecting lines".into());
            }
            c::nullspace(vec![a.plucker(), b.plucker()], 6)
        }
        ("Transversals", [], [_, ..], []) if lines.len() <= 5 => {
            lines.iter().map(axis_constraint).collect()
        }
        ("LineComplex" | "BaryLineComplex", _, [], []) if scalars.len() == 6 => {
            if scalars.iter().all(C::is_zero) {
                return Err("undefined: zero complex coefficients".into());
            }
            vec![if op == "BaryLineComplex" {
                pullback(scalars, &Frame::new(points)?.inv)
            } else {
                scalars.to_vec()
            }]
        }
        ("ComplexMatrix", _, [], []) => {
            let m = matrix(scalars)?;
            let row = upper(&m);
            if m != proj::line_matrix(&row) || row.iter().all(C::is_zero) {
                return Err("undefined: expected nonzero alternating matrix".into());
            }
            vec![if points.is_empty() {
                row
            } else {
                pullback(&row, &Frame::new(points)?.inv)
            }]
        }
        ("ComplexThrough", [], [_, _, _, _, _], []) => {
            let rows = c::nullspace(lines.iter().map(Line::plucker).collect(), 6);
            if rows.len() != 1 {
                return Err("non-unique: five lines do not determine one complex".into());
            }
            rows
        }
        ("AssociatedComplex", [], [], []) => vec![associated(&data)?],
        ("KleinSection" | "FamilyCut", _, [], []) => {
            let mut rows = equations(&data)?;
            let mut more = equations(scalars)?;
            if !points.is_empty() {
                let inv = Frame::new(points)?.inv;
                more = more.iter().map(|r| pullback(r, &inv)).collect();
            }
            rows.extend(more);
            rows
        }
        ("Intersect" | "FixedLineFamily", [], [], []) => equations(&data)?,
        ("CongruenceComplexes", [], [], []) => {
            let rows = equations(&data)?;
            if rows.len() != 2 {
                return Err("undefined: two line complexes required".into());
            }
            rows
        }
        ("TransformFamily", _, [], []) => {
            let mut m = matrix(scalars)?;
            if !points.is_empty() {
                let f = Frame::new(points)?;
                m = proj::product(&f.h, &proj::product(&m, &f.inv));
            }
            let inv = proj::inverse(&m)?;
            equations(&data)?
                .iter()
                .map(|r| pullback(r, &inv))
                .collect()
        }
        ("QuadricRegulus", [], [l], []) => ruling(&data, l)?,
        ("OppositeRegulus", [], [], []) => {
            let basis = c::nullspace(equations(&data)?, 6);
            if basis.len() != 3 || restricted(&basis).rank()? != 3 {
                return Err("undefined: nonsingular regulus required".into());
            }
            basis.iter().map(|p| polar(p)).collect()
        }
        ("FamilyMatrix" | "FamilyNullPlane" | "FamilyNullPole" | "FamilyNullLine", ..) => {
            return polarity(op, reduce(equations(&data)?)?, points, lines, planes);
        }
        _ => return members::construct(op, reduce(equations(&data)?)?, points, lines, scalars),
    };
    describe(rows, false)
}
