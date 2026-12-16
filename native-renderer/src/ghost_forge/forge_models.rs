//! Model meshes the app hands Apparition directly (`upload_forge_model`),
//! for 3D model layers drawn by the Forge (model3dApparition.ts) rather
//! than by the model3d graph. Bytes are the model3d graph's own layout
//! (`gbuffer::Vertex`, u32 triangle indices), so `model` producers read
//! either source the same way. Kept until replaced or removed.

use std::collections::HashMap;
use std::sync::{Arc, LazyLock, Mutex};

use serde_json::Value;

pub(crate) struct ModelAsset {
    pub(crate) vertices: Vec<super::gbuffer::Vertex>,
    pub(crate) indices: Vec<u32>,
    /// Each part's first triangle (the file's meshes); empty: one part.
    pub(crate) parts: Vec<u32>,
    /// Bumped by every upload, so layers re-copy only what changed.
    pub(crate) generation: u64,
}

static STORE: LazyLock<Mutex<HashMap<String, Arc<ModelAsset>>>> = LazyLock::new(Default::default);
static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

/// Store (or replace) one model's mesh.
pub(crate) fn put(source_id: &str, vertex_bytes: &[u8], index_bytes: &[u8], parts: Vec<u32>) -> Result<(), String> {
    let stride = super::gbuffer::VERTEX_BYTES as usize;
    if vertex_bytes.len() % stride != 0 || index_bytes.len() % 12 != 0 {
        return Err(format!("forge model `{source_id}`: {} vertex bytes / {} index bytes are not whole vertices / triangles", vertex_bytes.len(), index_bytes.len()));
    }
    let vertices: Vec<super::gbuffer::Vertex> = bytemuck::pod_collect_to_vec(vertex_bytes);
    let indices: Vec<u32> = bytemuck::pod_collect_to_vec(index_bytes);
    if let Some(bad) = indices.iter().find(|&&i| i as usize >= vertices.len()) {
        return Err(format!("forge model `{source_id}`: index {bad} past {} vertices", vertices.len()));
    }
    let generation = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    STORE.lock().map_err(|_| "forge model store poisoned".to_string())?.insert(source_id.to_string(), Arc::new(ModelAsset { vertices, indices, parts, generation }));
    Ok(())
}

pub(crate) fn get(source_id: &str) -> Option<Arc<ModelAsset>> {
    STORE.lock().ok()?.get(source_id).cloned()
}

pub(crate) fn remove(source_id: &str) {
    if let Ok(mut store) = STORE.lock() {
        store.remove(source_id);
    }
}

/// `upload_forge_model { source_id, vertices_b64, indices_b64 }`, or
/// `{ source_id, remove: true }`.
pub(crate) fn apply_command(command: &Value) -> Result<(), String> {
    let id = command.get("source_id").and_then(Value::as_str).filter(|s| !s.is_empty()).ok_or("upload_forge_model requires source_id")?;
    if command.get("remove").and_then(Value::as_bool) == Some(true) {
        remove(id);
        return Ok(());
    }
    let read = |key: &str| -> Result<Vec<u8>, String> {
        crate::ipc_frames::payload_at(command, key).ok_or_else(|| format!("upload_forge_model requires {key}"))?.map(|p| p.into_vec()).map_err(|e| format!("upload_forge_model {key}: {e}"))
    };
    let parts = command.get("parts").and_then(Value::as_array).map_or_else(Vec::new, |a| a.iter().filter_map(Value::as_u64).map(|t| t.min(u32::MAX as u64) as u32).collect());
    put(id, &read("vertices_b64")?, &read("indices_b64")?, parts)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stores_whole_meshes_and_refuses_broken_ones() {
        let v = vec![0u8; super::super::gbuffer::VERTEX_BYTES as usize * 3];
        let i: Vec<u8> = [0u32, 1, 2].iter().flat_map(|x| x.to_le_bytes()).collect();
        put("t:ok", &v, &i, vec![]).unwrap();
        let a = get("t:ok").unwrap();
        assert_eq!((a.vertices.len(), a.indices.len()), (3, 3));
        put("t:ok", &v, &i, vec![]).unwrap();
        assert!(get("t:ok").unwrap().generation > a.generation);
        let bad: Vec<u8> = [0u32, 1, 9].iter().flat_map(|x| x.to_le_bytes()).collect();
        assert!(put("t:bad", &v, &bad, vec![]).is_err());
        assert!(put("t:bad", &v[..5], &i, vec![]).is_err());
        remove("t:ok");
        assert!(get("t:ok").is_none());
    }
}
