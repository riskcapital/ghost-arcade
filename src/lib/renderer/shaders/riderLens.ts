// Native graph renders scene-linear radiance first. Direct graph clients
// still have a one-pass entry that doesn't need a texture or sampler.
export const riderLens = /* wgsl */ `
@group(0) @binding(6) var film: texture_2d<f32>;
@group(0) @binding(7) var filmSampler: sampler;

fn displayColor(rgb: vec3f, coverage: f32, ndc: vec2f) -> vec4f {
  let mapped = srTonemap(max(rgb, vec3f(0.0)) * u.exposure / max(coverage, 0.0001));
  let vignette = mix(1.0, max(0.0, 1.0 - 0.34*dot(ndc,ndc)), u.vignette);
  return vec4f(mapped * vignette * coverage, coverage);
}

@fragment fn fs_main(in: VSOut) -> @location(0) vec4f {
  let s = traceRiders(in);
  return displayColor(s.color.rgb, s.color.a, in.ndc);
}

// On transparent exports retain true premultiplied coverage instead of
// replacing alpha with focus depth. Bloom is then confined to the matte.
fn opaqueFilm() -> bool { return u.bgMode > 0.5 && u.bgOpacity >= 1.0; }

@fragment fn fs_hdr(in: VSOut) -> @location(0) vec4f {
  let s = traceRiders(in);
  return vec4f(clamp(s.color.rgb, vec3f(0.0), vec3f(48.0)),
    select(s.color.a, s.depth, opaqueFilm()));
}

fn plate(uv: vec2f, lod: f32) -> vec4f {
  return textureSampleLevel(film, filmSampler, clamp(uv, vec2f(0.0), vec2f(1.0)), lod);
}

fn halation(rgb: vec3f) -> vec3f {
  let peak = max(rgb.x, max(rgb.y, rgb.z));
  return rgb * smoothstep(0.23, 1.6, peak * u.exposure);
}

@fragment fn fs_lens(in: VSOut) -> @location(0) vec4f {
  let uv = in.ndc * vec2f(0.5,-0.5) + 0.5;
  let px = 1.0 / vec2f(textureDimensions(film));
  let center = plate(uv, 0.0);
  let coverage = select(center.a, 1.0, opaqueFilm());
  var rgb = center.rgb;
  if (opaqueFilm() && u.fStop < 22.0) {
    // Signed thin-lens defocus in units of sensor height.
    let coc = clamp(0.075 * (center.a - u.focus) / (max(center.a,0.15)*u.fStop), -0.032, 0.032);
    let radius = abs(coc) / px.y;
    if (radius > 0.45) {
      let lod = max(0.0, log2(radius) - 1.45);
      var sum = center.rgb * 0.33;
      var total = 0.33;
      var dir = vec2f(1.0,0.0);
      for (var k=0; k<12; k++) {
        let r = select(0.47, 0.92, k>=6);
        let tap = plate(uv + dir * px * radius*r, lod);
        // Keep in-focus foreground edges over a soft background.
        let weight = 1.0 - 0.94*smoothstep(0.02,0.18,center.a-tap.a);
        sum += tap.rgb*weight;
        total += weight;
        dir = vec2f(0.5*dir.x - 0.8660254*dir.y, 0.8660254*dir.x + 0.5*dir.y);
        if (k==5) { dir = vec2f(0.8660254,0.5); }
      }
      rgb = mix(rgb, sum/total, smoothstep(0.45,1.5,radius));
    }
  }
  if (u.bloom > 0.0) {
    var glow = halation(plate(uv,2.0).rgb)*0.44 + halation(plate(uv,4.0).rgb)*0.43
      + halation(plate(uv,5.0).rgb)*0.32;
    for (var j=1; j<=3; j++) {
      let dx = vec2f(px.x*5.0*f32(j*j),0.0);
      glow += (halation(plate(uv+dx,2.5).rgb)+halation(plate(uv-dx,2.5).rgb))
        * vec3f(0.035,0.054,0.08)/f32(j);
    }
    rgb += glow * u.bloom * coverage;
  }
  return displayColor(rgb,coverage,in.ndc);
}
`;
