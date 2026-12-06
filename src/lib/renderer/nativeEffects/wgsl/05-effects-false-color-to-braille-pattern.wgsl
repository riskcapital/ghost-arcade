  if (code == 57u) {
    let mode = u32(round(clamp(u.params0.x, 0.0, 3.0)));
    let show_original = clamp(u.params0.y, 0.0, 1.0);
    let midpoint = clamp(u.params0.z, 0.0, 1.0);
    let range = clamp(u.params0.w, 0.0, 0.5);
    let lum = luma(color);
    var fc = false_color_stripes(lum);
    if (mode == 0u) {
      fc = false_color_dit_exposure(lum);
    } else if (mode == 1u) {
      fc = false_color_zone_heat(lum);
    } else if (mode == 2u) {
      fc = false_color_resolve(lum);
    }
    if (range > 0.001) {
      let zone_mask = smoothstep(range, 0.0, abs(lum - midpoint));
      fc = mix(fc, vec3<f32>(0.0, 1.0, 0.0), zone_mask * 0.4);
    }
    let result = mix(color, fc, show_original);
    return vec4<f32>(mix(color, result, clamp(amount, 0.0, 1.0)), src.a);
  }
  if (code == 58u) {
    let threshold = clamp(u.params0.x, 0.0, 1.0);
    let softness = clamp(u.params0.y, 0.0, 1.0);
    let color_recovery = clamp(u.params0.z, 0.0, 1.0);
    let highlight_protect = clamp(u.params0.w, 0.0, 1.0);
    let wet = clamp(u.params1.x, 0.0, 1.0);
    let lum = luma(color);
    let shadow_weight = 1.0 - smoothstep(threshold, threshold + softness + 0.001, lum);
    let lift_pow = mix(1.0, 0.45, clamp(amount, 0.0, 1.0));
    let lifted = pow(max(color, vec3<f32>(0.0001)), vec3<f32>(lift_pow));
    let high_weight = smoothstep(0.7, 1.0, lum);
    let effect_weight = shadow_weight * (1.0 - high_weight * highlight_protect);
    var result = mix(color, lifted, effect_weight);
    if (color_recovery > 0.001) {
      let result_luma = luma(result);
      let boosted = mix(vec3<f32>(result_luma), result, 1.0 + color_recovery * 0.6);
      result = mix(result, boosted, effect_weight);
    }
    return vec4<f32>(mix(color, result, wet), src.a);
  }
  if (code == 59u) {
    let threshold = clamp(u.params0.x, 0.0, 1.0);
    let softness = clamp(u.params0.y, 0.0, 1.0);
    let preserve_hue = clamp(u.params0.z, 0.0, 1.0);
    let max_value = clamp(u.params0.w, 0.7, 1.5);
    let wet = clamp(u.params1.x, 0.0, 1.0);
    let lum = luma(color);
    let weight = smoothstep(threshold - softness, threshold + softness * 0.5 + 0.001, lum);
    let rolled_hue = highlight_rolloff_hue(color, threshold, max_value, clamp(amount, 0.0, 1.0));
    let rolled_rgb = vec3<f32>(
      highlight_rolloff_channel(color.r, threshold, clamp(amount, 0.0, 1.0), weight),
      highlight_rolloff_channel(color.g, threshold, clamp(amount, 0.0, 1.0), weight),
      highlight_rolloff_channel(color.b, threshold, clamp(amount, 0.0, 1.0), weight),
    );
    let result = mix(rolled_rgb, rolled_hue, preserve_hue);
    return vec4<f32>(mix(color, result, wet * weight), src.a);
  }
  if (code == 60u) {
    let shadow = clamp(u.params0.xyz, vec3<f32>(-1.0), vec3<f32>(1.0));
    let preserve_luma = clamp(u.params0.w, 0.0, 1.0);
    let mid = clamp(u.params1.xyz, vec3<f32>(-1.0), vec3<f32>(1.0));
    let high = clamp(u.params2.xyz, vec3<f32>(-1.0), vec3<f32>(1.0));
    let lum = luma(color);
    let shadow_weight = 1.0 - smoothstep(0.0, 0.5, lum);
    let high_weight = smoothstep(0.5, 1.0, lum);
    let mid_weight = 1.0 - shadow_weight - high_weight;
    let shift = shadow * shadow_weight * 0.3 + mid * mid_weight * 0.3 + high * high_weight * 0.3;
    var graded = color + shift;
    if (preserve_luma > 0.001) {
      let new_luma = luma(graded);
      graded += vec3<f32>((lum - new_luma) * preserve_luma);
    }
    return vec4<f32>(mix(color, clamp(graded, vec3<f32>(0.0), vec3<f32>(1.0)), clamp(amount, 0.0, 1.0)), src.a);
  }
  if (code == 61u) {
    var lift = clamp(u.params0.xyz, vec3<f32>(-0.5), vec3<f32>(0.5));
    let luma_only = u.params0.w > 0.5;
    var gamma = clamp(u.params1.xyz, vec3<f32>(0.05), vec3<f32>(4.0));
    var gain = clamp(u.params2.xyz, vec3<f32>(0.05), vec3<f32>(4.0));
    if (luma_only) {
      lift = vec3<f32>((lift.r + lift.g + lift.b) / 3.0);
      gamma = vec3<f32>((gamma.r + gamma.g + gamma.b) / 3.0);
      gain = vec3<f32>((gain.r + gain.g + gain.b) / 3.0);
    }
    let lifted = color + lift * (vec3<f32>(1.0) - color) * 0.5;
    let gained = lifted * gain;
    let graded = pow(max(gained, vec3<f32>(0.0)), vec3<f32>(1.0) / max(gamma, vec3<f32>(0.05)));
    return vec4<f32>(mix(color, clamp(graded, vec3<f32>(0.0), vec3<f32>(1.0)), clamp(amount, 0.0, 1.0)), src.a);
  }
  if (code == 62u) {
    let rate = max(0.001, u.params0.x);
    let duty = clamp(u.params0.y, 0.0, 1.0);
    let mode = u32(round(clamp(u.params0.z, 0.0, 2.0)));
    let tint = clamp(vec3<f32>(u.params0.w, u.params1.x, u.params1.y), vec3<f32>(0.0), vec3<f32>(1.0));
    let phase = fract1(u.resolution_time.z * rate);
    let gate = step(phase, duty);
    var result = color;
    if (mode == 0u) {
      result = mix(color, color + vec3<f32>(amount * gate), gate);
    } else if (mode == 1u) {
      result = mix(color, vec3<f32>(1.0) - color, gate * amount);
    } else {
      result = mix(color, color * tint + tint * 0.4, gate * amount);
    }
    return vec4<f32>(clamp(result, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 69u) {
    let texel = effect_texel();
    let focus_mode = u32(round(clamp(u.params1.w, 0.0, 2.0)));
    var radius = max(0.0, amount);
    if (focus_mode != 0u) {
      radius *= bokeh_focus_blur(uv, focus_mode, u.params2, texel);
    }
    if (radius < 0.5) {
      return src;
    }
    let samples = clamp(u.params0.x, 8.0, 48.0);
    let bright_weight = clamp(u.params0.y, 0.0, 2.0);
    let threshold = clamp(u.params0.z, 0.0, 1.0);
    let chroma = clamp(u.params0.w, 0.0, 1.0);
    let shape = u32(round(clamp(u.params1.x, 0.0, 2.0)));
    let rot = u.params1.y * 0.01745329252;
    let wet = clamp(u.params1.z, 0.0, 1.0);
    let c = cos(rot);
    let s = sin(rot);
    var acc = vec3<f32>(0.0);
    var wsum = 0.0;
    for (var i = 0u; i < 48u; i = i + 1u) {
      let fi = f32(i);
      if (fi < samples) {
        let t = fi / max(samples, 1.0);
        let angle = fi * 2.39996323;
        let disc = vec2<f32>(cos(angle), sin(angle)) * sqrt(t);
        let rot_disc = vec2<f32>(disc.x * c - disc.y * s, disc.x * s + disc.y * c);
        let mask = aperture_mask(rot_disc, shape);
        if (mask > 0.5) {
          let off = rot_disc * radius * texel;
          var sample_col = vec3<f32>(0.0);
          if (chroma > 0.001) {
            let dir = normalize(rot_disc + vec2<f32>(0.000001));
            let r_off = radius * (1.0 + chroma * 0.05);
            let b_off = radius * (1.0 - chroma * 0.05);
            sample_col = vec3<f32>(
              sample_rgb(uv + dir * r_off * texel + (off - dir * radius * texel)).r,
              sample_rgb(uv + off).g,
              sample_rgb(uv + dir * b_off * texel + (off - dir * radius * texel)).b,
            );
          } else {
            sample_col = sample_rgb(uv + off);
          }
          let hi = smoothstep(threshold, threshold + 0.2, luma(sample_col));
          let w = mix(1.0, 1.0 + bright_weight * 6.0, hi);
          acc += sample_col * w;
          wsum += w;
        }
      }
    }
    let blurred = select(color, acc / max(0.0001, wsum), wsum > 0.0);
    return vec4<f32>(mix(color, blurred, wet), src.a);
  }
  if (code == 70u) {
    let intensity = clamp(amount, 0.0, 2.0);
    if (intensity < 0.001) {
      return src;
    }
    let decay = clamp(u.params0.x, 0.85, 1.0);
    let exposure = clamp(u.params0.y, 0.1, 1.0);
    let density = clamp(u.params0.z, 0.0, 1.0);
    let threshold = clamp(u.params0.w, 0.0, 1.0);
    let sun = clamp(u.params1.xy, vec2<f32>(0.0), vec2<f32>(1.0));
    let samples = clamp(u.params1.z, 8.0, 128.0);
    let tint = clamp(vec3<f32>(u.params1.w, u.params2.x, u.params2.y), vec3<f32>(0.0), vec3<f32>(1.5));
    let wet = clamp(u.params2.z, 0.0, 1.0);
    let delta_uv = (uv - sun) * (density / max(samples, 1.0));
    var cur = uv;
    var illum = 1.0;
    var acc = vec3<f32>(0.0);
    for (var i = 0u; i < 128u; i = i + 1u) {
      if (f32(i) < samples) {
        cur -= delta_uv;
        let s_col = sample_rgb(cur);
        let gate = smoothstep(threshold, threshold + 0.15, luma(s_col));
        acc += s_col * gate * illum;
        illum *= decay;
      }
    }
    let rays = acc * exposure * intensity * tint;
    return vec4<f32>(color + rays * wet, src.a);
  }
  if (code == 71u) {
    let speed = clamp(u.params0.y, 0.0, 3.0);
    let chromatic = clamp(u.params1.x, 0.0, 1.0);
    let t = u.resolution_time.z * speed;
    let base_off = displacement_offset(uv, t, amount);
    var displaced = vec3<f32>(0.0);
    if (chromatic > 0.001) {
      let off_r = displacement_offset(uv, t + 0.3 * chromatic, amount);
      let off_b = displacement_offset(uv, t - 0.3 * chromatic, amount);
      displaced = vec3<f32>(
        sample_rgb(uv + off_r).r,
        sample_rgb(uv + base_off).g,
        sample_rgb(uv + off_b).b,
      );
    } else {
      displaced = sample_rgb(uv + base_off);
    }
    return vec4<f32>(displaced, src.a);
  }
  if (code == 72u) {
    let mode = u32(round(clamp(u.params0.x, 0.0, 2.0)));
    let rotation = u.params0.y / 360.0;
    let zoom = max(0.25, u.params0.z);
    let center = clamp(vec2<f32>(u.params0.w, u.params1.x), vec2<f32>(0.0), vec2<f32>(1.0));
    let wet = clamp(amount, 0.0, 1.0);
    let aspect = u.resolution_time.x / max(u.resolution_time.y, 1.0);
    var sample_uv = uv;
    if (mode == 0u) {
      var d = uv - center;
      d.x *= aspect;
      let r = length(d) * 2.0;
      let a = fract1(atan2(d.y, d.x) / 6.28318530718 + 0.5 + rotation);
      sample_uv = vec2<f32>(a, r * zoom);
    } else if (mode == 1u) {
      let a = (uv.x - 0.5 + rotation) * 6.28318530718;
      let r = uv.y * zoom;
      var d = vec2<f32>(cos(a), sin(a)) * r * 0.5;
      d.x /= aspect;
      sample_uv = center + d;
    } else {
      var d = uv - center;
      d.x *= aspect;
      let r = log(length(d) * 2.0 + 1.0);
      let a = fract1(atan2(d.y, d.x) / 6.28318530718 + 0.5 + rotation);
      sample_uv = vec2<f32>(a, r * zoom);
    }
    let mapped = sample_rgb(clamp(sample_uv, vec2<f32>(0.0), vec2<f32>(1.0)));
    return vec4<f32>(mix(color, mapped, wet), src.a);
  }
  // ── Wave 1: stylize / pattern passes (codes 73-96) ────────────────────
  if (code == 73u) {
    // OIL PAINT - dual-algorithm painterly pass.
    // amount = brush radius px; params0 = (quantize bins, brush length,
    // bristle, color punch); params1 = (wet highlight, mode, -, -)
    let px = 1.0 / u.resolution_time.xy;
    let radius = clamp(amount, 1.0, 8.0);
    let bins = clamp(u.params0.x, 4.0, 24.0);
    let brush_len = clamp(u.params0.y, 0.0, 2.0);
    let bristle = clamp(u.params0.z, 0.0, 1.0);
    let punch = clamp(u.params0.w, 0.0, 1.0);
    let highlight = clamp(u.params1.x, 0.0, 1.0);
    let mode = u32(round(clamp(u.params1.y, 0.0, 1.0)));
    var result = color;
    if (mode == 1u) {
      // Variance pick: 4-quadrant Kuwahara.
      var best = color;
      var best_var = 1e9;
      for (var q = 0u; q < 4u; q = q + 1u) {
        let dir = vec2<f32>(select(-1.0, 1.0, (q & 1u) == 1u), select(-1.0, 1.0, (q & 2u) == 2u));
        var mean = vec3<f32>(0.0);
        var m2 = 0.0;
        for (var j = 0u; j < 3u; j = j + 1u) {
          for (var i = 0u; i < 3u; i = i + 1u) {
            let o = dir * vec2<f32>(f32(i), f32(j)) * radius * px * 0.5;
            let sm = sample_rgb(uv + o);
            mean += sm;
            m2 += luma(sm) * luma(sm);
          }
        }
        mean /= 9.0;
        let variance = m2 / 9.0 - luma(mean) * luma(mean);
        if (variance < best_var) { best_var = variance; best = mean; }
      }
      result = floor(best * bins + vec3<f32>(0.5)) / bins;
    } else {
      // Bin pick: dominant-luma-bin averaging with directional brush stretch.
      let l00 = luma(sample_rgb(uv + px * vec2<f32>(-1.0, -1.0)));
      let l10 = luma(sample_rgb(uv + px * vec2<f32>(0.0, -1.0)));
      let l20 = luma(sample_rgb(uv + px * vec2<f32>(1.0, -1.0)));
      let l01 = luma(sample_rgb(uv + px * vec2<f32>(-1.0, 0.0)));
      let l21 = luma(sample_rgb(uv + px * vec2<f32>(1.0, 0.0)));
      let l02 = luma(sample_rgb(uv + px * vec2<f32>(-1.0, 1.0)));
      let l12 = luma(sample_rgb(uv + px * vec2<f32>(0.0, 1.0)));
      let l22 = luma(sample_rgb(uv + px * vec2<f32>(1.0, 1.0)));
      let gx = (l20 + 2.0 * l21 + l22) - (l00 + 2.0 * l01 + l02);
      let gy = (l02 + 2.0 * l12 + l22) - (l00 + 2.0 * l10 + l20);
      let grad_mag = length(vec2<f32>(gx, gy));
      var brush_dir = vec2<f32>(1.0, 0.0);
      if (grad_mag > 0.001) {
        brush_dir = vec2<f32>(-gy, gx) / grad_mag;
      }
      var bin_count: array<f32, 24>;
      var bin_color: array<vec3<f32>, 24>;
      let stride = radius * 0.5;
      for (var j = -2; j <= 2; j = j + 1) {
        for (var i = -2; i <= 2; i = i + 1) {
          let cell = vec2<f32>(f32(i), f32(j));
          var stretch = 1.0;
          var w = 1.0;
          if (i != 0 || j != 0) {
            let along = dot(normalize(cell), brush_dir);
            stretch = 1.0 + brush_len * abs(along);
            w = mix(1.0, 0.5 + 0.5 * sin(dot(cell, brush_dir) * 6.28318), bristle);
          }
          let sm = sample_rgb(uv + cell * px * stride * stretch);
          var bin = i32(luma(sm) * (bins - 1.0));
          bin = clamp(bin, 0, 23);
          bin_count[bin] += w;
          bin_color[bin] += sm * w;
        }
      }
      var max_idx = 0;
      var max_count = 0.0;
      for (var b = 0; b < 24; b = b + 1) {
        if (bin_count[b] > max_count) { max_count = bin_count[b]; max_idx = b; }
      }
      result = bin_color[max_idx] / max(max_count, 0.0001);
    }
    let lum = luma(result);
    result = mix(vec3<f32>(lum), result, 1.0 + punch * 0.6);
    result += vec3<f32>(smoothstep(0.7, 0.95, luma(result)) * highlight);
    let grain = value_noise2d(uv * u.resolution_time.xy * 0.5) * 0.06 - 0.03;
    result *= 1.0 + grain;
    return vec4<f32>(clamp(result, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 74u) {
    // WATERCOLOR - fbm-bled pigment, wet-edge darkening, granulation, paper.
    // amount = pigment bleed; params0 = (edge darken, wetness, granulation,
    // paper texture); params1 = (paper scale, paper hue, -, -)
    let px = 1.0 / u.resolution_time.xy;
    let edge_darken = clamp(u.params0.x, 0.0, 1.0);
    let wetness = clamp(u.params0.y, 0.0, 1.0);
    let granulation_amt = clamp(u.params0.z, 0.0, 1.0);
    let paper_amt = clamp(u.params0.w, 0.0, 1.0);
    let paper_scale = clamp(u.params1.x, 1.0, 32.0);
    let paper_hue = clamp(u.params1.y, 0.0, 2.0);
    let bleed = clamp(amount, 0.0, 1.5) * 8.0;
    let warp = vec2<f32>(
      fbm2d(uv * 9.0 + vec2<f32>(0.0, u.resolution_time.z * 0.05)) - 0.5,
      fbm2d(uv * 9.0 + vec2<f32>(7.3, 2.1)) - 0.5,
    ) * bleed * px * 14.0;
    let blur_r = 1.0 + bleed * 0.35;
    var wc = vec3<f32>(0.0);
    var wsum = 0.0;
    for (var yy = -1; yy <= 1; yy = yy + 1) {
      for (var xx = -1; xx <= 1; xx = xx + 1) {
        let o = vec2<f32>(f32(xx), f32(yy));
        let w = exp(-dot(o, o) * 0.55);
        wc += sample_rgb(uv + warp + o * px * blur_r) * w;
        wsum += w;
      }
    }
    wc /= wsum;
    let bins = 9.0;
    wc = floor(wc * bins + vec3<f32>(0.5)) / bins;
    let edge_l = abs(luma(sample_rgb(uv + vec2<f32>(px.x * 2.0, 0.0))) - luma(sample_rgb(uv - vec2<f32>(px.x * 2.0, 0.0))))
               + abs(luma(sample_rgb(uv + vec2<f32>(0.0, px.y * 2.0))) - luma(sample_rgb(uv - vec2<f32>(0.0, px.y * 2.0))));
    wc *= 1.0 - clamp(edge_l * 2.4, 0.0, 0.9) * edge_darken;
    let lum = luma(wc);
    wc = mix(vec3<f32>(lum), wc, 1.0 + wetness * 0.5);
    let gran = value_noise2d(uv * u.resolution_time.xy * 0.8 + vec2<f32>(u.resolution_time.z * 0.05));
    wc += vec3<f32>(gran - 0.5) * granulation_amt * 0.3;
    var tone = vec3<f32>(0.96, 0.93, 0.86);
    if (paper_hue >= 1.5) {
      tone = vec3<f32>(0.82, 0.72, 0.55);
    } else if (paper_hue >= 0.5) {
      tone = vec3<f32>(0.88, 0.90, 0.93);
    }
    let paper_n = value_noise2d(uv * paper_scale * 16.0) * 0.5 + value_noise2d(uv * paper_scale * 32.0) * 0.5;
    let paper = tone * (0.85 + paper_n * 0.3);
    let result = wc * mix(vec3<f32>(1.0), paper, paper_amt);
    return vec4<f32>(clamp(result, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 75u) {
    // COMIC INK - flat cel colors, sobel ink lines, shadow halftone dots.
    // amount = ink strength; params0 = (edge threshold, posterize levels,
    // halftone shadow, halftone size); params1 = (color mix, ink rgb)
    let px = 1.0 / u.resolution_time.xy;
    let threshold = clamp(u.params0.x, 0.0, 1.0);
    let bins = clamp(u.params0.y, 2.0, 12.0);
    let halftone = clamp(u.params0.z, 0.0, 1.0);
    let halftone_size = clamp(u.params0.w, 2.0, 16.0);
    let color_mix = clamp(u.params1.x, 0.0, 1.0);
    let ink_rgb = clamp(vec3<f32>(u.params1.y, u.params1.z, u.params1.w), vec3<f32>(0.0), vec3<f32>(1.0));
    let l00 = luma(sample_rgb(uv + px * vec2<f32>(-1.0, -1.0)));
    let l10 = luma(sample_rgb(uv + px * vec2<f32>(0.0, -1.0)));
    let l20 = luma(sample_rgb(uv + px * vec2<f32>(1.0, -1.0)));
    let l01 = luma(sample_rgb(uv + px * vec2<f32>(-1.0, 0.0)));
    let l21 = luma(sample_rgb(uv + px * vec2<f32>(1.0, 0.0)));
    let l02 = luma(sample_rgb(uv + px * vec2<f32>(-1.0, 1.0)));
    let l12 = luma(sample_rgb(uv + px * vec2<f32>(0.0, 1.0)));
    let l22 = luma(sample_rgb(uv + px * vec2<f32>(1.0, 1.0)));
    let gx = (l20 + 2.0 * l21 + l22) - (l00 + 2.0 * l01 + l02);
    let gy = (l02 + 2.0 * l12 + l22) - (l00 + 2.0 * l10 + l20);
    let edge = clamp(length(vec2<f32>(gx, gy)) * amount, 0.0, 1.0);
    let ink = smoothstep(threshold, threshold + 0.05, edge);
    let quant = floor(color * bins + vec3<f32>(0.5)) / bins;
    let cel = quant * 1.1 + vec3<f32>(0.02);
    var colored = mix(cel, color, color_mix);
    let shade = luma(quant);
    let grid_uv = fract(vec2<f32>(uv.x + uv.y * 0.5, uv.y) * u.resolution_time.xy / halftone_size) - vec2<f32>(0.5);
    let dot_r = 0.4 * (1.0 - smoothstep(0.1, 0.75, shade));
    let dots = 1.0 - smoothstep(dot_r - 0.08, dot_r, length(grid_uv));
    colored = mix(colored, colored * 0.45, dots * halftone);
    let result = mix(colored, ink_rgb, ink);
    return vec4<f32>(clamp(result, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 76u) {
    // CROSSHATCH — layered pencil strokes by tone.
    // params0 = (density, angle deg, line width, contrast)
    // params1 = (paper r, paper g, paper b, ink r); params2 = (ink g, ink b, -, -)
    let density = max(0.1, u.params0.x);
    let hatch_ang = u.params0.y * 0.0174533;
    let line_w = max(0.5, u.params0.z);
    let contrast = u.params0.w;
    let paper = vec3<f32>(u.params1.x, u.params1.y, u.params1.z);
    let inkcol = vec3<f32>(u.params1.w, u.params2.x, u.params2.y);

    var l = clamp((luma(color) - 0.5) * max(contrast, 0.0) + 0.5, 0.0, 1.0);
    // Rotate the stroke basis so Angle turns the whole hatch pattern.
    let ca = cos(hatch_ang);
    let sa = sin(hatch_ang);
    let px = uv * u.resolution_time.xy;
    let rp = vec2<f32>(px.x * ca - px.y * sa, px.x * sa + px.y * ca);
    let sp = rp / max(1.2, (8.0 - amount * 5.0) / density);
    let jitter = value_noise2d(sp * 0.35) * 2.0;
    // Line width widens each stroke's dark band.
    let wscale = 1.0 / line_w;
    var tone = 1.0;
    if (l < 0.85) { tone = min(tone, 1.0 - (1.0 - clamp(0.72 + 0.28 * abs(sin(sp.x + sp.y + jitter)) * wscale, 0.0, 1.0))); }
    if (l < 0.62) { tone = min(tone, clamp(0.55 + 0.45 * abs(sin(sp.x - sp.y + jitter)) * wscale, 0.0, 1.0)); }
    if (l < 0.40) { tone = min(tone, clamp(0.42 + 0.58 * abs(sin(sp.x * 0.5 + sp.y + jitter)) * wscale, 0.0, 1.0)); }
    if (l < 0.22) { tone = min(tone, clamp(0.30 + 0.70 * abs(sin(sp.x + sp.y * 0.5 - jitter)) * wscale, 0.0, 1.0)); }
    let tinted = mix(inkcol, paper, clamp(tone * (0.5 + l * 0.7), 0.0, 1.0));
    return vec4<f32>(mix(tinted, tinted * (color / max(l, 0.05)), 0.25), src.a);
  }
  if (code == 77u) {
    // LINOCUT — two-tone carve with directional gouge streaks.
    // Generic family slots: params0 = (streak scale, softness, threshold, angle deg)
    // params1.zw + params2.x = ink rgb (slots 6..8 -> params1.z, params1.w, params2.x)
    let streak_scale = mix(0.4, 2.4, clamp(u.params0.x, 0.0, 1.0));
    let softness = mix(0.015, 0.18, clamp(u.params0.y, 0.0, 1.0));
    let base_threshold = clamp(u.params0.z, 0.05, 0.95);
    let streak_ang = 0.6 + u.params0.w * 0.0174533;
    let inkcol = vec3<f32>(u.params1.z, u.params1.w, u.params2.x);

    let l = luma(color);
    let sd = vec2<f32>(cos(streak_ang), sin(streak_ang));
    let carve = value_noise2d(vec2<f32>(
      dot(uv * u.resolution_time.xy, sd) * 0.12 * streak_scale,
      dot(uv * u.resolution_time.xy, vec2<f32>(-sd.y, sd.x)) * 0.9 * streak_scale));
    let threshold = clamp(base_threshold + (carve - 0.5) * 0.35, 0.05, 0.95) * clamp(amount, 0.2, 1.6);
    let cut = smoothstep(threshold - softness, threshold + softness, l);
    let paper = vec3<f32>(0.93, 0.9, 0.84);
    return vec4<f32>(mix(inkcol, paper, cut), src.a);
  }
  if (code == 78u) {
    // DOT MATRIX - shaped sample dots on a coarse grid over a flat background.
    // params0 = (dotShape, dotSize, gap, posterize)
    // params1 = (glow, bgR, bgG, bgB)
    let shape = u32(clamp(u.params0.x, 0.0, 2.0) + 0.5);
    let cell = max(2.0, u.params0.y);
    let gap = clamp(u.params0.z, 0.0, 1.0);
    let posterize = clamp(u.params0.w, 1.0, 8.0);
    let glow = clamp(u.params1.x, 0.0, 1.0);
    let bg = vec3<f32>(u.params1.y, u.params1.z, u.params1.w);
    let gridp = uv * u.resolution_time.xy / cell;
    let cuv = fract(gridp) - vec2<f32>(0.5);
    var base = sample_rgb((floor(gridp) + vec2<f32>(0.5)) * cell / u.resolution_time.xy);
    if (posterize > 1.001) {
      base = floor(base * posterize + vec3<f32>(0.5)) / posterize;
    }
    let dot_r = (0.475 - gap * 0.25) * clamp(amount / 8.0, 0.2, 1.4);
    var dotmask = 0.0;
    if (shape == 0u) {
      dotmask = smoothstep(dot_r + 0.05, dot_r - 0.05, length(cuv));
    } else if (shape == 1u) {
      let ad = abs(cuv);
      dotmask = smoothstep(dot_r + 0.02, dot_r - 0.02, max(ad.x, ad.y));
    } else {
      let ad = abs(cuv);
      dotmask = smoothstep(dot_r + 0.02, dot_r - 0.02, max(ad.x * 0.866 + ad.y * 0.5, ad.y));
    }
    var result = mix(bg, base, dotmask);
    if (glow > 0.001) {
      result += base * smoothstep(0.7, 0.45, length(cuv)) * glow * 0.4;
    }
    return vec4<f32>(result, src.a);
  }
  if (code == 79u) {
    // ASCII — luma-ranked procedural glyph masks per character cell.
    // params0 = (cell size, contrast, colour mix, invert)
    // params1 = (style, tint r, tint g, tint b)
    let cell = max(4.0, u.params0.x);
    let contrast = u.params0.y;
    let color_mix = clamp(u.params0.z, 0.0, 1.0);
    let invert = clamp(u.params0.w, 0.0, 1.0);
    let style = i32(floor(clamp(u.params1.x, 0.0, 3.0) + 0.5));
    let tint = vec3<f32>(u.params1.y, u.params1.z, u.params1.w);

    let gridp = uv * u.resolution_time.xy / cell;
    let base = sample_rgb((floor(gridp) + 0.5) * cell / u.resolution_time.xy);
    // Contrast is applied around mid grey BEFORE ranking, so it changes which
    // glyph a cell picks rather than just tinting the result.
    var l = clamp((luma(base) - 0.5) * max(contrast, 0.0) + 0.5, 0.0, 1.0);
    l = mix(l, 1.0 - l, invert);
    let g = fract(gridp) * 2.0 - 1.0;

    var glyph = 0.0;
    if (style == 1) {
      // Stipple — dot radius tracks luma.
      glyph = step(length(g), clamp(l, 0.0, 1.0) * 0.9);
    } else if (style == 2) {
      // Solid block — filled cell above a luma floor.
      glyph = step(0.12, l) * step(abs(g.x), 0.82) * step(abs(g.y), 0.82);
    } else if (style == 3) {
      // Line hatching — denser lines as luma rises.
      let freq = 1.0 + floor(l * 4.0);
      glyph = step(abs(fract((g.x + g.y) * freq) - 0.5), 0.22);
    } else {
      // Density ramp — the original luma-ranked glyph ladder.
      if (l > 0.85)      { glyph = step(abs(g.x), 0.75) * step(abs(g.y), 0.75); }
      else if (l > 0.65) { glyph = max(step(abs(g.x), 0.16), step(abs(g.y), 0.16)); }
      else if (l > 0.45) { glyph = step(abs(abs(g.x) - abs(g.y)), 0.22); }
      else if (l > 0.28) { glyph = step(abs(g.y), 0.16); }
      else if (l > 0.14) { glyph = step(length(g), 0.28); }
    }

    // Colour mix blends the glyph between the flat tint and the cell's own
    // colour, so 0 is a classic monochrome terminal and 1 keeps the source.
    let glyph_rgb = mix(tint * (0.3 + l), base * (0.35 + l * 0.9), color_mix);
    return vec4<f32>(mix(base * 0.12, glyph_rgb, glyph), src.a);
  }
  if (code == 80u) {
    // MATRIX RAIN - glyph columns raining over the source.
    // params0 = (density, speed, cellSize, trailLength)
    // params1 = (bgMix, colorR, colorG, colorB)
    let density = clamp(u.params0.x, 0.0, 1.0);
    let fall_rate = clamp(u.params0.y, 0.0, 3.0);
    let cell = max(4.0, u.params0.z);
    let trail_length = clamp(u.params0.w, 0.0, 1.0);
    let bg_mix = clamp(u.params1.x, 0.0, 1.0);
    let rain_tint = vec3<f32>(u.params1.y, u.params1.z, u.params1.w);
    let t = u.resolution_time.z;
    let gridp = uv * u.resolution_time.xy / cell;
    let cellid = floor(gridp);
    let cuv = fract(gridp);
    let col_seed = hash21(vec2<f32>(cellid.x, 0.0));
    let fall_speed = (0.5 + col_seed * 1.5) * fall_rate;
    let period = u.resolution_time.y / cell + 30.0;
    let phase = t * fall_speed - col_seed * 50.0;
    let trail_head = phase - floor(phase / period) * period;
    let dist = trail_head - cellid.y;
    let trail_len = max(2.0, trail_length * 30.0);
    var intensity = 0.0;
    if (dist > 0.0 && dist < trail_len) {
      intensity = (1.0 - dist / trail_len)
        * step(1.0 - density, fx_hash_key(cellid, floor(t * fall_speed * 0.05), 0xbu));
    }
    if (dist >= 0.0 && dist < 1.0) { intensity = 1.5; }
    let glyph_seed = fx_hash_key(cellid, floor(t * fall_speed * 0.5 + cellid.y * 0.1), 0xcu);
    let g_mask = step(0.55, hash21(floor(cuv * 5.0) + vec2<f32>(glyph_seed * 13.0)));
    let rain = rain_tint * intensity * g_mask * clamp(amount / 0.6, 0.0, 2.5);
    return vec4<f32>(mix(rain, color + rain, bg_mix), src.a);
  }
  if (code == 81u) {
    // BINARY CODE - scrolling 0/1 glyph columns brightness-tied to the source.
    // params0 = (density, speed, cellSize, contrast)
    // params1 = (bgMix, colorR, colorG, colorB)
    let density = clamp(u.params0.x, 0.0, 1.0);
    let scroll_speed = clamp(u.params0.y, 0.0, 3.0);
    let cell = max(4.0, u.params0.z);
    let contrast = clamp(u.params0.w, 0.0, 2.0);
    let bg_mix = clamp(u.params1.x, 0.0, 1.0);
    let bin_color = vec3<f32>(u.params1.y, u.params1.z, u.params1.w);
    let gridp = uv * u.resolution_time.xy / cell;
    let cellid = floor(gridp);
    let cuv = fract(gridp) - vec2<f32>(0.5);
    let col_seed = hash21(vec2<f32>(cellid.x, 0.0));
    let y_off = floor(u.resolution_time.z * scroll_speed + col_seed * 50.0);
    let bit = step(0.5, fx_hash_key(vec2<f32>(cellid.x, cellid.y + y_off), 0.0, 0xdu));
    // '0' is an elliptical ring; '1' is a bar with a serif foot.
    let ring_r = length(cuv * vec2<f32>(1.0, 0.7));
    let zero_glyph = smoothstep(0.42, 0.38, ring_r) - smoothstep(0.30, 0.26, ring_r);
    let one_glyph = max(step(abs(cuv.x + 0.05), 0.05) * step(abs(cuv.y), 0.4),
                        step(abs(cuv.y + 0.4), 0.05) * step(abs(cuv.x), 0.2));
    var char_mask = select(zero_glyph, one_glyph, bit > 0.5);
    char_mask *= step(1.0 - density, fx_hash_key(cellid, y_off, 0xeu));
    let src_l = luma(sample_rgb((cellid + vec2<f32>(0.5)) * cell / u.resolution_time.xy));
    char_mask *= mix(1.0, src_l, contrast * 0.5);
    let char_rgb = bin_color * char_mask * clamp(amount / 8.0, 0.0, 2.0);
    return vec4<f32>(mix(char_rgb, color + char_rgb, bg_mix), src.a);
  }
  if (code == 82u) {
    // BLOCK MOSAIC - beveled color blocks in square/voronoi/hex/brick layouts.
    // params0 = (mode 0..3, tile size px, grout width 0..1, color jitter 0..1)
    // params1 = (grout r, grout g, grout b, -)
    let mode = u32(round(clamp(u.params0.x, 0.0, 3.0)));
    let tile_size = clamp(u.params0.y, 4.0, 128.0);
    let grout_w = clamp(u.params0.z, 0.0, 1.0);
    let jitter_amt = clamp(u.params0.w, 0.0, 1.0);
    let grout_col = vec3<f32>(u.params1.x, u.params1.y, u.params1.z);
    // Amount keeps its legacy block-density role as a scale on the explicit
    // tile size (amount 10 = manifest default = 1.0x).
    let cell = max(4.0, tile_size * clamp((40.0 - amount * 2.0) / 20.0, 0.25, 2.0));
    let px = uv * u.resolution_time.xy / cell;
    var cid = vec2<f32>(0.0);
    var cuv = vec2<f32>(0.0);
    if (mode == 1u) {
      let i = floor(px);
      let f = fract(px);
      var md = 9.0;
      for (var yy = -1; yy <= 1; yy = yy + 1) {
        for (var xx = -1; xx <= 1; xx = xx + 1) {
          let g = vec2<f32>(f32(xx), f32(yy));
          let o = vec2<f32>(hash21(i + g), hash21(i + g + vec2<f32>(13.7)));
          let r = g + o - f;
          let d = dot(r, r);
          if (d < md) { md = d; cid = i + g; cuv = r; }
        }
      }
    } else if (mode == 2u) {
      var q = vec2<f32>(px.x * 1.1547, px.y);
      q.x = q.x + 0.5 * floor(q.y);
      let i = floor(q);
      cid = vec2<f32>(i.x - floor(i.y / 2.0), i.y);
      cuv = fract(q) - vec2<f32>(0.5);
    } else if (mode == 3u) {
      var q = px;
      let row = floor(q.y);
      let odd = row - 2.0 * floor(row * 0.5);
      q.x = q.x + odd * 0.5;
      cid = vec2<f32>(floor(q.x), row);
      cuv = fract(q) - vec2<f32>(0.5);
    } else {
      cid = floor(px);
      cuv = fract(px) - vec2<f32>(0.5);
    }
    let center = clamp((cid + vec2<f32>(0.5)) * cell / u.resolution_time.xy, vec2<f32>(0.0), vec2<f32>(1.0));
    var tile = sample_rgb(center);
    if (jitter_amt > 0.001) {
      let j = vec3<f32>(hash21(cid), hash21(cid + vec2<f32>(7.3)), hash21(cid + vec2<f32>(13.7))) - vec3<f32>(0.5);
      tile = tile + j * jitter_amt * 0.4;
    }
    var bevel = 1.0;
    if (mode != 1u) {
      let f = cuv + vec2<f32>(0.5);
      bevel = clamp(1.0 + (f.x - f.y) * 0.35 - smoothstep(0.86, 1.0, max(f.x, f.y)) * 0.4
                    + smoothstep(0.14, 0.0, min(f.x, f.y)) * 0.22, 0.4, 1.4);
    }
    var dist = max(abs(cuv.x), abs(cuv.y));
    if (mode == 1u) { dist = sqrt(length(cuv)); }
    let grout = step(0.5 - grout_w * 0.5, dist);
    let result = mix(tile * bevel, grout_col, grout);
    return vec4<f32>(clamp(result, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 83u) {
    // NUMBER GRID - seven-segment digits ranked by cell luma.
    // Generic family slots: amount = cell size; params0.x = amount2
    // (contrast), params0.y = amount3 (color mix).
    let contrast = 0.5 + clamp(u.params0.x, 0.0, 1.0) * 1.5;
    let color_mix = clamp(u.params0.y, 0.0, 1.0);
    let cell = max(10.0, 30.0 - amount * 1.4);
    let gridp = uv * u.resolution_time.xy / cell;
    let base = sample_rgb((floor(gridp) + vec2<f32>(0.5)) * cell / u.resolution_time.xy);
    // Contrast reshapes luma BEFORE digit ranking so it changes which digit
    // a cell picks, not just its brightness.
    let l = clamp((luma(base) - 0.5) * contrast + 0.5, 0.0, 1.0);
    let digit = u32(clamp(floor(l * 9.99), 0.0, 9.0));
    var masks = array<u32, 10>(119u, 36u, 93u, 109u, 46u, 107u, 123u, 37u, 127u, 111u);
    let segs = masks[digit];
    let g = fract(gridp) * vec2<f32>(2.0, 2.0) - vec2<f32>(1.0);
    var seg = 0.0;
    if ((segs & 1u) != 0u)  { seg = max(seg, step(abs(g.y - 0.8), 0.12) * step(abs(g.x), 0.5)); }
    if ((segs & 2u) != 0u)  { seg = max(seg, step(abs(g.x - 0.55), 0.12) * step(abs(g.y - 0.4), 0.4)); }
    if ((segs & 4u) != 0u)  { seg = max(seg, step(abs(g.x - 0.55), 0.12) * step(abs(g.y + 0.4), 0.4)); }
    if ((segs & 8u) != 0u)  { seg = max(seg, step(abs(g.y + 0.8), 0.12) * step(abs(g.x), 0.5)); }
    if ((segs & 16u) != 0u) { seg = max(seg, step(abs(g.x + 0.55), 0.12) * step(abs(g.y + 0.4), 0.4)); }
    if ((segs & 32u) != 0u) { seg = max(seg, step(abs(g.x + 0.55), 0.12) * step(abs(g.y - 0.4), 0.4)); }
    if ((segs & 64u) != 0u) { seg = max(seg, step(abs(g.y), 0.12) * step(abs(g.x), 0.5)); }
    let digit_col = mix(vec3<f32>(1.0, 0.55, 0.2), base * 1.4, color_mix);
    return vec4<f32>(base * 0.12 + digit_col * seg * (0.25 + l * 1.1), src.a);
  }
  if (code == 84u) {
    // BRAILLE — 2x3 dot cells, dots raised by local luma bits.
    let cell = max(8.0, 24.0 - amount * 1.0);
    let gridp = uv * u.resolution_time.xy / cell;
    let cid = floor(gridp);
    let f = fract(gridp);
    let sub = vec2<f32>(floor(f.x * 2.0), floor(f.y * 3.0));
    let subCenter = (cid + (sub + 0.5) / vec2<f32>(2.0, 3.0)) * cell / u.resolution_time.xy;
    let l = luma(sample_rgb(subCenter));
    let bit = step(hash21(cid + sub * 0.37) * 0.55 + 0.2, l);
    let d = length(fract(f * vec2<f32>(2.0, 3.0)) - 0.5);
    let dotm = smoothstep(0.42, 0.3, d) * bit;
    let base = sample_rgb((cid + 0.5) * cell / u.resolution_time.xy);
    return vec4<f32>(base * 0.15 + (base / max(luma(base), 0.1)) * dotm * (0.2 + l), src.a);
  }
