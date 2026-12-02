//! Output targets: export, deck monitor, Screen (slice) and record targets,
//! and the bounds on what may be asked for.

use crate::*;

#[cfg(any(target_os = "macos", target_os = "windows"))]
pub(crate) struct NativeOutputExport {
    #[cfg(target_os = "macos")]
    pub(crate) surface: objc2_core_foundation::CFRetained<objc2_io_surface::IOSurfaceRef>,
    #[cfg(target_os = "windows")]
    pub(crate) shared_handle: windows::Win32::Foundation::HANDLE,
    #[cfg(target_os = "windows")]
    pub(crate) shared_name: String,
    pub(crate) texture: wgpu::Texture,
    pub(crate) view: wgpu::TextureView,
    pub(crate) blitter: TextureBlitter,
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) format: wgpu::TextureFormat,
    pub(crate) frame: u64,
}

#[cfg(target_os = "windows")]
impl Drop for NativeOutputExport {
    fn drop(&mut self) {
        if !self.shared_handle.is_invalid() {
            let _ = unsafe { windows::Win32::Foundation::CloseHandle(self.shared_handle) };
        }
    }
}

/// One deck confidence monitor (or the dome's Inside view): the composite
/// renders into `render_view`. On macOS that IS the shared-texture `export`
/// the presenter imports zero-copy, whenever the pipeline format is the
/// export's; on Windows, and otherwise, it is a texture of its own, blitted
/// into the export (`finish_draw`; see SliceOutputTarget for why). Linux
/// has no shared-texture path, so there the panel reads `render_texture`
/// back.
pub(crate) struct DeckMonitorTarget {
    pub(crate) render_texture: wgpu::Texture,
    pub(crate) render_view: wgpu::TextureView,
    pub(crate) width: u32,
    pub(crate) height: u32,
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    pub(crate) export: NativeOutputExport,
    /// `render_*` is the export itself: nothing to copy.
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    pub(crate) direct: bool,
}

impl DeckMonitorTarget {
    pub(crate) fn new(device: &wgpu::Device, width: u32, height: u32, format: wgpu::TextureFormat, label: &'static str) -> Result<Self, String> {
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        {
            let export = RenderState::create_output_export_target(device, width, height, native_output_export_format(format))?;
            // Windows draws apart and blits, for the reason SliceOutputTarget gives.
            let direct = export.format == format && !cfg!(target_os = "windows");
            let (render_texture, render_view) = if direct {
                (export.texture.clone(), export.view.clone())
            } else {
                RenderState::create_offscreen_target(device, width, height, format, label)
            };
            Ok(Self { render_texture, render_view, width, height, export, direct })
        }
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        {
            let (render_texture, render_view) = RenderState::create_offscreen_target(device, width, height, format, label);
            Ok(Self { render_texture, render_view, width, height })
        }
    }

    /// After the pass that drew `render_view`: copy it into the export when
    /// it is not the export itself.
    pub(crate) fn finish_draw(&self, device: &wgpu::Device, encoder: &mut wgpu::CommandEncoder) {
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        if !self.direct {
            self.export.blitter.copy(device, encoder, &self.render_view, &self.export.view);
        }
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        let _ = (device, encoder);
    }
}

/// One Screen's own picture. On macOS and Windows it is handed to Electron
/// as a shared texture that a native layer in the Screen window presents.
/// Linux has no shared-texture path, so there the core presents it itself
/// into a child window parented inside the Screen window
/// (`LinuxSliceWindow`).
///
/// On macOS the Screen's pass draws straight into its export, a two-slot
/// IOSurface ring whose shown slot flips only once the GPU has finished the
/// frame (`SliceRing`), so the presenter never reads a half-drawn picture.
/// Windows has one DXGI texture per Screen, which the presenter reads at its
/// own vblank with no fence: the pass there draws into a texture of its own
/// (`staging`) and the finished picture is blitted into the export. The pass
/// starts by clearing to black, so drawing it in the export showed black
/// blocks whenever the presenter read between the clear and the draw; the
/// blit loads instead of clearing, so a read mid-copy mixes two finished
/// frames at worst. `render_*` is what this frame draws into: the export
/// slot, or `staging`.
pub(crate) struct SliceOutputTarget {
    pub(crate) render_texture: wgpu::Texture,
    pub(crate) render_view: wgpu::TextureView,
    /// The pipeline draws in a format the export cannot take: draw here, then
    /// blit into the export slot (`finish_draw`).
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    pub(crate) staging: Option<(wgpu::Texture, wgpu::TextureView, TextureBlitter)>,
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    pub(crate) exports: Vec<NativeOutputExport>,
    /// The export slot this frame draws into (and the newest one drawn).
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    pub(crate) slot: usize,
    #[cfg(target_os = "macos")]
    pub(crate) ring: Arc<SliceRing>,
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) frame: u64,
    /// Map Sim projector view feeding this slice's output stage, when the
    /// Screen's source is a Map Sim projector: (texture, view, presenter
    /// input bind group).
    pub(crate) projector_view_source: Option<(wgpu::Texture, wgpu::TextureView, wgpu::BindGroup)>,
    pub(crate) stats: ScreenStats,
}

impl SliceOutputTarget {
    pub(crate) fn size(&self) -> (u32, u32) {
        (self.width, self.height)
    }

    /// The export holding this Screen's newest picture (the slot drawn last).
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    pub(crate) fn export(&self) -> &NativeOutputExport {
        &self.exports[self.slot]
    }

    /// Pick the export slot core frame `frame` draws into and point
    /// `render_*` at it. macOS: never the slot the presenters show.
    pub(crate) fn begin_frame(&mut self, frame: u64) {
        #[cfg(target_os = "macos")]
        {
            self.slot = self.ring.begin(frame);
        }
        #[cfg(target_os = "windows")]
        {
            self.slot = 0;
        }
        let _ = frame;
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        if self.staging.is_none() {
            self.render_texture = self.exports[self.slot].texture.clone();
            self.render_view = self.exports[self.slot].view.clone();
        }
    }

    /// After this frame's pass: copy a staged picture into the export slot.
    pub(crate) fn finish_draw(&self, device: &wgpu::Device, encoder: &mut wgpu::CommandEncoder) {
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        if let Some((_, view, blitter)) = self.staging.as_ref() {
            blitter.copy(device, encoder, view, &self.exports[self.slot].view);
        }
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        let _ = (device, encoder);
    }

    /// The ring flip to make when this frame's GPU work is done (macOS).
    pub(crate) fn publish(&self) -> Option<SlicePublish> {
        #[cfg(target_os = "macos")]
        {
            Some(SlicePublish { ring: Arc::clone(&self.ring), slot: self.slot, frame: self.ring.frame_of(self.slot) })
        }
        #[cfg(not(target_os = "macos"))]
        None
    }

    pub(crate) fn bump_frame(&mut self) {
        self.frame = self.frame.saturating_add(1);
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        {
            let frame = self.frame;
            let slot = self.slot;
            self.exports[slot].frame = frame;
        }
    }
}

/// macOS: the two IOSurfaces of one Screen and which of them the presenters
/// show. A frame draws into the slot that is not shown; when the GPU has
/// finished it, the completion thread flips the shown slot to it and writes
/// that on the first surface (`SLICE_RING_FRONT_KEY`, `SLICE_RING_FRAME_KEY`;
/// IOSurface values cross the process boundary), where the Electron presenter
/// reads it at each refresh. A slot a later frame has drawn into again is not
/// flipped to (its picture is no longer that frame's): the presenter keeps
/// the older finished picture until the later frame is done.
#[cfg(target_os = "macos")]
pub(crate) struct SliceRing {
    state: std::sync::Mutex<SliceRingState>,
}

#[cfg(target_os = "macos")]
struct SliceRingState {
    shown: usize,
    /// The core frame last drawn into each slot.
    slot_frame: [u64; 2],
    surfaces: [objc2_core_foundation::CFRetained<objc2_io_surface::IOSurfaceRef>; 2],
    published: u64,
}

// IOSurface values may be set from any thread; the state is only touched
// under the mutex.
#[cfg(target_os = "macos")]
unsafe impl Send for SliceRingState {}

#[cfg(target_os = "macos")]
pub(crate) const SLICE_RING_FRONT_KEY: &str = "GhostArcadeFront";
#[cfg(target_os = "macos")]
pub(crate) const SLICE_RING_FRAME_KEY: &str = "GhostArcadeFrame";

#[cfg(target_os = "macos")]
impl SliceRing {
    pub(crate) fn new(surfaces: [objc2_core_foundation::CFRetained<objc2_io_surface::IOSurfaceRef>; 2]) -> Self {
        let ring = Self { state: std::sync::Mutex::new(SliceRingState { shown: 0, slot_frame: [0; 2], surfaces, published: 0 }) };
        if let Ok(state) = ring.state.lock() {
            Self::write_front(&state, 0);
        }
        ring
    }

    /// Render thread: the slot frame `frame` draws into.
    pub(crate) fn begin(&self, frame: u64) -> usize {
        let Ok(mut state) = self.state.lock() else { return 1; };
        let slot = 1 - state.shown;
        state.slot_frame[slot] = frame;
        slot
    }

    pub(crate) fn frame_of(&self, slot: usize) -> u64 {
        self.state.lock().map(|state| state.slot_frame[slot.min(1)]).unwrap_or(0)
    }

    /// Completion thread: frame `frame`, drawn into `slot`, is finished.
    pub(crate) fn publish(&self, slot: usize, frame: u64) {
        let Ok(mut state) = self.state.lock() else { return; };
        if slot > 1 || state.slot_frame[slot] != frame {
            return;
        }
        state.shown = slot;
        state.published = state.published.saturating_add(1);
        Self::write_front(&state, frame);
    }

    pub(crate) fn shown(&self) -> usize {
        self.state.lock().map(|state| state.shown).unwrap_or(0)
    }

    /// Frames handed to the presenters (flips), for the Screen stats.
    pub(crate) fn published(&self) -> u64 {
        self.state.lock().map(|state| state.published).unwrap_or(0)
    }

    fn write_front(state: &SliceRingState, frame: u64) {
        use objc2_core_foundation::{CFNumber, CFString};
        let front = CFNumber::new_i64(i64::from(state.surfaces[state.shown].id()));
        let frame = CFNumber::new_i64(frame.min(i64::MAX as u64) as i64);
        let front_key = CFString::from_static_str(SLICE_RING_FRONT_KEY);
        let frame_key = CFString::from_static_str(SLICE_RING_FRAME_KEY);
        // On both surfaces, so a reader holding either finds the shown one.
        // SAFETY: live surfaces and CF property-list values.
        for surface in &state.surfaces {
            unsafe {
                surface.set_value(&front_key, &front);
                surface.set_value(&frame_key, &frame);
            }
        }
    }
}

/// A Screen ring flip to make once the frame's GPU work is done.
#[cfg(target_os = "macos")]
pub(crate) struct SlicePublish {
    pub(crate) ring: Arc<SliceRing>,
    pub(crate) slot: usize,
    pub(crate) frame: u64,
}
#[cfg(not(target_os = "macos"))]
pub(crate) struct SlicePublish;

impl SlicePublish {
    /// Completion thread, once the frame that drew it is done.
    pub(crate) fn apply(&self) {
        #[cfg(target_os = "macos")]
        self.ring.publish(self.slot, self.frame);
    }
}

/// Per-Screen numbers for the status JSON (`screens`, see status.rs).
#[derive(Clone, Debug, Default)]
pub(crate) struct ScreenStats {
    /// Frames the core drew for this Screen.
    pub(crate) rendered: u64,
    /// Frame slots this Screen missed while open: a gap between two of its
    /// frames longer than one and a half frame periods counts the periods
    /// skipped.
    pub(crate) dropped: u64,
    pub(crate) interval_ema_ms: f64,
    pub(crate) last_at: Option<Instant>,
    /// "shared" (sampled from the one master composite), "full-detail" (its
    /// own composite), "projector-view" or "mirror-dome".
    pub(crate) mode: &'static str,
    /// Full detail is wanted (asked for, or chosen for a magnified crop) but
    /// held off because the GPU is over budget.
    pub(crate) detail_held: bool,
}

impl ScreenStats {
    pub(crate) fn note_frame(&mut self, now: Instant, period: Duration, mode: &'static str) {
        if let Some(last) = self.last_at {
            let gap = now.saturating_duration_since(last).as_secs_f64() * 1000.0;
            let period_ms = period.as_secs_f64() * 1000.0;
            if period_ms > 0.0 && gap > period_ms * 1.5 {
                self.dropped = self.dropped.saturating_add(((gap / period_ms).round() as u64).saturating_sub(1));
            }
            self.interval_ema_ms = if self.interval_ema_ms <= 0.0 { gap } else { self.interval_ema_ms * 0.9 + gap * 0.1 };
        }
        self.last_at = Some(now);
        self.rendered = self.rendered.saturating_add(1);
        self.mode = mode;
    }
}


/// Linux: a Screen presented by the core itself. The window is an X11 child
/// of the Electron Screen window, so Electron still owns which display the
/// Screen is on and whether it is fullscreen; this only fills it.
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
pub(crate) struct LinuxSliceWindow {
    pub(crate) window: Arc<Window>,
    pub(crate) surface: wgpu::Surface<'static>,
    pub(crate) config: wgpu::SurfaceConfiguration,
    pub(crate) blitter: TextureBlitter,
}

/// The recording target: one extra composite pass over the layers being
/// recorded (a single layer, a VJ row, or the whole composition with its
/// transparency), at composition size, exported as a shared texture the
/// main-process recorder reads like the output export. Same shape as a deck
/// monitor.
#[cfg(any(target_os = "macos", target_os = "windows"))]
pub(crate) struct RecordOutputTarget {
    pub(crate) _render_texture: wgpu::Texture,
    pub(crate) render_view: wgpu::TextureView,
    pub(crate) export: NativeOutputExport,
    pub(crate) alpha: bool,
}

/// Upper bound on simultaneously-presented slice displays. Each one costs a
/// full composite pass per frame, so this is a guardrail against a project
/// with dozens of configured screens stalling the render loop.
pub(crate) const MAX_SLICE_OUTPUTS: usize = 32;

pub(crate) const MAX_SLICE_TEXTURE_BYTES: u64 = 512 * 1024 * 1024;

pub(crate) fn validate_slice_outputs(params: &Value) -> Result<(), String> {
    let entries = params.get("slices").and_then(Value::as_array)
        .ok_or_else(|| "screen outputs must be an array".to_string())?;
    if entries.len() > MAX_SLICE_OUTPUTS {
        return Err(format!("At most {MAX_SLICE_OUTPUTS} screen outputs can be open at once."));
    }
    let mut ids = HashSet::new();
    let mut bytes = 0u64;
    for entry in entries {
        let id = entry.get("id").and_then(Value::as_str).filter(|id| !id.trim().is_empty())
            .ok_or_else(|| "Every screen output needs an ID.".to_string())?;
        if !ids.insert(id) { return Err(format!("Duplicate screen output: {id}")); }
        let width = number_at(entry, &["width"]).unwrap_or(1920.0).clamp(16.0, 16384.0) as u64;
        let height = number_at(entry, &["height"]).unwrap_or(1080.0).clamp(16.0, 16384.0) as u64;
        bytes = bytes.saturating_add(width * height * 8);
    }
    if bytes > MAX_SLICE_TEXTURE_BYTES {
        return Err("Screen outputs exceed the 512 MiB texture budget. Close an output or lower its display resolution.".to_string());
    }
    Ok(())
}

/// Editor-side description of a slice output: where it presents and how the
/// master composition maps onto it.
#[derive(Clone)]
pub(crate) struct SliceOutputSpec {
    pub(crate) id: String,
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) stage: OutputStage,
    /// Map Sim projector whose view this slice shows instead of a crop of
    /// the master.
    pub(crate) projector_view: Option<String>,
    /// A mirror dome: the Screen shows the dome picture through this warp
    /// mesh instead of a crop of the master (`draw_mirror_dome`). The id
    /// stays when the mesh has not arrived yet, so it attaches when it does.
    pub(crate) mirror_mesh_id: Option<String>,
    pub(crate) mirror_mesh: Option<Arc<MirrorMesh>>,
    /// The Syphon / Spout sender this Screen publishes under, when it is a
    /// sender Screen and the app has the core publish Screen senders
    /// (texture_share.rs).
    pub(crate) sender: Option<String>,
    /// The NDI sender this Screen sends under, when it is an NDI sender
    /// Screen and the app has the core send Screens over NDI (ndi_out.rs).
    pub(crate) ndi_sender: Option<String>,
    /// How this Screen is drawn (`fullDetail` in the slice spec).
    pub(crate) detail: ScreenDetail,
    /// The display the Screen's window is on, as Electron names it
    /// (`displayId`). On macOS that is the CGDirectDisplayID, so the core
    /// can pace its frames from that display while no Live Output window is
    /// open (pacing.rs).
    pub(crate) display_id: Option<u64>,
}

/// How a Screen gets its picture.
///
/// `Shared` (the default): it samples the one master composite of the frame
/// in a light output pass (crop, warp, calibration, edge blend, grade,
/// masks), so N Screens cost N cheap passes instead of N full composites.
/// `Full`: it re-composites every layer at its own resolution (crisp text
/// and vectors on a magnified crop) at a full composite's GPU cost. `Auto`:
/// full detail only while its crop is magnified more than
/// `SCREEN_DETAIL_AUTO_MAGNIFICATION` times. Full detail, asked for or
/// automatic, is held off while the GPU is over budget (screen_governor.rs):
/// a heavy rig drops to the shared picture rather than to no picture.
///
/// Slice spec field `fullDetail`: `true` = Full, `"auto"` = Auto, absent or
/// `false` = Shared. GA_CORE_SCREEN_DETAIL=shared|auto|full sets what an
/// absent field means (for measuring).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ScreenDetail {
    Shared,
    Auto,
    Full,
}

pub(crate) const SCREEN_DETAIL_AUTO_MAGNIFICATION: f32 = 1.5;

impl ScreenDetail {
    pub(crate) fn from_spec(value: Option<&Value>) -> Self {
        match value {
            Some(Value::Bool(true)) => Self::Full,
            Some(Value::Bool(false)) => Self::Shared,
            Some(Value::String(text)) => Self::parse(text).unwrap_or_else(Self::default_from_env),
            _ => Self::default_from_env(),
        }
    }

    fn parse(text: &str) -> Option<Self> {
        match text.trim().to_ascii_lowercase().as_str() {
            "auto" => Some(Self::Auto),
            "full" | "true" => Some(Self::Full),
            "shared" | "false" => Some(Self::Shared),
            _ => None,
        }
    }

    fn default_from_env() -> Self {
        static DEFAULT: std::sync::OnceLock<ScreenDetail> = std::sync::OnceLock::new();
        *DEFAULT.get_or_init(|| std::env::var("GA_CORE_SCREEN_DETAIL").ok()
            .and_then(|value| Self::parse(&value)).unwrap_or(Self::Shared))
    }

    /// Whether a Screen this detailed wants its own composite, given how much
    /// its crop is magnified.
    pub(crate) fn wants_full(self, magnification: f32) -> bool {
        match self {
            Self::Shared => false,
            Self::Full => true,
            Self::Auto => magnification > SCREEN_DETAIL_AUTO_MAGNIFICATION,
        }
    }
}

/// How many Screen pixels each master pixel of its crop covers (the larger
/// of the two axes). A corner or mesh warp crops by its control points'
/// bounds.
pub(crate) fn screen_magnification(spec: &SliceOutputSpec, master: (u32, u32)) -> f32 {
    let stage = &spec.stage;
    let (crop_w, crop_h) = match stage.swarp[0].round() as i32 {
        1 => {
            let xs = [stage.swarp_c0[0], stage.swarp_c0[2], stage.swarp_c1[0], stage.swarp_c1[2]];
            let ys = [stage.swarp_c0[1], stage.swarp_c0[3], stage.swarp_c1[1], stage.swarp_c1[3]];
            let span = |v: [f32; 4]| v.iter().cloned().fold(f32::MIN, f32::max) - v.iter().cloned().fold(f32::MAX, f32::min);
            (span(xs), span(ys))
        }
        2 => {
            let count = (stage.swarp[1].max(0.0) * stage.swarp[2].max(0.0)) as usize;
            let (mut x0, mut y0, mut x1, mut y1) = (f32::MAX, f32::MAX, f32::MIN, f32::MIN);
            for index in 0..count.min(256) {
                let packed = stage.swarp_mesh[(index / 2).min(127)];
                let [x, y] = if index % 2 == 0 { [packed[0], packed[1]] } else { [packed[2], packed[3]] };
                x0 = x0.min(x); y0 = y0.min(y); x1 = x1.max(x); y1 = y1.max(y);
            }
            if count == 0 { (stage.out0[2], stage.out0[3]) } else { (x1 - x0, y1 - y0) }
        }
        _ => (stage.out0[2], stage.out0[3]),
    };
    // A quarter turn puts the Screen's width across the crop's height.
    let (width, height) = if (stage.out1[0].round() as i32) % 2 == 1 { (spec.height, spec.width) } else { (spec.width, spec.height) };
    let across = width as f32 / (master.0.max(1) as f32 * crop_w.max(0.001));
    let up = height as f32 / (master.1.max(1) as f32 * crop_h.max(0.001));
    across.max(up)
}

pub(crate) fn output_dimensions_admitted(width: u32, height: u32) -> bool {
    // Mirror, two creative ping-pong targets, snapshot, depth, and export.
    width > 0 && height > 0 && width <= 8192 && height <= 8192
        && (width as u64).saturating_mul(height as u64).saturating_mul(24) <= 512 * 1024 * 1024
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn screen_output_admission_is_bounded_by_count_and_memory() {
        use serde_json::json;
        let screens = |count: usize, width: u32, height: u32| json!({ "slices": (0..count)
            .map(|i| json!({ "id": format!("screen-{i}"), "width": width, "height": height })).collect::<Vec<_>>() });
        assert!(super::validate_slice_outputs(&screens(32, 1920, 1080)).is_ok());
        assert!(super::validate_slice_outputs(&screens(33, 64, 64)).is_err());
        assert!(super::validate_slice_outputs(&screens(9, 3840, 2160)).is_err());
        assert!(super::validate_slice_outputs(&screens(8, 3840, 2160)).is_ok());
        assert!(super::validate_slice_outputs(&screens(0, 64, 64)).is_ok());
        assert!(super::validate_slice_outputs(&json!({})).is_err());
        assert!(super::validate_slice_outputs(&json!({ "slices": [{"id":"a"}, {"id":"a"}] })).is_err());
        assert!(super::validate_slice_outputs(&json!({ "slices": [{"id":" "}] })).is_err());
    }
}
