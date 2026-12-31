//! Scalar expressions tied to ordered frame positions, never to display names.
use crate::radical::Real;
use crate::tetrahedron::{Angle, Frame};

pub struct Quantity {
    pub value: Real,
    pub dimension: i32,
}
impl Quantity {
    fn new(value: Real, dimension: i32) -> Result<Self, String> {
        Ok(Self {
            value: value.checked()?,
            dimension,
        })
    }
    fn cosine(a: Angle) -> Result<Self, String> {
        Self::new(a.numerator.div(&a.denominator_squared.sqrt_checked()?)?, 0)
    }
}
struct Parser<'a> {
    s: &'a str,
    frame: &'a Frame,
    budget: usize,
}
const INVALID: &str = "undefined: invalid weight expression";
const DIM: &str = "undefined: invalid weight dimensions";
impl Parser<'_> {
    fn eat(&mut self, t: &str) -> bool {
        self.s = self.s.trim_start();
        if let Some(tail) = self.s.strip_prefix(t) {
            self.s = tail;
            true
        } else {
            false
        }
    }
    fn sum(&mut self) -> Result<Quantity, String> {
        let mut x = self.product()?;
        loop {
            let plus = self.eat("+");
            if !plus && !self.eat("-") {
                return Ok(x);
            }
            let y = self.product()?;
            if x.dimension != y.dimension {
                return Err(DIM.into());
            }
            x = Quantity::new(
                if plus {
                    x.value.add(&y.value)
                } else {
                    x.value.sub(&y.value)
                },
                x.dimension,
            )?;
        }
    }
    fn product(&mut self) -> Result<Quantity, String> {
        let mut x = self.power()?;
        loop {
            if self.eat("*") {
                let y = self.power()?;
                x = Quantity::new(x.value.mul(&y.value), x.dimension + y.dimension)?;
            } else if self.eat("/") {
                let y = self.power()?;
                x = Quantity::new(x.value.div(&y.value)?, x.dimension - y.dimension)?;
            } else {
                return Ok(x);
            }
        }
    }
    fn power(&mut self) -> Result<Quantity, String> {
        let mut neg = false;
        loop {
            if self.eat("-") {
                neg = !neg;
            } else if !self.eat("+") {
                break;
            }
        }
        let mut x = self.atom()?;
        if self.eat("^") {
            let minus = self.eat("-");
            self.s = self.s.trim_start();
            let k = self.s.bytes().take_while(u8::is_ascii_digit).count();
            let n = self.s[..k].parse::<i32>().map_err(|_| INVALID)?;
            self.s = &self.s[k..];
            if n > 12 || n as usize > self.budget {
                return Err("unsupported: feature power limit".into());
            }
            self.budget -= n as usize;
            if x.value.is_zero() && n == 0 {
                return Err(INVALID.into());
            }
            let mut r = Real::parse("1")?;
            for _ in 0..n {
                r = r.mul(&x.value).checked()?;
            }
            // Bound repeated exponentiation of already large rational values.
            crate::check_scalar_size(r.to_string().len())?;
            let d = n
                .checked_mul(x.dimension)
                .filter(|k| k.unsigned_abs() <= 1024)
                .ok_or("unsupported: feature power limit")?;
            x = if minus {
                Quantity::new(Real::parse("1")?.div(&r)?, -d)?
            } else {
                Quantity::new(r, d)?
            };
        }
        if neg {
            x.value = x.value.neg();
        }
        Ok(x)
    }
    fn atom(&mut self) -> Result<Quantity, String> {
        self.s = self.s.trim_start();
        if self.s.starts_with("alg(") {
            let end = self.s.find(')').ok_or(INVALID)? + 1;
            let value = Real::parse(&self.s[..end])?;
            self.s = &self.s[end..];
            return Quantity::new(value, 0);
        }
        let sqrt = self.eat("sqrt");
        if self.eat("(") {
            let x = self.sum()?;
            if !self.eat(")") {
                return Err(INVALID.into());
            }
            if !sqrt {
                return Ok(x);
            }
            if x.dimension % 2 != 0 {
                return Err(DIM.into());
            }
            return Quantity::new(x.value.sqrt_checked()?, x.dimension / 2);
        }
        if sqrt {
            return Err(INVALID.into());
        }
        let k = self
            .s
            .bytes()
            .take_while(|b| b.is_ascii_alphanumeric() || *b == b'_' || *b == b'.')
            .count();
        let (token, rest) = self.s.split_at(k);
        self.s = rest;
        let f = self.frame;
        let idx = |d: &u8| (d - b'1') as usize;
        match token.as_bytes() {
            [b'S', b'_', i @ b'A'..=b'D'] => {
                Quantity::new(f.area_squared((i - b'A') as usize).sqrt_checked()?, 2)
            }
            [b'S', b'_', i @ b'1'..=b'4'] => {
                Quantity::new(f.area_squared(idx(i)).sqrt_checked()?, 2)
            }
            [b'a', b'_', i @ b'1'..=b'4', j @ b'1'..=b'4'] if i != j => {
                Quantity::new(f.length_squared(idx(i), idx(j)).sqrt_checked()?, 1)
            }
            [b'c', b'_', i @ b'1'..=b'4', j @ b'1'..=b'4'] if i != j => {
                Quantity::cosine(f.dihedral(idx(i), idx(j)))
            }
            [b'c', b'_', i @ b'1'..=b'4', j @ b'1'..=b'4', k @ b'1'..=b'4']
                if i != j && j != k && i != k =>
            {
                Quantity::cosine(f.face_angle(idx(i), idx(j), idx(k)))
            }
            b"k_op" => {
                let p = |i, j, k, l| f.length_squared(i, j).mul(&f.length_squared(k, l));
                let k2 = p(0, 1, 2, 3);
                if !k2.sub(&p(0, 2, 1, 3)).is_zero() || !k2.sub(&p(0, 3, 1, 2)).is_zero() {
                    return Err("undefined: unequal products of opposite edges".into());
                }
                Quantity::new(k2.sqrt_checked()?, 2)
            }
            b"V" => Quantity::new(f.signed_volume().abs(), 3),
            b"V_or" => Quantity::new(f.signed_volume(), 3),
            [b'0'..=b'9' | b'.', ..] => Quantity::new(Real::parse(token)?, 0),
            _ => Err(INVALID.into()),
        }
    }
}
pub fn evaluate(frame: &Frame, source: &str) -> Result<Quantity, String> {
    crate::check_scalar_size(source.len())?;
    // A long sum of independent radicals does not deepen the parse stack.
    let mut depth = 0usize;
    for c in source.bytes() {
        match c {
            b'(' => depth += 1,
            b')' => depth = depth.saturating_sub(1),
            _ => (),
        }
        if depth > 32 {
            return Err("unsupported: feature nesting exceeds 32".into());
        }
    }
    let mut p = Parser {
        s: source,
        frame,
        budget: 24,
    };
    let value = p.sum()?;
    if !p.s.trim().is_empty() {
        return Err(INVALID.into());
    }
    Ok(value)
}
