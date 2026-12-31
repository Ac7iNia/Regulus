//! Strict image of a projective line under the tetrahedral isogonal map.
//! A repeated linear factor is a base point on the source, not another
//! component of the image. The original point map is still undefined there.
use super::*;
use crate::scalar::Complex as C;
use crate::twisted_cubic::Cubic;
use std::array::from_fn;

pub(super) fn image(frame: &Frame, line: &Line, pole: &Vector4) -> Result<Value, String> {
    // The first nonzero local minor fixes the two parameter coordinates
    // lambda_i=s, lambda_j=t. This removes the scale and ordering of both
    // anchors, including a conjugate pair spanning a real line.
    let p = canonical(&frame.line_coordinates(line)?);
    let (i, j) = proj::PAIRS[p.iter().position(|x| !x.is_zero()).unwrap()];
    let skew = proj::line_matrix(&p);
    let forms: [[C; 2]; 4] = from_fn(|r| [skew[r][j].clone(), skew[i][r].clone()]);
    match forms.iter().filter(|v| v.iter().all(C::is_zero)).count() {
        0 => {}
        1 => return Err("undefined: isogonal line contracts to vertex".into()),
        _ => return Err("undefined: isogonal edge entirely indeterminate".into()),
    }

    // Write lambda_r=k_r*f_g. The primitive image coordinates are
    // pole_r/k_r times the product of the other *distinct* forms.
    let mut groups: Vec<([C; 2], usize)> = vec![];
    let mut group = [0; 4];
    let mut weights = from_fn::<_, 4, _>(|_| C::zero());
    for (r, v) in forms.iter().enumerate() {
        let factor = v.iter().find(|x| !x.is_zero()).unwrap();
        let f = [v[0].div(factor)?, v[1].div(factor)?];
        group[r] = match groups.iter().position(|(g, _)| g == &f) {
            Some(k) => {
                groups[k].1 += 1;
                k
            }
            None => {
                groups.push((f, 1));
                groups.len() - 1
            }
        };
        weights[r] = pole[r].div(factor)?.checked()?;
    }
    let degree = groups.len() - 1;
    let local: proj::Matrix = from_fn(|r| {
        let mut row = from_fn(|_| C::zero());
        row[0] = weights[r].clone();
        for (k, ([a, b], _)) in groups.iter().enumerate() {
            if k == group[r] {
                continue;
            }
            for n in (1..=degree).rev() {
                row[n] = row[n].mul(a).add(&row[n - 1].mul(b));
            }
            row[0] = row[0].mul(a);
        }
        row
    });
    let mut m = proj::product(&frame.h, &local);
    let pivot = m[3]
        .iter()
        .chain(m.iter().flatten())
        .find(|z| !z.is_zero())
        .ok_or("undefined: empty isogonal image")?
        .clone();
    for x in m.iter_mut().flatten() {
        *x = x.div(&pivot)?.checked()?;
    }
    let excluded: Vec<_> = groups
        .iter()
        .filter(|(_, n)| *n > 1)
        .map(|([a, b], n)| {
            json!({"parameter":coordinates(&[C::zero().sub(b),a.clone()]),"multiplicity":n-1})
        })
        .collect();
    let mut data = json!({"degree":degree,"chart":[i+1,j+1],"excluded":excluded});
    if degree < 3 {
        data["entries"] = json!(m
            .iter()
            .flat_map(|row| row[..=degree].iter().map(raw_complex))
            .collect::<Vec<_>>());
    }
    let mut result = match degree {
        3 => cubic::result(Cubic::new(m)?)?,
        2 => conics::parameterized(&m)?,
        1 => {
            let [a, b, _, _] = proj::transpose(&m);
            let image = Line::through(Point::new(a)?, Point::new(b)?)?;
            line_value(&image)
        }
        _ => return Err("undefined: empty isogonal image".into()),
    };
    result["isogonalCurve"] = data;
    Ok(result)
}
