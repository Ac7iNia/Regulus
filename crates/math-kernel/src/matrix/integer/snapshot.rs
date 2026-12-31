//! One bounded, thread-local slot per matrix algorithm. Keys contain
//! every coefficient, preserving shape and order. No right side or output
//! object survives an evaluation. The worksheet uses the same partition.
use super::super::EXTENDED_BYTES;
use std::{cell::RefCell, rc::Rc};

pub(super) const LIMIT: usize = EXTENDED_BYTES / 4;

type Entry<T, V> = (Vec<Vec<T>>, Rc<V>);
pub(super) struct Slot<T, V>(RefCell<Option<Entry<T, V>>>);

impl<T: PartialEq, V> Slot<T, V> {
    pub(super) const fn new() -> Self {
        Self(RefCell::new(None))
    }
    pub(super) fn get(&self, source: &[Vec<T>]) -> Option<Rc<V>> {
        let entry = self.0.borrow();
        let (key, value) = entry.as_ref()?;
        (key == source).then(|| Rc::clone(value))
    }
    pub(super) fn save(&self, source: Vec<Vec<T>>, value: &Rc<V>, charge: usize) {
        if charge <= LIMIT {
            *self.0.borrow_mut() = Some((source, Rc::clone(value)));
        }
    }
}

pub(super) fn square_storage(n: usize) -> usize {
    256 + n * (192 + 8 * n)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn snapshots_retain_only_one_budgeted_private_copy() {
        let slot = Slot::new();
        let mut key = vec![vec![3i64]];
        let value = Rc::new(17usize);
        slot.save(key.clone(), &value, LIMIT + 1);
        assert!(slot.get(&key).is_none());
        slot.save(key.clone(), &value, LIMIT);
        assert!(Rc::ptr_eq(&slot.get(&key).unwrap(), &value));
        key[0][0] += 1;
        assert!(slot.get(&key).is_none());
        slot.save(key, &value, 192);
        assert!(slot.get(&[vec![3]]).is_none());
    }
}
