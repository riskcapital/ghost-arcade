//! Compute graphs: the plans the app sends, and running them on the GPU.

mod plans;
pub(crate) use plans::*;
mod run;
pub(crate) use run::create_graph_buffer;
#[cfg(test)]
mod gate_tests;
