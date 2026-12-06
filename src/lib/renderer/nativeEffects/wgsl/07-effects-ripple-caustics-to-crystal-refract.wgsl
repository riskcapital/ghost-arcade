  if (code == 104u) {
    // ripple-caustics: voronoi-ridge caustic light + refraction
    let time = u.resolution_time.z;
    let c_scale = max(0.5, u.params0.x);
    let speed = u.params0.y;
    let refraction = u.params0.z;
    let tint = vec3<f32>(u.params0.w, u.params1.x, u.params1.y);
    let c_mode = u32(round(u.params1.z));
    let p = uv * c_scale;
    let t = time * speed;
    var min_d1a = 9.0; var min_d2a = 9.0;
    var min_d1b = 9.0; var min_d2b = 9.0;
    let pb = p + vec2<f32>(17.3);
    let tb = t * 1.3 + 1.7;
    let ia = floor(p); let fa = fract(p);
    let ib = floor(pb); let fb = fract(pb);
    for (var y = -1; y <= 1; y = y + 1) {
      for (var x = -1; x <= 1; x = x + 1) {
        let g = vec2<f32>(f32(x), f32(y));
        var oa = vec2<f32>(hash21(ia + g), fract(sin(dot(ia + g, vec2<f32>(269.5, 183.3))) * 43758.5453));
        oa = vec2<f32>(0.5) + 0.5 * sin(t + 6.28 * oa);
        let ra = g + oa - fa;
        let da = dot(ra, ra);
        if (da < min_d1a) { min_d2a = min_d1a; min_d1a = da; } else if (da < min_d2a) { min_d2a = da; }
        var ob = vec2<f32>(hash21(ib + g), fract(sin(dot(ib + g, vec2<f32>(269.5, 183.3))) * 43758.5453));
        ob = vec2<f32>(0.5) + 0.5 * sin(tb + 6.28 * ob);
        let rb = g + ob - fb;
        let db = dot(rb, rb);
        if (db < min_d1b) { min_d2b = min_d1b; min_d1b = db; } else if (db < min_d2b) { min_d2b = db; }
      }
    }
    let c1 = sqrt(min_d2a) - sqrt(min_d1a);
    let c2 = sqrt(min_d2b) - sqrt(min_d1b);
    let c = pow(max(0.0, min(c1, c2)), 1.5) * amount;
    var s_uv = uv;
    if (refraction > 0.001) {
      s_uv = s_uv + vec2<f32>(c1 - c2, c2 - c1) * refraction * 0.04;
    }
    let base = sample_rgb(s_uv);
    let caust_color = tint * c;
    var result = base + caust_color;
    if (c_mode == 1u) {
      result = base + caust_color * 1.5;
    } else if (c_mode >= 2u) {
      result = vec3<f32>(1.0) - (vec3<f32>(1.0) - base) * (vec3<f32>(1.0) - caust_color);
    }
    return vec4<f32>(result, src.a);
  }
  if (code == 105u) {
    // shockwave: expanding refraction ring (looping or one-shot)
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let trigger_time = u.params0.x;
    let speed = max(0.1, u.params0.y);
    let ring_width = max(0.01, u.params0.z);
    let center = vec2<f32>(u.params0.w, u.params1.x);
    let chromatic = u.params1.y;
    let s_mode = u32(round(u.params1.z));
    var wave_time = time - floor(time * speed * 0.5) * (2.0 / speed);
    if (s_mode == 0u) {
      wave_time = time - floor(time / (2.0 / speed)) * (2.0 / speed);
    } else {
      wave_time = max(0.0, time - trigger_time);
    }
    let aspect = res.x / max(1.0, res.y);
    var d0 = uv - center;
    d0.x = d0.x * aspect;
    let r = length(d0);
    var dir = vec2<f32>(1.0, 0.0);
    if (r > 0.001) { dir = d0 / r; }
    dir.x = dir.x / aspect;
    let ring_r0 = wave_time * speed;
    let band0 = smoothstep(ring_width * 0.5, 0.0, abs(r - ring_r0));
    let base_off = dir * band0 * amount;
    var col = vec3<f32>(0.0);
    if (chromatic > 0.001) {
      let ring_rr = (wave_time + 0.05 * chromatic) * speed;
      let ring_rb = (wave_time - 0.05 * chromatic) * speed;
      let band_r = smoothstep(ring_width * 0.5, 0.0, abs(r - ring_rr));
      let band_b = smoothstep(ring_width * 0.5, 0.0, abs(r - ring_rb));
      col.r = sample_rgb(uv + dir * band_r * amount).r;
      col.g = sample_rgb(uv + base_off).g;
      col.b = sample_rgb(uv + dir * band_b * amount).b;
    } else {
      col = sample_rgb(uv + base_off);
    }
    return vec4<f32>(col, src.a);
  }
  if (code == 106u) {
    // droste-recursive: iterative zoom-rotate toward center
    let rotation_deg = u.params0.x;
    let iterations = u32(clamp(round(u.params0.y), 1.0, 12.0));
    let center = vec2<f32>(u.params0.z, u.params0.w);
    let frame_size = u.params1.x;
    let zoom = max(1.01, amount);
    var s_uv = uv;
    let ang = rotation_deg * 0.017453292;
    let ca = cos(ang); let sa = sin(ang);
    for (var i = 0u; i < 12u; i = i + 1u) {
      if (i >= iterations) { break; }
      var d = s_uv - center;
      let r = length(d - vec2<f32>(0.5) + center);
      if (r > frame_size) {
        d = d * zoom;
        d = vec2<f32>(d.x * ca - d.y * sa, d.x * sa + d.y * ca);
        s_uv = center + d;
      }
    }
    let droste = sample_rgb(clamp(s_uv, vec2<f32>(0.0), vec2<f32>(1.0)));
    return vec4<f32>(droste, src.a);
  }
  if (code == 107u) {
    // slit-scan: sweeping displacement bands
    let time = u.resolution_time.z;
    let s_mode = u32(round(u.params0.x));
    let pattern = u32(round(u.params0.y));
    let speed = u.params0.z;
    let chroma_split = u.params0.w;
    var col = vec3<f32>(0.0);
    for (var ch = 0; ch < 3; ch = ch + 1) {
      var phase_shift = 0.0;
      if (chroma_split > 0.001) {
        if (ch == 0) { phase_shift = 0.3 * chroma_split; }
        if (ch == 2) { phase_shift = -0.3 * chroma_split; }
      }
      let coord = select(uv.y, uv.x, s_mode == 1u);
      let t = time * speed + phase_shift;
      var p = coord + t * 0.3;
      if (pattern == 1u) {
        p = sin(coord * 8.0 + t * 2.0);
      } else if (pattern >= 2u) {
        p = (fx_hash_key(vec2<f32>(floor(coord * 50.0) + floor(t * 8.0), 0.0), 0.0, 0x18u) - 0.5) * 2.0;
      }
      var off = vec2<f32>(0.0);
      if (s_mode == 0u) {
        off.x = p * amount * 0.3;
      } else if (s_mode == 1u) {
        off.y = p * amount * 0.3;
      } else if (s_mode == 2u) {
        let d = uv - vec2<f32>(0.5);
        let r = length(d);
        var dir = vec2<f32>(1.0, 0.0);
        if (r > 0.001) { dir = d / r; }
        off = dir * p * amount * 0.3;
      } else {
        off.x = (uv.y - 0.5) * amount * 0.5;
        off.y = sin(t + uv.x * 6.28) * amount * 0.1;
      }
      let s = sample_rgb(uv + off);
      if (ch == 0) { col.r = s.r; }
      if (ch == 1) { col.g = s.g; }
      if (ch == 2) { col.b = s.b; }
      if (chroma_split <= 0.001) { col = s; break; }
    }
    return vec4<f32>(col, src.a);
  }
  if (code == 108u) {
    // fractal-warp: fbm/ridged domain warp
    let time = u.resolution_time.z;
    let w_scale = max(0.1, u.params0.x);
    let octaves = u32(clamp(round(u.params0.y), 1.0, 6.0));
    let speed = u.params0.z;
    let chromatic = u.params0.w;
    let w_mode = u32(round(u.params1.x));
    let t = time * speed * 0.2;
    var col = vec3<f32>(0.0);
    for (var ch = 0; ch < 3; ch = ch + 1) {
      var chroma_shift = 0.0;
      if (chromatic > 0.001) {
        if (ch == 0) { chroma_shift = chromatic * 0.5; }
        if (ch == 2) { chroma_shift = -chromatic * 0.5; }
      }
      let p = uv * w_scale + vec2<f32>(t + chroma_shift);
      var nx = 0.0; var ny = 0.0;
      var fx = 0.0; var fy = 0.0; var rx = 0.0; var ry = 0.0;
      var amp = 0.5;
      var pp = p;
      var pq = p + vec2<f32>(31.7);
      for (var i = 0u; i < 6u; i = i + 1u) {
        if (i >= octaves) { break; }
        let n1 = value_noise2d(pp);
        let n2 = value_noise2d(pq);
        fx = fx + n1 * amp;
        fy = fy + n2 * amp;
        rx = rx + (1.0 - abs(n1 - 0.5) * 2.0) * amp;
        ry = ry + (1.0 - abs(n2 - 0.5) * 2.0) * amp;
        pp = pp * 2.0;
        pq = pq * 2.0;
        amp = amp * 0.5;
      }
      if (w_mode == 0u) {
        nx = fx - 0.5; ny = fy - 0.5;
      } else if (w_mode == 1u) {
        nx = rx - 0.5; ny = ry - 0.5;
      } else {
        nx = (fx + rx) * 0.5 - 0.5; ny = (fy + ry) * 0.5 - 0.5;
      }
      let off = vec2<f32>(nx, ny) * amount * 0.1;
      let s = sample_rgb(uv + off);
      if (ch == 0) { col.r = s.r; }
      if (ch == 1) { col.g = s.g; }
      if (ch == 2) { col.b = s.b; }
      if (chromatic <= 0.001) { col = s; break; }
    }
    return vec4<f32>(col, src.a);
  }
  if (code == 109u) {
    // fluid-distort: curl-noise flow displacement
    let time = u.resolution_time.z;
    let f_scale = max(0.1, u.params0.x);
    let speed = u.params0.y;
    let turbulence = u.params0.z;
    let f_mode = u32(round(u.params0.w));
    let p = uv * f_scale + vec2<f32>(time * speed * 0.1);
    let e = 0.05;
    var c = vec2<f32>(
      value_noise2d(p + vec2<f32>(0.0, e)) - value_noise2d(p - vec2<f32>(0.0, e)),
      -(value_noise2d(p + vec2<f32>(e, 0.0)) - value_noise2d(p - vec2<f32>(e, 0.0)))
    );
    if (turbulence > 0.001) {
      let p2 = p * 2.0 + vec2<f32>(13.7);
      let c2 = vec2<f32>(
        value_noise2d(p2 + vec2<f32>(0.0, e)) - value_noise2d(p2 - vec2<f32>(0.0, e)),
        -(value_noise2d(p2 + vec2<f32>(e, 0.0)) - value_noise2d(p2 - vec2<f32>(e, 0.0)))
      );
      c = c + c2 * turbulence * 0.5;
    }
    var off = c * amount * 0.1;
    if (f_mode == 1u) {
      let d = uv - vec2<f32>(0.5);
      off = (c + normalize(d + vec2<f32>(1e-6)) * 0.3) * amount * 0.08;
    } else if (f_mode >= 2u) {
      off = clamp(c, vec2<f32>(-0.5), vec2<f32>(0.5)) * amount * 0.15;
    }
    return vec4<f32>(sample_rgb(uv + off), src.a);
  }
  if (code == 110u) {
    // wormhole: twist + pull toward center
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let center = vec2<f32>(u.params0.y, u.params0.z);
    let twist = u.params0.w;
    let chromatic = u.params1.x;
    let anim_speed = u.params1.y;
    let aspect = res.x / max(1.0, res.y);
    var col = vec3<f32>(0.0);
    for (var ch = 0; ch < 3; ch = ch + 1) {
      var chroma_shift = 0.0;
      if (chromatic > 0.001) {
        if (ch == 0) { chroma_shift = chromatic * 0.1; }
        if (ch == 2) { chroma_shift = -chromatic * 0.1; }
      }
      var d = uv - center;
      d.x = d.x * aspect;
      var r = length(d);
      var ang = atan2(d.y, d.x);
      ang = ang + twist / max(0.05, r) + time * anim_speed * 0.3 + chroma_shift;
      r = r * mix(1.0, 0.5 + 0.5 * (r * r), amount);
      d = vec2<f32>(cos(ang), sin(ang)) * r;
      d.x = d.x / aspect;
      let s_uv = clamp(center + d, vec2<f32>(0.0), vec2<f32>(1.0));
      let s = sample_rgb(s_uv);
      if (ch == 0) { col.r = s.r; }
      if (ch == 1) { col.g = s.g; }
      if (ch == 2) { col.b = s.b; }
      if (chromatic <= 0.001) { col = s; break; }
    }
    return vec4<f32>(col, src.a);
  }
  if (code == 111u) {
    // vhs-full-deck: tracking + head switch + chroma bleed + dropouts + noise
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let head_switch = u.params0.x;
    let chroma_bleed = u.params0.y;
    let dropouts = u.params0.z;
    let tape_noise = u.params0.w;
    let scanlines_amt = u.params1.x;
    let color_bleed = u.params1.y;
    let saturation = u.params1.z;
    let tracking_jump = u.params1.w;
    let v_mode = u32(round(u.params2.x));
    var mode_boost = 1.0;
    if (v_mode == 1u) { mode_boost = 1.3; }
    if (v_mode >= 2u) { mode_boost = 1.8; }
    var s_uv = uv;
    s_uv.x = s_uv.x + sin(uv.y * 30.0 + time * 2.0) * 0.005 * amount * mode_boost;
    if (tracking_jump > 0.001) {
      let jump = step(0.97, fx_hash_key(vec2<f32>(0.0), floor(time * 4.0), 0x19u)) * tracking_jump;
      if (s_uv.y < 0.4) { s_uv.x = s_uv.x + jump * 0.05; }
    }
    let head_band = smoothstep(0.05, 0.0, s_uv.y) * head_switch * mode_boost;
    if (head_band > 0.01) {
      s_uv.x = s_uv.x + (fx_hash_key(vec2<f32>(floor(s_uv.y * res.y), 0.0), floor(time * 8.0), 0x1au) - 0.5) * 0.04;
    }
    let cb = chroma_bleed * mode_boost * 0.04;
    var col = vec3<f32>(
      sample_rgb(s_uv + vec2<f32>(cb, 0.0)).r,
      sample_rgb(s_uv).g,
      sample_rgb(s_uv - vec2<f32>(cb, 0.0)).b
    );
    if (color_bleed > 0.001) {
      let bleed = color_bleed * mode_boost;
      col.r = mix(col.r, sample_rgb(s_uv + vec2<f32>(0.02 * bleed, 0.0)).r, 0.4);
    }
    let l = luma(col);
    col = mix(vec3<f32>(l), col, saturation);
    if (tape_noise > 0.001) {
      let n = (fx_hash_key(floor(uv * res), floor(time * 60.0), 0x1bu) - 0.5) * tape_noise * mode_boost * 0.4;
      col = col + vec3<f32>(n);
    }
    if (scanlines_amt > 0.001) {
      let sl = sin(s_uv.y * 800.0) * 0.5 + 0.5;
      col = col * mix(1.0, sl * 0.6 + 0.4, scanlines_amt * mode_boost);
    }
    if (dropouts > 0.001) {
      let y_b = floor(s_uv.y * 60.0);
      let drop = step(0.93, fx_hash_key(vec2<f32>(y_b, 0.0), floor(time * 6.0), 0x1cu));
      col = col + vec3<f32>(drop * dropouts * mode_boost * 0.6);
    }
    col = col + vec3<f32>(head_band * 0.5);
    return vec4<f32>(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 112u) {
    // topo-warp: luma contour bands with displacement + line overlay
    let res = u.resolution_time.xy;
    let contour_count = max(1.0, u.params0.x);
    let contour_width = u.params0.y;
    let chromatic_edge = u.params0.z;
    let line_color = vec3<f32>(u.params0.w, u.params1.x, u.params1.y);
    let shadow_ridges = u.params1.z;
    let texel = 1.0 / max(res, vec2<f32>(2.0));
    let l = luma(src.rgb);
    let l_e = luma(sample_rgb(uv + texel * vec2<f32>(1.0, 0.0)));
    let l_n = luma(sample_rgb(uv + texel * vec2<f32>(0.0, 1.0)));
    let grad = vec2<f32>(l_e - l, l_n - l);
    let band_pos = fract(l * contour_count);
    let ridge = smoothstep(contour_width * 5.0, 0.0, abs(band_pos - 0.5));
    let disp = grad * ridge * amount * 0.3;
    var col = vec3<f32>(0.0);
    if (chromatic_edge > 0.001) {
      col.r = sample_rgb(uv + disp * (1.0 + chromatic_edge * 0.5)).r;
      col.g = sample_rgb(uv + disp).g;
      col.b = sample_rgb(uv + disp * (1.0 - chromatic_edge * 0.5)).b;
    } else {
      col = sample_rgb(uv + disp);
    }
    if (shadow_ridges > 0.001) {
      let side = step(0.5, band_pos);
      col = col * (1.0 - side * ridge * shadow_ridges * 0.5);
    }
    let result = col + line_color * ridge;
    return vec4<f32>(clamp(result, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 113u) {
    // strobe-sequencer: BPM step-gated flash/invert/tint/zoom
    let time = u.resolution_time.z;
    let bpm = max(1.0, u.params0.x);
    let steps = clamp(round(u.params0.y), 1.0, 16.0);
    let pattern = u.params0.z;
    let s_mode = u32(round(u.params0.w));
    let tint = vec3<f32>(u.params1.x, u.params1.y, u.params1.z);
    let swing = u.params1.w;
    let beat_len = 60.0 / bpm;
    let step_len = beat_len / steps * 4.0;
    let step_f = (time / step_len) - floor(time / step_len / steps) * steps;
    let step_idx = floor(step_f);
    var frac_part = fract(step_f);
    if (floor(step_idx * 0.5) * 2.0 != step_idx) {
      frac_part = clamp(frac_part - swing, 0.0, 1.0);
    }
    let bit_val = floor(pattern / exp2(step_idx)) - floor(floor(pattern / exp2(step_idx)) * 0.5) * 2.0;
    var gate = 0.0;
    if (bit_val > 0.5 && frac_part < 0.5) { gate = 1.0; }
    var result = src.rgb;
    if (s_mode == 0u) {
      result = mix(src.rgb, src.rgb + tint * amount, gate);
    } else if (s_mode == 1u) {
      result = mix(src.rgb, vec3<f32>(1.0) - src.rgb, gate * amount);
    } else if (s_mode == 2u) {
      result = mix(src.rgb, src.rgb * tint + tint * 0.4, gate * amount);
    } else {
      let d = uv - vec2<f32>(0.5);
      let zoom = 1.0 + gate * amount * 0.1;
      let s_uv = clamp(vec2<f32>(0.5) + d / zoom, vec2<f32>(0.0), vec2<f32>(1.0));
      result = sample_rgb(s_uv);
    }
    return vec4<f32>(clamp(result, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 114u) {
    // mirror-shards: voronoi/hex/tri cells sampled with per-shard rotation
    let time = u.resolution_time.z;
    let shards = max(2.0, u.params0.x);
    let rotation_deg = u.params0.y;
    let chromatic = u.params0.z;
    let m_mode = u32(round(u.params0.w));
    let ms_delay = clamp(u.params1.x, 0.0, 1.0);
    var cell_id = vec2<f32>(0.0);
    var cell_center = vec2<f32>(0.5);
    var cell_uv = vec2<f32>(0.0);
    if (m_mode == 0u) {
      let p = uv * shards;
      let i = floor(p); let f = fract(p);
      var min_d = 9.0;
      for (var y = -1; y <= 1; y = y + 1) {
        for (var x = -1; x <= 1; x = x + 1) {
          let g = vec2<f32>(f32(x), f32(y));
          let o = vec2<f32>(hash21(i + g), hash21(i + g + vec2<f32>(13.7)));
          let r = g + o - f;
          let d = dot(r, r);
          if (d < min_d) { min_d = d; cell_id = i + g; cell_uv = r; }
        }
      }
      cell_center = (cell_id + vec2<f32>(0.5)) / shards;
    } else if (m_mode == 1u) {
      var q = vec2<f32>(uv.x * 1.1547, uv.y) * shards;
      q.x = q.x + 0.5 * floor(q.y);
      let i = floor(q);
      cell_id = vec2<f32>(i.x - floor(i.y / 2.0), i.y);
      cell_center = (cell_id + vec2<f32>(0.5)) / shards;
      cell_uv = fract(q) - vec2<f32>(0.5);
    } else {
      let p = uv * shards;
      cell_id = floor(p);
      cell_center = (cell_id + vec2<f32>(0.5)) / shards;
      cell_uv = fract(p) - vec2<f32>(0.5);
    }
    var ang = (hash21(cell_id) - 0.5) * rotation_deg * 0.017453292;
    ang = ang + time * 0.1 * (hash21(cell_id + vec2<f32>(7.3)) - 0.5);
    let ca = cos(ang); let sa = sin(ang);
    let s_uv = clamp(cell_center + vec2<f32>(cell_uv.x * ca - cell_uv.y * sa, cell_uv.x * sa + cell_uv.y * ca) * amount, vec2<f32>(0.0), vec2<f32>(1.0));
    var col = vec3<f32>(0.0);
    if (chromatic > 0.001) {
      let cd = vec2<f32>(chromatic * 0.005, 0.0);
      col.r = sample_rgb(s_uv + cd).r;
      col.g = sample_rgb(s_uv).g;
      col.b = sample_rgb(s_uv - cd).b;
    } else {
      col = sample_rgb(s_uv);
    }
    if (ms_delay > 0.001) {
      // echo of the shard field from a moment ago
      var ang_d = (hash21(cell_id) - 0.5) * rotation_deg * 0.017453292;
      ang_d = ang_d + (time - 0.45) * 0.1 * (hash21(cell_id + vec2<f32>(7.3)) - 0.5);
      let ca2 = cos(ang_d); let sa2 = sin(ang_d);
      let s_uv2 = clamp(cell_center + vec2<f32>(cell_uv.x * ca2 - cell_uv.y * sa2, cell_uv.x * sa2 + cell_uv.y * ca2) * amount, vec2<f32>(0.0), vec2<f32>(1.0));
      col = mix(col, max(col, sample_rgb(s_uv2)), ms_delay * 0.6);
    }
    return vec4<f32>(col, src.a);
  }
  if (code == 115u) {
    // rorschach-mirror: fold mirror + ink threshold
    let time = u.resolution_time.z;
    let r_mode = u32(round(u.params0.x));
    let fluid_edges = u.params0.y;
    let ink_tint = vec3<f32>(u.params0.z, u.params0.w, u.params1.x);
    let bg = vec3<f32>(u.params1.y, u.params1.z, u.params1.w);
    let mix_original = u.params2.x;
    var s_uv = uv;
    let wobble = fluid_edges * (value_noise2d(uv * 8.0 + vec2<f32>(time * 0.5)) - 0.5) * 0.04;
    if (r_mode == 0u || r_mode == 2u || r_mode == 3u) {
      if (s_uv.x > 0.5 + wobble) { s_uv.x = 1.0 - s_uv.x; }
    }
    if (r_mode == 1u || r_mode == 2u || r_mode == 3u) {
      if (s_uv.y > 0.5 + wobble) { s_uv.y = 1.0 - s_uv.y; }
    }
    if (r_mode == 3u) {
      if (s_uv.x > s_uv.y) { s_uv = vec2<f32>(s_uv.y, s_uv.x); }
    }
    let mirrored = sample_rgb(clamp(s_uv, vec2<f32>(0.0), vec2<f32>(1.0)));
    let ink = smoothstep(amount, 1.0, luma(mirrored));
    let ink_color = mix(bg, ink_tint, ink);
    let result = mix(ink_color, src.rgb, mix_original);
    return vec4<f32>(result, src.a);
  }
  if (code == 116u) {
    // glitch-quilt: tile shuffle + per-tile rotation + chroma split
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let tile_size = max(4.0, u.params0.x);
    let rotate_amount = u.params0.y;
    let chroma_split = u.params0.z;
    let trigger_rate = u.params0.w;
    let gq_mode = u32(round(u.params1.x));
    let gq_delay = clamp(u.params1.y, 0.0, 1.0);
    let cell = floor(uv * res / tile_size);
    let cell_origin = cell * tile_size / res;
    let cell_size = vec2<f32>(tile_size) / res;
    let cell_uv = (uv - cell_origin) / cell_size;
    let t = floor(time * trigger_rate * 2.0);
    let h = fx_hash_key(cell, t, 0x20u);
    let h2 = fx_hash_key(cell, t, 0x21u);
    var src_cell = cell;
    if (gq_mode == 1u) {
      // swap: adjacent tile pairs exchange places
      let pair_base = vec2<f32>(floor(cell.x / 2.0), cell.y);
      if (fx_hash_key(pair_base, t, 0x25u) < amount) {
        src_cell.x = cell.x + select(-1.0, 1.0, (cell.x - 2.0 * floor(cell.x / 2.0)) < 0.5);
      }
    } else if (gq_mode == 2u) {
      // mosh: tiles drift by a small random offset instead of teleporting
      if (h < amount) {
        let drift = (vec2<f32>(fx_hash_key(cell, t, 0x22u), fx_hash_key(cell, t, 0x23u)) - vec2<f32>(0.5)) * 5.0;
        src_cell = cell + floor(drift);
      }
    } else if (h < amount) {
      src_cell.x = floor(fx_hash_key(cell, t, 0x22u) * res.x / tile_size);
      src_cell.y = floor(fx_hash_key(cell, t, 0x23u) * res.y / tile_size);
    }
    var s_uv = cell_uv;
    if (h2 < rotate_amount) {
      let rot = u32(fx_hash_key(cell, t, 0x24u) * 4.0);
      if (rot == 1u) { s_uv = vec2<f32>(s_uv.y, 1.0 - s_uv.x); }
      else if (rot == 2u) { s_uv = vec2<f32>(1.0 - s_uv.x, 1.0 - s_uv.y); }
      else if (rot == 3u) { s_uv = vec2<f32>(1.0 - s_uv.y, s_uv.x); }
    }
    let final_uv = clamp((src_cell * tile_size + s_uv * tile_size) / res, vec2<f32>(0.0), vec2<f32>(1.0));
    var col = vec3<f32>(0.0);
    if (chroma_split > 0.001) {
      let cd = vec2<f32>(chroma_split * 0.005, 0.0);
      col.r = sample_rgb(final_uv + cd).r;
      col.g = sample_rgb(final_uv).g;
      col.b = sample_rgb(final_uv - cd).b;
    } else {
      col = sample_rgb(final_uv);
    }
    if (gq_delay > 0.001) {
      // ghost of the previous shuffle step
      let tp = t - 1.0;
      var prev_cell = cell;
      if (fx_hash_key(cell, tp, 0x20u) < amount) {
        prev_cell.x = floor(fx_hash_key(cell, tp, 0x22u) * res.x / tile_size);
        prev_cell.y = floor(fx_hash_key(cell, tp, 0x23u) * res.y / tile_size);
      }
      let prev_uv = clamp((prev_cell * tile_size + cell_uv * tile_size) / res, vec2<f32>(0.0), vec2<f32>(1.0));
      col = mix(col, sample_rgb(prev_uv), gq_delay * 0.5);
    }
    return vec4<f32>(col, src.a);
  }
  if (code == 117u) {
    // poster-tear: torn-poster reveal with ragged edge + glow
    let angle_deg = u.params0.x;
    let tear_jitter = u.params0.y;
    let shift_below = u.params0.z;
    let offset_xy = vec2<f32>(u.params0.w, u.params1.x);
    let tear_glow = u.params1.y;
    let p_mode = u32(round(u.params1.z));
    let ang = angle_deg * 0.017453292;
    let dir = vec2<f32>(cos(ang), sin(ang));
    let norm = vec2<f32>(-dir.y, dir.x);
    let d = uv - vec2<f32>(0.5);
    let dist_to_line = dot(d, norm);
    let jit = tear_jitter * (value_noise2d(uv * 30.0) - 0.5) * 0.05;
    var teared = step(amount - 0.5, dist_to_line + jit);
    if (p_mode == 1u) {
      teared = step(amount * 0.7, length(d) + jit);
    } else if (p_mode >= 2u) {
      let ad = abs(d);
      teared = step(amount * 0.5, max(ad.x, ad.y) + jit);
    }
    let below_uv = clamp(uv + offset_xy * shift_below, vec2<f32>(0.0), vec2<f32>(1.0));
    let above = src.rgb;
    let below = sample_rgb(below_uv) * 0.7;
    var result = mix(above, below, 1.0 - teared);
    if (tear_glow > 0.001) {
      let edge = smoothstep(0.04, 0.0, abs(dist_to_line - (amount - 0.5)));
      result = result + vec3<f32>(1.0, 0.95, 0.7) * edge * tear_glow;
    }
    return vec4<f32>(clamp(result, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 118u) {
    // paint-peel: noise-field peel reveal with curl shading
    let time = u.resolution_time.z;
    let p_scale = max(0.5, u.params0.x);
    let luma_bias = u.params0.y;
    let curl_amt = u.params0.z;
    let shadow_amt = u.params0.w;
    let bg = vec3<f32>(u.params1.x, u.params1.y, u.params1.z);
    let p_mode = u32(round(u.params1.w));
    let p = uv * p_scale;
    var field = fbm2d(p + vec2<f32>(time * 0.05));
    if (p_mode == 1u) {
      field = cellular2d(p);
    } else if (p_mode >= 2u) {
      field = abs(fbm2d(p) - fbm2d(p + vec2<f32>(13.7))) * 4.0;
    }
    let l = luma(src.rgb);
    let luma_weight = mix(l, 1.0 - l, luma_bias);
    let peel = step(field, amount * luma_weight + 0.1);
    let lift = smoothstep(amount - 0.05, amount + 0.05, field) * curl_amt;
    var above = src.rgb * (1.0 - lift * 0.4);
    let shadow_edge = smoothstep(0.05, 0.0, abs(field - amount));
    above = above * (1.0 - shadow_edge * shadow_amt * 0.6);
    let result = mix(above, bg, peel);
    return vec4<f32>(result, src.a);
  }
  if (code == 119u) {
    // liquid-glass: moving refraction blobs with specular + caustics
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let blobs = clamp(round(u.params0.x), 1.0, 8.0);
    let blob_size = max(0.02, u.params0.y);
    let chromatic = u.params0.z;
    let specular = u.params0.w;
    let caustic_amount = u.params1.x;
    let speed = u.params1.y;
    let tint = vec3<f32>(u.params1.z, u.params1.w, u.params2.x);
    let aspect = res.x / max(1.0, res.y);
    var field = 0.0;
    var grad = vec2<f32>(0.0);
    for (var i = 0u; i < 8u; i = i + 1u) {
      if (f32(i) >= blobs) { break; }
      let fi = f32(i);
      let c = vec2<f32>(
        0.5 + 0.35 * sin(time * speed * 0.3 + fi * 1.7),
        0.5 + 0.35 * cos(time * speed * 0.4 + fi * 2.3)
      );
      var d = uv - c;
      d.x = d.x * aspect;
      let r = length(d);
      let w = exp(-r * r / (blob_size * blob_size));
      field = field + w;
      grad = grad - d * w / (blob_size * blob_size) * 2.0;
    }
    let blob = smoothstep(0.7, 1.3, field);
    let refract_dir = -grad * amount * 0.04;
    var col = vec3<f32>(0.0);
    if (chromatic > 0.001) {
      col.r = sample_rgb(uv + refract_dir * (1.0 + chromatic * 0.5)).r;
      col.g = sample_rgb(uv + refract_dir).g;
      col.b = sample_rgb(uv + refract_dir * (1.0 - chromatic * 0.5)).b;
    } else {
      col = sample_rgb(uv + refract_dir);
    }
    col = col * mix(vec3<f32>(1.0), tint, blob * 0.5);
    if (specular > 0.001) {
      let n = normalize(vec3<f32>(grad, 1.0));
      let l_dir = normalize(vec3<f32>(-0.4, -0.6, 0.6));
      let spec = pow(max(0.0, dot(n, l_dir)), 32.0);
      col = col + vec3<f32>(spec) * specular * blob * 1.5;
    }
    if (caustic_amount > 0.001) {
      let caust = (1.0 - blob) * (sin(field * 30.0 + time) * 0.5 + 0.5);
      col = col + vec3<f32>(caustic_amount) * tint * caust * 0.4;
    }
    return vec4<f32>(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 120u) {
    // crystal-refract: voronoi/hex facets refracting toward cell centers
    let time = u.resolution_time.z;
    let c_scale = max(0.5, u.params0.x);
    let sparkle = u.params0.y;
    let edge_glow = u.params0.z;
    let tint = vec3<f32>(u.params0.w, u.params1.x, u.params1.y);
    let c_mode = u32(round(u.params1.z));
    let p = uv * c_scale;
    var cell_center = vec2<f32>(0.5);
    var min_d = 9.0;
    var second_d = 9.0;
    if (c_mode == 0u) {
      let i = floor(p); let f = fract(p);
      var best = vec2<f32>(0.0);
      for (var y = -1; y <= 1; y = y + 1) {
        for (var x = -1; x <= 1; x = x + 1) {
          let g = vec2<f32>(f32(x), f32(y));
          var o = vec2<f32>(hash21(i + g), hash21(i + g + vec2<f32>(13.7)));
          o = vec2<f32>(0.5) + 0.45 * sin(time * 0.4 + 6.28 * o);
          let r = g + o - f;
          let d = dot(r, r);
          if (d < min_d) { second_d = min_d; min_d = d; best = i + g; }
          else if (d < second_d) { second_d = d; }
        }
      }
      cell_center = (best + vec2<f32>(0.5)) / c_scale;
    } else {
      var q = vec2<f32>(p.x * 1.1547, p.y);
      q.x = q.x + 0.5 * floor(q.y);
      let i = floor(q);
      cell_center = (vec2<f32>(i.x - floor(i.y / 2.0), i.y) + vec2<f32>(0.5)) / vec2<f32>(c_scale * 1.1547, c_scale);
      let f = fract(q) - vec2<f32>(0.5);
      min_d = dot(f, f);
      second_d = min_d + 0.3;
    }
    let dir = uv - cell_center;
    let s_uv = clamp(uv - dir * amount, vec2<f32>(0.0), vec2<f32>(1.0));
    var col = sample_rgb(s_uv);
    let edge = smoothstep(0.04, 0.0, sqrt(second_d) - sqrt(min_d));
    col = col + tint * edge * edge_glow;
    if (sparkle > 0.001) {
      let d_center = length(uv - cell_center);
      let spark = step(1.0 - sparkle * 0.3, hash21(floor(cell_center * 100.0)));
      col = col + vec3<f32>(1.0) * smoothstep(0.04, 0.0, d_center) * spark * sparkle;
    }
    return vec4<f32>(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
