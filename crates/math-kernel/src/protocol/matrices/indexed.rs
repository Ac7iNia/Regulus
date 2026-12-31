//! Optional dictionary representation for repeated exact complex entries.
//! All refusals are retried via the original decoder. The compressed length
//! never replaces a charge against the original input or output budget.
use super::*;
use crate::matrix::EXTENDED_BYTES;
use std::collections::HashMap;

const MAX_ATOMS: usize = 4096;

struct Table {
    dimension: i64,
    rows: Vec<Vec<usize>>,
}

fn read_table(
    m: &Value,
    sizes: &[usize],
    counts: &mut [usize],
    remaining: &mut usize,
) -> Option<Table> {
    if m.as_object()?.len() != 2 {
        return None;
    }
    let dimension = m["dimension"]
        .as_i64()
        .filter(|d| (-128..=128).contains(d))?;
    let rows = m["entries"]
        .as_array()
        .filter(|a| (1..=DENSE_LIMIT).contains(&a.len()))?;
    let width = rows[0].as_array()?.len();
    if !(1..=DENSE_LIMIT).contains(&width) {
        return None;
    }
    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        let row = row.as_array().filter(|r| r.len() == width)?;
        *remaining = remaining.checked_sub(3)?;
        let mut ids = Vec::with_capacity(width);
        for key in row {
            let k = usize::try_from(key.as_u64()?).ok()?;
            *remaining = remaining.checked_sub(*sizes.get(k)?)?;
            counts[k] += 1;
            ids.push(k);
        }
        out.push(ids);
    }
    Some(Table {
        dimension,
        rows: out,
    })
}

// Relabel a layout operation once per atom. The same canonical scalar
// writer and output charges also apply to the expanded result.
fn layout(tool: &str, table: &Table, values: &[Complex], counts: &[usize]) -> Option<Value> {
    crate::radical::Real::common_field(values.iter().flat_map(|z| [&z.re, &z.im])).ok()?;
    let mut remaining = EXTENDED_BYTES - 256;
    let mut atoms = Vec::with_capacity(values.len());
    for (z, &n) in values.iter().zip(counts) {
        let pair = if tool == "MatrixConjugate" {
            encoded_entry(&z.conjugate(), n, &mut remaining)
        } else {
            encoded_entry(z, n, &mut remaining)
        };
        atoms.push(pair.ok()?);
    }
    let entries = if tool == "MatrixTranspose" {
        let rows = &table.rows;
        (0..rows[0].len())
            .map(|j| Value::Array(rows.iter().map(|r| Value::from(r[j])).collect()))
            .collect()
    } else {
        table
            .rows
            .iter()
            .map(|r| Value::Array(r.iter().copied().map(Value::from).collect()))
            .collect()
    };
    let mut out = json!({"kind":"matrix","points":[],"matrix":{"dimension":table.dimension}});
    out["matrix"]["entries"] = Value::Array(entries);
    out["matrix"]["atoms"] = Value::Array(atoms);
    Some(out)
}

fn compact(m: &mut Value) {
    let Some(rows) = m.get("entries").and_then(Value::as_array) else {
        return;
    };
    let mut ids = HashMap::<(&str, &str), usize>::new();
    let mut atoms = Vec::new();
    let mut data = Vec::with_capacity(rows.len());
    let mut n = 0;
    for row in rows {
        let Some(row) = row.as_array() else { return };
        let mut out = Vec::with_capacity(row.len());
        for pair in row {
            let (Some(re), Some(im)) = (pair[0].as_str(), pair[1].as_str()) else {
                return;
            };
            let id = ids.entry((re, im)).or_insert_with(|| {
                atoms.push(pair.clone());
                atoms.len() - 1
            });
            if atoms.len() > MAX_ATOMS {
                return;
            }
            out.push(Value::from(*id));
        }
        n += row.len();
        data.push(Value::Array(out));
    }
    if !atoms.is_empty() && atoms.len() * 2 <= n {
        m["entries"] = Value::Array(data);
        m["atoms"] = Value::Array(atoms);
    }
}

fn compute(v: &Value) -> Option<Value> {
    if v.as_object()?.len() != 7 || v["protocolVersion"] != 1 || byte_limit(v) != EXTENDED_BYTES {
        return None;
    }
    let tool = v["tool"].as_str()?;
    let data = v["matrices"].as_array()?;
    if data.len() != matrix_count(tool) || matches!(tool, "MatrixEntry" | "MatrixScale") {
        return None;
    }
    let atoms = v["atoms"]
        .as_array()
        .filter(|a| (1..=MAX_ATOMS).contains(&a.len()))?;
    let sizes = atoms
        .iter()
        .map(|p| {
            let pair = p.as_array().filter(|a| a.len() == 2)?;
            if !pair.iter().all(Value::is_string) {
                return None;
            }
            Some(serde_json::to_vec(p).ok()?.len() + 1)
        })
        .collect::<Option<Vec<_>>>()?;
    let mut counts = vec![0; atoms.len()];
    // Fixed fields and up to two dimensions fit well within this reserve.
    let mut remaining = EXTENDED_BYTES - 1024;
    let tables = data
        .iter()
        .map(|m| read_table(m, &sizes, &mut counts, &mut remaining))
        .collect::<Option<Vec<_>>>()?;
    if counts.contains(&0) {
        return None;
    }
    let values = atoms
        .iter()
        .map(|p| {
            check_sources(p).ok()?;
            let z = parse_complex(p).ok()?;
            cost(&z).ok()?;
            Some(z)
        })
        .collect::<Option<Vec<_>>>()?;
    let first = &tables[0];
    if matches!(tool, "Matrix" | "MatrixConjugate" | "MatrixTranspose") {
        let (h, w) = (first.rows.len(), first.rows[0].len());
        let nonzero = values
            .iter()
            .zip(&counts)
            .filter(|(z, _)| !z.is_zero())
            .map(|(_, n)| *n)
            .sum::<usize>();
        if !prefer_blocks(h, w, nonzero) {
            return layout(tool, first, &values, &counts);
        }
    }
    let matrices = tables
        .into_iter()
        .map(|t| {
            let rows = t
                .rows
                .into_iter()
                .map(|r| r.into_iter().map(|k| values[k].clone()).collect())
                .collect();
            Some((Matrix::new(rows).ok()?, t.dimension))
        })
        .collect::<Option<Vec<_>>>()?;
    let mut out = compute_dense(tool, v, &[], DENSE_LIMIT, matrices).ok()?;
    if let Some(m) = out.get_mut("matrix") {
        compact(m);
        if let Some(b) = m.get_mut("basis") {
            compact(b);
        }
    }
    Some(out)
}

pub(crate) fn evaluate(input: &[u8]) -> Option<Vec<u8>> {
    if input.len() > EXTENDED_BYTES {
        return None;
    }
    let request: Value = serde_json::from_slice(input).ok()?;
    let mut reply = exact(Value::Null);
    reply["value"] = compute(&request)?;
    serde_json::to_vec(&reply)
        .ok()
        .filter(|b| b.len() <= EXTENDED_BYTES)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn indexed_abi_checks_expanded_size_shape_and_operation() {
        let call = |v: &Value| evaluate(&serde_json::to_vec(v).unwrap()).is_some();
        let mut v = json!({"protocolVersion":1,"op":"construct","tool":"MatrixTranspose","matrixMode":"extended",
            "matrixBytes":EXTENDED_BYTES,"matrices":[{"dimension":-1,"entries":[[0,0]]}],"atoms":[["1/7","0"]]});
        assert!(call(&v));
        for (k, value) in [
            ("protocolVersion", json!(2)),
            ("matrixMode", json!("normal")),
            ("tool", json!("MatrixSolve")),
            ("matrixBytes", json!(0)),
            ("scalars", json!([])),
            ("tool", json!("MatrixScale")),
            ("atoms", json!([["0/0", "0"]])),
        ] {
            let mut bad = v.clone();
            bad[k] = value;
            assert!(!call(&bad));
        }
        for value in [
            json!([[0, 1]]),
            json!([[-1]]),
            json!([[]]),
            json!([[0], [0, 0]]),
            json!([vec![0; DENSE_LIMIT + 1]]),
        ] {
            let mut bad = v.clone();
            bad["matrices"][0]["entries"] = value;
            assert!(!call(&bad));
        }
        v["matrices"][0]["entries"] = json!(vec![vec![0; 256]; 256]);
        v["atoms"] = json!([["1".repeat(300), "0"]]);
        assert!(!call(&v));
        assert!(evaluate(b"{}").is_none());
        assert!(evaluate(b"[").is_none());
    }
}
