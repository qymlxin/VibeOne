//! Client plugin routing. Every published generation belongs to one instance.
//! The caller owns App activation, its SDK Scope and the teardown of old resources.
use std::collections::BTreeMap;

pub const MAX_INSTANCES: usize = 1024;
pub const LAST_GENERATION: u32 = i32::MAX as u32;

#[derive(Debug, PartialEq, Eq)]
#[repr(i32)]
pub enum Rejected {
    InvalidGeneration = -1,
    IdentityChange = -2,
    Stale = -3,
    Busy = -4,
    NoCandidate = -5,
    NotActive = -6,
    Full = -7,
    Unknown = -8,
}

struct Route<K> {
    plugin: K,
    highest: u32,
    active: Option<u32>,
    candidate: Option<u32>,
}

/// Once assigned, an instance ID stays bound to its plugin until this registry
/// is dropped. Even failed activations and disabled routes retain their history.
pub struct Registry<K> {
    routes: BTreeMap<K, Route<K>>,
}

impl<K> Default for Registry<K> {
    fn default() -> Self {
        Self {
            routes: BTreeMap::new(),
        }
    }
}

impl<K: Ord> Registry<K> {
    pub fn active(&self, instance: &K) -> Option<u32> {
        self.routes.get(instance)?.active
    }

    pub fn highest(&self, instance: &K) -> Option<u32> {
        Some(self.routes.get(instance)?.highest)
    }

    pub fn prepare(&mut self, instance: K, plugin: K, generation: u32) -> Result<(), Rejected> {
        if !(1..=LAST_GENERATION).contains(&generation) {
            return Err(Rejected::InvalidGeneration);
        }
        if let Some(route) = self.routes.get_mut(&instance) {
            if route.plugin != plugin {
                return Err(Rejected::IdentityChange);
            }
            if generation <= route.highest {
                return Err(Rejected::Stale);
            }
            if route.candidate.is_some() {
                return Err(Rejected::Busy);
            }
            route.highest = generation;
            route.candidate = Some(generation);
        } else {
            if self.routes.len() >= MAX_INSTANCES {
                return Err(Rejected::Full);
            }
            self.routes.insert(
                instance,
                Route {
                    plugin,
                    highest: generation,
                    active: None,
                    candidate: Some(generation),
                },
            );
        }
        Ok(())
    }

    pub fn commit(&mut self, instance: &K, generation: u32) -> Result<(), Rejected> {
        let route = self.take_candidate(instance, generation)?;
        route.active = Some(generation);
        Ok(())
    }

    pub fn abort(&mut self, instance: &K, generation: u32) -> Result<(), Rejected> {
        self.take_candidate(instance, generation)?;
        Ok(())
    }

    fn take_candidate(&mut self, instance: &K, generation: u32) -> Result<&mut Route<K>, Rejected> {
        let route = self.routes.get_mut(instance).ok_or(Rejected::Unknown)?;
        if route.candidate != Some(generation) {
            return Err(Rejected::NoCandidate);
        }
        route.candidate = None;
        Ok(route)
    }

    pub fn disable(&mut self, instance: &K, expected_active: u32) -> Result<(), Rejected> {
        let route = self.routes.get_mut(instance).ok_or(Rejected::Unknown)?;
        if route.active != Some(expected_active) {
            return Err(Rejected::NotActive);
        }
        route.active = None;
        route.candidate = None;
        Ok(())
    }
}

// Each JS adapter interns its own string IDs and owns a fresh Wasm instance.
// Numeric values are scoped identifiers. They do not convey any privileges.
#[cfg(target_arch = "wasm32")]
mod web {
    use super::*;
    use std::cell::RefCell;

    thread_local! {
        static REGISTRY: RefCell<Registry<u32>> = RefCell::default();
    }

    fn apply(f: impl FnOnce(&mut Registry<u32>) -> Result<(), Rejected>) -> i32 {
        REGISTRY.with_borrow_mut(|registry| f(registry).map_or_else(|e| e as i32, |()| 0))
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn plugin_prepare(instance: u32, plugin: u32, generation: u32) -> i32 {
        if instance == 0 || plugin == 0 {
            return Rejected::Unknown as i32;
        }
        apply(|registry| registry.prepare(instance, plugin, generation))
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn plugin_commit(instance: u32, generation: u32) -> i32 {
        apply(|registry| registry.commit(&instance, generation))
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn plugin_abort(instance: u32, generation: u32) -> i32 {
        apply(|registry| registry.abort(&instance, generation))
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn plugin_disable(instance: u32, generation: u32) -> i32 {
        apply(|registry| registry.disable(&instance, generation))
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn plugin_active(instance: u32) -> u32 {
        REGISTRY.with_borrow(|registry| registry.active(&instance).unwrap_or(0))
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn plugin_highest(instance: u32) -> u32 {
        REGISTRY.with_borrow(|registry| registry.highest(&instance).unwrap_or(0))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use Rejected::*;

    #[test]
    fn failed_replace_preserves_active_and_consumes_generation() {
        let mut r = Registry::default();
        r.prepare("first", "demo", 1).unwrap();
        assert_eq!(r.active(&"first"), None);
        r.commit(&"first", 1).unwrap();
        r.prepare("first", "demo", 2).unwrap();
        assert_eq!(r.active(&"first"), Some(1));
        r.abort(&"first", 2).unwrap();
        assert_eq!(r.active(&"first"), Some(1));
        assert_eq!(r.highest(&"first"), Some(2));
        assert_eq!(r.prepare("first", "demo", 2), Err(Stale));
        assert_eq!(r.commit(&"first", 2), Err(NoCandidate));
    }

    #[test]
    fn distinct_instances_share_a_plugin_but_never_a_candidate() {
        let mut r = Registry::default();
        r.prepare("a", "demo", 2).unwrap();
        r.prepare("b", "demo", 3).unwrap();
        assert_eq!(r.prepare("b", "demo", 4), Err(Busy));
        assert_eq!(r.prepare("b", "demo", 3), Err(Stale));
        assert_eq!(r.commit(&"a", 3), Err(NoCandidate));
        r.commit(&"b", 3).unwrap();
        r.abort(&"a", 2).unwrap();
        assert_eq!(r.active(&"a"), None);
        assert_eq!(r.active(&"b"), Some(3));
        assert_eq!(r.highest(&"b"), Some(3));
    }

    #[test]
    fn stale_cleanup_and_late_publish_cannot_revive_or_disable_newer_code() {
        let mut r = Registry::default();
        r.prepare("a", "demo", 1).unwrap();
        r.commit(&"a", 1).unwrap();
        r.prepare("a", "demo", 2).unwrap();
        r.disable(&"a", 1).unwrap();
        assert_eq!(r.commit(&"a", 2), Err(NoCandidate));
        assert_eq!(r.prepare("a", "other", 3), Err(IdentityChange));
        assert_eq!(r.prepare("a", "demo", 1), Err(Stale));
        r.prepare("a", "demo", 3).unwrap();
        assert_eq!(r.abort(&"a", 2), Err(NoCandidate));
        r.commit(&"a", 3).unwrap();
        assert_eq!(r.disable(&"a", 1), Err(NotActive));
        assert_eq!(r.active(&"a"), Some(3));
        assert_eq!(r.commit(&"a", 3), Err(NoCandidate));
    }

    #[test]
    fn bounds_and_wrong_identity_fail_closed() {
        let mut r = Registry::default();
        assert_eq!(r.disable(&0, 1), Err(Unknown));
        assert_eq!(r.prepare(1, 1, 0), Err(InvalidGeneration));
        assert_eq!(r.prepare(1, 1, LAST_GENERATION + 1), Err(InvalidGeneration));
        for i in 1..=MAX_INSTANCES {
            r.prepare(i, 1, 1).unwrap();
        }
        assert_eq!(r.prepare(MAX_INSTANCES + 1, 1, 1), Err(Full));
        r.commit(&1, 1).unwrap();
        assert_eq!(r.prepare(1, 2, 2), Err(IdentityChange));
        r.prepare(1, 1, LAST_GENERATION).unwrap();
        r.commit(&1, LAST_GENERATION).unwrap();
        assert_eq!(r.active(&1), Some(LAST_GENERATION));
        let empty: Registry<usize> = Registry::default();
        assert_eq!(empty.active(&1), None);
    }
}
