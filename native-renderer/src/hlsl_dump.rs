//! Core shaders written out as the HLSL the D3D12 backend compiles, one
//! file per entry point (as wgpu hands them to FXC/DXC), for checking FXC
//! problems from a Mac. `GA_HLSL_DIR=<dir> cargo test hlsl_dump -- --nocapture`.

#[cfg(test)]
pub(crate) fn hlsl_entry_points(source: &str, force_loop_bounding: bool) -> Result<Vec<(String, String)>, String> {
    use naga::back::hlsl;
    let module = naga::front::wgsl::parse_str(source).map_err(|e| e.emit_to_string(source))?;
    let info = naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::all())
        .validate(&module)
        .map_err(|e| format!("{e:?}"))?;
    let options = hlsl::Options {
        shader_model: hlsl::ShaderModel::V5_1,
        fake_missing_bindings: true,
        force_loop_bounding,
        zero_initialize_workgroup_memory: true,
        ..Default::default()
    };
    let mut out = Vec::new();
    for ep in &module.entry_points {
        let pipeline = hlsl::PipelineOptions { entry_point: Some((ep.stage, ep.name.clone())) };
        let mut text = String::new();
        hlsl::Writer::new(&mut text, &options, &pipeline).write(&module, &info, None).map_err(|e| format!("{e:?}"))?;
        out.push((ep.name.clone(), text));
    }
    Ok(out)
}

#[cfg(test)]
pub(crate) fn dump(label: &str, source: &str, force_loop_bounding: bool) {
    let Ok(dir) = std::env::var("GA_HLSL_DIR") else { return };
    let _ = std::fs::create_dir_all(&dir);
    match hlsl_entry_points(source, force_loop_bounding) {
        Ok(entries) => {
            for (name, text) in entries {
                let file = format!("{dir}/{}__{name}.hlsl", label.replace([' ', '/'], "_"));
                let _ = std::fs::write(file, text);
            }
        }
        Err(e) => eprintln!("[hlsl] {label}: {e}"),
    }
}
