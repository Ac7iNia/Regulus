mod algebraic;
pub mod constructions;
pub mod geometry;
mod invariants;
mod matrix;
pub mod projective;
pub mod protocol;
pub mod radical;
pub mod scalar;
pub mod tetrahedron;
mod triangle;
mod twisted_cubic;
#[cfg(target_arch = "wasm32")]
mod wasm;

mod feature;
mod measurements;
mod tower;

// Also exposed to TypeScript in @projective3d/contracts. The exact scalar
// grammar is ASCII. JSON framing and all coordinates count towards the ABI cap.
pub(crate) const MAX_SCALAR: usize = 131_072;
pub(crate) const MAX_REQUEST: usize = 2 * 1024 * 1024;
fn check_scalar_size(len: usize) -> Result<(), String> {
    if len > MAX_SCALAR {
        return Err(format!(
            "unsupported-scalar: scalar exceeds {MAX_SCALAR} characters"
        ));
    }
    Ok(())
}
