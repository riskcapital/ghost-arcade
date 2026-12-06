fn apply_effect(src: vec4<f32>, uv: vec2<f32>) -> vec4<f32> {
  let color = src.rgb;
  let code = u32(round(u.effect.x));
  let amount = u.effect.y;
  if (code == 1u) {
    let inv_mode = u32(round(clamp(u.params0.x, 0.0, 4.0)));
    let inv_threshold = clamp(u.params0.y, 0.0, 1.0);
    let strobe_rate = clamp(u.params0.z, 0.0, 10.0);
    let l = luma(clamp(color, vec3<f32>(0.0), vec3<f32>(1.0)));
    var inverted = vec3<f32>(1.0) - color;
    var gate = 1.0;
    if (inv_mode == 1u) {
      // luma-only invert: keep chroma direction, flip brightness
      inverted = clamp(color + vec3<f32>(1.0 - 2.0 * l), vec3<f32>(0.0), vec3<f32>(1.0));
    } else if (inv_mode == 2u) {
      inverted = hue_rotate(color, 3.14159265);
    } else if (inv_mode == 3u) {
      gate = step(0.5, fract(u.resolution_time.z * max(strobe_rate, 0.01)));
    } else if (inv_mode == 4u) {
      gate = smoothstep(inv_threshold, inv_threshold + 0.05, l);
    }
    return vec4<f32>(mix(color, inverted, clamp(amount, 0.0, 1.0) * gate), src.a);
  }
  if (code == 2u) {
    let gray = vec3<f32>(luma(color));
    return vec4<f32>(mix(color, gray, clamp(amount, 0.0, 1.0)), src.a);
  }
  if (code == 3u) {
    return vec4<f32>(color * max(0.0, amount), src.a);
  }
  if (code == 4u) {
    return vec4<f32>((color - vec3<f32>(0.5)) * amount + vec3<f32>(0.5), src.a);
  }
  if (code == 5u) {
    let g_sh = clamp(p_or(u.params0.x, 1.0), 0.2, 3.0);
    let g_mid = clamp(p_or(u.params0.y, 1.0), 0.2, 3.0);
    let g_hi = clamp(p_or(u.params0.z, 1.0), 0.2, 3.0);
    let g_mix = clamp(p_or(u.params0.w, 1.0), 0.0, 1.0);
    let l = luma(clamp(color, vec3<f32>(0.0), vec3<f32>(1.0)));
    let w_sh = 1.0 - smoothstep(0.0, 0.45, l);
    let w_hi = smoothstep(0.55, 1.0, l);
    let w_mid = max(0.0, 1.0 - w_sh - w_hi);
    let band_gamma = max(0.05, g_sh * w_sh + g_mid * w_mid + g_hi * w_hi);
    let graded = pow(max(color, vec3<f32>(0.0)), vec3<f32>(1.0 / max(0.001, amount * band_gamma)));
    return vec4<f32>(mix(color, graded, g_mix), src.a);
  }
  if (code == 6u) {
    let gray = vec3<f32>(luma(color));
    return vec4<f32>(mix(gray, color, amount), src.a);
  }
  if (code == 7u) {
    return vec4<f32>(hue_rotate(color, amount), src.a);
  }
  if (code == 8u) {
    let dither = clamp(u.params0.x, 0.0, 1.0);
    let anim_speed = clamp(u.params0.y, 0.0, 2.0);
    let palette = u32(round(clamp(u.params0.z, 0.0, 3.0)));
    var levels = max(2.0, floor(amount + 0.5));
    if (anim_speed > 0.001) {
      levels = max(2.0, levels + floor(sin(u.resolution_time.z * anim_speed * 2.0) * 2.0 + 0.5));
    }
    var c = clamp(color, vec3<f32>(0.0), vec3<f32>(1.0));
    if (dither > 0.001) {
      c = clamp(c + vec3<f32>(hash21(uv * u.resolution_time.xy) - 0.5) * (dither / levels), vec3<f32>(0.0), vec3<f32>(1.0));
    }
    var post = floor(c * levels + vec3<f32>(0.5)) / levels;
    if (palette == 1u) {
      // comic: snap to a bold 6-colour set
      var best = vec3<f32>(0.0);
      var best_d = 1e9;
      for (var i = 0u; i < 6u; i = i + 1u) {
        var pc = vec3<f32>(0.0);
        if (i == 1u) { pc = vec3<f32>(1.0); }
        else if (i == 2u) { pc = vec3<f32>(0.9, 0.12, 0.14); }
        else if (i == 3u) { pc = vec3<f32>(1.0, 0.85, 0.1); }
        else if (i == 4u) { pc = vec3<f32>(0.12, 0.3, 0.9); }
        else if (i == 5u) { pc = vec3<f32>(0.95, 0.75, 0.6); }
        let d = dot(post - pc, post - pc);
        if (d < best_d) { best_d = d; best = pc; }
      }
      post = best;
    } else if (palette == 2u) {
      // thermal: luma through a heatmap ramp
      let hl = luma(post);
      var tc = mix(vec3<f32>(0.0, 0.0, 0.35), vec3<f32>(0.0, 0.75, 0.85), smoothstep(0.0, 0.35, hl));
      tc = mix(tc, vec3<f32>(0.2, 0.85, 0.2), smoothstep(0.3, 0.5, hl));
      tc = mix(tc, vec3<f32>(1.0, 0.85, 0.1), smoothstep(0.5, 0.72, hl));
      tc = mix(tc, vec3<f32>(1.0, 0.2, 0.1), smoothstep(0.7, 0.9, hl));
      tc = mix(tc, vec3<f32>(1.0), smoothstep(0.9, 1.0, hl));
      post = floor(tc * levels + vec3<f32>(0.5)) / levels;
    } else if (palette == 3u) {
      // retro 4-colour (Game Boy greens)
      let gl = floor(luma(post) * 3.999);
      var gb = vec3<f32>(0.06, 0.22, 0.06);
      if (gl >= 3.0) { gb = vec3<f32>(0.61, 0.74, 0.06); }
      else if (gl >= 2.0) { gb = vec3<f32>(0.55, 0.67, 0.06); }
      else if (gl >= 1.0) { gb = vec3<f32>(0.19, 0.38, 0.19); }
      post = gb;
    }
    return vec4<f32>(post, src.a);
  }
  if (code == 9u) {
    // NOISE - procedural noise overlay.
    // params0 = (type, blend mode, scale, mono); params1 = (shadow, mid,
    // high, anim speed); params2.x = seed; amount = noiseAmount.
    let noise_amount = clamp(amount, 0.0, 1.0);
    if (noise_amount < 0.001) {
      return src;
    }
    let noise_type = u32(round(clamp(u.params0.x, 0.0, 4.0)));
    let blend_mode = u32(round(clamp(u.params0.y, 0.0, 4.0)));
    let pattern_scale = clamp(u.params0.z, 0.5, 32.0);
    let mono = u.params0.w >= 0.5;
    let shadow_weight = clamp(u.params1.x, 0.0, 1.0);
    let mid_weight = clamp(u.params1.y, 0.0, 1.0);
    let high_weight = clamp(u.params1.z, 0.0, 1.0);
    let anim_speed = max(0.0, u.params1.w);
    let seed = u.params2.x;
    // Quantize animation to 24fps for a filmic flicker.
    var t = 0.0;
    if (anim_speed > 0.001) {
      t = floor(u.resolution_time.z * anim_speed * 24.0) / 24.0;
    }
    // The 24 fps frame count for the white and blue grain (see fx_hash_key).
    let tick = floor(t * 24.0 + 0.5);
    let p = uv * u.resolution_time.xy / max(0.5, 64.0 / pattern_scale)
      + vec2<f32>(seed * 13.7, seed * 7.19);
    let pd = p + vec2<f32>(u.resolution_time.z * anim_speed * 0.6, -u.resolution_time.z * anim_speed * 0.37);
    var n = vec3<f32>(0.0);
    if (noise_type == 0u) {
      if (mono) {
        n = vec3<f32>(fx_hash_key(p, tick, 0x40u) - 0.5);
      } else {
        n = vec3<f32>(
          fx_hash_key(p, tick, 0x40u),
          fx_hash_key(p, tick, 0x41u),
          fx_hash_key(p, tick, 0x42u)
        ) - vec3<f32>(0.5);
      }
    } else if (noise_type == 1u) {
      // Blue-style: triangular distribution from two whites.
      if (mono) {
        let a = fx_hash_key(p, tick, 0x43u);
        let b = fx_hash_key(p, tick, 0x44u);
        n = vec3<f32>((a + b) * 0.5 - 0.5);
      } else {
        n = vec3<f32>(
          (fx_hash_key(p, tick, 0x43u) + fx_hash_key(p, tick, 0x44u)) * 0.5,
          (fx_hash_key(p, tick, 0x45u) + fx_hash_key(p, tick, 0x46u)) * 0.5,
          (fx_hash_key(p, tick, 0x47u) + fx_hash_key(p, tick, 0x48u)) * 0.5
        ) - vec3<f32>(0.5);
      }
    } else if (noise_type == 2u) {
      if (mono) {
        n = vec3<f32>(value_noise2d(pd) - 0.5);
      } else {
        n = vec3<f32>(
          value_noise2d(pd),
          value_noise2d(pd + vec2<f32>(13.7, 13.7)),
          value_noise2d(pd + vec2<f32>(71.3, 71.3))
        ) - vec3<f32>(0.5);
      }
    } else if (noise_type == 3u) {
      if (mono) {
        n = vec3<f32>(fbm2d(pd) - 0.5);
      } else {
        n = vec3<f32>(
          fbm2d(pd),
          fbm2d(pd + vec2<f32>(13.7, 13.7)),
          fbm2d(pd + vec2<f32>(71.3, 71.3))
        ) - vec3<f32>(0.5);
      }
    } else {
      if (mono) {
        n = vec3<f32>(cellular2d(pd) - 0.5);
      } else {
        n = vec3<f32>(
          cellular2d(pd),
          cellular2d(pd + vec2<f32>(13.7, 13.7)),
          cellular2d(pd + vec2<f32>(71.3, 71.3))
        ) - vec3<f32>(0.5);
      }
    }
    let l = luma(color);
    let shadow_mask = 1.0 - smoothstep(0.0, 0.4, l);
    let mid_mask = 1.0 - abs(l - 0.5) * 2.0;
    let high_mask = smoothstep(0.6, 1.0, l);
    let zone_amp = max(0.0, shadow_mask * shadow_weight + mid_mask * mid_weight + high_mask * high_weight);
    let nn = n * noise_amount * zone_amp;
    // Blend modes 0 (overlay) and 1 (add) are intentionally identical,
    // mirroring the WebGL hero shader.
    var result = color + nn;
    if (blend_mode == 2u) {
      result = color * (vec3<f32>(1.0) + nn);
    } else if (blend_mode == 3u) {
      let n01 = nn + vec3<f32>(0.5);
      result = vec3<f32>(1.0) - (vec3<f32>(1.0) - color) * (vec3<f32>(1.0) - n01 * noise_amount);
    } else if (blend_mode == 4u) {
      result = nn + vec3<f32>(0.5);
    }
    return vec4<f32>(clamp(result, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 10u) {
    let mode = u32(round(u.params0.x));
    let grid_lines = clamp(u.params0.y, 0.0, 1.0);
    let anim_speed = max(0.0, u.params0.z);
    let anim_amount = clamp(u.params0.w, 0.0, 1.0);
    var size = max(1.0, amount);
    if (anim_speed > 0.001) {
      let w = sin(u.resolution_time.z * anim_speed * 3.14159) * 0.5 + 0.5;
      size = size * mix(1.0 - anim_amount * 0.5, 1.0 + anim_amount, w);
    }
    let pixel_size = max(vec2<f32>(1.0) / u.resolution_time.xy, vec2<f32>(size) / u.resolution_time.xy);
    let cell_id = floor(uv / pixel_size);
    let cell_uv = clamp((cell_id + vec2<f32>(0.5)) * pixel_size, vec2<f32>(0.0), vec2<f32>(1.0));
    let cell_local = clamp((uv - cell_id * pixel_size) / pixel_size, vec2<f32>(0.0), vec2<f32>(1.0));
    let sample0 = sample_clamped(cell_uv);
    var rgb = sample0.rgb;
    if (mode == 1u) {
      rgb = floor(sample0.rgb * vec3<f32>(4.0)) / vec3<f32>(3.0);
    } else if (mode == 2u) {
      let d = cell_local - vec2<f32>(0.5);
      let hex = max(abs(d.x), max(abs(d.y), abs(d.x) * 0.5 + abs(d.y) * 0.866));
      if (hex > 0.5) {
        rgb = vec3<f32>(0.0);
      }
    } else if (mode == 3u) {
      let disc = smoothstep(0.5, 0.45, length(cell_local - vec2<f32>(0.5)));
      rgb = sample0.rgb * disc;
    }
    if (grid_lines > 0.001) {
      let edge = abs(cell_local - vec2<f32>(0.5));
      let on_edge = step(0.46, max(edge.x, edge.y));
      rgb = rgb * mix(1.0, 0.0, on_edge * grid_lines);
    }
    return vec4<f32>(rgb, src.a);
  }
  if (code == 11u) {
    let softness = clamp(u.params0.x, 0.0, 2.0);
    let roundness = clamp(u.params0.y, 0.0, 1.0);
    let shape = u32(round(clamp(u.params0.z, 0.0, 3.0)));
    let aspect = max(0.0001, u.params0.w);
    let center = clamp(u.params1.xy, vec2<f32>(-2.0), vec2<f32>(3.0));
    let tint_amount = clamp(u.params1.z, 0.0, 1.0);
    let breathing = clamp(u.params1.w, 0.0, 1.0);
    let breath_speed = clamp(p_or(u.params2.w, 0.5), 0.0, 2.0);
    let breath = sin(u.resolution_time.z * breath_speed * 6.28318) * 0.5 + 0.5;
    let effective_size = amount - breathing * 0.15 * (breath - 0.5);
    let pos = uv - center;
    var dist = 1.0;
    if (shape == 0u) {
      let rect_dist = max(abs(pos.x), abs(pos.y)) * 2.0;
      let circ_dist = length(pos) * 2.0;
      dist = mix(rect_dist, circ_dist, roundness);
    } else if (shape == 1u) {
      dist = length(vec2<f32>(pos.x / aspect, pos.y)) * 2.0;
    } else if (shape == 2u) {
      dist = max(abs(pos.x), abs(pos.y)) * 2.0;
    } else {
      let q = vec2<f32>(pos.x / aspect, pos.y) * 2.0;
      dist = pow(pow(abs(q.x), 4.0) + pow(abs(q.y), 4.0), 0.25);
    }
    let vignette = 1.0 - smoothstep(effective_size - softness * 0.5, effective_size + softness * 0.5, dist);
    let tint = clamp(vec3<f32>(u.params2.x, u.params2.y, u.params2.z), vec3<f32>(0.0), vec3<f32>(1.0));
    let final_rgb = mix(src.rgb, tint, (1.0 - vignette) * tint_amount);
    let final_alpha = src.a * mix(vignette, 1.0, tint_amount);
    return vec4<f32>(final_rgb, final_alpha);
  }
  if (code == 12u) {
    let angle = u.params0.x * 0.01745329252;
    let mode = u32(round(clamp(u.params0.y, 0.0, 4.0)));
    let center = clamp(u.params0.zw, vec2<f32>(0.0), vec2<f32>(1.0));
    let prism = clamp(u.params1.x, 0.0, 3.0);
    let px = max(vec2<f32>(1.0), u.resolution_time.xy);
    var dir = vec2<f32>(cos(angle), sin(angle));
    if (mode == 1u || mode == 2u) {
      let radial = uv - center;
      dir = normalize(radial + vec2<f32>(0.0001));
    } else if (mode == 3u) {
      let lum = luma(color);
      dir = normalize((uv - center) * (lum * 2.0 - 1.0) + vec2<f32>(0.0001));
    } else if (mode == 4u) {
      let tx = effect_texel();
      let gx = luma(sample_rgb(uv + vec2<f32>(tx.x, 0.0))) - luma(sample_rgb(uv - vec2<f32>(tx.x, 0.0)));
      let gy = luma(sample_rgb(uv + vec2<f32>(0.0, tx.y))) - luma(sample_rgb(uv - vec2<f32>(0.0, tx.y)));
      dir = normalize(vec2<f32>(gx, gy) + vec2<f32>(0.0001));
    }
    let spread = (amount * (1.0 + prism * 0.35)) / px;
    let off = dir * spread;
    let r = sample_rgb(uv + off).r;
    let g = sample_rgb(uv + off * 0.15).g;
    let b = sample_rgb(uv - off).b;
    return vec4<f32>(vec3<f32>(r, g, b), src.a);
  }
  if (code == 13u) {
    let count = max(1.0, u.params0.x);
    let speed = u.params0.y;
    let phosphor = clamp(u.params0.z, 0.0, 1.0);
    let rolling = clamp(u.params0.w, 0.0, 1.0);
    let curvature = clamp(u.params1.x, 0.0, 1.0);
    let interlace = clamp(u.params1.y, 0.0, 1.0);
    let p = uv * 2.0 - vec2<f32>(1.0);
    let curve_uv = clamp(uv + p * dot(p, p) * curvature * 0.08, vec2<f32>(0.0), vec2<f32>(1.0));
    var rgb = mix(color, sample_rgb(curve_uv), step(0.001, curvature));
    let scanline = sin((curve_uv.y * count + u.resolution_time.z * speed * 50.0) * 3.14159265) * 0.5 + 0.5;
    rgb *= 1.0 - clamp(amount, 0.0, 1.0) * scanline * 0.52;
    if (phosphor > 0.001) {
      let stripe = fract(curve_uv.x * u.resolution_time.x / 3.0);
      let mask = vec3<f32>(
        smoothstep(0.00, 0.18, stripe) * (1.0 - smoothstep(0.31, 0.39, stripe)),
        smoothstep(0.31, 0.40, stripe) * (1.0 - smoothstep(0.63, 0.72, stripe)),
        smoothstep(0.64, 0.73, stripe),
      );
      rgb *= mix(vec3<f32>(1.0), mask * 1.45, phosphor);
    }
    if (rolling > 0.001) {
      let bar = 1.0 - smoothstep(0.0, 0.28, abs(fract(curve_uv.y - u.resolution_time.z * 0.18) - 0.5));
      rgb *= 1.0 + bar * rolling * 0.35;
    }
    if (interlace > 0.001) {
      let field = fract((floor(curve_uv.y * u.resolution_time.y) + u.effect.w) * 0.5) * 2.0;
      rgb *= mix(1.0, mix(0.82, 1.08, field), interlace);
    }
    return vec4<f32>(rgb, src.a);
  }
  if (code == 63u) {
    let mode = u32(round(clamp(u.params0.x, 0.0, 2.0)));
    let count = max(4.0, u.params0.y);
    let line_width = clamp(u.params0.z, 0.0, 1.0);
    let base_freq = clamp(u.params0.w, 0.0, 1.0) * 40.0;
    let fm_depth = clamp(u.params1.x, 0.0, 1.0);
    let amp_amount = clamp(u.params1.y, 0.0, 1.0);
    let speed = clamp(u.params1.z, 0.0, 2.0);
    let color_mix = clamp(u.params1.w, 0.0, 1.0);
    let invert_lines = u.params2.x > 0.5;
    let lum = luma(color);
    let spacing = 1.0 / count;
    let freq = base_freq + lum * fm_depth * 140.0;
    let amp = spacing * (0.25 + lum * amp_amount * 6.0);
    let phase = u.resolution_time.z * speed * 3.0;
    var coord = uv.y;
    var along = uv.x;
    if (mode == 1u) {
      coord = uv.x;
      along = uv.y;
    } else if (mode == 2u) {
      var centered = uv - vec2<f32>(0.5);
      centered.x *= u.resolution_time.x / max(u.resolution_time.y, 1.0);
      coord = length(centered) * 1.4;
      along = coord;
    }
    let disp = sin(along * freq + phase) * amp;
    let line_pos = (coord + disp) * count;
    let tri = abs(fract1(line_pos) - 0.5);
    let w = mix(0.04, 0.5, line_width);
    let line_mask = (1.0 - smoothstep(w * 0.6, w, tri)) * clamp(amount, 0.0, 1.0);
    let line_col = mix(vec3<f32>(1.0), color, color_mix);
    if (invert_lines) {
      return vec4<f32>(line_col * (1.0 - line_mask), src.a);
    }
    return vec4<f32>(line_col * line_mask, line_mask * src.a);
  }
  if (code == 64u) {
    let tracking = clamp(u.params0.x, 0.0, 1.0);
    let noise_amount = clamp(u.params0.y, 0.0, 1.0);
    let distortion = clamp(u.params0.z, 0.0, 1.0);
    let color_bleed = clamp(u.params0.w, 0.0, 1.0);
    let scanline_amount = clamp(u.params1.x, 0.0, 1.0);
    let head_switch = clamp(u.params1.y, 0.0, 1.0);
    let tape_wobble = clamp(u.params1.z, 0.0, 1.0);
    let dropout = clamp(u.params1.w, 0.0, 1.0);
    let chroma_delay = clamp(u.params2.x, 0.0, 1.0);
    let tracking_jump = clamp(u.params2.y, 0.0, 1.0);
    let saturation = clamp(u.params2.z, 0.0, 1.5);
    let t = u.resolution_time.z;
    var tape_uv = uv;
    let jump_trigger = step(0.985, fx_hash_key(vec2<f32>(0.0), floor(t * 1.3), 0x33u)) * tracking_jump;
    let jump_amount = tracking_jump * 0.08 * (sin(t * 0.7) * 0.5 + 0.5);
    tape_uv.y = fract1(tape_uv.y + jump_amount + jump_trigger * 0.4);
    let wobble = sin(tape_uv.y * 4.0 + t * 1.5) * 0.6 + sin(tape_uv.y * 11.0 + t * 0.7) * 0.4;
    tape_uv.x += wobble * tape_wobble * 0.012;
    var tracking_offset = sin(tape_uv.y * 10.0 + t * 3.0) * tracking * 0.02;
    tracking_offset += step(0.99, fx_hash_key(vec2<f32>(floor(tape_uv.y * u.resolution_time.y), 0.0), floor(t * 60.0), 0x34u)) * tracking * 0.1;
    tape_uv.x += tracking_offset;
    tape_uv.x += sin(tape_uv.y * 50.0 + t * 10.0) * distortion * 0.003;
    tape_uv.y += sin(tape_uv.x * 30.0 + t * 8.0) * distortion * 0.002;
    let head_band = smoothstep(0.06, 0.0, tape_uv.y);
    let head_tear = (fx_hash_key(vec2<f32>(floor(tape_uv.y * 200.0), 0.0), floor(t * 30.0), 0x35u) - 0.5) * head_band * head_switch * 0.06;
    tape_uv.x += head_tear;
    let bleed_amount = color_bleed * 0.005;
    let chroma_lag = chroma_delay * 0.012;
    var tape_rgb = vec3<f32>(
      sample_clamped(vec2<f32>(tape_uv.x + bleed_amount + chroma_lag, tape_uv.y)).r,
      sample_clamped(tape_uv).g,
      sample_clamped(vec2<f32>(tape_uv.x - bleed_amount - chroma_lag, tape_uv.y)).b,
    );
    let tape_alpha = sample_clamped(tape_uv).a;
    let dropout_seed = floor(tape_uv.y * u.resolution_time.y * 0.5) + floor(t * 4.0);
    let dropout_hit = step(1.0 - dropout * 0.04, fx_hash_key(vec2<f32>(dropout_seed, 0.0), 0.0, 0x31u));
    if (dropout_hit > 0.5) {
      let dropout_kind = fx_hash_key(vec2<f32>(dropout_seed, 0.0), 0.0, 0x32u);
      tape_rgb = mix(tape_rgb, select(vec3<f32>(0.0), vec3<f32>(1.0), dropout_kind > 0.5), 0.85);
    }
    // Snow drifts 100 lattice cells a second; the lattice repeats every
    // 1024 cells (fx_lattice), so the drift is taken over a 10.24 s period
    // first. Added to the pixel position as t * 100 it outgrew the f32
    // fraction after ~11.6 h and the snow turned into blocks. Below 10.24 s
    // the value is unchanged.
    let snow_t = t - floor(t / 10.24) * 10.24;
    let n = vhs_noise(tape_uv * u.resolution_time.xy * 0.5 + vec2<f32>(snow_t * 100.0));
    tape_rgb += (n - 0.5) * noise_amount * 0.3;
    let scanline = sin(uv.y * u.resolution_time.y * 2.0) * 0.5 + 0.5;
    tape_rgb *= 1.0 - scanline_amount * 0.3 * scanline;
    let tape_luma = dot(tape_rgb, vec3<f32>(0.299, 0.587, 0.114));
    let sat_mix = clamp(1.0 - saturation, 0.0, 1.0);
    tape_rgb = mix(tape_rgb, vec3<f32>(tape_luma), sat_mix * 0.6 + tracking * 0.2);
    return vec4<f32>(mix(color, clamp(tape_rgb, vec3<f32>(0.0), vec3<f32>(1.0)), clamp(amount, 0.0, 1.0)), tape_alpha);
  }
  if (code == 65u) {
    let scale = max(0.1, u.params0.x);
    let speed = clamp(u.params0.y, 0.0, 3.0);
    let palette = u32(round(clamp(u.params0.z, 0.0, 11.0)));
    let source_mix = clamp(u.params0.w, 0.0, 1.0);
    let complexity = clamp(p_or(u.params1.x, 3.0), 1.0, 5.0);
    let p_mode = u32(round(clamp(u.params1.y, 0.0, 2.0)));
    let blend_mode = u32(round(clamp(u.params1.z, 0.0, 4.0)));
    let warp_amt = clamp(u.params1.w, 0.0, 1.0);
    let audio_boost = clamp(u.params2.x, 0.0, 1.5);
    let aspect = u.resolution_time.x / max(u.resolution_time.y, 1.0);
    let p = (uv - vec2<f32>(0.5)) * vec2<f32>(aspect, 1.0) * scale;
    let t = u.resolution_time.z * speed * (1.0 + audio_boost * 1.2);
    // complexity 3 reproduces the legacy four-term field
    var field =
      sin(p.x * 3.10 + t) +
      sin(p.y * 2.70 - t * 1.13);
    var weight = 2.0;
    if (complexity >= 2.0) {
      field = field + sin((p.x + p.y) * 2.10 + t * 0.71);
      weight = weight + 1.0;
    }
    if (complexity >= 3.0) {
      field = field + sin(length(p) * 4.20 - t * 1.37);
      weight = weight + 1.0;
    }
    if (complexity >= 4.0) {
      field = field + sin(length(p - vec2<f32>(1.3, 0.7)) * 5.10 + t * 0.93);
      weight = weight + 1.0;
    }
    if (complexity >= 5.0) {
      field = field + sin(p.y * 7.90 + sin(p.x * 2.20 + t) * 2.0);
      weight = weight + 1.0;
    }
    let plasma = clamp(field * (0.5 / weight) * (1.0 + audio_boost * 0.4) + 0.5, 0.0, 1.0);
    let plasma_rgb = colorama_palette(plasma, palette, t * 0.04);
    // turbulence warp displaces the source lookup by the field
    var src_col = color;
    if (p_mode >= 1u && warp_amt > 0.001) {
      let warp_off = vec2<f32>(sin(field * 2.3 + t * 0.4), cos(field * 1.7 - t * 0.3)) * warp_amt * 0.06;
      src_col = sample_rgb(clamp(uv + warp_off, vec2<f32>(0.0), vec2<f32>(1.0)));
    }
    var lit = vec3<f32>(0.0);
    if (p_mode == 1u) {
      // warp only: plasma drives displacement, not colour
      lit = src_col;
    } else if (blend_mode == 1u) {
      lit = vec3<f32>(1.0) - (vec3<f32>(1.0) - plasma_rgb) * (vec3<f32>(1.0) - src_col);
    } else if (blend_mode == 2u) {
      lit = plasma_rgb + src_col * source_mix;
    } else if (blend_mode == 3u) {
      let base = src_col;
      lit = mix(
        2.0 * plasma_rgb * base,
        vec3<f32>(1.0) - 2.0 * (vec3<f32>(1.0) - plasma_rgb) * (vec3<f32>(1.0) - base),
        step(vec3<f32>(0.5), base),
      );
    } else if (blend_mode == 4u) {
      lit = plasma_rgb;
    } else {
      lit = plasma_rgb * mix(vec3<f32>(1.0), src_col * 1.65, source_mix);
    }
    lit = clamp(lit, vec3<f32>(0.0), vec3<f32>(1.5));
    return vec4<f32>(mix(color, lit, clamp(amount, 0.0, 1.0)), src.a);
  }
  if (code == 66u) {
    // params0 = (cell px, legacy angle, dot gain, legacy color mode)
    // params1 = (mode 0 grey/1 CMYK/2 spot, dot shape, angle C, angle M)
    // params2 = (angle Y, angle K, drift, -)
    let cell_px = max(2.0, u.params0.x);
    let dot_gain = clamp(u.params0.z, 0.25, 2.0);
    let color_mode = clamp(u.params0.w, 0.0, 1.0);
    let ht_mode = u32(round(clamp(u.params1.x, 0.0, 2.0)));
    let dot_shape = u32(round(clamp(u.params1.y, 0.0, 3.0)));
    let drift = clamp(u.params2.z, 0.0, 2.0) * u.resolution_time.z * 0.12;
    let aa = 1.5 / cell_px;
    let lum = clamp(luma(color), 0.0, 1.0);
    if (ht_mode == 1u) {
      // CMYK: four screens at their own angles, subtractive composite
      let c_rgb = clamp(color, vec3<f32>(0.0), vec3<f32>(1.0));
      let k_val = 1.0 - max(c_rgb.r, max(c_rgb.g, c_rgb.b));
      let denom = max(1.0 - k_val, 0.001);
      let cov = vec4<f32>(
        (1.0 - c_rgb.r - k_val) / denom,
        (1.0 - c_rgb.g - k_val) / denom,
        (1.0 - c_rgb.b - k_val) / denom,
        k_val,
      );
      var angs = array<f32, 4>(u.params1.z, u.params1.w, u.params2.x, u.params2.y);
      var result = vec3<f32>(1.0);
      for (var i = 0u; i < 4u; i = i + 1u) {
        let ang = angs[i] * 0.01745329252 + drift;
        let pp = rotate2d(uv * u.resolution_time.xy, ang) / cell_px;
        let cc = fract(pp) - vec2<f32>(0.5);
        let coverage = clamp(cov[i], 0.0, 1.0);
        let rad = clamp(sqrt(coverage) * 0.58 * dot_gain, 0.0, 0.75);
        var d = length(cc);
        if (dot_shape == 1u) { d = max(abs(cc.x), abs(cc.y)); }
        else if (dot_shape == 2u) { d = abs(cc.y); }
        else if (dot_shape == 3u) { d = min(abs(cc.x), abs(cc.y)); }
        let mask = 1.0 - smoothstep(rad, rad + aa, d);
        var absorb = vec3<f32>(1.0, 0.0, 0.0);
        if (i == 1u) { absorb = vec3<f32>(0.0, 1.0, 0.0); }
        else if (i == 2u) { absorb = vec3<f32>(0.0, 0.0, 1.0); }
        else if (i == 3u) { absorb = vec3<f32>(1.0); }
        result = result * (vec3<f32>(1.0) - absorb * mask * 0.92);
      }
      return vec4<f32>(mix(color, result, clamp(amount, 0.0, 1.0)), src.a);
    }
    // greyscale / spot: single screen at the K angle (falls back to legacy angle)
    let base_ang = select(u.params0.y, u.params2.y, u.params2.y > 0.001) * 0.01745329252 + drift;
    let pixel_pos = rotate2d(uv * u.resolution_time.xy, base_ang) / cell_px;
    let cell = fract(pixel_pos) - vec2<f32>(0.5);
    let radius = clamp((1.0 - lum) * 0.58 * dot_gain, 0.0, 0.7);
    var d0 = length(cell);
    if (dot_shape == 1u) { d0 = max(abs(cell.x), abs(cell.y)); }
    else if (dot_shape == 2u) { d0 = abs(cell.y); }
    else if (dot_shape == 3u) { d0 = min(abs(cell.x), abs(cell.y)); }
    let dot_mask = 1.0 - smoothstep(radius, radius + aa, d0);
    var paper = mix(vec3<f32>(1.0), color, color_mode);
    var ink = mix(vec3<f32>(0.0), color * 0.35, color_mode);
    if (ht_mode == 2u) {
      // spot colour: ink takes the source hue at full saturation
      let mx = max(color.r, max(color.g, color.b));
      ink = clamp(color / max(mx, 0.001), vec3<f32>(0.0), vec3<f32>(1.0)) * 0.85;
      paper = vec3<f32>(0.98);
    }
    let halftone = mix(paper, ink, dot_mask);
    return vec4<f32>(mix(color, halftone, clamp(amount, 0.0, 1.0)), src.a);
  }
  if (code == 67u) {
    let levels = max(2.0, floor(u.params0.x + 0.5));
    let edge_strength = clamp(u.params0.y, 0.0, 2.0);
    let saturation_boost = clamp(u.params0.z, 0.0, 2.0);
    let edge_threshold = clamp(u.params0.w, 0.0, 1.0);
    let ramp_soft = clamp(u.params1.x, 0.0, 1.0);
    let shadow_band = clamp(u.params1.y, 0.0, 1.0);
    let tx = effect_texel();
    let l = luma(sample_rgb(uv - vec2<f32>(tx.x, 0.0)));
    let r = luma(sample_rgb(uv + vec2<f32>(tx.x, 0.0)));
    let b = luma(sample_rgb(uv - vec2<f32>(0.0, tx.y)));
    let top = luma(sample_rgb(uv + vec2<f32>(0.0, tx.y)));
    let edge = smoothstep(edge_threshold, edge_threshold + 0.25, length(vec2<f32>(r - l, top - b)) * 2.0);
    let gray = vec3<f32>(luma(color));
    let saturated = mix(gray, color, saturation_boost);
    let q = clamp(saturated, vec3<f32>(0.0), vec3<f32>(1.0)) * levels;
    // ramp softness widens the band transitions (0 = hard steps)
    let half_soft = vec3<f32>(max(ramp_soft * 0.5, 0.0001));
    var poster = (floor(q) + smoothstep(vec3<f32>(0.5) - half_soft, vec3<f32>(0.5) + half_soft, fract(q))) / levels;
    if (shadow_band > 0.001) {
      // crush the darkest band toward ink
      let shadow_mask = 1.0 - smoothstep(shadow_band * 0.35, shadow_band, luma(poster));
      poster = poster * (1.0 - shadow_mask * 0.65);
    }
    let toon_rgb = poster * (1.0 - edge * edge_strength * 0.8);
    return vec4<f32>(mix(color, toon_rgb, clamp(amount, 0.0, 1.0)), src.a);
  }
  if (code == 68u) {
    let radius = max(1.0, u.params0.x);
    let edge_sharpness = clamp(u.params0.y, 0.0, 1.0);
    let color_punch = clamp(u.params0.z, 0.0, 1.0);
    let wet = clamp(amount, 0.0, 1.0);
    let tx = effect_texel() * radius;
    var best_mean = color;
    var best_var = 1000000.0;
    for (var q = 0u; q < 4u; q = q + 1u) {
      var dir = vec2<f32>(1.0, 1.0);
      if (q == 0u || q == 2u) {
        dir.x = -1.0;
      }
      if (q >= 2u) {
        dir.y = -1.0;
      }
      var sum = vec3<f32>(0.0);
      var sum_sq = vec3<f32>(0.0);
      var n = 0.0;
      for (var i = 0u; i <= 2u; i = i + 1u) {
        for (var j = 0u; j <= 2u; j = j + 1u) {
          let off = vec2<f32>(f32(i), f32(j)) * dir * tx;
          let c = sample_rgb(uv + off);
          sum += c;
          sum_sq += c * c;
          n += 1.0;
        }
      }
      let mean = sum / n;
      let variance = sum_sq / n - mean * mean;
      let v = variance.r + variance.g + variance.b;
      if (v < best_var) {
        best_var = v;
        best_mean = mean;
      }
    }
    var result = best_mean;
    if (edge_sharpness > 0.001) {
      result = mix(result, result + (result - color) * 0.5, edge_sharpness);
    }
    if (color_punch > 0.001) {
      let lum = luma(result);
      result = mix(vec3<f32>(lum), result, 1.0 + color_punch);
    }
    return vec4<f32>(mix(color, clamp(result, vec3<f32>(0.0), vec3<f32>(1.0)), wet), src.a);
  }
  if (code == 14u) {
    let radius = max(0.0, amount);
    if (radius < 0.001) {
      return src;
    }
    let mode = u32(round(clamp(u.params0.x, 0.0, 3.0)));
    let angle = u.params0.y * 0.01745329252;
    let edge_protect = clamp(u.params0.w, 0.0, 1.0);
    let wet = clamp(u.params1.x, 0.0, 1.0);
    let tx = effect_texel();
    var acc = color * 0.22;
    var wsum = 0.22;
    var dir_x = vec2<f32>(tx.x, 0.0);
    var dir_y = vec2<f32>(0.0, tx.y);
    if (mode == 2u) {
      let dir = vec2<f32>(cos(angle), sin(angle));
      dir_x = dir * tx * radius;
      dir_y = -dir_x;
    } else {
      dir_x *= radius;
      dir_y *= radius;
    }
    let diag_a = dir_x + dir_y;
    let diag_b = dir_x - dir_y;
    let samples = array<vec2<f32>, 8>(
      dir_x, -dir_x, dir_y, -dir_y,
      diag_a, -diag_a, diag_b, -diag_b,
    );
    for (var i = 0u; i < 8u; i = i + 1u) {
      let s = sample_rgb(uv + samples[i]);
      let dl = abs(luma(s) - luma(color));
      let edge_w = mix(1.0, 1.0 - smoothstep(0.05, 0.28, dl), edge_protect);
      let diag_w = select(0.095, 0.14, i < 4u);
      acc += s * diag_w * edge_w;
      wsum += diag_w * edge_w;
    }
    let blurred = acc / max(0.0001, wsum);
    return vec4<f32>(mix(color, blurred, wet), src.a);
  }
  if (code == 15u) {
    let mode = u32(round(clamp(u.params0.x, 0.0, 3.0)));
    let angle = u.params0.y * 0.01745329252;
    let center = clamp(u.params0.zw, vec2<f32>(0.0), vec2<f32>(1.0));
    let edge_falloff = clamp(u.params1.x, 0.0, 1.0);
    let wet = clamp(u.params1.y, 0.0, 1.0);
    var dir = vec2<f32>(cos(angle), sin(angle));
    let radial = uv - center;
    if (mode == 1u || mode == 2u) {
      dir = normalize(radial + vec2<f32>(0.0001));
    } else if (mode == 3u) {
      dir = normalize(vec2<f32>(radial.x * 0.35 + radial.y, radial.y * 0.35 - radial.x) + vec2<f32>(0.0001));
    }
    let dist = clamp(length(radial) * 1.4142, 0.0, 1.0);
    let edge_gain = mix(1.0, smoothstep(0.05, 1.0, dist), edge_falloff);
    let px_amount = amount * mix(18.0, 40.0, step(2.0, f32(mode))) * edge_gain;
    let off = dir * (px_amount / max(vec2<f32>(1.0), u.resolution_time.xy));
    let shifted = vec3<f32>(
      sample_rgb(uv + off).r,
      sample_rgb(uv).g,
      sample_rgb(uv - off).b,
    );
    return vec4<f32>(mix(color, shifted, wet), src.a);
  }
