//! Client-side extension lifecycle. Only delivery builds add task planning.
pub mod plugins;

#[cfg(feature = "planner")]
mod planner;
#[cfg(feature = "planner")]
pub use planner::*;
