  if (code == 121u) {
    // infinite-mirror: recursive shrink/rotate accumulation with hue drift
    let iterations = u32(clamp(round(u.params0.x), 1.0, 12.0));
    let rotation_deg = u.params0.y;
    let tint_fade = u.params0.z;
    let hue_shift = u.params0.w;
    let i_mode = u32(round(u.params1.x));
    var center = vec2<f32>(0.5);
    if (i_mode == 1u) { center = vec2<f32>(u.params1.y, u.params1.z); }
    let ang = rotation_deg * 0.017453292;
    let ca = cos(ang); let sa = sin(ang);
    var acc = vec3<f32>(0.0);
    var weight = 0.0;
    var scale = 1.0;
    var hue_off = 0.0;
    var tint = 1.0;
    for (var i = 0u; i < 12u; i = i + 1u) {
      if (i >= iterations) { break; }
      var d = (uv - center) / scale;
      d = vec2<f32>(d.x * ca - d.y * sa, d.x * sa + d.y * ca);
      let s_uv = clamp(center + d, vec2<f32>(0.0), vec2<f32>(1.0));
      var s_col = sample_rgb(s_uv);
      if (hue_shift > 0.001) {
        s_col = hue_rotate(s_col, hue_off);
      }
      acc = acc + s_col * tint;
      weight = weight + tint;
      scale = scale * amount;
      hue_off = hue_off + hue_shift;
      tint = tint * (1.0 - tint_fade * 0.5);
    }
    return vec4<f32>(acc / max(weight, 0.0001), src.a);
  }
  if (code == 122u) {
    // tunnel-flight: polar tunnel fly-through
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let twist = u.params0.x;
    let depth = max(0.05, u.params0.y);
    let center = vec2<f32>(u.params0.z, u.params0.w);
    let t_mode = u32(round(u.params1.x));
    let chromatic = u.params1.y;
    let aspect = res.x / max(1.0, res.y);
    var col = vec3<f32>(0.0);
    for (var ch = 0; ch < 3; ch = ch + 1) {
      var z_offset = 0.0;
      if (chromatic > 0.001) {
        if (ch == 0) { z_offset = 0.05 * chromatic; }
        if (ch == 2) { z_offset = -0.05 * chromatic; }
      }
      var d = uv - center;
      d.x = d.x * aspect;
      var r = length(d);
      var a = atan2(d.y, d.x);
      a = a + twist * (time * amount * 0.5);
      var depth_scale = depth;
      if (t_mode == 1u) { depth_scale = r * depth; }
      var z = (time * amount + z_offset) / max(0.05, r * depth_scale);
      if (t_mode >= 2u) {
        let sq = abs(d);
        r = max(sq.x, sq.y);
        z = (time * amount + z_offset) / max(0.05, r);
      }
      let s_uv = vec2<f32>(a / 6.28318 + 0.5, fract(z));
      let s = sample_rgb(s_uv);
      if (ch == 0) { col.r = s.r; }
      if (ch == 1) { col.g = s.g; }
      if (ch == 2) { col.b = s.b; }
      if (chromatic <= 0.001) { col = s; break; }
    }
    let r_fade = length(uv - center);
    col = col * smoothstep(0.0, 0.7, r_fade);
    return vec4<f32>(col, src.a);
  }
  if (code == 123u) {
    // volumetric-fog-overlay: animated noise fog with height falloff + fake depth
    let time = u.resolution_time.z;
    let f_scale = max(0.5, u.params0.x);
    let speed = u.params0.y;
    let height_falloff = u.params0.z;
    let depth_sim = u.params0.w;
    let fog_color = vec3<f32>(u.params1.x, u.params1.y, u.params1.z);
    let turbulence = u.params1.w;
    let f_mode = u32(round(u.params2.x));
    let p = uv * f_scale + vec2<f32>(time * speed * 0.1, -time * speed * 0.05);
    var fog = value_noise2d(p);
    if (turbulence > 0.5) { fog = fbm2d(p); }
    fog = fog * amount;
    let height_w = mix(1.0 - uv.y, uv.y, (height_falloff + 1.0) * 0.5);
    fog = fog * height_w;
    if (depth_sim > 0.001) {
      let fake_depth = 1.0 - luma(src.rgb);
      fog = fog * mix(1.0, fake_depth, depth_sim);
    }
    fog = clamp(fog, 0.0, 1.0);
    var result = src.rgb + fog_color * fog;
    if (f_mode == 1u) {
      result = mix(src.rgb, fog_color, fog);
    } else if (f_mode >= 2u) {
      result = src.rgb - fog_color * fog * 0.5;
    }
    return vec4<f32>(clamp(result, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 124u) {
    // rain-fog-snow-overlay: cell-based weather particles
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let w_type = u32(round(u.params0.x));
    let speed = u.params0.y;
    let angle_deg = u.params0.z;
    let size = u.params0.w;
    let fog_amount = u.params1.x;
    let part_color = vec3<f32>(u.params1.y, u.params1.z, u.params1.w);
    let ang = angle_deg * 0.017453292;
    var wind = vec2<f32>(sin(ang), -cos(ang));
    if (w_type == 2u) { wind = wind * 0.3; }
    if (w_type >= 3u) { wind = wind * -0.6; }
    let t = time * speed;
    var scale = 120.0;
    if (w_type == 1u) { scale = 80.0; }
    if (w_type == 2u) { scale = 30.0; }
    if (w_type >= 3u) { scale = 90.0; }
    scale = scale / max(0.5, size);
    let p = uv * vec2<f32>(res.x / max(1.0, res.y), 1.0) * scale;
    let cell_id = floor(p);
    let life_time = hash21(cell_id) * 10.0;
    let phase = fract(t * 0.5 + life_time);
    var cell_uv = fract(p) - vec2<f32>(0.5);
    cell_uv = cell_uv - wind * phase * 1.5;
    cell_uv = vec2<f32>(cell_uv.x, fract(cell_uv.y + 0.5) - 0.5);
    let d = length(cell_uv);
    var particle = smoothstep(0.05, 0.0, abs(cell_uv.x)) * smoothstep(0.5, 0.0, abs(cell_uv.y));
    if (w_type == 1u) {
      particle = smoothstep(0.15, 0.0, d);
    } else if (w_type == 2u) {
      particle = smoothstep(0.3, 0.0, d) * 0.5;
    } else if (w_type >= 3u) {
      particle = smoothstep(0.05, 0.0, d) + smoothstep(0.2, 0.05, d) * 0.3;
    }
    let spawn = step(1.0 - amount, hash21(cell_id + vec2<f32>(17.0)));
    particle = particle * spawn;
    var result = src.rgb + part_color * particle;
    if (fog_amount > 0.001) {
      result = mix(result, part_color * 0.5, fog_amount * 0.4);
    }
    return vec4<f32>(clamp(result, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 125u) {
    // particle-overlay-fx: stars/bokeh/sparkles/fireflies/dust overlay
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let p_mode = u32(round(u.params0.x));
    let size = u.params0.y;
    let speed = u.params0.z;
    let twinkle = u.params0.w;
    let part_color = vec3<f32>(u.params1.x, u.params1.y, u.params1.z);
    let blend = u32(round(u.params1.w));
    var scale = 60.0;
    if (p_mode == 1u) { scale = 25.0; }
    if (p_mode == 2u) { scale = 80.0; }
    if (p_mode == 3u) { scale = 35.0; }
    if (p_mode >= 4u) { scale = 100.0; }
    scale = scale / max(0.5, size);
    let p = uv * vec2<f32>(res.x / max(1.0, res.y), 1.0) * scale;
    let cell_id = floor(p);
    var cell_uv = fract(p) - vec2<f32>(0.5);
    let spawn = step(1.0 - amount, hash21(cell_id));
    if (spawn < 0.5) { return src; }
    let t = time * speed;
    // Each particle drifts round its own cell; it used to drift out of the
    // cell for good, so the field emptied within a minute or two.
    let travel = vec2<f32>(hash21(cell_id + vec2<f32>(7.3)) - 0.5, hash21(cell_id + vec2<f32>(13.7)) - 0.5) * t * 0.05;
    let drift = fract(travel + vec2<f32>(0.5)) - vec2<f32>(0.5);
    cell_uv = cell_uv - drift;
    let d = length(cell_uv);
    var particle = smoothstep(0.05, 0.0, d)
      + smoothstep(0.02, 0.0, abs(cell_uv.x)) * smoothstep(0.3, 0.0, abs(cell_uv.y)) * 0.5
      + smoothstep(0.02, 0.0, abs(cell_uv.y)) * smoothstep(0.3, 0.0, abs(cell_uv.x)) * 0.5;
    if (p_mode == 1u) {
      particle = smoothstep(0.4, 0.1, d) * 0.6 + smoothstep(0.45, 0.4, d) * 0.4;
    } else if (p_mode == 2u) {
      particle = smoothstep(0.04, 0.0, d) * 1.5;
    } else if (p_mode == 3u) {
      particle = smoothstep(0.15, 0.0, d) * 0.8;
    } else if (p_mode >= 4u) {
      particle = smoothstep(0.025, 0.0, d) * 0.6;
    }
    if (twinkle > 0.001) {
      let blink = sin(t * 4.0 + hash21(cell_id) * 6.28) * 0.5 + 0.5;
      particle = particle * mix(1.0, blink, twinkle);
    }
    var result = src.rgb + part_color * particle;
    if (blend >= 1u) {
      result = vec3<f32>(1.0) - (vec3<f32>(1.0) - src.rgb) * (vec3<f32>(1.0) - part_color * particle);
    }
    return vec4<f32>(clamp(result, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 126u) {
    // glint-starburst: star flares marching outward from highlights
    let threshold = u.params0.x;
    let flare_len = u.params0.y;
    let points = u32(clamp(round(u.params0.z), 2.0, 12.0)) * 2u;
    let rotation_deg = u.params0.w;
    let tint = vec3<f32>(u.params1.x, u.params1.y, u.params1.z);
    let max_len = flare_len * 0.15;
    var burst = vec3<f32>(0.0);
    for (var i = 0u; i < 24u; i = i + 1u) {
      if (i >= points) { break; }
      let ang = rotation_deg * 0.017453292 + f32(i) * 6.28318 / f32(points);
      let dir = vec2<f32>(cos(ang), sin(ang));
      for (var s = 1; s <= 12; s = s + 1) {
        let t = f32(s) / 12.0;
        let sc = sample_rgb(uv + dir * max_len * t);
        let gate = smoothstep(threshold, threshold + 0.15, luma(sc));
        burst = burst + sc * gate * (1.0 - t) * (1.0 - t);
      }
    }
    burst = burst / f32(points);
    burst = burst * amount * tint;
    let result = vec3<f32>(1.0) - (vec3<f32>(1.0) - src.rgb) * (vec3<f32>(1.0) - burst);
    return vec4<f32>(clamp(result, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 127u) {
    // emboss-relight: height-field relighting from luma gradient
    let res = u.resolution_time.xy;
    let angle_deg = u.params0.x;
    let height = u.params0.y;
    let detail = max(1.0, u.params0.z);
    let specular = u.params0.w;
    let color_preserve = u.params1.x;
    let ambient = u.params1.y;
    let texel = 1.0 / max(res, vec2<f32>(2.0));
    let c = src.rgb;
    let ll = sample_rgb(uv + texel * vec2<f32>(-detail, 0.0));
    let rr = sample_rgb(uv + texel * vec2<f32>(detail, 0.0));
    let tt = sample_rgb(uv + texel * vec2<f32>(0.0, detail));
    let bb = sample_rgb(uv + texel * vec2<f32>(0.0, -detail));
    let h0 = luma(c);
    let gx = (luma(rr) - luma(ll)) * height;
    let gy = (luma(tt) - luma(bb)) * height;
    let n = normalize(vec3<f32>(-gx, -gy, 1.0));
    let ang = angle_deg * 0.017453292;
    let l_dir = normalize(vec3<f32>(cos(ang), sin(ang), 0.7));
    let diff = max(0.0, dot(n, l_dir));
    let h_vec = normalize(l_dir + vec3<f32>(0.0, 0.0, 1.0));
    let spec = pow(max(0.0, dot(n, h_vec)), 32.0) * specular;
    let lit = ambient + diff * amount + spec;
    let surface_color = mix(vec3<f32>(h0), c, color_preserve);
    return vec4<f32>(clamp(surface_color * lit, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 128u) {
    // pixel-sort: vertical luminance-sort simulation with streaks
    let res = u.resolution_time.xy;
    let sort_dist = mix(0.0, 60.0, amount);
    let sort_thresh = clamp(u.params0.x, 0.0, 1.0);
    let chrom_sep = mix(0.0, 5.0, u.params0.y);
    let texel = 1.0 / max(res, vec2<f32>(2.0));
    let src_luma = dot(src.rgb, vec3<f32>(0.2126, 0.7152, 0.0722));
    let sort_active = step(sort_thresh, src_luma);
    var best_luma = src_luma;
    var best_color = src.rgb;
    for (var i = 1; i <= 60; i = i + 1) {
      if (f32(i) > sort_dist) { break; }
      let up_uv = uv - vec2<f32>(0.0, f32(i) * texel.y);
      if (up_uv.y < 0.0) { break; }
      let up_sample = sample_rgb(up_uv);
      let up_luma = dot(up_sample, vec3<f32>(0.2126, 0.7152, 0.0722));
      if (up_luma > sort_thresh && up_luma > best_luma) {
        best_luma = up_luma;
        best_color = up_sample;
      }
    }
    let sort_strength = sort_active * smoothstep(sort_thresh, sort_thresh + 0.1, src_luma);
    let sorted = mix(src.rgb, best_color, sort_strength * 0.6);
    let chrom_offset = chrom_sep * texel.y * sort_strength;
    let r_channel = sample_rgb(uv - vec2<f32>(0.0, chrom_offset)).r;
    let b_channel = sample_rgb(uv + vec2<f32>(0.0, chrom_offset)).b;
    var streak = 0.0;
    for (var i = 1; i <= 60; i = i + 1) {
      if (f32(i) > sort_dist * 0.5) { break; }
      let above_uv = uv - vec2<f32>(0.0, f32(i) * texel.y);
      if (above_uv.y < 0.0) { break; }
      let above_luma = dot(sample_rgb(above_uv), vec3<f32>(0.2126, 0.7152, 0.0722));
      if (above_luma > sort_thresh) {
        let falloff = 1.0 - f32(i) / max(1.0, sort_dist * 0.5);
        streak = max(streak, above_luma * falloff * 0.3);
      }
    }
    var final_color = vec3<f32>(r_channel, sorted.g, b_channel) + vec3<f32>(streak) * sort_strength;
    final_color = mix(src.rgb, final_color, sort_active * 0.8 + 0.2);
    return vec4<f32>(final_color, src.a);
  }
  if (code == 129u) {
    // neon-tube-trace: sobel edges as glowing neon tubes
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let edge_threshold = u.params0.x;
    let tube_width = u.params0.y;
    let glow_radius = u.params0.z;
    let tint = vec3<f32>(u.params0.w, u.params1.x, u.params1.y);
    let chase = u.params1.z;
    let chase_speed = u.params1.w;
    let flicker = u.params2.x;
    let bg_mode = u32(round(u.params2.y));
    let texel = 1.0 / max(res, vec2<f32>(2.0));
    let l00 = luma(sample_rgb(uv + texel * vec2<f32>(-1.0, -1.0)));
    let l10 = luma(sample_rgb(uv + texel * vec2<f32>(0.0, -1.0)));
    let l20 = luma(sample_rgb(uv + texel * vec2<f32>(1.0, -1.0)));
    let l01 = luma(sample_rgb(uv + texel * vec2<f32>(-1.0, 0.0)));
    let l21 = luma(sample_rgb(uv + texel * vec2<f32>(1.0, 0.0)));
    let l02 = luma(sample_rgb(uv + texel * vec2<f32>(-1.0, 1.0)));
    let l12 = luma(sample_rgb(uv + texel * vec2<f32>(0.0, 1.0)));
    let l22 = luma(sample_rgb(uv + texel * vec2<f32>(1.0, 1.0)));
    let gx = (l20 + 2.0 * l21 + l22) - (l00 + 2.0 * l01 + l02);
    let gy = (l02 + 2.0 * l12 + l22) - (l00 + 2.0 * l10 + l20);
    let e = length(vec2<f32>(gx, gy));
    var tube = smoothstep(edge_threshold, edge_threshold + 0.05 * tube_width, e);
    var halo = 0.0;
    if (amount > 0.001) {
      for (var y = -3; y <= 3; y = y + 1) {
        for (var x = -3; x <= 3; x = x + 1) {
          let off = vec2<f32>(f32(x), f32(y)) * texel * glow_radius * 0.4;
          let suv = uv + off;
          let e00 = luma(sample_rgb(suv + texel * vec2<f32>(-1.0, 0.0)));
          let e01 = luma(sample_rgb(suv + texel * vec2<f32>(1.0, 0.0)));
          let e10 = luma(sample_rgb(suv + texel * vec2<f32>(0.0, -1.0)));
          let e11 = luma(sample_rgb(suv + texel * vec2<f32>(0.0, 1.0)));
          let ee = length(vec2<f32>(e01 - e00, e11 - e10)) * 2.0;
          let w = exp(-f32(x * x + y * y) / 8.0);
          halo = halo + smoothstep(edge_threshold, edge_threshold + 0.1, ee) * w;
        }
      }
      halo = halo * amount / 16.0;
    }
    if (chase > 0.001 && tube > 0.5) {
      let chase_v = sin(uv.x * 60.0 + time * chase_speed * 4.0) * 0.5 + 0.5;
      tube = tube * mix(0.5, 1.0 + chase_v * 0.6, chase);
    }
    if (flicker > 0.001) {
      let f = step(0.92, fx_hash_key(vec2<f32>(0.0), floor(time * 12.0), 0x26u));
      tube = tube * (1.0 - f * flicker * 0.4);
    }
    let neon = tint * (tube * 1.8 + halo);
    var base_color = vec3<f32>(0.0);
    if (bg_mode == 1u) { base_color = src.rgb; }
    if (bg_mode >= 2u) { base_color = src.rgb * 0.25; }
    let result = vec3<f32>(1.0) - (vec3<f32>(1.0) - base_color) * (vec3<f32>(1.0) - neon);
    return vec4<f32>(clamp(result, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 130u) {
    // hologram-scan: scanlines + scan beam + grid + tint + flicker
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let scan_freq = max(1.0, u.params0.x);
    let scan_speed = u.params0.y;
    let grid_spacing = u.params0.z;
    let rgb_flicker = u.params0.w;
    let broken_bands = u.params1.x;
    let tint = vec3<f32>(u.params1.y, u.params1.z, u.params1.w);
    let opacity_flicker = u.params2.x;
    let edge_glow = u.params2.y;
    var col = src.rgb;
    if (rgb_flicker > 0.001) {
      let t = floor(time * 30.0);
      let r = (fx_hash_key(vec2<f32>(0.0), t, 0x27u) - 0.5) * rgb_flicker * 0.04;
      let g = (fx_hash_key(vec2<f32>(0.0), t, 0x28u) - 0.5) * rgb_flicker * 0.04;
      let b = (fx_hash_key(vec2<f32>(0.0), t, 0x29u) - 0.5) * rgb_flicker * 0.04;
      col = vec3<f32>(
        sample_rgb(uv + vec2<f32>(r, 0.0)).r,
        sample_rgb(uv + vec2<f32>(g, 0.0)).g,
        sample_rgb(uv + vec2<f32>(b, 0.0)).b
      );
    }
    var scan = sin(uv.y * scan_freq * 3.14159 - time * scan_speed * 4.0);
    scan = mix(1.0, scan * 0.4 + 0.6, amount);
    col = col * scan;
    let beam = smoothstep(0.04, 0.0, abs(uv.y - fract(time * scan_speed * 0.3)));
    col = col + beam * tint * amount * 1.5;
    if (grid_spacing > 0.5) {
      let g = (uv * res) - floor(uv * res / grid_spacing) * grid_spacing;
      let grid_line = step(grid_spacing - 1.0, max(g.x, g.y));
      col = col + grid_line * tint * 0.2 * amount;
    }
    if (broken_bands > 0.001) {
      let band_y = floor(uv.y * 60.0 + time * 2.0);
      let dropout = step(0.94, fx_hash_key(vec2<f32>(band_y, 0.0), floor(time * 4.0), 0x2au));
      col = col * (1.0 - dropout * broken_bands * 0.6);
    }
    col = mix(col, col * tint + tint * 0.15, amount * 0.5);
    if (edge_glow > 0.001) {
      let texel = 1.0 / max(res, vec2<f32>(2.0));
      let l = luma(src.rgb);
      let l_n = luma(sample_rgb(uv + texel * vec2<f32>(0.0, 1.0)));
      let l_e = luma(sample_rgb(uv + texel * vec2<f32>(1.0, 0.0)));
      let edge = abs(l - l_n) + abs(l - l_e);
      col = col + tint * edge * edge_glow * 2.0;
    }
    if (opacity_flicker > 0.001) {
      col = col * (1.0 - (sin(time * 8.0) * 0.5 + 0.5) * opacity_flicker * 0.3);
    }
    return vec4<f32>(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 131u) {
    // laser-slice: sweeping laser beam with glow + sparks + erase side
    let time = u.resolution_time.z;
    let l_mode = u32(round(u.params0.x));
    let speed = u.params0.y;
    let beam_width = max(0.003, u.params0.z);
    let sparks = u.params0.w;
    let erase_amount = u.params1.x;
    let tint = vec3<f32>(u.params1.y, u.params1.z, u.params1.w);
    let reveal = u.params2.x;
    let persistence = clamp(u.params2.y, 0.0, 1.0);
    let pos = (time * speed * 0.3) - floor(time * speed * 0.3 / 1.4) * 1.4 - 0.2;
    var coord = uv.y;
    var sweep_at = pos;
    if (l_mode == 1u) {
      coord = uv.x;
    } else if (l_mode == 2u) {
      coord = (uv.x + uv.y) * 0.5;
    } else if (l_mode >= 3u) {
      coord = length(uv - vec2<f32>(0.5));
      sweep_at = pos * 0.7;
    }
    let d_signed = sweep_at - coord;
    let d = abs(d_signed);
    let side = step(coord, sweep_at);
    let beam = smoothstep(beam_width * 1.5, 0.0, d);
    let halo = exp(-d * d / (beam_width * beam_width * 8.0)) * amount;
    var mask = 1.0 - side;
    if (reveal > 0.5) { mask = side; }
    var base = mix(vec3<f32>(0.0), src.rgb, mask);
    base = mix(src.rgb, base, erase_amount);
    var result = base + tint * (beam + halo);
    if (persistence > 0.001) {
      // trailing afterglow behind the sweep; higher persistence = longer tail
      let trail = exp(-max(d_signed, 0.0) * mix(80.0, 5.0, persistence)) * side;
      result = result + tint * trail * amount * 0.35;
    }
    if (sparks > 0.001 && beam > 0.001) {
      let sp = step(0.97, fx_hash_key(floor(uv * 300.0), floor(time * 30.0), 0x2bu));
      result = result + sp * tint * 2.0 * sparks;
    }
    return vec4<f32>(clamp(result, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 132u) {
    // aura-field: edge/brightness-weighted glow field (time-pulsed stand-in for audio)
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let radius = u.params0.x;
    let edge_amount = u.params0.y;
    let luma_amount = u.params0.z;
    let audio_react = u.params0.w;
    let hue_shift = u.params1.x;
    let tint = vec3<f32>(u.params1.y, u.params1.z, u.params1.w);
    let a_mode = u32(round(u.params2.x));
    let audio = (0.5 + 0.5 * sin(time * 2.6)) * 0.5;
    let texel = 1.0 / max(res, vec2<f32>(2.0));
    var aura = vec3<f32>(0.0);
    var wsum = 0.0;
    let r = radius * (1.0 + audio * audio_react * 0.6);
    for (var y = -4; y <= 4; y = y + 1) {
      for (var x = -4; x <= 4; x = x + 1) {
        if (abs(x) + abs(y) > 6) { continue; }
        let off = vec2<f32>(f32(x), f32(y)) * texel * r * 0.4;
        let s = sample_rgb(uv + off);
        let dd = abs(s - src.rgb);
        let edge_w = (dd.r + dd.g + dd.b) * edge_amount;
        let luma_w = luma(s) * luma_amount;
        let w = exp(-f32(x * x + y * y) / 8.0) * (edge_w + luma_w);
        aura = aura + s * w;
        wsum = wsum + w;
      }
    }
    if (wsum > 0.0001) { aura = aura / wsum; }
    aura = aura * amount * (1.0 + audio * audio_react);
    if (hue_shift > 0.001) {
      aura = mix(aura, hue_rotate(aura, fract(time * 0.1 + hue_shift)), hue_shift);
    }
    aura = aura * tint;
    var result = src.rgb + aura;
    if (a_mode == 1u) {
      result = vec3<f32>(1.0) - (vec3<f32>(1.0) - src.rgb) * (vec3<f32>(1.0) - aura);
    } else if (a_mode >= 2u) {
      result = mix(src.rgb, aura, clamp(amount * 0.5, 0.0, 1.0));
    }
    return vec4<f32>(clamp(result, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 133u) {
    // smoke-disintegrate: noise-driven dissolve into drifting smoke
    let time = u.resolution_time.z;
    let s_scale = max(0.5, u.params0.x);
    let speed = u.params0.y;
    let direction_deg = u.params0.z;
    let edge_fade = u.params0.w;
    let smoke_color_base = vec3<f32>(u.params1.x, u.params1.y, u.params1.z);
    let s_mode = u32(round(u.params1.w));
    let ang = direction_deg * 0.017453292;
    let wind_dir = vec2<f32>(cos(ang), sin(ang));
    var threshold = uv.y;
    if (s_mode == 1u) {
      threshold = 1.0 - length(uv - vec2<f32>(0.5)) * 1.4;
    } else if (s_mode >= 2u) {
      threshold = fbm2d(uv * 2.0);
    }
    let p = uv * s_scale + wind_dir * time * speed * 0.2;
    var smoke = fbm2d(p);
    smoke = smoke * 0.6 + fbm2d(p * 2.5 + vec2<f32>(time * speed * 0.15)) * 0.4;
    let dissolve_edge = amount + smoke * 0.5 - 0.5;
    let dissolve_mask = smoothstep(threshold - edge_fade * 0.2, threshold + edge_fade * 0.2, dissolve_edge);
    let smoke_color = smoke_color_base * (0.6 + smoke * 0.4);
    let result = mix(src.rgb, smoke_color, dissolve_mask);
    let alpha = 1.0 - dissolve_mask * 0.6;
    return vec4<f32>(result, src.a * alpha);
  }
  if (code == 134u) {
    // shimmer-cloth: waving fabric with thread weave + silk shimmer
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let frequency = u.params0.x;
    let speed = u.params0.y;
    let thread_density = u.params0.z;
    let thread_depth = u.params0.w;
    let shimmer = u.params1.x;
    let c_mode = u32(round(u.params1.y));
    let t = time * speed;
    let wave = vec2<f32>(
      sin(uv.y * frequency + t) * amount * 0.04,
      cos(uv.x * frequency * 0.8 + t * 0.7) * amount * 0.03
    );
    let s_uv = clamp(uv + wave, vec2<f32>(0.0), vec2<f32>(1.0));
    var col = sample_rgb(s_uv);
    let px = s_uv * res;
    var thread = sin(px.y * thread_density * 0.1) * 0.5 + 0.5;
    if (c_mode == 1u) {
      thread = (sin(px.x * thread_density * 0.07) + sin(px.y * thread_density * 0.07)) * 0.25 + 0.5;
    } else if (c_mode >= 2u) {
      thread = sin((px.x + px.y) * thread_density * 0.06) * 0.5 + 0.5;
    }
    col = col * mix(1.0, thread, thread_depth * 0.4);
    if (shimmer > 0.001) {
      let specular = pow(max(0.0, sin(px.x * 0.1 + px.y * 0.05 + t * 1.5)), 8.0);
      col = col + vec3<f32>(specular) * shimmer * 0.3;
    }
    return vec4<f32>(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 135u) {
    // cellular-automata-burn: stateless burn frontier from luma seed
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let cell_size = max(1.0, u.params0.x);
    let birth_threshold = u.params0.y;
    let cell_color = vec3<f32>(u.params0.z, u.params0.w, u.params1.x);
    let survival_low = clamp(p_or(u.params1.z, 1.5), 0.0, 8.0);
    let survival_high = clamp(max(p_or(u.params1.w, 3.5), survival_low), 0.0, 8.0);
    let texel = vec2<f32>(cell_size) / max(res, vec2<f32>(2.0));
    let alive = step(birth_threshold, luma(src.rgb));
    var n = 0.0;
    for (var y = -1; y <= 1; y = y + 1) {
      for (var x = -1; x <= 1; x = x + 1) {
        if (x == 0 && y == 0) { continue; }
        n = n + step(birth_threshold, luma(sample_rgb(uv + texel * vec2<f32>(f32(x), f32(y)))));
      }
    }
    // burn frontier: cells at the alive/dead boundary, flickered by noise
    let survives = step(survival_low, n) * (1.0 - step(survival_high + 0.001, n));
    let frontier = alive * (1.0 - survives) + (1.0 - alive) * step(survival_low + 1.0, n);
    let flicker = 0.7 + 0.3 * value_noise2d(uv * res / cell_size * 0.5 + vec2<f32>(time * 3.0));
    let burn = cell_color * frontier * flicker + cell_color * alive * 0.25;
    let result = mix(src.rgb, src.rgb + burn, clamp(amount, 0.0, 1.0));
    return vec4<f32>(clamp(result, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 136u) {
    // spectral-prism-tunnel: recursive rotated slices with prism tint
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let tunnel_depth = u.params0.x;
    let rotation = u.params0.y;
    let speed = u.params0.z;
    let slices = u32(clamp(round(u.params0.w), 4.0, 32.0));
    let fade = u.params1.x;
    var d = uv - vec2<f32>(0.5);
    d.x = d.x * (res.x / max(1.0, res.y));
    let a = atan2(d.y, d.x);
    let t = time * speed;
    var acc = vec3<f32>(0.0);
    var wsum = 0.0;
    for (var i = 0u; i < 32u; i = i + 1u) {
      if (i >= slices) { break; }
      let fi = f32(i) / f32(slices);
      let depth = exp(-fi * tunnel_depth);
      var td = d / depth;
      td.x = td.x * (res.y / max(1.0, res.x));
      let ang = a + rotation * fi + t * 0.3;
      var rot_d = vec2<f32>(cos(ang), sin(ang)) * length(td);
      rot_d.x = rot_d.x * (res.y / max(1.0, res.x));
      let s_uv = clamp(vec2<f32>(0.5) + rot_d, vec2<f32>(0.0), vec2<f32>(1.0));
      let s_col = sample_rgb(s_uv);
      let hh = fract(fi * amount + t * 0.1);
      let hp = abs(fract(vec3<f32>(hh) + vec3<f32>(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - vec3<f32>(3.0));
      let prism_tint = mix(vec3<f32>(1.0), clamp(hp - vec3<f32>(1.0), vec3<f32>(0.0), vec3<f32>(1.0)), 1.0);
      let c = mix(s_col, s_col * prism_tint, amount * 0.5);
      let w = 1.0 - fi * fade;
      acc = acc + c * w;
      wsum = wsum + w;
    }
    return vec4<f32>(clamp(acc / max(wsum, 0.0001), vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 137u) {
    // led-volume: voxel LED wall with depth pulse + posterize + glow
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let voxel_size = max(2.0, u.params0.x);
    let depth_pulse = u.params0.y;
    let depth_speed = u.params0.z;
    let posterize = max(1.0, u.params0.w);
    let perspective = u.params1.x;
    let v_mode = u32(round(u.params1.y));
    let bg = vec3<f32>(u.params1.z, u.params1.w, u.params2.x);
    let cell = floor(uv * res / voxel_size);
    let cell_origin = cell * voxel_size / res;
    let cell_size = vec2<f32>(voxel_size) / res;
    let cell_uv = (uv - cell_origin) / cell_size - vec2<f32>(0.5);
    var sample_col = sample_rgb(cell_origin + cell_size * 0.5);
    sample_col = floor(sample_col * posterize + vec3<f32>(0.5)) / posterize;
    var depth = luma(sample_col);
    if (depth_pulse > 0.001) {
      depth = depth + sin(time * depth_speed * 2.0 + depth * 8.0) * depth_pulse * 0.2;
    }
    let scale = 0.45 - perspective * 0.3 * (1.0 - depth);
    let r = length(cell_uv);
    let ad = abs(cell_uv);
    var voxel = step(max(ad.x, ad.y), scale);
    if (v_mode == 1u) {
      voxel = smoothstep(scale + 0.05, scale - 0.05, r);
    } else if (v_mode >= 2u) {
      voxel = step(max(ad.x * 0.866 + ad.y * 0.5, ad.y), scale);
    }
    var result = mix(bg, sample_col, voxel);
    if (amount > 0.001) {
      let halo = smoothstep(scale * 1.6, scale, r);
      result = result + sample_col * halo * amount * 0.4;
    }
    return vec4<f32>(clamp(result, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 138u) {
    // audio-shock-bloom: beat-pulsed shockwave + bloom (time-pulsed audio stand-in)
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let bloom_threshold = u.params0.x;
    let bloom_radius = u.params0.y;
    let shock_speed = max(0.1, u.params0.z);
    let shock_amplitude = u.params0.w;
    let chroma_split = u.params1.x;
    let strobe_amount = u.params1.y;
    let tint = vec3<f32>(u.params1.z, u.params1.w, u.params2.x);
    let audio_gate = u.params2.y;
    let audio_raw = 0.5 + 0.5 * sin(time * 3.2);
    let audio = max(0.0, audio_raw - audio_gate) * (1.0 / max(0.01, 1.0 - audio_gate));
    let kick = audio * amount;
    let d = uv - vec2<f32>(0.5);
    let dist = length(d);
    let ring_r = (time * shock_speed * 0.5) - floor(time * shock_speed * 0.5 / 1.4) * 1.4 - 0.2;
    let band = smoothstep(0.06, 0.0, abs(dist - ring_r));
    let dir = normalize(d + vec2<f32>(1e-6));
    let shock_off = dir * band * shock_amplitude * (0.4 + kick);
    var col = vec3<f32>(0.0);
    let cs = chroma_split * (0.4 + kick * 0.8);
    if (cs > 0.001) {
      col.r = sample_rgb(uv + dir * cs * 0.025 + shock_off).r;
      col.g = sample_rgb(uv + shock_off).g;
      col.b = sample_rgb(uv - dir * cs * 0.025 + shock_off).b;
    } else {
      col = sample_rgb(uv + shock_off);
    }
    let texel = 1.0 / max(res, vec2<f32>(2.0));
    var bloom = vec3<f32>(0.0);
    var wsum = 0.0;
    let br = bloom_radius * (0.5 + kick * 1.5);
    for (var y = -3; y <= 3; y = y + 1) {
      for (var x = -3; x <= 3; x = x + 1) {
        if (abs(x) + abs(y) > 4) { continue; }
        let off = vec2<f32>(f32(x), f32(y)) * texel * br * 0.4;
        let s = sample_rgb(uv + off);
        let gate = smoothstep(bloom_threshold, bloom_threshold + 0.15, luma(s));
        let w = exp(-f32(x * x + y * y) / 8.0);
        bloom = bloom + s * gate * w;
        wsum = wsum + w;
      }
    }
    if (wsum > 0.001) { bloom = bloom / wsum; }
    bloom = bloom * tint * (1.0 + kick * 2.0);
    col = col * (1.0 + strobe_amount * kick * 1.2);
    let result = vec3<f32>(1.0) - (vec3<f32>(1.0) - col) * (vec3<f32>(1.0) - bloom);
    return vec4<f32>(clamp(result, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
