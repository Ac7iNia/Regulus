//! Enumerate balanced fibres on the unramified modular tensor.
//! A proposal from this routine always requires verification over Q.
use super::*;
use integer::modular::{
    digit, div_rem as divide, gcd, inverse, mul, power, product, reciprocal, M,
};
use std::collections::HashMap;

fn trim(a: &mut M) {
    while a.last() == Some(&0) {
        a.pop();
    }
}
fn apply(rows: &[M], v: &[i64], p: i64) -> M {
    let mut out = vec![0; rows.len()];
    for (row, x) in rows.iter().zip(v) {
        if *x != 0 {
            for (a, b) in out.iter_mut().zip(row) {
                *a += x * b;
            }
        }
    }
    for c in &mut out {
        *c %= p;
    }
    out
}
fn frobenius(f: &[i64], p: i64) -> Vec<M> {
    let step = power(vec![0, 1], p, f, p);
    let mut out = vec![vec![1]];
    for i in 1..f.len() - 1 {
        out.push(mul(&out[i - 1], &step, f, p));
    }
    out
}
fn subtract_x(mut a: M, p: i64) -> M {
    a.resize(a.len().max(2), 0);
    a[1] = (a[1] + p - 1) % p;
    trim(&mut a);
    a
}

// Distinct-degree splitting followed by quadratic characters of norms.
// Avoid a scan through the entire residue field for large primes.
fn equal(h: M, d: usize, p: i64, seed: &mut i64, out: &mut Vec<M>) -> Option<()> {
    if h.len() == d + 1 {
        out.push(h);
        return Some(());
    }
    let phi = frobenius(&h, p);
    for _ in 0..12 {
        let mut x: M = (1..h.len())
            .map(|_| {
                *seed = *seed * 16807 % 2147483647;
                *seed % p
            })
            .collect();
        let mut t = x.clone();
        for _ in 1..d {
            x = apply(&phi, &x, p);
            t = mul(&t, &x, &h, p);
        }
        let mut r = power(t, (p - 1) / 2, &h, p);
        if r.is_empty() {
            continue;
        }
        r[0] = (r[0] + p - 1) % p;
        trim(&mut r);
        let u = gcd(h.clone(), r, p);
        if u.len() > 1 && u.len() < h.len() {
            let v = divide(h, &u, p).0;
            equal(u, d, p, seed, out)?;
            return equal(v, d, p, seed, out);
        }
    }
    None
}
pub(super) fn factors(f: &[i64], p: i64) -> Option<Vec<M>> {
    let derivative = f
        .iter()
        .enumerate()
        .skip(1)
        .map(|(i, c)| (*c * i as i64) % p)
        .collect();
    if gcd(f.to_vec(), derivative, p).len() != 1 {
        return None;
    }
    let phi = frobenius(f, p);
    let mut x = vec![0, 1];
    let mut h = f.to_vec();
    let mut out = vec![];
    let mut seed = 23;
    for d in 1..f.len() {
        if 2 * d >= h.len() {
            break;
        }
        x = apply(&phi, &x, p);
        let a = gcd(h.clone(), subtract_x(x.clone(), p), p);
        if a.len() == 1 {
            continue;
        }
        h = divide(h, &a, p).0;
        equal(a, d, p, &mut seed, &mut out)?;
    }
    if h.len() > 1 {
        out.push(h);
    }
    out.sort_by_key(|a| std::cmp::Reverse(a.len()));
    Some(out)
}

#[derive(Clone, Copy)]
pub(super) struct Pair {
    pub i: usize,
    pub j: usize,
    pub period: usize,
    pub phase: usize,
}
struct Search<'a> {
    x: &'a [M],
    y: &'a [M],
    rows: Vec<usize>,
    cols: Vec<usize>,
    plans: Vec<Vec<Pair>>,
    chosen: Vec<Pair>,
    steps: usize,
}
impl Search<'_> {
    // For a one-point fibre a whole X orbit maps onto a single Y
    // orbit. Expand phases only once the multiplicities all agree.
    fn assign(&mut self, i: usize) -> Option<()> {
        self.steps = self.steps.checked_sub(1)?;
        if i == self.x.len() {
            let count = self
                .chosen
                .iter()
                .try_fold(1usize, |k, t| k.checked_mul(t.period))?;
            if count > 16384 - self.plans.len() {
                return None;
            }
            for mut k in 0..count {
                self.plans.push(
                    self.chosen
                        .iter()
                        .map(|t| {
                            let phase = k % t.period;
                            k /= t.period;
                            Pair { phase, ..*t }
                        })
                        .collect(),
                );
            }
            return Some(());
        }
        let a = self.x[i].len() - 1;
        for j in 0..self.y.len() {
            let b = self.y[j].len() - 1;
            if a % b != 0 || a / b > self.cols[j] {
                continue;
            }
            self.cols[j] -= a / b;
            self.chosen.push(Pair {
                i,
                j,
                period: b,
                phase: 0,
            });
            self.assign(i + 1)?;
            self.chosen.pop();
            self.cols[j] += a / b;
        }
        Some(())
    }
    fn visit(&mut self, k: usize) -> Option<()> {
        self.steps = self.steps.checked_sub(1)?;
        if self.plans.len() > 1024 {
            return None;
        }
        if k == self.x.len() * self.y.len() {
            if self.cols.iter().all(|&x| x == 0) {
                self.plans.push(self.chosen.clone());
            }
            return Some(());
        }
        let (i, j) = (k / self.y.len(), k % self.y.len());
        let (a, b) = (self.x[i].len() - 1, self.y[j].len() - 1);
        let next = |s: &mut Self| {
            if j + 1 == s.y.len() && s.rows[i] != 0 || i + 1 == s.x.len() && s.cols[j] != 0 {
                Some(())
            } else {
                s.visit(k + 1)
            }
        };
        next(self)?;
        let d = a.gcd(&b);
        for c in (1..=d).rev() {
            if d % c != 0 || a > c * self.cols[j] || b > c * self.rows[i] {
                continue;
            }
            if self
                .chosen
                .iter()
                .any(|t| (i == t.i || j == t.j) && t.period != c)
            {
                continue;
            }
            self.cols[j] -= a / c;
            self.rows[i] -= b / c;
            for phase in 0..c {
                self.chosen.push(Pair {
                    i,
                    j,
                    period: c,
                    phase,
                });
                next(self)?;
                self.chosen.pop();
            }
            self.cols[j] += a / c;
            self.rows[i] += b / c;
        }
        Some(())
    }
}

struct Choice {
    p: i64,
    left: Vec<M>,
    right: Vec<M>,
    plans: Vec<Vec<Pair>>,
}
fn reduce(f: &[BigInt], p: i64) -> M {
    f.iter().map(|v| digit(v, p)).collect()
}
fn choose(f: &[BigInt], g: &[BigInt], d: usize) -> Option<Choice> {
    let (n, m) = (f.len() - 1, g.len() - 1);
    let mut best: Option<Choice> = None;
    let mut remaining = 20;
    for i in 0..1024 {
        let p = ((1_000_000 / d - i) * d + 1) as i64;
        if p % 2 == 0
            || (3..=1000)
                .step_by(2)
                .take_while(|k| k * k <= p)
                .any(|k| p % k == 0)
        {
            continue;
        }
        if remaining == 0 {
            break;
        }
        remaining -= 1;
        let Some(left) = factors(&reduce(f, p), p) else {
            continue;
        };
        let Some(right) = factors(&reduce(g, p), p) else {
            continue;
        };
        if left.len() * right.len() > 48 {
            continue;
        }
        let mut search = Search {
            x: &left,
            y: &right,
            rows: vec![m / d; left.len()],
            cols: vec![n / d; right.len()],
            plans: vec![],
            chosen: vec![],
            steps: 20000,
        };
        if (if d == m {
            search.assign(0)
        } else {
            search.visit(0)
        })
        .is_none()
        {
            continue;
        }
        let plans = search.plans;
        if plans.is_empty() {
            return None;
        }
        let count = plans.len();
        if best.as_ref().is_none_or(|v| count < v.plans.len()) {
            best = Some(Choice {
                p,
                left,
                right,
                plans,
            });
        }
        if count <= d || d == m && count <= 3 * d {
            break;
        }
    }
    best
}

pub(super) fn traces(a: &[i64], p: i64) -> M {
    let n = a.len() - 1;
    let mut t = vec![n as i64];
    for k in 1..=n {
        let s: i64 = (1..=k)
            .map(|i| a[n - i] * if i == k { k as i64 } else { t[k - i] })
            .sum();
        t.push((-s).rem_euclid(p));
    }
    t
}
fn multiply(a: &[i64], b: &[i64], f: &[i64], g: &[i64], p: i64) -> M {
    let (n, m) = (f.len() - 1, g.len() - 1);
    let w = 2 * m - 1;
    let mut out = vec![0; (2 * n - 1) * w];
    let pos: Vec<_> = (0..n * m).map(|k| k / m * w + k % m).collect();
    for (i, &x) in a.iter().enumerate().filter(|(_, x)| **x != 0) {
        for (j, &y) in b.iter().enumerate() {
            out[pos[i] + pos[j]] += x * y;
        }
    }
    for i in (n..2 * n - 1).rev() {
        for j in 0..w {
            let t = out[i * w + j] % p;
            for k in 0..n {
                out[(i - n + k) * w + j] -= t * f[k];
            }
        }
    }
    for i in 0..n {
        for j in (m..w).rev() {
            let t = out[i * w + j] % p;
            for k in 0..m {
                out[i * w + j - m + k] -= t * g[k];
            }
        }
    }
    pos.into_iter().map(|j| out[j].rem_euclid(p)).collect()
}

// F_(p^n) tensor F_(p^m) is gcd(n,m) copies of F_(p^lcm(n,m)).
// A trace with a simple value separates one component. Frobenius
// on the first coordinate alone cycles through every component.
pub(super) fn orbits(f: &[i64], g: &[i64], p: i64, split_trace: bool) -> Option<Vec<M>> {
    let (n, m) = (f.len() - 1, g.len() - 1);
    let (d, size) = (n.gcd(&m), n * m);
    let mut one = vec![0; size];
    one[0] = 1;
    if d == 1 {
        return Some(vec![one]);
    }
    let (fx, fy, tx, ty) = (frobenius(f, p), frobenius(g, p), traces(f, p), traces(g, p));
    let trace: M = (0..size).map(|i| tx[i / m] * ty[i % m] % p).collect();
    let mut seed = 19i64;
    let mut random = || {
        seed = seed * 16807 % 2147483647;
        seed % p
    };
    for _ in 0..4 {
        let mut x: M = (0..n).map(|_| random()).collect();
        let mut y: M = (0..m).map(|_| random()).collect();
        let mut t = vec![0; size];
        for _ in 0..size / d {
            for i in 0..size {
                t[i] = (t[i] + x[i / m] * y[i % m]) % p;
            }
            x = apply(&fx, &x, p);
            y = apply(&fy, &y, p);
        }
        let mut powers = vec![one.clone()];
        let mut s = vec![d as i64];
        let mut h = vec![1];
        for k in 1..=d {
            let w = if k == 1 {
                t.clone()
            } else {
                multiply(&powers[k - 1], &t, f, g, p)
            };
            let v: i64 = w.iter().zip(&trace).map(|(a, b)| a * b).sum();
            s.push(v % p * inverse((size / d) as i64, p) % p);
            powers.push(w);
            let c: i64 = (1..=k).map(|i| h[k - i] * s[i]).sum();
            h.push((-c).rem_euclid(p) * inverse(k as i64, p) % p);
        }
        let mut q = vec![1; d];
        // For repeated small slices, pick a linear factor instead of
        // scanning all of F_p. Keep the original full-tensor ordering.
        let search = if split_trace {
            let polynomial: M = h.iter().rev().copied().collect();
            let Some(root) =
                factors(&polynomial, p).and_then(|list| list.into_iter().find(|r| r.len() == 2))
            else {
                continue;
            };
            let a = (p - root[0]) % p;
            a..a + 1
        } else {
            0..p
        };
        for a in search {
            let mut v = 1;
            for i in 1..d {
                q[i] = (h[i] + q[i - 1] * a) % p;
                v = (v * a + q[i]) % p;
            }
            if v == 0 || (h[d] + q[d - 1] * a) % p != 0 {
                continue;
            }
            let inv = inverse(v, p);
            let e = (0..size)
                .map(|i| (0..d).map(|j| q[j] * powers[d - 1 - j][i]).sum::<i64>() % p * inv % p)
                .collect::<M>();
            let mut result = vec![e];
            while result.len() < d {
                let u = result.last()?;
                let mut v = vec![0; size];
                for i in 0..n {
                    for j in 0..fx[i].len() {
                        for k in 0..m {
                            v[j * m + k] += u[i * m + k] * fx[i][j];
                        }
                    }
                }
                result.push(v.into_iter().map(|x| x % p).collect());
            }
            return Some(result);
        }
    }
    None
}

fn basis(f: &[i64], a: &[i64], p: i64) -> Option<Vec<M>> {
    let h = divide(f.to_vec(), a, p).0;
    let mut b = vec![product(&h, &reciprocal(h.clone(), a, p)?, p)];
    for i in 1..a.len() - 1 {
        b.push(mul(&b[i - 1], &[0, 1], f, p));
    }
    Some(b)
}
fn lift(e: &[i64], x: &[M], y: &[M], n: usize, m: usize, p: i64) -> M {
    let (mut row, mut out) = (vec![0; n * y.len()], vec![0; n * m]);
    for i in 0..x.len() {
        for k in 0..x[i].len() {
            for j in 0..y.len() {
                row[k * y.len() + j] += x[i][k] * e[i * y.len() + j];
            }
        }
    }
    for j in 0..y.len() {
        for k in 0..y[j].len() {
            for i in 0..n {
                out[i * m + k] += y[j][k] * (row[i * y.len() + j] % p);
            }
        }
    }
    out.into_iter().map(|v| v % p).collect()
}

pub(super) struct Chart {
    pub p: i64,
    pub plans: Vec<Vec<Pair>>,
    pub partial: bool,
    pub parts: HashMap<(usize, usize), Vec<M>>,
}
impl Chart {
    pub fn candidate(&self, plan: &[Pair], size: usize) -> M {
        let mut out = vec![0; size];
        for t in plan {
            for e in self.parts[&(t.i, t.j)]
                .iter()
                .skip(t.phase)
                .step_by(t.period)
            {
                for (a, b) in out.iter_mut().zip(e) {
                    *a += b;
                }
            }
        }
        out.into_iter().map(|v| v % self.p).collect()
    }
}
pub(super) fn modular_fibres(f: &[BigInt], g: &[BigInt], d: usize) -> Option<Chart> {
    let Choice {
        p,
        left,
        right,
        plans,
    } = choose(f, g, d)?;
    let (n, m) = (f.len() - 1, g.len() - 1);
    let (a, b) = (reduce(f, p), reduce(g, p));
    let x = left
        .iter()
        .map(|h| basis(&a, h, p))
        .collect::<Option<Vec<_>>>()?;
    let y = right
        .iter()
        .map(|h| basis(&b, h, p))
        .collect::<Option<Vec<_>>>()?;
    let mut parts = HashMap::new();
    let mut work = 0;
    for t in plans.iter().flatten() {
        let (i, j) = (t.i, t.j);
        if parts.contains_key(&(i, j)) {
            continue;
        }
        let size = x[i].len() * y[j].len();
        work += size * size * x[i].len().gcd(&y[j].len());
        if work > 48_000_000 {
            return None;
        }
        let values = orbits(&left[i], &right[j], p, false)?
            .iter()
            .map(|e| lift(e, &x[i], &y[j], n, m, p))
            .collect();
        parts.insert((i, j), values);
    }
    Some(Chart {
        p,
        plans,
        partial: left.len() > 1,
        parts,
    })
}
