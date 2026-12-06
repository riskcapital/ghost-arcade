  if (code == 139u) {
    // analog-feedback-rack: unrolled video-feedback echo stack
    let zoom = clamp(u.params0.x, 0.85, 1.15);
    let rotation = u.params0.y;
    let decay = u.params0.z;
    let hue_shift = u.params0.w;
    let mask_center = u.params1.x;
    let chroma_split = u.params1.y;
    let offset_xy = vec2<f32>(u.params1.z, u.params1.w);
    let fb_mode = u32(round(u.params2.x));
    var fb = vec3<f32>(0.0);
    var d = uv - vec2<f32>(0.5);
    var gain = 1.0;
    var hue_acc = 0.0;
    for (var i = 1u; i <= 8u; i = i + 1u) {
      d = d * zoom;
      let ca = cos(rotation); let sa = sin(rotation);
      d = vec2<f32>(d.x * ca - d.y * sa, d.x * sa + d.y * ca);
      let fb_uv = vec2<f32>(0.5) + d - offset_xy * f32(i);
      gain = gain * (1.0 - decay) * 0.72;
      hue_acc = hue_acc + hue_shift;
      var tap = vec3<f32>(0.0);
      if (chroma_split > 0.001) {
        tap.r = sample_rgb(fb_uv + vec2<f32>(chroma_split * 0.005, 0.0)).r;
        tap.g = sample_rgb(fb_uv).g;
        tap.b = sample_rgb(fb_uv - vec2<f32>(chroma_split * 0.005, 0.0)).b;
      } else {
        tap = sample_rgb(fb_uv);
      }
      if (hue_shift > 0.001) {
        tap = hue_rotate(tap, hue_acc);
      }
      fb = fb + tap * gain;
    }
    fb = fb * 0.45;
    if (mask_center > 0.001) {
      let mask = 1.0 - smoothstep(0.2, 0.8, length(uv - vec2<f32>(0.5)));
      fb = fb * mix(1.0, mask, mask_center);
    }
    var result = mix(src.rgb, src.rgb + fb, amount);
    if (fb_mode == 1u) {
      result = mix(src.rgb, vec3<f32>(1.0) - (vec3<f32>(1.0) - src.rgb) * (vec3<f32>(1.0) - fb), amount);
    } else if (fb_mode >= 2u) {
      result = mix(src.rgb, src.rgb * (vec3<f32>(1.0) + fb), amount);
    }
    return vec4<f32>(clamp(result, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 140u) {
    // club-laser-grid: perspective laser grid overlay (time-pulsed audio stand-in)
    let time = u.resolution_time.z;
    let grid_density = max(1.0, u.params0.x);
    let perspective = u.params0.y;
    let speed = u.params0.z;
    let intersection_glow = u.params0.w;
    let line_width = u.params1.x;
    let tint = vec3<f32>(u.params1.y, u.params1.z, u.params1.w);
    let audio_react = u.params2.x;
    let g_mode = u32(round(u.params2.y));
    let audio = (0.5 + 0.5 * sin(time * 2.8)) * 0.5;
    var g_uv = uv;
    if (g_mode == 0u) {
      let persp = mix(1.0, 0.2, g_uv.y * perspective);
      g_uv.x = (g_uv.x - 0.5) / persp + 0.5;
      g_uv.y = mix(g_uv.y, pow(g_uv.y, 2.0), perspective);
    } else if (g_mode == 1u) {
      let persp = mix(1.0, 0.2, (1.0 - g_uv.y) * perspective);
      g_uv.x = (g_uv.x - 0.5) / persp + 0.5;
      g_uv.y = mix(g_uv.y, 1.0 - pow(1.0 - g_uv.y, 2.0), perspective);
    } else {
      let d = g_uv - vec2<f32>(0.5);
      let r = length(d);
      g_uv = vec2<f32>(0.5) + d / max(0.01, r * perspective + (1.0 - perspective));
    }
    let t = time * speed;
    let audio_boost = 1.0 + audio * audio_react;
    let grid = abs(fract(g_uv * grid_density * audio_boost - vec2<f32>(0.0, t * 0.3)) - vec2<f32>(0.5));
    let line_x = smoothstep(line_width * 0.02, 0.0, grid.x);
    let line_y = smoothstep(line_width * 0.02, 0.0, grid.y);
    let grid_line = max(line_x, line_y);
    let intersect = line_x * line_y * intersection_glow * (1.0 + audio_boost);
    let grid3 = tint * (grid_line + intersect * 2.0) * amount;
    let result = vec3<f32>(1.0) - (vec3<f32>(1.0) - src.rgb) * (vec3<f32>(1.0) - grid3);
    return vec4<f32>(clamp(result, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 141u) {
    // ghost-exposure: unrolled long-exposure trail with hue drift
    let decay = u.params0.x;
    let hue_shift_per_frame = u.params0.y;
    let intensity = u.params0.z;
    let g_mode = u32(round(u.params0.w));
    let clamp_amt = u.params1.x;
    var acc = vec3<f32>(0.0);
    var gain = 1.0;
    var hue_acc = 0.0;
    for (var i = 0u; i < 6u; i = i + 1u) {
      let z = 1.0 + f32(i) * 0.012;
      let s_uv = vec2<f32>(0.5) + (uv - vec2<f32>(0.5)) * z;
      var tap = sample_rgb(s_uv) * amount;
      if (hue_shift_per_frame > 0.001 && i > 0u) {
        tap = hue_rotate(tap, hue_acc);
      }
      if (g_mode == 1u) {
        acc = max(acc, tap * gain);
      } else if (g_mode >= 2u) {
        acc = vec3<f32>(1.0) - (vec3<f32>(1.0) - acc) * (vec3<f32>(1.0) - tap * gain);
      } else {
        acc = acc + tap * gain;
      }
      gain = gain * (1.0 - decay) * 0.62;
      hue_acc = hue_acc + hue_shift_per_frame * 8.0;
    }
    var result = acc;
    if (clamp_amt > 0.001) {
      result = clamp(result, vec3<f32>(0.0), vec3<f32>(1.0));
    }
    result = result * intensity;
    return vec4<f32>(clamp(result, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 142u) {
    // dream-diffusion: pastel bloom + halation + chromatic softness
    let res = u.resolution_time.xy;
    let bloom_radius = u.params0.x;
    let halation = u.params0.y;
    let chromatic_blur = u.params0.z;
    let pastel_rolloff = u.params0.w;
    let shadow_lift = u.params1.x;
    let softness = u.params1.y;
    let tint = vec3<f32>(u.params1.z, u.params1.w, u.params2.x);
    let texel = 1.0 / max(res, vec2<f32>(2.0));
    var cb_col = src.rgb;
    if (chromatic_blur > 0.001) {
      let cb = chromatic_blur * 6.0;
      var acc = vec3<f32>(0.0);
      var wsum = 0.0;
      for (var y = -2; y <= 2; y = y + 1) {
        for (var x = -2; x <= 2; x = x + 1) {
          let off = vec2<f32>(f32(x), f32(y)) * texel * cb;
          let w = exp(-f32(x * x + y * y) / 4.0);
          acc.r = acc.r + sample_rgb(uv + off * 1.05).r * w;
          acc.g = acc.g + sample_rgb(uv + off).g * w;
          acc.b = acc.b + sample_rgb(uv + off * 0.95).b * w;
          wsum = wsum + w;
        }
      }
      cb_col = acc / wsum;
    }
    var bloom = vec3<f32>(0.0);
    var wsum2 = 0.0;
    for (var y = -3; y <= 3; y = y + 1) {
      for (var x = -3; x <= 3; x = x + 1) {
        if (abs(x) + abs(y) > 4) { continue; }
        let off = vec2<f32>(f32(x), f32(y)) * texel * bloom_radius * 0.4;
        let s = sample_rgb(uv + off);
        let gate = smoothstep(0.55, 0.85, luma(s));
        let w = exp(-f32(x * x + y * y) / 8.0);
        bloom = bloom + s * gate * w;
        wsum2 = wsum2 + w;
      }
    }
    if (wsum2 > 0.001) { bloom = bloom / wsum2; }
    bloom = bloom * amount;
    let halo = bloom * vec3<f32>(1.0, 0.6, 0.4) * halation;
    let l = luma(cb_col);
    if (pastel_rolloff > 0.001) {
      cb_col = mix(cb_col, vec3<f32>(1.0), smoothstep(0.7, 1.0, l) * pastel_rolloff);
    }
    cb_col = cb_col + vec3<f32>(shadow_lift) * (1.0 - smoothstep(0.0, 0.4, l));
    var result = (cb_col + bloom + halo) * tint;
    result = mix(result, mix(result, src.rgb, 0.5), softness * 0.3);
    return vec4<f32>(clamp(result, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 143u) {
    // ghost-double: offset (optionally mirrored) tinted double exposure
    let offset_xy = vec2<f32>(u.params0.x, u.params0.y);
    let mirror = u.params0.z;
    let tint = vec3<f32>(u.params0.w, u.params1.x, u.params1.y);
    let blend = u32(round(u.params1.z));
    var ghost_uv = uv - offset_xy;
    if (mirror > 0.5) { ghost_uv.x = 1.0 - ghost_uv.x; }
    ghost_uv = clamp(ghost_uv, vec2<f32>(0.0), vec2<f32>(1.0));
    let ghost = sample_rgb(ghost_uv) * tint * amount;
    var result = vec3<f32>(1.0) - (vec3<f32>(1.0) - src.rgb) * (vec3<f32>(1.0) - ghost);
    if (blend == 1u) {
      result = src.rgb + ghost;
    } else if (blend >= 2u) {
      result = src.rgb * (vec3<f32>(1.0) + ghost);
    }
    return vec4<f32>(clamp(result, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 144u) {
    // depth-parallax: luma-depth layered parallax
    let time = u.resolution_time.z;
    let push_in = u.params0.x;
    let layers = u32(clamp(round(u.params0.y), 1.0, 8.0));
    let chromatic = u.params0.z;
    let depth_boost = max(0.1, u.params0.w);
    let dp_mode = u32(round(u.params1.x));
    let pan = vec2<f32>(u.params1.y, u.params1.z);
    var acc = vec3<f32>(0.0);
    var wsum = 0.0;
    for (var i = 0u; i < 8u; i = i + 1u) {
      if (i >= layers) { break; }
      let layer = f32(i) / max(1.0, f32(layers - 1u));
      let slice_depth = mix(0.2, 0.95, layer);
      var s_uv = uv;
      if (dp_mode == 0u) {
        let scale = 1.0 + (slice_depth - 0.5) * amount * 0.5 + push_in * 0.3 * (1.0 + layer * 0.1);
        s_uv = vec2<f32>(0.5) + (uv - vec2<f32>(0.5)) / scale;
      } else if (dp_mode == 1u) {
        s_uv = uv + pan * (slice_depth - 0.5) * amount * 0.2 * (1.0 + layer * 0.2);
      } else {
        let sw = sin(time * 0.5 + layer * 0.3) * 0.5;
        s_uv = uv + vec2<f32>(sw, sw * 0.4) * (slice_depth - 0.5) * amount * 0.15;
      }
      s_uv = clamp(s_uv, vec2<f32>(0.0), vec2<f32>(1.0));
      var s_col = vec3<f32>(0.0);
      if (chromatic > 0.001) {
        let cd = (s_uv - vec2<f32>(0.5)) * chromatic * 0.04 * (1.0 - layer);
        s_col.r = sample_rgb(s_uv + cd).r;
        s_col.g = sample_rgb(s_uv).g;
        s_col.b = sample_rgb(s_uv - cd).b;
      } else {
        s_col = sample_rgb(s_uv);
      }
      let pix_depth = pow(luma(s_col), depth_boost);
      let w = exp(-pow((pix_depth - slice_depth) * 4.0, 2.0));
      acc = acc + s_col * w;
      wsum = wsum + w;
    }
    var result = src.rgb;
    if (wsum > 0.0001) { result = acc / wsum; }
    return vec4<f32>(result, src.a);
  }
  if (code == 145u) {
    // pixel-sand: granular falling-sand look (stateless time-driven)
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let turbulence = u.params0.x;
    let threshold = u.params0.y;
    let s_mode = u32(round(u.params0.z));
    let replenish = u.params0.w;
    let chroma_split = u.params1.x;
    let grain_size = max(1.0, u.params1.y);
    let persistence = clamp(p_or(u.params1.z, 0.92), 0.0, 1.0);
    let grain = floor(uv * res / grain_size);
    let grain_center = (grain * grain_size + vec2<f32>(grain_size * 0.5)) / res;
    let grain_seed = hash21(grain);
    var dir = vec2<f32>(0.0, -1.0);
    if (s_mode == 1u) { dir = vec2<f32>(0.0, 1.0); }
    if (s_mode >= 2u) { dir = vec2<f32>(sin(time * 0.4 + grain_center.y * 6.28), 0.6); }
    if (turbulence > 0.001) {
      let jit = vec2<f32>(fx_hash_key(grain, floor(time * 60.0), 0x2cu), fx_hash_key(grain, floor(time * 60.0), 0x2du)) - vec2<f32>(0.5);
      dir = dir + jit * turbulence;
    }
    // fall distance grows with time per grain (looping)
    let fall_progress = fract(time * 0.15 + grain_seed);
    let fall = fall_progress * amount * 0.25;
    let grain_fade = pow(1.0 - fall_progress * 0.999, (1.0 - persistence) * 6.0);
    let fb_uv = clamp(grain_center - dir * fall, vec2<f32>(0.0), vec2<f32>(1.0));
    var fallen = vec3<f32>(0.0);
    if (chroma_split > 0.001) {
      fallen.r = sample_rgb(fb_uv + dir * chroma_split * 0.003).r;
      fallen.g = sample_rgb(fb_uv).g;
      fallen.b = sample_rgb(fb_uv - dir * chroma_split * 0.003).b;
    } else {
      fallen = sample_rgb(fb_uv);
    }
    let fallen_gate = smoothstep(threshold, threshold + 0.05, luma(fallen));
    let sparkle = step(1.0 - replenish, grain_seed);
    let sand = fallen * fallen_gate * sparkle * grain_fade;
    let sand_alpha = fallen_gate * sparkle * grain_fade;
    let src_dimmed = src.rgb * (1.0 - sand_alpha * 0.4);
    let disp = mix(src_dimmed, sand, sand_alpha);
    return vec4<f32>(clamp(disp, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 146u) {
    // point-cloud-dissolve: image scatters into drifting dots
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let dot_size = max(1.0, u.params0.x);
    let scatter_radius = u.params0.y;
    let attract = u.params0.z;
    let turbulence = u.params0.w;
    let d_mode = u32(round(u.params1.x));
    let bg = vec3<f32>(u.params1.y, u.params1.z, u.params1.w);
    let hue_shift = u.params2.x;
    let cell = floor(uv * res / dot_size);
    let cell_origin = cell * dot_size / res;
    let cell_size = vec2<f32>(dot_size) / res;
    let home = cell_origin + cell_size * 0.5;
    var sample_col = sample_rgb(home);
    var dir = normalize(vec2<f32>(hash21(cell) - 0.5, hash21(cell + vec2<f32>(13.7)) - 0.5) + vec2<f32>(1e-6));
    if (attract > 0.001) {
      dir = mix(dir, normalize(vec2<f32>(0.5) - home + vec2<f32>(1e-6)), attract);
    }
    if (turbulence > 0.001) {
      let wob = sin(time + hash21(cell + vec2<f32>(71.3)) * 6.28) * turbulence;
      dir = normalize(dir + vec2<f32>(wob * 0.3, wob * 0.4));
    }
    let dot_pos = home + dir * amount * scatter_radius;
    let to_dot = (uv - dot_pos) / cell_size;
    let dot_r = mix(0.72, 0.42, amount);
    let ad = abs(to_dot);
    var mask = step(max(ad.x, ad.y), max(0.5, dot_r));
    if (d_mode == 1u) {
      mask = smoothstep(dot_r + 0.05, dot_r - 0.05, length(to_dot));
    } else if (d_mode >= 2u) {
      mask = max(
        step(ad.x, dot_r * 0.2) * step(ad.y, dot_r),
        step(ad.y, dot_r * 0.2) * step(ad.x, dot_r)
      );
    }
    if (hue_shift > 0.001) {
      sample_col = hue_rotate(sample_col, amount * hue_shift);
    }
    let dot_result = mix(bg, sample_col, mask);
    let result = mix(src.rgb, dot_result, smoothstep(0.0, 0.05, amount));
    return vec4<f32>(result, src.a);
  }
  if (code == 147u) {
    // explode-3d: image particles on a 3D shape, scattered outward
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let scatter = amount;
    let shape_id = floor(clamp(u.params0.x, 0.0, 0.999) * 5.99);
    let spin_speed = u.params0.y * 2.0;
    let bright = 0.5 + u.params0.z;
    let cam_angle = u.params0.w + time * spin_speed;
    let tint = vec3<f32>(u.params1.x, u.params1.y, u.params1.z);
    let tau = 6.28318530718;
    let grid_res = mix(25.0, 70.0, 1.0 - u.params0.x * 0.3);
    let cell_count = vec2<f32>(grid_res, grid_res * res.y / max(1.0, res.x));
    let cell_size = 1.0 / cell_count;
    var final_color = vec3<f32>(0.0);
    var total_weight = 0.0;
    for (var ox = -2; ox <= 2; ox = ox + 1) {
      for (var oy = -2; oy <= 2; oy = oy + 1) {
        let cell_id = floor(uv * cell_count) + vec2<f32>(f32(ox), f32(oy));
        if (cell_id.x < 0.0 || cell_id.y < 0.0 || cell_id.x >= cell_count.x || cell_id.y >= cell_count.y) { continue; }
        let cell_center = (cell_id + vec2<f32>(0.5)) * cell_size;
        let cell_color = sample_rgb(cell_center);
        let rnd1 = hash21(cell_id);
        let rnd2 = hash21(cell_id + vec2<f32>(137.0));
        let rnd3 = hash21(cell_id + vec2<f32>(271.0));
        let theta = cell_center.x * tau;
        let phi = cell_center.y * 3.14159265;
        var shape_pos = vec3<f32>(sin(phi) * cos(theta), cos(phi), sin(phi) * sin(theta));
        if (shape_id >= 1.0 && shape_id < 2.0) {
          let face = floor(rnd1 * 6.0);
          let p3 = vec3<f32>(cell_center.x * 2.0 - 1.0, cell_center.y * 2.0 - 1.0, 1.0);
          if (face < 1.0) { shape_pos = p3; }
          else if (face < 2.0) { shape_pos = vec3<f32>(-p3.z, p3.y, p3.x); }
          else if (face < 3.0) { shape_pos = vec3<f32>(p3.z, p3.y, -p3.x); }
          else if (face < 4.0) { shape_pos = vec3<f32>(p3.x, p3.z, -p3.y); }
          else if (face < 5.0) { shape_pos = vec3<f32>(p3.x, -p3.z, p3.y); }
          else { shape_pos = vec3<f32>(p3.x, p3.y, -p3.z); }
          shape_pos = normalize(shape_pos);
        } else if (shape_id >= 2.0 && shape_id < 3.0) {
          let h = cell_center.y;
          let r = (1.0 - h) * 0.8;
          let a = cell_center.x * tau;
          let sides = floor(a / (tau / 4.0)) * (tau / 4.0) + tau / 8.0;
          shape_pos = vec3<f32>(cos(sides) * r, h * 2.0 - 1.0, sin(sides) * r);
        } else if (shape_id >= 3.0 && shape_id < 4.0) {
          let big_r = 0.7; let r2 = 0.3;
          shape_pos = vec3<f32>((big_r + r2 * cos(phi)) * cos(theta), r2 * sin(phi), (big_r + r2 * cos(phi)) * sin(theta));
        } else if (shape_id >= 4.0 && shape_id < 5.0) {
          shape_pos = vec3<f32>(0.6 * cos(theta), cell_center.y * 2.0 - 1.0, 0.6 * sin(theta));
        } else if (shape_id >= 5.0) {
          let tt = cell_center.y * 4.0 * 3.14159265;
          shape_pos = vec3<f32>(0.5 * cos(tt + theta), cell_center.y * 2.0 - 1.0, 0.5 * sin(tt + theta));
        }
        let ca = cos(cam_angle); let sa = sin(cam_angle);
        shape_pos = vec3<f32>(shape_pos.x * ca - shape_pos.z * sa, shape_pos.y, shape_pos.x * sa + shape_pos.z * ca);
        let scatter_dir = normalize(shape_pos + vec3<f32>(rnd1 - 0.5, rnd2 - 0.5, rnd3 - 0.5) * 0.5);
        let pos3d = shape_pos + scatter_dir * scatter * (0.5 + rnd1) * 1.5;
        let z = pos3d.z + 3.0;
        let proj = pos3d.xy / z * 0.5 + vec2<f32>(0.5);
        let p_size = cell_size.x * (1.0 + u.params0.x) / max(z * 0.4, 0.1);
        let diff2 = (uv - proj) / vec2<f32>(1.0, res.x / max(1.0, res.y));
        let dist = length(diff2);
        let particle = smoothstep(p_size, p_size * 0.2, dist);
        if (particle > 0.01) {
          let light_dir = normalize(vec3<f32>(0.5, 0.7, 1.0));
          let diffuse = max(dot(normalize(shape_pos), light_dir), 0.0) * 0.7 + 0.3;
          let lit = cell_color * diffuse * bright * tint;
          let depth_fade = 1.0 / (1.0 + max(z - 2.0, 0.0) * 0.3);
          final_color = final_color + lit * particle * depth_fade;
          total_weight = total_weight + particle * depth_fade;
        }
      }
    }
    if (total_weight > 0.01) {
      let base = src.rgb * (1.0 - scatter * 0.5);
      return vec4<f32>(mix(base, final_color / total_weight, clamp(total_weight, 0.0, 1.0)), src.a);
    }
    return vec4<f32>(src.rgb * (1.0 - scatter * 0.5), src.a);
  }
  if (code == 148u) {
    // terrain-3d: luma heightfield fly-over raymarch
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let height_scale = amount * 0.8;
    let cam_height = 0.08 + u.params0.y * 0.35;
    let speed = u.params0.z * 0.5;
    let fog_density = u.params0.w * 3.0;
    let cam_yaw = u.params1.x;
    let cam_pitch = (u.params1.y - 0.5) * 3.14159265 * 0.5;
    let cam_roll = u.params1.z * 6.28318530718;
    let fog_color = vec3<f32>(u.params1.w, u.params2.x, u.params2.y);
    let horizon_fade = u.params2.z;
    let t_mode = u32(round(u.params0.x));
    let forward = vec2<f32>(cos(cam_yaw), sin(cam_yaw));
    let cam_pos_2d = forward * time * speed;
    var screen_pos = uv * 2.0 - vec2<f32>(1.0);
    screen_pos.x = screen_pos.x * (res.x / max(1.0, res.y));
    let ro = vec3<f32>(cam_pos_2d.x, cam_height, cam_pos_2d.y);
    var rd = normalize(vec3<f32>(screen_pos.x, screen_pos.y * 0.5 - 0.3, 1.5));
    let crl = cos(cam_roll); let srl = sin(cam_roll);
    rd = vec3<f32>(crl * rd.x - srl * rd.y, srl * rd.x + crl * rd.y, rd.z);
    let cp = cos(cam_pitch); let sp = sin(cam_pitch);
    rd = vec3<f32>(rd.x, cp * rd.y - sp * rd.z, sp * rd.y + cp * rd.z);
    let cy = cos(cam_yaw); let sy = sin(cam_yaw);
    let rd_xz = vec2<f32>(cy * rd.x - sy * rd.z, sy * rd.x + cy * rd.z);
    rd = vec3<f32>(rd_xz.x, rd.y, rd_xz.y);
    var t = 0.01;
    var hit = false;
    var hit_pos = ro;
    let max_dist = 8.0;
    for (var i = 0; i < 80; i = i + 1) {
      hit_pos = ro + rd * t;
      let sample_uv = fract(hit_pos.xz * 0.3);
      let h = dot(sample_rgb(sample_uv), vec3<f32>(0.2126, 0.7152, 0.0722)) * height_scale;
      if (hit_pos.y < h) { hit = true; break; }
      t = t + max(0.005, (hit_pos.y - h) * 0.4);
      if (t > max_dist) { break; }
    }
    let horizon_w = smoothstep(0.0, 0.4, rd.y);
    let dist_fade = clamp(t / max_dist, 0.0, 1.0);
    var terrain_alpha = 1.0;
    var color = vec3<f32>(0.0);
    if (hit) {
      let s_uv = fract(hit_pos.xz * 0.3);
      let tex_color = sample_rgb(s_uv);
      let eps = 0.005;
      let h_l = dot(sample_rgb(fract((hit_pos.xz + vec2<f32>(-eps, 0.0)) * 0.3)), vec3<f32>(0.2126, 0.7152, 0.0722)) * height_scale;
      let h_r = dot(sample_rgb(fract((hit_pos.xz + vec2<f32>(eps, 0.0)) * 0.3)), vec3<f32>(0.2126, 0.7152, 0.0722)) * height_scale;
      let h_d = dot(sample_rgb(fract((hit_pos.xz + vec2<f32>(0.0, -eps)) * 0.3)), vec3<f32>(0.2126, 0.7152, 0.0722)) * height_scale;
      let h_u = dot(sample_rgb(fract((hit_pos.xz + vec2<f32>(0.0, eps)) * 0.3)), vec3<f32>(0.2126, 0.7152, 0.0722)) * height_scale;
      let normal = normalize(vec3<f32>(h_l - h_r, 2.0 * eps, h_d - h_u));
      let light_dir = normalize(vec3<f32>(0.5, 0.8, 0.3));
      let diff = max(dot(normal, light_dir), 0.0) * 0.8 + 0.2;
      color = tex_color * diff;
      let fog_factor = 1.0 - exp(-t * fog_density * 0.5);
      color = mix(color, fog_color, fog_factor);
      terrain_alpha = mix(1.0, 1.0 - dist_fade, horizon_fade * 0.85);
    } else {
      let sky_grad = max(rd.y, 0.0);
      color = mix(fog_color, fog_color * 1.3, sky_grad);
      if (t_mode != 0u) { terrain_alpha = mix(1.0, 1.0 - horizon_w, horizon_fade); }
    }
    return vec4<f32>(clamp(color, vec3<f32>(0.0), vec3<f32>(1.0)), terrain_alpha * src.a);
  }
  if (code == 149u) {
    // wrapped-terrain: luma-bumped sphere/cube raymarch
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let shape = u32(round(u.params0.x));
    let rot_x_amt = u.params0.y;
    let rot_y_amt = u.params0.z;
    let auto_rotate = u.params0.w;
    let cam_distance = max(1.5, u.params1.x);
    let specular = u.params1.y;
    let ambient = u.params1.z;
    let fog_distance = u.params1.w;
    let fog_color = vec3<f32>(u.params2.x, u.params2.y, u.params2.z);
    let horizon_fade = u.params2.w;
    let tile_scale = max(0.5, p_or(u.params3.x, 1.0));
    let source_mix = clamp(u.params3.y, 0.0, 1.0);
    var screen_pos = uv * 2.0 - vec2<f32>(1.0);
    screen_pos.x = screen_pos.x * (res.x / max(1.0, res.y));
    let ang_y = rot_y_amt * 6.28318530718 + time * auto_rotate * 0.4;
    let ang_x = (rot_x_amt - 0.5) * 3.14159265;
    let rot_mat = w4_rot_y(ang_y) * w4_rot_x(ang_x);
    var ro = rot_mat * vec3<f32>(0.0, 0.0, cam_distance);
    var rd = rot_mat * normalize(vec3<f32>(screen_pos, -1.5));
    let base_r = 0.85;
    var t = 0.0;
    var hit = false;
    var hp = ro;
    for (var i = 0; i < 72; i = i + 1) {
      hp = ro + rd * t;
      var suv = w4_sphere_uv(normalize(hp + vec3<f32>(1e-6)));
      if (shape >= 1u) {
        let ap = abs(hp);
        if (ap.x > ap.y && ap.x > ap.z) { suv = vec2<f32>(hp.z * sign(hp.x), hp.y) * 0.5 + vec2<f32>(0.5); }
        else if (ap.y > ap.z) { suv = vec2<f32>(hp.x, hp.z * sign(hp.y)) * 0.5 + vec2<f32>(0.5); }
        else { suv = vec2<f32>(hp.x * sign(hp.z), hp.y) * 0.5 + vec2<f32>(0.5); }
        suv = clamp(suv, vec2<f32>(0.0), vec2<f32>(1.0));
      }
      let h = dot(sample_rgb(fract(suv * tile_scale)), vec3<f32>(0.2126, 0.7152, 0.0722)) * amount * 0.5;
      var base_sdf = length(hp) - base_r;
      if (shape >= 1u) {
        let bd = abs(hp) - vec3<f32>(base_r);
        base_sdf = length(max(bd, vec3<f32>(0.0))) + min(max(bd.x, max(bd.y, bd.z)), 0.0);
      }
      let d = base_sdf - h;
      if (d < 0.002) { hit = true; break; }
      t = t + max(d * 0.7, 0.005);
      if (t > 8.0) { break; }
    }
    if (!hit) {
      return vec4<f32>(fog_color, (1.0 - horizon_fade) * src.a);
    }
    let n_approx = normalize(hp + vec3<f32>(1e-6));
    var suv = w4_sphere_uv(n_approx);
    if (shape >= 1u) {
      let ap = abs(hp);
      if (ap.x > ap.y && ap.x > ap.z) { suv = vec2<f32>(hp.z * sign(hp.x), hp.y) * 0.5 + vec2<f32>(0.5); }
      else if (ap.y > ap.z) { suv = vec2<f32>(hp.x, hp.z * sign(hp.y)) * 0.5 + vec2<f32>(0.5); }
      else { suv = vec2<f32>(hp.x * sign(hp.z), hp.y) * 0.5 + vec2<f32>(0.5); }
      suv = clamp(suv, vec2<f32>(0.0), vec2<f32>(1.0));
    }
    let tex_col = sample_rgb(fract(suv * tile_scale));
    let light_dir = normalize(rot_mat * vec3<f32>(0.5, 0.7, 0.5));
    let diff = max(dot(n_approx, light_dir), 0.0);
    let spec = pow(max(dot(reflect(-light_dir, n_approx), -rd), 0.0), 32.0) * specular;
    var lit = tex_col * (ambient + diff * 0.85) + vec3<f32>(spec);
    let fog_factor = 1.0 - exp(-t * fog_distance * 0.3);
    lit = mix(lit, fog_color, fog_factor);
    lit = mix(lit, tex_col, source_mix);
    let fres = 1.0 - max(dot(n_approx, -rd), 0.0);
    let sil_alpha = 1.0 - smoothstep(0.7, 1.0, fres) * horizon_fade;
    return vec4<f32>(clamp(lit, vec3<f32>(0.0), vec3<f32>(1.0)), sil_alpha * src.a);
  }
  if (code == 150u) {
    // string-orb: bumped sphere with lat/lon/diagonal string lattice
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let radius = u.params0.x;
    let height = u.params0.y;
    let lat_count = u.params0.z;
    let lon_count = u.params0.w;
    let diag_count = u.params1.x;
    let slope = u.params1.y;
    let width = max(0.002, u.params1.z);
    let spin = u.params1.w;
    let tilt = u.params2.x;
    let flow = u.params2.y;
    let glow = u.params2.z;
    let glow_color = vec3<f32>(max(0.0, u.params3.y), max(0.0, u.params3.z), max(0.0, u.params3.w));
    let horizon_fade = clamp(p_or(u.params3.x, 0.7), 0.0, 1.0);
    let tile_scale = max(0.5, p_or(u.params2.w, 1.0));
    var p = (uv * 2.0 - vec2<f32>(1.0));
    p.x = p.x * (res.x / max(1.0, res.y));
    p.y = -p.y;
    let rot = w4_rot_y(time * spin) * w4_rot_x(tilt * 3.14159265 * 0.5);
    var ro = rot * vec3<f32>(0.0, 0.0, 2.8);
    var rd = rot * normalize(vec3<f32>(p, -1.8));
    var t = 0.0;
    var hit = false;
    var hp = ro;
    for (var i = 0; i < 72; i = i + 1) {
      hp = ro + rd * t;
      let dir0 = normalize(hp + vec3<f32>(1e-6));
      let suv0 = w4_sphere_uv(dir0);
      let h = dot(sample_rgb(fract(suv0 * tile_scale)), vec3<f32>(0.2126, 0.7152, 0.0722)) * height * 0.4;
      let d = length(hp) - (radius + h);
      if (d < 0.002) { hit = true; break; }
      t = t + max(d * 0.7, 0.005);
      if (t > 6.0) { break; }
    }
    if (!hit) {
      return vec4<f32>(glow_color * 0.05, (1.0 - horizon_fade) * src.a);
    }
    let n = normalize(hp + vec3<f32>(1e-6));
    let suv = w4_sphere_uv(n);
    let lat = 1.0 - smoothstep(width, width * 2.0, abs(fract(suv.y * lat_count) - 0.5));
    let lon = 1.0 - smoothstep(width, width * 2.0, abs(fract(suv.x * lon_count) - 0.5));
    var diag = 0.0;
    if (diag_count > 0.5) {
      diag = 1.0 - smoothstep(width, width * 2.0, abs(fract((suv.x + suv.y * slope + time * flow) * diag_count) - 0.5));
    }
    let strings = max(max(lat, lon), diag);
    let tex = sample_rgb(fract(suv * tile_scale));
    let rim = w4_fresnel(n, rd, 2.2);
    let col = tex * strings * amount + glow_color * (rim + strings * strings) * glow;
    let alpha = clamp(max(strings * 0.95, rim * horizon_fade) + horizon_fade * 0.05, 0.0, 1.0);
    return vec4<f32>(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)), alpha * src.a);
  }
  if (code == 151u) {
    // sphere-wireframe: bumped sphere with meridian/parallel wireframe
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let radius = u.params0.x;
    let height = u.params0.y;
    let meridians = u.params0.z;
    let parallels = u.params0.w;
    let width = max(0.002, u.params1.x);
    let spin = u.params1.y;
    let tilt = u.params1.z;
    let halo_glow = u.params1.w;
    let wire_color = vec3<f32>(u.params2.x, u.params2.y, u.params2.z);
    let fill_source = u.params2.w;
    let horizon_fade = clamp(p_or(u.params3.x, 0.7), 0.0, 1.0);
    let tile_scale = max(0.5, p_or(u.params3.y, 1.0));
    var p = (uv * 2.0 - vec2<f32>(1.0));
    p.x = p.x * (res.x / max(1.0, res.y));
    p.y = -p.y;
    let rot = w4_rot_y(time * spin) * w4_rot_x(tilt * 3.14159265 * 0.5);
    var ro = rot * vec3<f32>(0.0, 0.0, 2.8);
    var rd = rot * normalize(vec3<f32>(p, -1.7));
    var t = 0.0;
    var hit = false;
    var hp = ro;
    for (var i = 0; i < 72; i = i + 1) {
      hp = ro + rd * t;
      let dir0 = normalize(hp + vec3<f32>(1e-6));
      let suv0 = w4_sphere_uv(dir0);
      let h = dot(sample_rgb(fract(suv0 * tile_scale)), vec3<f32>(0.2126, 0.7152, 0.0722)) * height * 0.4;
      let d = length(hp) - (radius + h);
      if (d < 0.002) { hit = true; break; }
      t = t + max(d * 0.7, 0.005);
      if (t > 6.0) { break; }
    }
    if (!hit) {
      return vec4<f32>(wire_color * 0.04, (1.0 - horizon_fade) * src.a);
    }
    let n = normalize(hp + vec3<f32>(1e-6));
    let suv = w4_sphere_uv(n);
    let merid = 1.0 - smoothstep(width, width * 1.8, abs(fract(suv.x * meridians) - 0.5));
    let parll = 1.0 - smoothstep(width, width * 1.8, abs(fract(suv.y * parallels) - 0.5));
    let wire = max(merid, parll);
    let tex = sample_rgb(fract(suv * tile_scale));
    var fill = mix(wire_color * 0.15, tex * 0.5, fill_source);
    let light_dir = normalize(rot * vec3<f32>(0.5, 0.7, 0.5));
    let diff = max(dot(n, light_dir), 0.0);
    fill = fill * (0.4 + diff * 0.7);
    let rim = w4_fresnel(n, rd, 2.5);
    let col = mix(fill, wire_color, wire * amount) + wire_color * rim * halo_glow;
    let alpha = clamp(max(wire, max(rim * horizon_fade, fill_source * 0.5)), 0.0, 1.0);
    return vec4<f32>(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)), alpha * src.a);
  }
