  if (code == 16u) {
    // glitch: bands of the picture jump sideways, tear, split into RGB and
    // break into wrong-coloured blocks. Every random choice is an integer
    // hash of a band and a clock tick (see fx_pcg), so it keeps moving however
    // long the live clock has been running.
    let speed = clamp(u.params0.x, 0.0, 4.0);
    let block_size = clamp(u.params0.y, 0.0, 1.0);
    let rgb_split = clamp(u.params0.z, 0.0, 1.0);
    let jitter = clamp(u.params0.w, 0.0, 1.0);
    let vertical_slice = clamp(u.params1.x, 0.0, 1.0);
    let block_hold = clamp(u.params1.y, 0.0, 1.0);
    let tear_chance = clamp(u.params1.z, 0.0, 1.0);
    let trigger = u32(round(clamp(u.params1.w, 0.0, 3.0)));
    let freeze_burst = clamp(u.params2.x, 0.0, 1.0);
    let audio = clamp(u.params2.y, 0.0, 1.5);
    let beat = clamp(u.params2.z, 0.0, 1.0);
    let salt = fx_seed_salt(u.params2.w);
    // Trigger: 0 always on, 1 follows the music's level, 2 fires on beats.
    var drive = 1.0;
    if (trigger == 1u) {
      drive = 0.06 + 0.94 * smoothstep(0.03, 0.5, audio);
    } else if (trigger == 2u) {
      drive = 0.06 + 0.94 * beat;
    }
    let intensity = clamp(amount, 0.0, 1.0) * drive;
    if (intensity <= 0.0001) {
      return src;
    }
    let time = max(0.0, u.resolution_time.z);
    // Speed 1 changes the pattern about 12 times a second; Block hold keeps
    // each band in place up to six times longer; Speed 0 holds it still.
    let rate = speed * 12.0 * mix(1.0, 0.16, block_hold);
    var tick_time = time * rate;
    // Speed 0 already holds one pattern; the burst gate would swap it
    // every half second.
    if (freeze_burst > 0.001 && rate > 0.0) {
      // Burst gate: some half-second windows hold one pattern, then release.
      let window = fx_tick(time, 2.0);
      if (fx_hash2u(window ^ salt, 0x5bd1e995u) < freeze_burst * 0.7) {
        tick_time = f32(window % 4096u) * 5.0;
      }
    }
    let row_count = mix(72.0, 9.0, block_size);
    let y = clamp(uv.y, 0.0, 0.99999);
    let row = u32(floor(y * row_count));
    // Bands step at their own moments, so the frame never flips all at once.
    let tick = u32(floor(tick_time + fx_hash2u(row ^ salt, 0x68e31da4u) * 3.0)) ^ salt;
    let row_hit = step(1.0 - intensity * 0.5, fx_hash2u(row, tick));
    let col = u32(floor(clamp(uv.x, 0.0, 0.99999) * 12.0));
    let slice_gate = mix(1.0, step(0.5, fx_hash3u(col, row, tick ^ 0x2545f491u)), vertical_slice);
    let shift = (fx_hash2u(row ^ 0x27d4eb2du, tick) - 0.5) * 0.24 * intensity * row_hit * slice_gate;
    // Tear bands: three bands at a time leap much further and split harder.
    let band = row / 3u;
    let tear_tick = ((tick ^ salt) / 2u) ^ salt;
    let tear_hit = step(1.0 - tear_chance * intensity * 0.6, fx_hash2u(band ^ 0x9e3779b9u, tear_tick));
    let tear_dir = select(-1.0, 1.0, fx_hash2u(band ^ 0x85ebca6bu, tear_tick) > 0.5);
    let tear = tear_hit * tear_dir * (0.05 + 0.12 * fx_hash2u(band ^ 0xc2b2ae35u, tear_tick));
    // Jitter: a fine horizontal shake that rolls down the picture.
    let line_pos = y * 160.0;
    let line = u32(floor(line_pos));
    let shake_tick = fx_tick(time, speed * 16.0) ^ salt;
    let a = fx_hash2u(line, shake_tick);
    let b = fx_hash2u(line + 1u, shake_tick);
    let lf = fract(line_pos);
    let fine = (mix(a, b, lf * lf * (3.0 - 2.0 * lf)) - 0.5) * 0.02 * jitter * intensity;
    let moved = row_hit * slice_gate + tear_hit;
    var warped_uv = vec2<f32>(uv.x + shift + fine + tear, uv.y);
    // Displaced bands wrap round like a broken line buffer.
    warped_uv.x = select(warped_uv.x, fract(warped_uv.x), moved > 0.0);
    let split = rgb_split * intensity * (0.003 + row_hit * 0.02 + tear_hit * 0.035);
    // Alpha moves with the picture: a moved band over a transparent area
    // takes its own coverage along, and split fringes stay visible.
    let tap_r = sample_clamped(warped_uv + vec2<f32>(split, 0.0));
    let tap_g = sample_clamped(warped_uv);
    let tap_b = sample_clamped(warped_uv - vec2<f32>(split, 0.0));
    let moved_alpha = max(tap_g.a, max(tap_r.a, tap_b.a));
    var rgb = vec3<f32>(tap_r.r, tap_g.g, tap_b.b);
    // Broken blocks on the moved bands: crushed, channel-swapped colour.
    let block_x = u32(floor(fract(warped_uv.x) * mix(32.0, 8.0, block_size)));
    let fault = fx_hash3u(block_x, row, tick ^ 0x1b873593u);
    if (moved > 0.0 && fault < intensity * 0.3) {
      let levels = 3.0 + floor(fault * 10.0);
      let crushed = floor(rgb * levels + vec3<f32>(0.5)) / levels;
      let swapped = select(crushed.brg, crushed.gbr, fault < intensity * 0.15);
      rgb = mix(rgb, swapped, 0.85);
    }
    return vec4<f32>(rgb, moved_alpha);
  }
  if (code == 17u) {
    let rolloff = clamp(u.params0.x, 0.0, 1.0);
    let protect = clamp(u.params0.y, 0.0, 1.0);
    let gain = pow(2.0, amount);
    let exposed = color * gain;
    let compressed = exposed / (vec3<f32>(1.0) + exposed * rolloff);
    let highlight = smoothstep(0.55, 1.05, luma(color));
    let protected_color = mix(exposed, compressed, rolloff);
    return vec4<f32>(mix(protected_color, color, protect * highlight), src.a);
  }
  if (code == 18u) {
    let skin_protect = clamp(u.params0.x, 0.0, 1.0);
    let highlight_protect = clamp(u.params0.y, 0.0, 1.0);
    let ceiling = max(0.05, u.params0.z);
    let gray = vec3<f32>(luma(color));
    let maxc = max(color.r, max(color.g, color.b));
    let minc = min(color.r, min(color.g, color.b));
    let sat = clamp((maxc - minc) / max(0.001, maxc), 0.0, 1.0);
    let warm_skin = smoothstep(0.25, 0.75, color.r - color.b) * smoothstep(0.08, 0.45, color.g);
    let high = smoothstep(0.62, 1.05, luma(color));
    let protect = (1.0 - skin_protect * warm_skin) * (1.0 - highlight_protect * high);
    let boost = amount * (1.0 - sat) * protect;
    let vibrant = gray + (color - gray) * (1.0 + boost);
    return vec4<f32>(min(max(vibrant, vec3<f32>(0.0)), vec3<f32>(ceiling)), src.a);
  }
  if (code == 19u) {
    let tint = clamp(u.params0.x, -1.0, 1.0);
    let shadow_temp = clamp(u.params0.y, -1.0, 1.0);
    let highlight_temp = clamp(u.params0.z, -1.0, 1.0);
    let split_tone = clamp(u.params0.w, 0.0, 1.0);
    let auto_cycle = clamp(u.params1.x, 0.0, 1.0);
    let cycle = sin(u.resolution_time.z * 0.18 * 6.28318) * auto_cycle;
    let temp = clamp(amount + cycle, -1.0, 1.0);
    let warmth = vec3<f32>(0.16, 0.055, -0.14);
    let magenta_green = vec3<f32>(0.08, -0.12, 0.08);
    let lum = luma(color);
    let shadow_mask = 1.0 - smoothstep(0.18, 0.58, lum);
    let high_mask = smoothstep(0.45, 0.92, lum);
    let split = warmth * (shadow_temp * shadow_mask + highlight_temp * high_mask) * split_tone;
    let corrected = color + warmth * temp + magenta_green * tint + split;
    return vec4<f32>(max(corrected, vec3<f32>(0.0)), src.a);
  }
  if (code == 20u) {
    let mode = u32(round(clamp(u.params0.x, 0.0, 1.0)));
    let radius = max(1.0, u.params0.y);
    let edge_protect = clamp(u.params0.z, 0.0, 1.0);
    let clarity = clamp(u.params0.w, 0.0, 1.0);
    let tx = effect_texel() * radius;
    let north = sample_rgb(uv + vec2<f32>(0.0, tx.y));
    let south = sample_rgb(uv - vec2<f32>(0.0, tx.y));
    let east = sample_rgb(uv + vec2<f32>(tx.x, 0.0));
    let west = sample_rgb(uv - vec2<f32>(tx.x, 0.0));
    let avg = (north + south + east + west) * 0.25;
    let detail = color - avg;
    let edge_weight = mix(1.0, smoothstep(0.015, 0.22, length(detail)), edge_protect);
    var mode_gain = 1.0;
    if (mode == 1u) {
      mode_gain = 0.68;
    }
    let sharpened = color + detail * amount * 2.4 * mode_gain * edge_weight;
    let clarity_rgb = (sharpened - vec3<f32>(0.5)) * (1.0 + clarity * 0.55) + vec3<f32>(0.5);
    return vec4<f32>(clarity_rgb, src.a);
  }
  if (code == 21u) {
    let angle = u.params0.x * 0.01745329252;
    let samples = clamp(u.params0.y, 4.0, 32.0);
    let falloff = clamp(u.params0.z, 0.0, 1.0);
    let center_bias = clamp(u.params0.w, 0.0, 1.0);
    let wet = clamp(u.params1.x, 0.0, 1.0);
    let dir = vec2<f32>(cos(angle), sin(angle));
    let reach = amount * 72.0 / max(u.resolution_time.xy, vec2<f32>(1.0));
    var acc = color * (1.0 + center_bias * 2.0);
    var wsum = 1.0 + center_bias * 2.0;
    for (var i = 0u; i < 12u; i = i + 1u) {
      let fi = f32(i) - 5.5;
      let norm = abs(fi) / 6.0;
      let sample_enabled = step(norm * 12.0, samples);
      let weight = sample_enabled * mix(1.0, 1.0 - norm, falloff);
      let sample_uv = uv + dir * reach * fi / 6.0;
      acc += sample_rgb(sample_uv) * weight;
      wsum += weight;
    }
    let blurred = acc / max(0.0001, wsum);
    return vec4<f32>(mix(color, blurred, wet), src.a);
  }
  if (code == 22u) {
    let center = clamp(u.params0.xy, vec2<f32>(0.0), vec2<f32>(1.0));
    let samples = clamp(u.params0.z, 4.0, 32.0);
    let falloff = clamp(u.params0.w, 0.0, 1.0);
    let chromatic = clamp(u.params1.x, 0.0, 1.0);
    let wet = clamp(u.params1.y, 0.0, 1.0);
    let dir = uv - center;
    var acc = color;
    var wsum = 1.0;
    for (var i = 1u; i <= 12u; i = i + 1u) {
      let fi = f32(i);
      let norm = fi / 12.0;
      let sample_enabled = step(norm * 24.0, samples);
      let weight = sample_enabled * mix(1.0, 1.0 - norm, falloff);
      let offset = dir * amount * norm * 0.62;
      let sample_uv = uv - offset;
      var sample_col = sample_rgb(sample_uv);
      if (chromatic > 0.001) {
        let c_off = offset * chromatic * 0.18;
        sample_col = vec3<f32>(
          sample_rgb(sample_uv + c_off).r,
          sample_col.g,
          sample_rgb(sample_uv - c_off).b,
        );
      }
      acc += sample_col * weight;
      wsum += weight;
    }
    let blurred = acc / max(0.0001, wsum);
    return vec4<f32>(mix(color, blurred, wet), src.a);
  }
  if (code == 23u) {
    let center = clamp(u.params0.xy, vec2<f32>(0.0), vec2<f32>(1.0));
    let samples = clamp(u.params0.z, 4.0, 32.0);
    let falloff = clamp(u.params0.w, 0.0, 1.0);
    let radius_inner = clamp(u.params1.x, 0.0, 1.0);
    let radius_outer = max(radius_inner + 0.001, clamp(u.params1.y, 0.001, 1.5));
    let wet = clamp(u.params1.z, 0.0, 1.0);
    let radial = uv - center;
    let dist = length(radial) * 1.4142;
    let mask = smoothstep(radius_inner, radius_outer, dist);
    var acc = color;
    var wsum = 1.0;
    for (var i = 0u; i < 12u; i = i + 1u) {
      let fi = f32(i) - 5.5;
      let norm = abs(fi) / 6.0;
      let sample_enabled = step(norm * 12.0, samples);
      let weight = sample_enabled * mix(1.0, 1.0 - norm, falloff);
      let angle = amount * mask * fi * 0.14;
      acc += sample_rgb(center + rotate2d(radial, angle)) * weight;
      wsum += weight;
    }
    let blurred = acc / max(0.0001, wsum);
    return vec4<f32>(mix(color, blurred, wet * mask), src.a);
  }
  if (code == 24u) {
    let segments = max(2.0, floor(u.params0.x + 0.5));
    let base_angle = (u.params0.y + u.resolution_time.z * u.params1.w * 45.0) * 0.01745329252;
    let center = clamp(u.params0.zw, vec2<f32>(0.0), vec2<f32>(1.0));
    let zoom = max(0.01, u.params1.x);
    let mode = u32(round(clamp(u.params1.y, 0.0, 2.0)));
    let spiral = clamp(u.params1.z, 0.0, 2.0);
    let p = (uv - center) / zoom;
    let r = length(p);
    var a = atan2(p.y, p.x) + base_angle + r * spiral;
    let seg_angle = 6.28318530718 / segments;
    a = abs((a - floor(a / seg_angle) * seg_angle) - seg_angle * 0.5);
    var sample_uv = center + vec2<f32>(cos(a), sin(a)) * r * zoom;
    if (mode == 1u) {
      sample_uv = fract(sample_uv);
    } else if (mode == 2u) {
      sample_uv = center + rotate2d(sample_uv - center, r * spiral * 2.4);
    }
    let kaleido = sample_rgb(sample_uv);
    return vec4<f32>(mix(color, kaleido, clamp(amount, 0.0, 1.0)), src.a);
  }
  if (code == 25u) {
    let mode = u32(round(clamp(u.params0.x, 0.0, 3.0)));
    let position = clamp(u.params0.y, 0.0, 1.0);
    let offset = (clamp(u.params0.z, 0.0, 1.0) - 0.5) * 0.5;
    let flip_side = u.params0.w > 0.5;
    var sample_uv = uv;
    if (mode == 0u) {
      let on_side = uv.x > position;
      if (on_side != flip_side) {
        sample_uv.x = position - (uv.x - position);
      }
      sample_uv.x += offset;
    } else if (mode == 1u) {
      let on_side = uv.y > position;
      if (on_side != flip_side) {
        sample_uv.y = position - (uv.y - position);
      }
      sample_uv.y += offset;
    } else if (mode == 2u) {
      sample_uv = vec2<f32>(
        position - abs(uv.x - position),
        position - abs(uv.y - position),
      ) + vec2<f32>(offset);
    } else {
      if (uv.x + uv.y > 1.0) {
        sample_uv = vec2<f32>(1.0 - uv.y, 1.0 - uv.x);
      }
      sample_uv += vec2<f32>(offset, -offset);
    }
    let mirrored = sample_rgb(sample_uv);
    return vec4<f32>(mix(color, mirrored, clamp(amount, 0.0, 1.0)), src.a);
  }
  if (code == 26u) {
    let key = clamp(u.params0.xyz, vec3<f32>(0.0), vec3<f32>(1.0));
    let softness = clamp(u.params0.w, 0.0, 1.0);
    let spill = clamp(u.params1.x, 0.0, 1.0);
    let show_matte = u.params1.y > 0.5;
    let mode = u32(round(clamp(u.params1.z, 0.0, 2.0)));
    var dist = 0.0;
    if (mode == 0u) {
      let src_hue = hue_value(color);
      let key_hue = hue_value(key);
      var hue_dist = abs(src_hue - key_hue);
      hue_dist = min(hue_dist, 1.0 - hue_dist);
      dist = hue_dist * 2.0 + (1.0 - saturation_value(color)) * 0.3;
    } else if (mode == 1u) {
      let src_yc = rgb_to_ycbcr(color);
      let key_yc = rgb_to_ycbcr(key);
      dist = length(src_yc.yz - key_yc.yz) * 2.0;
    } else {
      dist = length(color - key);
    }
    let matte = smoothstep(amount, amount + softness + 0.001, dist);
    var result = color;
    if (spill > 0.001) {
      let spill_amount = spill * (1.0 - matte);
      if (key.g >= max(key.r, key.b)) {
        result.g = min(result.g, mix(result.g, (result.r + result.b) * 0.5, spill_amount));
      } else if (key.r >= max(key.g, key.b)) {
        result.r = min(result.r, mix(result.r, (result.g + result.b) * 0.5, spill_amount));
      } else {
        result.b = min(result.b, mix(result.b, (result.r + result.g) * 0.5, spill_amount));
      }
    }
    if (show_matte) {
      return vec4<f32>(vec3<f32>(matte), src.a);
    }
    return vec4<f32>(result, src.a * matte);
  }
  if (code == 27u) {
    let high_cut = max(amount + 0.001, clamp(u.params0.x, 0.0, 1.0));
    let invert = u.params0.y > 0.5;
    let gamma = max(0.001, u.params0.z);
    let show_matte = u.params0.w > 0.5;
    let premultiply = u.params1.x > 0.5;
    var matte = smoothstep(amount, high_cut, luma(color));
    if (invert) {
      matte = 1.0 - matte;
    }
    matte = pow(clamp(matte, 0.0, 1.0), gamma);
    if (show_matte) {
      return vec4<f32>(vec3<f32>(matte), src.a);
    }
    var result = color;
    if (premultiply) {
      result = color * matte;
    }
    return vec4<f32>(result, src.a * matte);
  }
  if (code == 28u) {
    let ref_color = clamp(u.params0.xyz, vec3<f32>(0.0), vec3<f32>(1.0));
    let softness = clamp(u.params0.w, 0.0, 1.0);
    let invert = u.params1.x > 0.5;
    let show_matte = u.params1.y > 0.5;
    let mode = u32(round(clamp(u.params1.z, 0.0, 2.0)));
    let diff = abs(color - ref_color);
    var dist = length(diff);
    if (mode == 1u) {
      dist = diff.r + diff.g + diff.b;
    } else if (mode == 2u) {
      dist = max(diff.r, max(diff.g, diff.b));
    }
    var matte = smoothstep(amount, amount + softness + 0.001, dist);
    if (invert) {
      matte = 1.0 - matte;
    }
    if (show_matte) {
      return vec4<f32>(vec3<f32>(matte), src.a);
    }
    return vec4<f32>(color, src.a * matte);
  }
  if (code == 29u || code == 30u) {
    let radius = clamp(amount, 1.0, 8.0);
    let shape = u32(round(clamp(u.params0.x, 0.0, 2.0)));
    let channel = u32(round(clamp(u.params0.y, 0.0, 4.0)));
    let wet = clamp(u.params0.z, 0.0, 1.0);
    let tx = effect_texel();
    var chosen = src;
    var chosen_value = channel_value(src, channel);
    if (code == 29u) {
      chosen = vec4<f32>(1.0);
      chosen_value = 1.0;
    } else {
      chosen = vec4<f32>(0.0);
      chosen_value = 0.0;
    }
    for (var y = 0u; y < 17u; y = y + 1u) {
      let fy = f32(y) - 8.0;
      let ay = abs(fy);
      for (var x = 0u; x < 17u; x = x + 1u) {
        let fx = f32(x) - 8.0;
        let ax = abs(fx);
        var inside = ax <= radius && ay <= radius;
        if (shape == 0u) {
          inside = ax + ay <= radius + 0.001;
        } else if (shape == 2u) {
          inside = ax * ax + ay * ay <= radius * radius + 0.001;
        }
        if (inside) {
          let sample_col = sample_clamped(uv + vec2<f32>(fx, fy) * tx);
          let sample_value = channel_value(sample_col, channel);
          if (code == 29u) {
            if (sample_value < chosen_value) {
              chosen = sample_col;
              chosen_value = sample_value;
            }
          } else if (sample_value > chosen_value) {
            chosen = sample_col;
            chosen_value = sample_value;
          }
        }
      }
    }
    return vec4<f32>(mix(color, chosen.rgb, wet), mix(src.a, chosen.a, wet));
  }
  if (code == 31u) {
    let mode = u32(round(clamp(u.params0.x, 0.0, 3.0)));
    let waveform = u32(round(clamp(u.params0.y, 0.0, 3.0)));
    let frequency = max(0.01, u.params0.z);
    let speed = clamp(u.params0.w, 0.0, 3.0);
    let phase = u.params1.x * 0.01745329252 + u.resolution_time.z * speed * 6.28318530718;
    let secondary = clamp(u.params1.y, 0.0, 1.0);
    let chroma_split = clamp(u.params1.z, 0.0, 1.0);
    let amp = amount / max(u.resolution_time.xy, vec2<f32>(1.0));
    let centered = uv - vec2<f32>(0.5);
    var offset = vec2<f32>(0.0);
    if (mode == 1u) {
      let signal = wave_signal((uv.x * frequency + phase) * 6.28318530718, waveform);
      let harmonic = wave_signal((uv.x * frequency * 2.0 + phase * 1.37) * 6.28318530718, waveform);
      offset.y = (signal + harmonic * secondary * 0.5) * amp.y;
    } else if (mode == 2u) {
      let r = length(centered);
      let signal = wave_signal((r * frequency + phase) * 6.28318530718, waveform);
      let dir = normalize(centered + vec2<f32>(0.0001, 0.0));
      offset = dir * signal * length(amp) * 0.7;
    } else if (mode == 3u) {
      let r = length(centered);
      let signal = wave_signal((r * frequency + phase) * 6.28318530718, waveform);
      offset = rotate2d(centered, signal * amount * 0.004) - centered;
    } else {
      let signal = wave_signal((uv.y * frequency + phase) * 6.28318530718, waveform);
      let harmonic = wave_signal((uv.y * frequency * 2.0 + phase * 1.37) * 6.28318530718, waveform);
      offset.x = (signal + harmonic * secondary * 0.5) * amp.x;
    }
    let sample_uv = uv + offset;
    var waved = sample_rgb(sample_uv);
    if (chroma_split > 0.001) {
      let chroma_offset = offset * chroma_split * 1.5;
      waved = vec3<f32>(
        sample_rgb(sample_uv + chroma_offset).r,
        waved.g,
        sample_rgb(sample_uv - chroma_offset).b,
      );
    }
    return vec4<f32>(waved, src.a);
  }
  if (code == 32u) {
    let radius = max(0.05, u.params0.x);
    let center = clamp(u.params0.yz, vec2<f32>(0.0), vec2<f32>(1.0));
    let zoom = max(0.05, u.params0.w);
    let mode = u32(round(clamp(u.params1.x, 0.0, 2.0)));
    let chroma_edge = clamp(u.params1.y, 0.0, 1.0);
    let p = (uv - center) / radius;
    let dist = length(p);
    var strength = amount;
    if (mode == 2u) {
      strength = -abs(amount);
    } else if (mode == 1u) {
      strength = abs(amount);
    }
    let mask = 1.0 - smoothstep(0.92, 1.0, dist);
    let factor = max(0.05, 1.0 + strength * dist * dist);
    let sample_uv = center + p * radius * factor / zoom;
    var fish = sample_rgb(mix(uv, sample_uv, mask));
    if (chroma_edge > 0.001) {
      let edge = smoothstep(0.35, 1.0, dist) * chroma_edge;
      let chroma_dir = normalize(p + vec2<f32>(0.0001, 0.0)) * edge * 0.018;
      fish = vec3<f32>(
        sample_rgb(sample_uv + chroma_dir).r,
        fish.g,
        sample_rgb(sample_uv - chroma_dir).b,
      );
    }
    return vec4<f32>(mix(color, fish, mask), src.a);
  }
  if (code == 33u) {
    let mode = u32(round(clamp(u.params0.x, 0.0, 3.0)));
    let center = clamp(u.params0.yz, vec2<f32>(0.0), vec2<f32>(1.0));
    let cubic = clamp(u.params0.w, -0.5, 0.5);
    let anamorphic_x = max(0.1, u.params1.x);
    let edge_fade = clamp(u.params1.y, 0.0, 1.0);
    let chroma = clamp(u.params1.z, 0.0, 1.0);
    var p = uv - center;
    p.x *= anamorphic_x;
    let r2 = dot(p, p);
    var k = amount;
    if (mode == 1u) {
      k = -abs(amount);
    } else if (mode == 3u) {
      k = amount * 1.35;
    }
    let factor = max(0.05, 1.0 + k * r2 + cubic * r2 * r2);
    var warped = p * factor;
    warped.x /= anamorphic_x;
    let sample_uv = center + warped;
    let mask = mix(1.0, 1.0 - smoothstep(0.78, 1.15, length(p)), edge_fade);
    var lens = sample_rgb(sample_uv);
    if (chroma > 0.001) {
      let dir = normalize(warped + vec2<f32>(0.0001, 0.0)) * chroma * r2 * 0.035;
      lens = vec3<f32>(
        sample_rgb(sample_uv + dir).r,
        lens.g,
        sample_rgb(sample_uv - dir).b,
      );
    }
    return vec4<f32>(mix(color, lens, clamp(mask, 0.0, 1.0)), src.a);
  }
  if (code == 34u) {
    let radius = max(0.01, u.params0.x);
    let center = clamp(u.params0.yz, vec2<f32>(0.0), vec2<f32>(1.0));
    let falloff = max(0.1, u.params0.w);
    let speed = clamp(u.params1.x, 0.0, 2.0);
    let wet = clamp(u.params1.y, 0.0, 1.0);
    let p = uv - center;
    let dist = length(p);
    let influence = pow(1.0 - smoothstep(0.0, radius, dist), falloff);
    let angle = (amount + u.resolution_time.z * speed * 6.28318530718) * influence;
    let twirled = sample_rgb(center + rotate2d(p, angle));
    return vec4<f32>(mix(color, twirled, wet * influence), src.a);
  }
  if (code == 35u) {
    let radius = max(0.01, u.params0.x);
    let center = clamp(u.params0.yz, vec2<f32>(0.0), vec2<f32>(1.0));
    let falloff = max(0.1, u.params0.w);
    let chroma = clamp(u.params1.x, 0.0, 1.0);
    let wet = clamp(u.params1.y, 0.0, 1.0);
    let p = uv - center;
    let dist = length(p);
    let influence = pow(1.0 - smoothstep(0.0, radius, dist), falloff);
    let factor = max(0.05, 1.0 - amount * influence * 0.75);
    let sample_uv = center + p * factor;
    var pinched = sample_rgb(sample_uv);
    if (chroma > 0.001) {
      let dir = normalize(p + vec2<f32>(0.0001, 0.0)) * chroma * influence * 0.02;
      pinched = vec3<f32>(
        sample_rgb(sample_uv + dir).r,
        pinched.g,
        sample_rgb(sample_uv - dir).b,
      );
    }
    return vec4<f32>(mix(color, pinched, wet * influence), src.a);
  }
  if (code == 36u) {
    let threshold = clamp(amount, 0.0, 1.0);
    let thickness = max(0.25, u.params0.x);
    let mode = u32(round(clamp(u.params0.y, 0.0, 3.0)));
    let flags = u32(round(clamp(u.params0.z, 0.0, 3.0)));
    let invert_edges = (flags & 1u) == 1u;
    let edge_only = (flags & 2u) == 2u;
    let edge_tint = clamp(vec3<f32>(u.params0.w, u.params1.x, u.params1.y), vec3<f32>(0.0), vec3<f32>(1.5));
    let tint_edges = clamp(u.params1.z, 0.0, 1.0);
    let glow = clamp(u.params1.w, 0.0, 2.0);
    let tx = effect_texel() * thickness;

    let tl = sample_rgb(uv + vec2<f32>(-tx.x, -tx.y));
    let tc = sample_rgb(uv + vec2<f32>(0.0, -tx.y));
    let tr = sample_rgb(uv + vec2<f32>(tx.x, -tx.y));
    let ml = sample_rgb(uv + vec2<f32>(-tx.x, 0.0));
    let mr = sample_rgb(uv + vec2<f32>(tx.x, 0.0));
    let bl = sample_rgb(uv + vec2<f32>(-tx.x, tx.y));
    let bc = sample_rgb(uv + vec2<f32>(0.0, tx.y));
    let br = sample_rgb(uv + vec2<f32>(tx.x, tx.y));

    let gx_rgb = tr + mr * 2.0 + br - tl - ml * 2.0 - bl;
    let gy_rgb = bl + bc * 2.0 + br - tl - tc * 2.0 - tr;
    let gx_l = luma(gx_rgb);
    let gy_l = luma(gy_rgb);
    var edge_strength = length(vec2<f32>(gx_l, gy_l));
    if (mode == 1u) {
      edge_strength = length(gx_rgb) * 0.58 + length(gy_rgb) * 0.58;
    } else if (mode == 2u) {
      let lap = abs(luma(tl + tc + tr + ml + mr + bl + bc + br - color * 8.0));
      edge_strength = max(edge_strength, lap);
    } else if (mode == 3u) {
      let local_max = max(max(luma(tl), luma(tc)), max(max(luma(tr), luma(ml)), max(max(luma(mr), luma(bl)), max(luma(bc), luma(br)))));
      let local_min = min(min(luma(tl), luma(tc)), min(min(luma(tr), luma(ml)), min(min(luma(mr), luma(bl)), min(luma(bc), luma(br)))));
      edge_strength = max(edge_strength, local_max - local_min);
    }

    let feather = max(0.01, 0.18 / max(1.0, thickness));
    var edge_mask = smoothstep(threshold, threshold + feather, edge_strength);
    if (invert_edges) {
      edge_mask = 1.0 - edge_mask;
    }
    let edge_color = mix(vec3<f32>(edge_mask), edge_tint * edge_mask, tint_edges);
    let glow_color = edge_tint * edge_mask * glow * 0.65;
    if (edge_only) {
      return vec4<f32>(edge_color + glow_color, src.a * edge_mask);
    }
    let composited = mix(color, edge_color + glow_color, edge_mask);
    return vec4<f32>(composited, src.a);
  }
  if (code == 37u) {
    let grain_amount = clamp(amount, 0.0, 1.0);
    let grain_size = max(0.25, u.params0.x);
    let shadow_weight = clamp(u.params0.y, 0.0, 2.0);
    let mid_weight = clamp(u.params0.z, 0.0, 2.0);
    let high_weight = clamp(u.params0.w, 0.0, 2.0);
    let mono = u.params1.x >= 0.5;
    let stock = u32(round(clamp(u.params1.y, 0.0, 3.0)));
    let color_jitter = clamp(u.params1.z, 0.0, 1.0);
    let anim_speed = max(0.0, u.params1.w);
    let lum = luma(color);
    let shadow_mask = 1.0 - smoothstep(0.12, 0.55, lum);
    let mid_mask = 1.0 - smoothstep(0.0, 0.55, abs(lum - 0.5));
    let high_mask = smoothstep(0.48, 0.95, lum);
    let tonal_weight = max(0.0, shadow_mask * shadow_weight + mid_mask * mid_weight + high_mask * high_weight);
    let frame_seed = floor(u.effect.w + u.resolution_time.z * anim_speed * 24.0);
    let cell = floor(uv * u.resolution_time.xy / grain_size);
    let n0 = fx_hash_key(cell, frame_seed, 0x1u);
    var grain = n0 - 0.5;
    if (stock == 1u) {
      let fine = fx_hash_key(cell, frame_seed, 0x2u) - 0.5;
      grain = grain * 0.62 + fine * 0.38;
    } else if (stock == 2u) {
      grain = sign(grain) * pow(abs(grain) * 2.0, 1.35) * 0.5;
    } else if (stock == 3u) {
      let coarse = fx_hash_key(floor(cell * 0.42), frame_seed, 0x3u) - 0.5;
      grain = grain * 0.48 + coarse * 0.52;
    }
    let strength = grain_amount * tonal_weight * 0.42;
    var grain_rgb = vec3<f32>(grain);
    if (!mono) {
      let nr = fx_hash_key(cell, frame_seed, 0x4u) - 0.5;
      let ng = fx_hash_key(cell, frame_seed, 0x5u) - 0.5;
      let nb = fx_hash_key(cell, frame_seed, 0x6u) - 0.5;
      grain_rgb = mix(vec3<f32>(grain), vec3<f32>(nr, ng, nb), color_jitter);
    }
    let grained = color + grain_rgb * strength;
    return vec4<f32>(max(grained, vec3<f32>(0.0)), src.a);
  }
  if (code == 38u) {
    let tonemap_mix = clamp(amount, 0.0, 1.0);
    let curve = u32(round(clamp(u.params0.x, 0.0, 5.0)));
    let exposure = clamp(u.params0.y, 0.25, 4.0);
    let contrast = clamp(u.params0.z, 0.0, 1.0);
    let gained = max(color * exposure, vec3<f32>(0.0));
    var mapped = tonemap_aces(gained);
    if (curve == 1u) {
      mapped = tonemap_reinhard(gained);
    } else if (curve == 2u) {
      mapped = tonemap_hable(gained);
    } else if (curve == 3u) {
      let gray = vec3<f32>(luma(gained));
      mapped = tonemap_aces(clamp(mix(gained, gray * 1.4, 0.5), vec3<f32>(0.0), vec3<f32>(1.0)));
    } else if (curve == 4u) {
      mapped = pow(tonemap_aces(gained * vec3<f32>(0.95, 0.97, 1.05)), vec3<f32>(1.0 / 1.1));
    } else if (curve == 5u) {
      mapped = gained / (vec3<f32>(1.0) + gained * 0.5);
    }
    if (contrast > 0.001) {
      mapped = mix(mapped, tonemap_scurve(mapped), contrast);
    }
    return vec4<f32>(mix(color, mapped, tonemap_mix), src.a);
  }
  if (code == 39u) {
    let bloom_mix = clamp(amount, 0.0, 1.0);
    let intensity = clamp(u.params0.x, 0.0, 2.0);
    let threshold = clamp(u.params0.y, 0.0, 1.0);
    let knee = clamp(u.params0.z, 0.0, 1.0);
    let radius = clamp(u.params0.w, 0.0, 1.0);
    let anamorphic = clamp(u.params1.x, 0.0, 1.0);
    let tint = clamp(u.params1.yzw, vec3<f32>(0.0), vec3<f32>(1.5));
    let px = effect_texel();
    let base_radius = radius * 9.0 + 1.5;
    let ring1 = bloom_ring_sample(uv, px, base_radius, anamorphic);
    let ring2 = bloom_ring_sample(uv, px, base_radius * 2.2, anamorphic);
    let ring3 = bloom_ring_sample(uv, px, base_radius * 4.5, anamorphic);
    let blurred = ring1 * 0.55 + ring2 * 0.30 + ring3 * 0.15;
    let bloom = bloom_threshold_knee(blurred, threshold, knee) * intensity * tint;
    let composited = vec3<f32>(1.0) - (vec3<f32>(1.0) - color) * (vec3<f32>(1.0) - bloom);
    return vec4<f32>(mix(color, composited, bloom_mix), src.a);
  }
  if (code == 40u) {
    let palette = u32(round(clamp(u.params0.x, 0.0, 11.0)));
    let offset = clamp(u.params0.y, 0.0, 1.0);
    let speed = clamp(u.params0.z, 0.0, 2.0);
    let contrast = clamp(u.params0.w, 0.5, 2.0);
    let bands = clamp(u.params1.x, 0.0, 32.0);
    let audio_react = clamp(u.params1.y, 0.0, 1.0);
    let hue_shift = clamp(u.params1.z, 0.0, 1.0);
    let audio = clamp(u.params1.w, 0.0, 1.5);
    var lum = clamp((luma(color) - 0.5) * contrast + 0.5, 0.0, 1.0);
    if (bands >= 0.5) {
      let steps = floor(bands + 0.5);
      lum = clamp(floor(lum * steps) / max(steps - 1.0, 1.0), 0.0, 1.0);
    }
    let t = lum + offset + u.resolution_time.z * speed + hue_shift + audio * audio_react;
    let palette_color = colorama_palette(t, palette, hue_shift);
    return vec4<f32>(mix(color, palette_color, clamp(amount, 0.0, 1.0)), src.a);
  }
