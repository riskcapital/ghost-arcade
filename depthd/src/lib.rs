//! ga-depthd library: the Kinect driver shim plus the shared-memory transport
//! (re-exported from `ga-depth-shm`, which the render core uses on its own).

pub use ga_depth_shm::*;
pub mod kinect;
#[cfg(windows)]
pub mod sys;
