//! Matter in the forge: sculpted SDF volumes and MLS-MPM solvers drawn into
//! the shared frame in the order depth needs.
//!
//! 1. shadow maps: meshes, then every shadow-casting volume and solver;
//! 2. the opaque G-buffer pass: meshes, opaque volumes, grains;
//! 3. liquid surfaces: depth splats culled by that depth, smoothed;
//! 4. a copy of the lit frame (what glass and liquids see through);
//! 5. a second G-buffer pass: liquid surfaces, glass volumes, then the
//!    additive particles and the swarm over everything that wrote depth.
//!
//! `GhostForge::encode_surfaces` stays the path without matter; this one
//! replaces it when a frame has volumes or solvers.

use super::backdrop::Backdrop;
use super::mpm_solver::{MpmPasses, MpmSolver};
use super::sdf_volume::{SdfPasses, SdfVolume};
use super::{GhostForge, PreparedFrame, SpotLight};

pub(crate) struct Matter {
    pub(crate) sdf: SdfPasses,
    pub(crate) mpm: MpmPasses,
    /// A picture behind the matter (the layer below), when set.
    pub(crate) backdrop: Backdrop,
}

impl Matter {
    /// GPU bytes of the shared passes' frame-sized targets.
    pub(crate) fn memory_bytes(&self) -> u64 {
        self.mpm.memory_bytes() + self.sdf.memory_bytes()
    }

    pub(crate) fn new(device: &wgpu::Device, forge: &GhostForge) -> Self {
        let sdf = SdfPasses::new(device, &forge.lit_layout);
        let mpm = MpmPasses::new(device, &forge.lit_layout, &sdf.light_layout, &sdf.scene_layout);
        let backdrop = Backdrop::new(device);
        Self { sdf, mpm, backdrop }
    }

    /// Shadows and every surface into the forge's G-buffer. `focal_px`: the
    /// camera's focal length in pixels (the liquid filter's screen radius).
    /// `fresh_liquid` false keeps last frame's filtered liquid surface (the
    /// particles and camera have not moved since).
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn encode_surfaces(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        forge: &GhostForge,
        frame: &PreparedFrame,
        lights: &[SpotLight],
        volumes: &[&SdfVolume],
        solvers: &[&MpmSolver],
        focal_px: f32,
        fresh_liquid: bool,
    ) {
        self.sdf.write_lights(queue, lights);
        let live: Vec<&MpmSolver> = solvers.iter().copied().filter(|s| s.active > 0).collect();
        self.mpm.retain_draws(&live);
        let draws: Vec<_> = live.iter().map(|s| self.mpm.prepare(device, queue, s)).collect();
        // Screen-space targets nothing draws into this frame go (a pour that
        // stopped, or a liquid now drawn as a volume): tens of MB at 1080p.
        if !draws.iter().any(MpmPasses::is_liquid) {
            self.mpm.release_liquid();
        }
        if draws.iter().all(MpmPasses::is_liquid) {
            self.mpm.release_grains();
        }
        forge.particle_pass.encode_simulate(encoder, &frame.lit_group, &frame.particle_systems);
        forge.splat_pass.encode_deform(encoder, &frame.lit_group, &frame.splats);
        // Particle fields run the same four stages as the forge path
        // (simulate, shadow, surfaces, points) so they render beside liquid.
        for field in &frame.fields {
            forge.field_pass.encode_simulate(encoder, &frame.lit_group, field);
        }
        let hair = forge.strand_fur.as_ref().zip(frame.strands.as_ref());
        if let Some((pass, groom)) = hair {
            pass.integrate(encoder, groom);
        }
        for (layer, group) in &frame.shadow_groups {
            let view = &forge.shadow.layers[*layer];
            forge.geometry.encode_shadows(encoder, view, group, &frame.draws);
            if let Some((pass, groom)) = hair {
                pass.shadow(encoder, groom, view, group);
            }
            forge.particle_pass.encode_shadows(encoder, view, group, &frame.particle_systems);
            forge.splat_pass.encode_shadow(encoder, *layer, view, group, &frame.splats);
            for field in &frame.fields {
                forge.field_pass.encode_shadow(encoder, view, group, field);
            }
            let slot = crate::pass_timing::slot("matter-shadow");
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("Forge Matter Shadow"),
                color_attachments: &[],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view,
                    depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store }),
                    stencil_ops: None,
                }),
                timestamp_writes: crate::pass_timing::render_writes(&slot),
                occlusion_query_set: None,
                multiview_mask: None,
            });
            for volume in volumes.iter().filter(|v| v.casts_shadow()) {
                self.sdf.draw_shadow(&mut pass, *layer, volume);
            }
            for draw in &draws {
                self.mpm.draw_shadow(&mut pass, self.sdf.light_group(*layer), draw);
            }
        }
        if let Some((swarm, _)) = &frame.swarm {
            forge.swarm_pass.encode(encoder, &frame.lit_group, swarm);
        }
        forge.splat_pass.encode_shade_sort(encoder, &frame.lit_group, &frame.splats);
        let targets = &forge.targets;
        {
            let mut pass = targets.begin_pass_timed(encoder, true, "matter-opaque (meshes + SDF)");
            self.backdrop.draw(&mut pass);
            if let Some(dome) = forge.skydome_pass.as_ref() {
                dome.draw(&mut pass, &frame.lit_group);
            }
            forge.geometry.draw_meshes(&mut pass, &frame.lit_group, &frame.draws, frame.mirror_instances, false);
            if let Some((strands, groom)) = hair {
                strands.render(&mut pass, groom, &frame.lit_group);
            }
            if let Some(fur_pass) = forge.shell_fur.as_ref() {
                for (mesh, bg, shells) in &frame.fur_draws {
                    fur_pass.draw(&mut pass, &frame.lit_group, mesh, bg, *shells);
                }
            }
            forge.ltc.draw_cards(&mut pass, &frame.lit_group, frame.area_light_count);
            if let (Some(ps_pass), Some((ps_group, ps_count))) = (forge.painterly_splats.as_ref(), frame.painterly_draw.as_ref()) {
                ps_pass.draw(&mut pass, &frame.lit_group, ps_group, *ps_count);
            }
            for field in &frame.fields {
                forge.field_pass.draw_surfaces(&mut pass, &frame.lit_group, field);
            }
            forge.particle_pass.draw_spheres(&mut pass, &frame.lit_group, &frame.particle_systems);
            forge.splat_pass.draw(&mut pass, &frame.lit_group, &frame.splats);
            for volume in volumes.iter().filter(|v| !v.is_glass()) {
                self.sdf.draw_opaque(&mut pass, &frame.lit_group, volume);
            }
        }
        // Field points shade into the G-buffer against the opaque depth, so
        // they land before the liquid and glass composites copy the frame.
        for field in &frame.fields {
            forge.field_pass.encode_points(encoder, &frame.lit_group, field, targets);
        }
        for draw in &draws {
            self.mpm.encode_grains(device, encoder, targets, &frame.lit_group, draw);
        }
        let liquids: Vec<_> = draws.iter().filter(|d| MpmPasses::is_liquid(d)).collect();
        let glass = volumes.iter().any(|v| v.is_glass());
        // One liquid surface per frame shares the filter targets.
        if let Some(draw) = liquids.first().filter(|_| fresh_liquid || !self.mpm.has_liquid_surface()) {
            self.mpm.encode_liquid(device, queue, encoder, targets, &frame.lit_group, draw, focal_px);
        }
        if glass || !liquids.is_empty() {
            self.sdf.copy_scene(device, encoder, targets);
        }
        if let (Some(draw), Some(scene)) = (liquids.first(), self.sdf.scene_group()) {
            let mut pass = targets.begin_pass_timed(encoder, false, "matter-liquid-composite");
            self.mpm.draw_liquid(device, &mut pass, &frame.lit_group, scene, draw);
            drop(pass);
            // Glass refracts the liquid too: copy the frame again with it in.
            if glass {
                self.sdf.copy_scene(device, encoder, targets);
            }
        }
        let mut pass = targets.begin_pass_timed(encoder, false, "matter-glass");
        for volume in volumes.iter().filter(|v| v.is_glass()) {
            self.sdf.draw_glass(&mut pass, &frame.lit_group, volume);
        }
        forge.geometry.draw_particles(
            &mut pass,
            &frame.lit_group,
            frame.particles.as_ref().map(|(group, count)| (group, *count)),
            frame.swarm.as_ref().map(|(swarm, group)| (group, &swarm.args, swarm.sculpt.is_some())),
        );
        forge.particle_pass.draw_volumetrics(&mut pass, &frame.lit_group, &frame.particle_systems);
    }
}
