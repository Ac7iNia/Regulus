//! Minimal owned-buffer ABI v1. Callers must use the matching TypeScript client.

/// Allocate an input byte slice. Zero indicates an unsupported input size.
#[no_mangle]
pub extern "C" fn kernel_alloc(len: u32) -> *mut u8 {
    if len == 0 || len as usize > crate::MAX_REQUEST {
        return std::ptr::null_mut();
    }
    Box::into_raw(vec![0u8; len as usize].into_boxed_slice()) as *mut u8
}

/// Allocate a large matrix request only. The decoder independently
/// checks the operation and explicit opt-in before executing any tool.
#[no_mangle]
pub extern "C" fn kernel_alloc_matrix(len: u32) -> *mut u8 {
    if len == 0 || len as usize > crate::matrix::EXTENDED_BYTES {
        return std::ptr::null_mut();
    }
    Box::into_raw(vec![0u8; len as usize].into_boxed_slice()) as *mut u8
}

/// # Safety
/// ptr/len must describe a live allocation returned by this module, freed once.
#[no_mangle]
pub unsafe extern "C" fn kernel_free(ptr: *mut u8, len: u32) {
    if !ptr.is_null() {
        drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(
            ptr,
            len as usize,
        )));
    }
}

#[no_mangle]
pub extern "C" fn kernel_version() -> u32 {
    1
}

/// Returns an owned output buffer, packed as (pointer << 32) | length.
/// # Safety
/// ptr/len must describe a live input allocation returned by kernel_alloc.
#[no_mangle]
pub unsafe extern "C" fn kernel_evaluate(ptr: *const u8, len: u32) -> u64 {
    let input = std::slice::from_raw_parts(ptr, len as usize);
    owned_response(crate::protocol::evaluate(input))
}

/// Optional ABI v1 dense integer fast path. A zero result requests a
/// retry via the original protocol, including its full error reporting.
/// # Safety
/// ptr/len must describe a live input allocation returned by kernel_alloc.
#[no_mangle]
pub unsafe extern "C" fn kernel_evaluate_dense(ptr: *const u8, len: u32) -> u64 {
    let input = std::slice::from_raw_parts(ptr, len as usize);
    crate::matrix::integer::packed::evaluate(input).map_or(0, owned_response)
}

/// Optional ABI v1 sparse integer input. Zero requests the original JSON path.
/// # Safety
/// ptr/len must describe a live input allocation returned by kernel_alloc.
#[no_mangle]
pub unsafe extern "C" fn kernel_evaluate_sparse(ptr: *const u8, len: u32) -> u64 {
    let input = std::slice::from_raw_parts(ptr, len as usize);
    crate::protocol::evaluate_sparse(input).map_or(0, owned_response)
}

/// Optional ABI v1 dictionary for repeated complex scalars. Zero means retry
/// the unmodified JSON request, retaining its diagnostics and limits.
/// # Safety
/// ptr/len must describe a live allocation returned by this module.
#[no_mangle]
pub unsafe extern "C" fn kernel_evaluate_indexed(ptr: *const u8, len: u32) -> u64 {
    let input = std::slice::from_raw_parts(ptr, len as usize);
    crate::protocol::evaluate_indexed(input).map_or(0, owned_response)
}

fn owned_response(bytes: Vec<u8>) -> u64 {
    let result = bytes.into_boxed_slice();
    let length = result.len() as u32;
    let output = Box::into_raw(result) as *mut u8 as u32;
    (u64::from(output) << 32) | u64::from(length)
}
