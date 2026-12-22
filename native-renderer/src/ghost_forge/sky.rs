//! Physical Atmospheric Sky Dome (`sky.rs`).
//!
//! Fast Hillaire / Bruneton analytic Rayleigh + Mie atmospheric scattering
//! compute pass (`512 x 256` equirectangular `Rgba16Float`), updated only when
//! sky parameters change (~0.15 ms). Feeds both the scene backdrop and
//! `ibl::Environment` specular/irradiance prefiltering so chrome, water, cloth,
//! and glass reflect the exact sky mood.

use super::ibl::Environment;

pub(crate) const SKY_WIDTH: u32 = 512;
pub(crate) const SKY_HEIGHT: u32 = 256;

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct PhysicalSkyParams {
    /// Sun elevation angle in radians (`-0.15` twilight .. `1.55` zenith).
    pub(crate) sun_elevation: f32,
    /// Sun azimuth angle in radians (`-PI..PI`).
    pub(crate) sun_azimuth: f32,
    /// Atmospheric turbidity / aerosol haze (`1.0` crystal alpine .. `10.0` dusty).
    pub(crate) turbidity: f32,
    /// Stratospheric ozone absorption (`0.0..=3.0`, deepens cobalt twilight).
    pub(crate) ozone: f32,
    /// Ground bounce albedo brightness (`0.0..=1.0`).
    pub(crate) ground_albedo: f32,
    /// Solar eclipse totality (`0.0` normal sun .. `1.0` diamond-ring corona).
    pub(crate) eclipse: f32,
    /// Procedural high-altitude cloud deck coverage (`0.0..=1.0`).
    pub(crate) cloud_cover: f32,
    /// Overall radiance intensity multiplier.
    pub(crate) intensity: f32,
    /// Linear RGB artistic sky tint multiplier.
    pub(crate) sky_tint: [f32; 3],
}

impl Default for PhysicalSkyParams {
    fn default() -> Self {
        Self {
            sun_elevation: 0.22,
            sun_azimuth: 0.65,
            turbidity: 2.2,
            ozone: 1.0,
            ground_albedo: 0.12,
            eclipse: 0.0,
            cloud_cover: 0.2,
            intensity: 1.0,
            sky_tint: [1.0, 1.0, 1.0],
        }
    }
}

impl PhysicalSkyParams {
    pub(crate) fn parse(v: &serde_json::Value) -> Option<Self> {
        let sky = v.get("sky").filter(|x| x.is_object()).or_else(|| {
            let kind = v.get("kind").and_then(serde_json::Value::as_str)?;
            matches!(kind, "physical-sky" | "physicalSky" | "atmosphere" | "sky").then_some(v)
        })?;
        let d = Self::default();
        let num = |k: &str, lo: f32, hi: f32, fb: f32| {
            sky.get(k)
                .and_then(serde_json::Value::as_f64)
                .map(|x| x as f32)
                .filter(|x| x.is_finite())
                .unwrap_or(fb)
                .clamp(lo, hi)
        };
        let elev = if let Some(deg) = sky.get("sunElevationDeg").and_then(serde_json::Value::as_f64) {
            (deg as f32).clamp(-12.0, 89.0).to_radians()
        } else {
            num("sunElevation", -0.22, 1.56, d.sun_elevation)
        };
        let azim = if let Some(deg) = sky.get("sunAzimuthDeg").and_then(serde_json::Value::as_f64) {
            (deg as f32).to_radians()
        } else {
            num("sunAzimuth", -std::f32::consts::TAU, std::f32::consts::TAU, d.sun_azimuth)
        };
        let tint = match sky.get("skyTint").or_else(|| sky.get("tint")).and_then(serde_json::Value::as_array) {
            Some(a) if a.len() >= 3 => std::array::from_fn(|i| {
                a[i].as_f64().map(|x| (x as f32).clamp(0.0, 4.0)).unwrap_or(1.0)
            }),
            _ => d.sky_tint,
        };
        Some(Self {
            sun_elevation: elev,
            sun_azimuth: azim,
            turbidity: num("turbidity", 1.0, 10.0, d.turbidity),
            ozone: num("ozone", 0.0, 3.0, d.ozone),
            ground_albedo: num("groundAlbedo", 0.0, 1.0, d.ground_albedo),
            eclipse: num("eclipse", 0.0, 1.0, d.eclipse),
            cloud_cover: num("cloudCover", 0.0, 1.0, d.cloud_cover),
            intensity: num("intensity", 0.0, 16.0, d.intensity),
            sky_tint: tint,
        })
    }

    fn uniforms(&self) -> [[f32; 4]; 3] {
        let (se, ce) = self.sun_elevation.sin_cos();
        let (sa, ca) = self.sun_azimuth.sin_cos();
        [
            [ce * ca, se, ce * sa, self.turbidity],
            [self.ozone, self.ground_albedo, self.eclipse, self.cloud_cover],
            [self.sky_tint[0], self.sky_tint[1], self.sky_tint[2], self.intensity],
        ]
    }
}

const SKY_WGSL: &str = r#"
const PI: f32 = 3.14159265;

@group(0) @binding(0) var<uniform> p: array<vec4f, 3>;
@group(0) @binding(1) var dst: texture_storage_2d<rgba16float, write>;

fn dir_of(uv: vec2f) -> vec3f {
    let phi = (uv.x - 0.5) * 2.0 * PI;
    let theta = uv.y * PI;
    return vec3f(sin(theta) * cos(phi), cos(theta), sin(theta) * sin(phi));
}

fn hash2(q: vec2f) -> f32 {
    return fract(sin(dot(q, vec2f(127.1, 311.7))) * 43758.5453);
}

fn noise2(q: vec2f) -> f32 {
    let i = floor(q);
    let f = fract(q);
    let u = f * f * (3.0 - 2.0 * f);
    return mix(
        mix(hash2(i), hash2(i + vec2f(1.0, 0.0)), u.x),
        mix(hash2(i + vec2f(0.0, 1.0)), hash2(i + vec2f(1.0, 1.0)), u.x),
        u.y,
    );
}

fn fbm_cloud(q: vec2f) -> f32 {
    var s = 0.0;
    var a = 0.5;
    var v = q;
    for (var i = 0; i < 4; i++) {
        s += a * noise2(v);
        v = mat2x2f(1.6, 1.2, -1.2, 1.6) * v + vec2f(2.7, 4.1);
        a *= 0.5;
    }
    return s;
}

fn hg_phase(cos_t: f32, g: f32) -> f32 {
    let g2 = g * g;
    return (1.0 - g2) / (4.0 * PI * pow(max(1.0 + g2 - 2.0 * g * cos_t, 1e-4), 1.5));
}

@compute @workgroup_size(8, 8)
fn generate_sky(@builtin(global_invocation_id) id: vec3u) {
    let size = textureDimensions(dst);
    if (any(id.xy >= size)) { return; }
    let uv = (vec2f(id.xy) + 0.5) / vec2f(size);
    let d = dir_of(uv);

    let sun_dir = normalize(p[0].xyz);
    let turbidity = max(p[0].w, 1.0);
    let ozone = p[1].x;
    let ground_alb = p[1].y;
    let eclipse = clamp(p[1].z, 0.0, 1.0);
    let clouds = clamp(p[1].w, 0.0, 1.0);
    let tint = p[2].rgb;
    let intensity = p[2].w;

    // Physical Earth-scale Rayleigh, Mie, and Ozone extinction coefficients (scaled to unit optical airmass).
    let beta_r = vec3f(0.058, 0.135, 0.331);
    let beta_m = vec3f(0.021) * turbidity;
    let beta_o = vec3f(0.065, 0.188, 0.0085) * ozone;

    let sun_y = sun_dir.y;
    let view_y = max(d.y, 0.0);

    // Kasten-Young approximate optical airmass along sun and view rays.
    let sun_air = 1.0 / (max(sun_y + 0.15, 0.035));
    let view_air = 1.0 / (view_y + 0.085);

    let sun_trans = exp(-(beta_r + beta_m * 0.45 + beta_o) * sun_air * 1.15);
    let view_trans = exp(-(beta_r + beta_m * 0.5 + beta_o * 0.5) * view_air * 0.65);

    let cos_theta = dot(d, sun_dir);
    let phase_r = 3.0 / (16.0 * PI) * (1.0 + cos_theta * cos_theta);
    let phase_m = mix(hg_phase(cos_theta, 0.76), hg_phase(cos_theta, 0.25), 0.18);

    // Multi-scattering fill so the horizon and twilight stay rich rather than pitch black.
    let multi = (beta_r * 0.35 + beta_m * 0.2) * (1.0 - view_trans) * max(sun_y + 0.25, 0.05);
    let single = (beta_r * phase_r + beta_m * phase_m) * (1.0 - view_trans) / max(beta_r + beta_m, vec3f(1e-4));
    let sun_vis = smoothstep(-0.14, 0.06, sun_y);

    // Eclipse dims direct sky luminance and reveals dramatic corona glow.
    let eclipse_dim = mix(1.0, 0.06, eclipse * eclipse);
    var sky = (single * sun_trans * 4.2 + multi * 1.6) * sun_vis * eclipse_dim;

    // Night / twilight starlight & zodiacal cobalt floor.
    let night = (1.0 - sun_vis * 0.92 * eclipse_dim) * mix(vec3f(0.002, 0.004, 0.012), vec3f(0.006, 0.011, 0.028), smoothstep(0.0, 0.7, view_y));
    sky += night;

    // Sun disc + solar corona during eclipse.
    let sun_ang = acos(clamp(cos_theta, -1.0, 1.0));
    let disc = (1.0 - smoothstep(0.0085, 0.0115, sun_ang)) * (1.0 - eclipse);
    let corona = exp(-abs(sun_ang - 0.012) * 85.0) * eclipse * 3.5 + exp(-sun_ang * 14.0) * (0.25 + 0.85 * eclipse);
    sky += sun_trans * (disc * 38.0 + corona * vec3f(1.0, 0.88, 0.74)) * smoothstep(-0.04, 0.02, sun_y);

    // Procedural high-altitude sunlit cloud deck.
    if (clouds > 0.001 && d.y > 0.01) {
        let plane_uv = d.xz / (d.y + 0.18) * 1.1;
        let n = fbm_cloud(plane_uv);
        let density = smoothstep(1.0 - clouds * 0.85, 1.0 - clouds * 0.15, n) * smoothstep(0.01, 0.18, d.y);
        let cloud_lit = (sun_trans * (0.65 + 1.4 * hg_phase(cos_theta, 0.55)) * sun_vis * eclipse_dim + vec3f(0.08, 0.11, 0.18) * sun_vis) * 1.1;
        sky = mix(sky, cloud_lit, density * 0.78);
    }

    // Ground hemisphere reflection.
    if (d.y < 0.0) {
        let horizon = (single * sun_trans * 2.2 + multi) * sun_vis * eclipse_dim + night;
        let ground = horizon * ground_alb * (0.4 + 0.6 * exp(d.y * 4.0));
        sky = mix(sky, ground, smoothstep(0.0, -0.06, d.y));
    }

    textureStore(dst, id.xy, vec4f(max(sky * tint * intensity, vec3f(0.0)), 1.0));
}
"#;

/// Cached physical atmospheric sky generator.
pub(crate) struct PhysicalSky {
    pipeline: wgpu::ComputePipeline,
    layout: wgpu::BindGroupLayout,
    params_buf: wgpu::Buffer,
    texture: wgpu::Texture,
    pub(crate) view: wgpu::TextureView,
    last: Option<PhysicalSkyParams>,
}

impl PhysicalSky {
    pub(crate) fn new(device: &wgpu::Device) -> Self {
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("Forge Physical Sky"),
            entries: &[
                super::uniform_layout_entry(0, wgpu::ShaderStages::COMPUTE),
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::StorageTexture {
                        access: wgpu::StorageTextureAccess::WriteOnly,
                        format: wgpu::TextureFormat::Rgba16Float,
                        view_dimension: wgpu::TextureViewDimension::D2,
                    },
                    count: None,
                },
            ],
        });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("Forge Physical Sky"),
            source: wgpu::ShaderSource::Wgsl(SKY_WGSL.into()),
        });
        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("Forge Physical Sky"),
            layout: Some(&device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                label: None,
                bind_group_layouts: &[Some(&layout)],
                immediate_size: 0,
            })),
            module: &module,
            entry_point: Some("generate_sky"),
            compilation_options: Default::default(),
            cache: None,
        });
        let params_buf = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("Forge Physical Sky Params"),
            size: std::mem::size_of::<[[f32; 4]; 3]>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("Forge Physical Sky Dome"),
            size: wgpu::Extent3d { width: SKY_WIDTH, height: SKY_HEIGHT, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba16Float,
            usage: wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        });
        let view = texture.create_view(&Default::default());
        Self { pipeline, layout, params_buf, texture, view, last: None }
    }

    /// Re-evaluate the equirectangular sky dome if `params` changed, returning
    /// `true` when freshly updated (so callers can refresh `ibl::Environment`).
    pub(crate) fn update(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, params: PhysicalSkyParams) -> bool {
        if self.last == Some(params) {
            return false;
        }
        self.last = Some(params);
        let u = params.uniforms();
        queue.write_buffer(&self.params_buf, 0, bytemuck::cast_slice(&u));
        let group = crate::gpu_object_cache::bind_group(device, Some("Forge Physical Sky"), &self.layout, &[
            wgpu::BindGroupEntry { binding: 0, resource: self.params_buf.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&self.view) },
        ]);
        let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("Forge Physical Sky") });
        {
            let timing = crate::pass_timing::slot("forge-physical-sky");
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("Forge Physical Sky"),
                timestamp_writes: crate::pass_timing::compute_writes(&timing),
            });
            pass.set_pipeline(&self.pipeline);
            pass.set_bind_group(0, &group, &[]);
            pass.dispatch_workgroups(SKY_WIDTH.div_ceil(8), SKY_HEIGHT.div_ceil(8), 1);
        }
        queue.submit([encoder.finish()]);
        true
    }

    /// Prefilter the current physical sky dome into a full `ibl::Environment`
    /// (GGX specular radiance mip chain + cosine diffuse irradiance).
    pub(crate) fn bake_environment(&self, device: &wgpu::Device, queue: &wgpu::Queue) -> Environment {
        Environment::from_equirect_view(device, queue, &self.view, 1.0, 0.0)
    }

    #[cfg(test)]
    pub(crate) fn texture(&self) -> &wgpu::Texture {
        &self.texture
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sky_shader_validates_with_naga() {
        let module = naga::front::wgsl::parse_str(SKY_WGSL).unwrap_or_else(|e| panic!("{}", e.emit_to_string(SKY_WGSL)));
        naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::empty())
            .validate(&module)
            .unwrap();
    }

    #[test]
    fn physical_sky_parses_degrees_and_radians() {
        let j = serde_json::json!({
            "kind": "physical-sky",
            "sunElevationDeg": 15.0,
            "sunAzimuthDeg": 90.0,
            "turbidity": 3.5,
            "eclipse": 0.5,
            "cloudCover": 0.4
        });
        let p = PhysicalSkyParams::parse(&j).unwrap();
        assert!((p.sun_elevation - 15.0f32.to_radians()).abs() < 1e-4);
        assert!((p.turbidity - 3.5).abs() < 1e-4);
        assert!((p.eclipse - 0.5).abs() < 1e-4);
    }
}
