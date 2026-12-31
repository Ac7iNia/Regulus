//! Exact data for the inspector. Only the optional display numbers are rounded.
use crate::projective::PAIRS;
use crate::radical::Real;
use crate::tetrahedron::{opposite, Angle, Frame};
use serde_json::{json, Value};

fn display(x: &Real) -> Option<f64> {
    x.to_f64()
        .filter(|v| v.is_finite() && (*v != 0. || x.is_zero()))
}
fn magnitude(squared: Real) -> Value {
    let approximation = display(&squared).filter(|x| *x > 0.).map(f64::sqrt);
    json!({"squared":squared.to_string(),"approximation":approximation})
}
fn angle(a: Angle) -> Value {
    // atan2 keeps acute and obtuse angles distinct even near 0 and pi.
    let determinant = a.denominator_squared.sub(&a.numerator.mul(&a.numerator));
    let degrees = display(&determinant)
        .filter(|x| *x > 0.)
        .zip(display(&a.numerator))
        .map(|(d, n)| d.sqrt().atan2(n).to_degrees());
    json!({"numerator":a.numerator.to_string(),"denominatorSquared":a.denominator_squared.to_string(),"degrees":degrees})
}
pub fn metrics(f: &Frame) -> Value {
    let volume = f.signed_volume();
    let mut angles = vec![];
    for i in 0..4 {
        let [a, b, c] = opposite(i);
        for (j, k, l) in [(b, a, c), (a, b, c), (a, c, b)] {
            angles.push(json!({"vertices":[j,k,l],"angle":angle(f.face_angle(j,k,l))}));
        }
    }
    let two = Real::one().add(&Real::one());
    let gram = (1..4)
        .map(|i| {
            (1..4)
                .map(|j| {
                    let a = f.length_squared(0, i).add(&f.length_squared(0, j));
                    a.sub(&f.length_squared(i, j))
                        .div(&two)
                        .expect("nonzero divisor")
                        .to_string()
                })
                .collect::<Vec<_>>()
        })
        .collect::<Vec<_>>();
    json!({
        "gram":gram,
        "signedVolume":volume.to_string(),"volume":volume.abs().to_string(),"approximation":display(&volume),
        "areas":(0..4).map(|i|magnitude(f.area_squared(i))).collect::<Vec<_>>(),
        "edges":PAIRS.iter().map(|&(i,j)|json!({"vertices":[i,j],"length":magnitude(f.length_squared(i,j)),"dihedral":angle(f.dihedral(i,j))})).collect::<Vec<_>>(),
        "angles":angles
    })
}
