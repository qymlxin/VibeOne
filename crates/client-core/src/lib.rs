//! Single-threaded plan analysis shared by native clients and the web workspace.
//! Input is a local snapshot. Only the server may authorize or commit work.
pub mod plugins;

pub const MAX_TASKS: usize = 100;
pub const MAX_DEPENDENCIES: u32 = 50;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(i32)]
pub enum Invalid {
    Size = -1,
    Index = -2,
    State = -3,
    SelfDependency = -4,
    Duplicate = -5,
    TooManyDependencies = -6,
    Cycle = -7,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum State {
    Todo,
    Doing,
    Done,
}

#[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
pub struct Summary {
    pub ready: u32,
    pub doing: u32,
    pub done: u32,
    pub waiting: u32,
    ready_mask: u128,
}

impl Summary {
    pub fn is_ready(&self, task: usize) -> bool {
        task < MAX_TASKS && self.ready_mask & (1 << task) != 0
    }
}

/// A compact directed graph indexed by the current snapshot's row numbers.
/// The fixed upper bound allows a single bit set to represent each task's prerequisites.
pub struct Plan {
    len: usize,
    dependencies: [u128; MAX_TASKS],
    doing: u128,
    done: u128,
}

impl Plan {
    pub const fn new(len: usize) -> Result<Self, Invalid> {
        if len > MAX_TASKS {
            return Err(Invalid::Size);
        }
        Ok(Self {
            len,
            dependencies: [0; MAX_TASKS],
            doing: 0,
            done: 0,
        })
    }

    pub fn set(&mut self, task: usize, state: State) -> Result<(), Invalid> {
        if task >= self.len {
            return Err(Invalid::Index);
        }
        let bit = 1 << task;
        self.doing &= !bit;
        self.done &= !bit;
        match state {
            State::Todo => (),
            State::Doing => self.doing |= bit,
            State::Done => self.done |= bit,
        }
        Ok(())
    }

    pub fn depends_on(&mut self, task: usize, prerequisite: usize) -> Result<(), Invalid> {
        if task >= self.len || prerequisite >= self.len {
            return Err(Invalid::Index);
        }
        if task == prerequisite {
            return Err(Invalid::SelfDependency);
        }
        let edges = &mut self.dependencies[task];
        let bit = 1 << prerequisite;
        if *edges & bit != 0 {
            return Err(Invalid::Duplicate);
        }
        if edges.count_ones() >= MAX_DEPENDENCIES {
            return Err(Invalid::TooManyDependencies);
        }
        *edges |= bit;
        Ok(())
    }

    pub fn summarize(&self) -> Result<Summary, Invalid> {
        let all = (1u128 << self.len) - 1;
        let mut unvisited = all;
        // Remove roots until empty. A pass without progress proves a cycle,
        // including one in an already completed or disconnected component.
        while unvisited != 0 {
            let before = unvisited;
            for (i, deps) in self.dependencies[..self.len].iter().enumerate() {
                if deps & unvisited == 0 {
                    unvisited &= !(1 << i);
                }
            }
            if before == unvisited {
                return Err(Invalid::Cycle);
            }
        }
        let pending = all & !(self.doing | self.done);
        let mut ready_mask = 0;
        for (i, deps) in self.dependencies[..self.len].iter().enumerate() {
            if deps & !self.done == 0 {
                ready_mask |= pending & (1 << i);
            }
        }
        Ok(Summary {
            ready_mask,
            ready: ready_mask.count_ones(),
            doing: self.doing.count_ones(),
            done: self.done.count_ones(),
            waiting: (pending & !ready_mask).count_ones(),
        })
    }
}

// The browser owns one unshared module instance. Its synchronous scalar ABI
// passes no host pointers or user text and never imports capabilities.
#[cfg(target_arch = "wasm32")]
mod web {
    use super::*;
    use std::cell::RefCell;

    #[derive(Default)]
    struct Snapshot {
        plan: Option<Plan>,
        summary: Summary,
    }

    thread_local! {
        static SNAPSHOT: RefCell<Snapshot> = RefCell::default();
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn reset(count: usize) -> i32 {
        SNAPSHOT.with_borrow_mut(|s| {
            *s = Snapshot::default();
            match Plan::new(count) {
                Ok(plan) => {
                    s.plan = Some(plan);
                    0
                }
                Err(e) => e as i32,
            }
        })
    }

    fn edit(change: impl FnOnce(&mut Plan) -> Result<(), Invalid>) -> i32 {
        SNAPSHOT.with_borrow_mut(|s| {
            s.summary = Summary::default();
            match s.plan.as_mut().ok_or(Invalid::Size).and_then(change) {
                Ok(()) => 0,
                Err(e) => {
                    s.plan = None;
                    e as i32
                }
            }
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn set_state(task: usize, code: u32) -> i32 {
        edit(|plan| {
            plan.set(
                task,
                match code {
                    0 => State::Todo,
                    1 => State::Doing,
                    2 => State::Done,
                    _ => return Err(Invalid::State),
                },
            )
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn depends_on(task: usize, prerequisite: usize) -> i32 {
        edit(|plan| plan.depends_on(task, prerequisite))
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn summarize() -> i32 {
        SNAPSHOT.with_borrow_mut(|s| {
            match s
                .plan
                .as_ref()
                .ok_or(Invalid::Size)
                .and_then(Plan::summarize)
            {
                Err(e) => e as i32,
                Ok(summary) => {
                    s.summary = summary;
                    // Each counter fits a byte and the high byte is at most 100.
                    i32::from_le_bytes([
                        summary.ready as u8,
                        summary.doing as u8,
                        summary.done as u8,
                        summary.waiting as u8,
                    ])
                }
            }
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn is_ready(task: usize) -> bool {
        SNAPSHOT.with_borrow(|s| s.summary.is_ready(task))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_plan_and_invalid_size() {
        assert_eq!(Plan::new(0).unwrap().summarize(), Ok(Summary::default()));
        assert!(matches!(Plan::new(101), Err(Invalid::Size)));
        let mut empty = Plan::new(0).unwrap();
        assert_eq!(empty.set(0, State::Done), Err(Invalid::Index));
        assert_eq!(empty.depends_on(0, 0), Err(Invalid::Index));
    }

    #[test]
    fn invalid_edges_do_not_corrupt_valid_graph() {
        let mut p = Plan::new(MAX_TASKS).unwrap();
        assert_eq!(p.depends_on(9, 9), Err(Invalid::SelfDependency));
        assert_eq!(p.depends_on(usize::MAX, 9), Err(Invalid::Index));
        assert_eq!(p.depends_on(1, 100), Err(Invalid::Index));
        for i in 0..50 {
            p.depends_on(99, i).unwrap();
        }
        assert_eq!(p.depends_on(99, 0), Err(Invalid::Duplicate));
        assert_eq!(p.depends_on(99, 51), Err(Invalid::TooManyDependencies));
        assert_eq!(p.summarize().unwrap().ready, 99);
    }

    #[test]
    fn waits_for_all_parents_and_updates_counts() {
        let mut p = Plan::new(4).unwrap();
        p.depends_on(2, 0).unwrap();
        p.depends_on(2, 1).unwrap();
        p.depends_on(3, 2).unwrap();
        p.set(0, State::Done).unwrap();
        p.set(1, State::Doing).unwrap();
        let s = p.summarize().unwrap();
        assert_eq!((s.ready, s.doing, s.done, s.waiting), (0, 1, 1, 2));
        p.set(1, State::Done).unwrap();
        let s = p.summarize().unwrap();
        assert_eq!((s.ready, s.doing, s.done, s.waiting), (1, 0, 2, 1));
        assert!(s.is_ready(2));
        assert!(!s.is_ready(3));
        p.set(0, State::Todo).unwrap();
        assert!(p.summarize().unwrap().is_ready(0));
    }

    #[test]
    fn disconnected_cycles_are_invalid_even_when_marked_complete() {
        let mut p = Plan::new(8).unwrap();
        for (a, b) in [(1, 2), (4, 5), (5, 6), (6, 4)] {
            p.depends_on(a, b).unwrap();
            p.set(a, State::Done).unwrap();
        }
        assert_eq!(p.summarize(), Err(Invalid::Cycle));
    }

    #[test]
    fn full_reverse_chain_does_not_recurse() {
        let mut p = Plan::new(MAX_TASKS).unwrap();
        for i in 1..MAX_TASKS {
            p.depends_on(i - 1, i).unwrap();
        }
        let s = p.summarize().unwrap();
        assert!(s.is_ready(99));
        assert_eq!(s.waiting, 99);
        assert!(!s.is_ready(usize::MAX));
        p.depends_on(99, 0).unwrap();
        assert_eq!(p.summarize(), Err(Invalid::Cycle));
    }
}
