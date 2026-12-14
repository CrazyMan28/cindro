//! Which sessions each window watches (ARCHITECTURE 4.4). Core is subscribed to the sorted
//! union; a closed window's share is dropped.

use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone, Default)]
pub struct Subscriptions {
    holders: BTreeMap<String, BTreeSet<String>>,
}

impl Subscriptions {
    /// Replaces a holder's set; true when the union changed.
    pub fn set(&mut self, holder: &str, ids: Vec<String>) -> bool {
        let before = self.union();
        self.holders
            .insert(holder.to_string(), ids.into_iter().collect());
        before != self.union()
    }

    /// Forgets a holder; true when the union changed.
    pub fn drop_holder(&mut self, holder: &str) -> bool {
        let before = self.union();
        self.holders.remove(holder);
        before != self.union()
    }

    /// The sorted union of every holder's sessions.
    pub fn union(&self) -> Vec<String> {
        let all: BTreeSet<&String> = self.holders.values().flatten().collect();
        all.into_iter().cloned().collect()
    }
}
