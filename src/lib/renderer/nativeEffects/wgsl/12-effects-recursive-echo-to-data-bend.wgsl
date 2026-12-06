  if (code == 186u) {
    // ink-flow: colours carried along a moving stream until they run into each other
    let time = u.resolution_time.z;
    let flow_scale = max(0.25, u.params0.x);
    let speed = u.params0.y;
    let angle = u.params0.z * 0.01745329252;
    let stream = u.params0.w;
    let bleed = clamp(u.params1.x, 0.0, 1.0);
    let pigment = clamp(u.params1.y, 0.0, 1.0);
    let blend = clamp(u.params1.z, 0.0, 1.0);
    let aspect = u.resolution_time.x / max(u.resolution_time.y, 1.0);
    let downstream = vec2<f32>(cos(angle), sin(angle));
    let drift = downstream * time * speed * 0.25 + vec2<f32>(sin(time * speed * 0.13), cos(time * speed * 0.17)) * 0.4;
    var p = uv;
    var light = vec3<f32>(0.0);
    var dye = vec3<f32>(0.0);
    var total = 0.0;
    for (var i = 0; i < 24; i = i + 1) {
      let f = f32(i) / 23.0;
      let s = sample_rgb(clamp(p, vec2<f32>(0.0), vec2<f32>(1.0)));
      let w = mix(exp(-f * 3.0), 1.0, bleed);
      light = light + s * w;
      dye = dye + log(s + vec3<f32>(0.02)) * w;
      total = total + w;
      let np = vec2<f32>(p.x * aspect, p.y) * flow_scale - drift;
      let n0 = fbm2d(np);
      let nx = fbm2d(np + vec2<f32>(0.02, 0.0));
      let ny = fbm2d(np + vec2<f32>(0.0, 0.02));
      let swirl = vec2<f32>(-(ny - n0), nx - n0) / 0.02 * 2.4;
      var flow = swirl * (1.0 - stream * 0.6) + downstream * stream * 1.6;
      let strength = length(flow);
      if (strength > 3.0) { flow = flow * (3.0 / strength); }
      // Look upstream: what lands here was carried from there.
      p = p - vec2<f32>(flow.x / aspect, flow.y) * amount * 0.02;
    }
    let mixed = light / total;
    let stained = exp(dye / total) - vec3<f32>(0.02);
    let result = mix(mixed, stained, pigment);
    return vec4<f32>(clamp(mix(src.rgb, result, blend), vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 187u) {
    // block-corrupt: a damaged compressed video stream. A slice of
    // macroblocks fails at a random block and stays broken to the end of the
    // slice: the run smears the last good pixels across, copies picture from
    // the wrong place, or decodes to flat blocks with wrong colour and stray
    // DCT stripes. Healthy slices stay clean.
    let res = max(u.resolution_time.xy, vec2<f32>(1.0));
    let time = max(0.0, u.resolution_time.z);
    let speed = clamp(u.params0.x, 0.0, 3.0);
    // Block size is in 1080p pixels so a look holds at 4K.
    let bs = max(4.0, clamp(u.params0.y, 4.0, 128.0) * max(res.y / 1080.0, 0.25));
    let smear = clamp(u.params0.z, 0.0, 1.0);
    let run = clamp(u.params0.w, 0.0, 1.0);
    let color_fault = clamp(u.params1.x, 0.0, 1.0);
    let motion = clamp(u.params1.y, 0.0, 1.0);
    let audio = clamp(u.params1.z, 0.0, 1.5);
    let wet = clamp(u.params1.w, 0.0, 1.0);
    let salt = fx_seed_salt(u.params2.x);
    let intensity = clamp(amount + audio * 0.75, 0.0, 1.0);
    if (intensity <= 0.0001 || wet <= 0.0001) {
      return src;
    }
    let px = clamp(uv, vec2<f32>(0.0), vec2<f32>(0.99999)) * res;
    let cols = max(1u, u32(ceil(res.x / bs)));
    let cell = vec2<u32>(u32(px.x / bs), u32(px.y / bs));
    let in_block = (px - vec2<f32>(cell) * bs) / bs;
    // Slices run in raster order, Slice length sets how far a failure
    // spreads (half a row to six rows); each slice re-rolls on its own moment.
    let slice_len = max(2u, u32(f32(cols) * mix(0.5, 6.0, run)));
    let index = cell.y * cols + cell.x;
    let slice = index / slice_len;
    let pos = index % slice_len;
    let tick = u32(floor(time * speed * 5.0 + fx_hash2u(slice ^ salt, 0x51ed27u) * 4.0)) ^ salt;
    let failed = fx_hash2u(slice, tick) < intensity * 0.75;
    // Breaks come early more often than late, so most runs spill onto the
    // block rows below.
    let start_roll = fx_hash2u(slice ^ 0xa511e9b3u, tick);
    let start = u32(start_roll * start_roll * f32(slice_len) * 0.7);
    let in_run = failed && pos >= start;
    let lone = fx_hash3u(cell.x, cell.y, tick ^ 0x2545f491u) < intensity * 0.012;
    if (!in_run && !lone) {
      return src;
    }
    let start_index = select(index, slice * slice_len + start, in_run);
    let start_cell = vec2<u32>(start_index % cols, start_index / cols);
    let block_roll = fx_hash3u(cell.x, cell.y, tick ^ 0x1b873593u);
    // One failure kind per run (a decoder fails the same way along a
    // slice), picked by the Smear and Motion weights against flat blocks.
    let kind_roll = fx_hash2u(slice ^ 0x68bc21ebu, tick) * (smear + motion + 0.25);
    var result_rgb = color;
    // Coverage comes from wherever the broken block reads its picture, so a
    // run over a transparent area shows what it copied.
    var result_a = src.a;
    if (kind_roll < smear) {
      var smeared = src;
      if (cell.y == start_cell.y) {
        // The last good column, dragged across the run.
        let edge_x = max(0.0, f32(start_cell.x) * bs - 1.0);
        smeared = sample_clamped(vec2<f32>(edge_x + 0.5, px.y) / res);
      } else {
        // Wrapped onto the next block row: the line above drips down.
        let edge_y = max(0.0, f32(cell.y) * bs - 1.0);
        smeared = sample_clamped(vec2<f32>(px.x, edge_y + 0.5) / res);
      }
      result_a = smeared.a;
      result_rgb = smeared.rgb * (0.92 + 0.16 * block_roll);
    } else if (kind_roll < smear + motion) {
      // Wrong motion vector: the whole run shows picture from elsewhere,
      // a few blocks away, in half-block steps.
      let mv = vec2<f32>(
        floor((fx_hash2u(slice ^ 0x3c6ef372u, tick) - 0.5) * 12.0),
        floor((fx_hash2u(slice ^ 0xbb67ae85u, tick) - 0.5) * 6.0),
      ) * bs * 0.5 * (0.4 + motion);
      let jitter = (vec2<f32>(fx_hash2u(index, tick ^ 0x7f4a7c15u), fx_hash2u(index ^ 0x6a09e667u, tick)) - vec2<f32>(0.5)) * bs * 0.25;
      let src_at = clamp(px + mv + jitter, vec2<f32>(0.5), res - vec2<f32>(0.5));
      let moved = sample_clamped(src_at / res);
      result_rgb = moved.rgb;
      result_a = moved.a;
    } else {
      // Stuck DC: the run decodes to one flat colour, the average of the
      // block where it broke, with a small step at each block edge.
      let base = vec2<f32>(start_cell) * bs;
      let dc = (
        sample_clamped((base + vec2<f32>(0.25, 0.25) * bs) / res) +
        sample_clamped((base + vec2<f32>(0.75, 0.25) * bs) / res) +
        sample_clamped((base + vec2<f32>(0.25, 0.75) * bs) / res) +
        sample_clamped((base + vec2<f32>(0.75, 0.75) * bs) / res)
      ) * 0.25;
      result_rgb = dc.rgb * (0.95 + 0.1 * block_roll);
      result_a = dc.a;
    }
    // Colour faults hit whole runs; stripes land on some of their blocks.
    let fault_roll = select(block_roll, fx_hash2u(slice ^ 0x9b05688cu, tick), in_run);
    if (fault_roll < color_fault * 0.8) {
      // Colour faults in YCbCr: lost chroma turns green or magenta, and a
      // wrong coefficient leaves cosine stripes across the block.
      var ycc = vec3<f32>(
        dot(result_rgb, vec3<f32>(0.299, 0.587, 0.114)),
        dot(result_rgb, vec3<f32>(-0.169, -0.331, 0.5)),
        dot(result_rgb, vec3<f32>(0.5, -0.419, -0.081)),
      );
      let fault_kind = fault_roll / max(color_fault * 0.8, 0.001);
      if (fault_kind < 0.4) {
        ycc = vec3<f32>(ycc.x * 0.9, -0.16, -0.2);
      } else if (fault_kind < 0.7) {
        ycc = vec3<f32>(ycc.x, ycc.y * 0.3 + 0.17, ycc.z * 0.3 + 0.2);
      } else {
        ycc = vec3<f32>(ycc.x, ycc.z * 1.6, ycc.y * 1.6);
      }
      let fu = 1.0 + floor(fx_hash2u(index, tick ^ 0x510e527fu) * 7.0);
      let fv = floor(fx_hash2u(index ^ 0x1f83d9abu, tick) * 8.0);
      let dct = cos(3.14159265 * (2.0 * floor(in_block.x * 8.0) + 1.0) * fu / 16.0) *
        cos(3.14159265 * (2.0 * floor(in_block.y * 8.0) + 1.0) * fv / 16.0);
      ycc.x = ycc.x + dct * 0.24 * step(block_roll, 0.25 + color_fault * 0.5);
      result_rgb = vec3<f32>(
        ycc.x + 1.402 * ycc.z,
        ycc.x - 0.344 * ycc.y - 0.714 * ycc.z,
        ycc.x + 1.772 * ycc.y,
      );
    }
    return vec4<f32>(
      mix(color, clamp(result_rgb, vec3<f32>(0.0), vec3<f32>(1.0)), wet),
      mix(src.a, result_a, wet),
    );
  }
  if (code == 188u) {
    // data-bend: the picture read back as raw bytes with the wrong numbers.
    // Bands of lines are read with the wrong row length (the image slants
    // and wraps round), channels slip onto their neighbours' bytes, and bit
    // damage crushes and flips colour. Some bands repeat one line downward,
    // like a buffer that ran dry.
    let res = max(u.resolution_time.xy, vec2<f32>(1.0));
    let time = max(0.0, u.resolution_time.z);
    let speed = clamp(u.params0.x, 0.0, 3.0);
    let stride = clamp(u.params0.y, 0.0, 1.0);
    let band_size = clamp(u.params0.z, 0.0, 1.0);
    let slip = clamp(u.params0.w, 0.0, 1.0);
    let crush = clamp(u.params1.x, 0.0, 1.0);
    let audio = clamp(u.params1.y, 0.0, 1.5);
    let wet = clamp(u.params1.z, 0.0, 1.0);
    let salt = fx_seed_salt(u.params1.w);
    let intensity = clamp(amount + audio * 0.75, 0.0, 1.0);
    if (intensity <= 0.0001 || wet <= 0.0001) {
      return src;
    }
    let px = clamp(uv, vec2<f32>(0.0), vec2<f32>(0.99999)) * res;
    let band_h = max(2.0, mix(res.y / 40.0, res.y / 3.0, band_size));
    let band = u32(px.y / band_h);
    let tick = u32(floor(time * speed * 2.5 + fx_hash2u(band ^ salt, 0x3c6ef372u) * 3.0)) ^ salt;
    if (fx_hash2u(band, tick) >= intensity * 0.65) {
      return src;
    }
    let ly = px.y - f32(band) * band_h;
    // Stride error: each line is read d pixels further on than the last.
    // It slides slowly while the band holds.
    let d_seed = fx_hash2u(band ^ 0xb5297a4du, tick) - 0.5;
    let slide = sin(time * (0.35 + speed * 0.9) + f32((band + salt) % 64u) * 1.7) * 0.18;
    let d = (d_seed * 2.0 + slide) * stride * 3.5;
    let read_x = px.x + ly * d;
    // Running off the end of a line continues on the next one.
    let wraps = floor(read_x / res.x);
    var src_px = vec2<f32>(read_x - wraps * res.x, px.y + wraps);
    // Buffer ran dry: below a cut, one line repeats.
    let dry_roll = fx_hash2u(band ^ 0x68e31da4u, tick);
    if (dry_roll < 0.22) {
      let cut = band_h * (0.2 + 0.6 * fx_hash2u(band ^ 0x1b56c4e9u, tick));
      if (ly > cut) {
        src_px.y = f32(band) * band_h + cut;
      }
    }
    src_px.y = clamp(src_px.y, 0.5, res.y - 0.5);
    // Channel slip: red and blue read a few bytes off, wrapping round the
    // line; sometimes the bytes land a whole channel over.
    let slip_px = slip * res.x * 0.03 * (0.25 + fx_hash2u(band ^ 0x2545f491u, tick));
    let r_x = fract((src_px.x + slip_px) / res.x);
    let b_x = fract((src_px.x - slip_px) / res.x);
    // Alpha is read with the picture, so a slanted band over a transparent
    // area keeps its coverage.
    let tap_r = sample_clamped(vec2<f32>(r_x, src_px.y / res.y));
    let tap_g = sample_clamped(src_px / res);
    let tap_b = sample_clamped(vec2<f32>(b_x, src_px.y / res.y));
    let bent_a = max(tap_g.a, max(tap_r.a, tap_b.a));
    var rgb = vec3<f32>(tap_r.r, tap_g.g, tap_b.b);
    let rotate_roll = fx_hash2u(band ^ 0x7f4a7c15u, tick);
    if (rotate_roll < slip * 0.5) {
      rgb = select(rgb.brg, rgb.gbr, rotate_roll < slip * 0.25);
    }
    // Bit damage: drop low bits and flip high ones, one mask per band.
    let crush_roll = fx_hash2u(band ^ 0x9e3779b9u, tick);
    if (crush_roll < crush * 0.8) {
      let drop_bits = 1u + u32(crush * 4.0 * fx_hash2u(band ^ 0xc2b2ae35u, tick));
      let keep = 0xffu << drop_bits;
      let flips = fx_pcg(band ^ (tick * 2654435761u));
      let flip = vec3<u32>(flips & 0xe0u, (flips >> 8u) & 0xe0u, (flips >> 16u) & 0xe0u);
      let bytes = vec3<u32>(clamp(rgb, vec3<f32>(0.0), vec3<f32>(1.0)) * 255.0 + vec3<f32>(0.5));
      let damaged = (bytes & vec3<u32>(keep)) ^ select(vec3<u32>(0u), flip, vec3<bool>(crush_roll < crush * 0.45));
      rgb = vec3<f32>(damaged) / 255.0;
    }
    return vec4<f32>(mix(color, rgb, wet), mix(src.a, bent_a, wet));
  }
  if (code == 183u) {
    // recursive-echo: zoom+rotate+translate echo stack
    let depth = clamp(round(u.params0.x), 2.0, 16.0);
    let zoom = clamp(u.params0.y, 0.7, 1.1);
    let rotation_deg = u.params0.z;
    let hue_shift = u.params0.w;
    let offset_xy = vec2<f32>(u.params1.x, u.params1.y);
    let echo_mode = u32(round(u.params1.z));
    let fade_rate = clamp(amount, 0.05, 0.95);
    let rot = rotation_deg * 0.017453292;
    let cr = cos(rot); let sr = sin(rot);
    var p = uv;
    var acc = vec3<f32>(0.0);
    var total_weight = 0.0;
    let n = i32(depth);
    for (var i = 0; i < 16; i = i + 1) {
      if (i >= n) { break; }
      let fi = f32(i);
      let fade = pow(fade_rate, fi);
      var s = sample_rgb(clamp(p, vec2<f32>(0.0), vec2<f32>(1.0)));
      if (hue_shift > 0.0001) {
        s = hue_rotate(s, fi * hue_shift);
      }
      acc = acc + s * fade;
      total_weight = total_weight + fade;
      var d = (p - vec2<f32>(0.5)) * zoom;
      if (echo_mode == 1u && (i % 2) == 0) {
        // mirror echo: alternate iterations reflect through center
        d = -d;
      }
      var rot_i_c = cr;
      var rot_i_s = sr;
      if (echo_mode == 2u) {
        // spiral: rotation accumulates with depth
        let rot_i = rot * (1.0 + fi * 0.35);
        rot_i_c = cos(rot_i);
        rot_i_s = sin(rot_i);
      }
      d = vec2<f32>(d.x * rot_i_c - d.y * rot_i_s, d.x * rot_i_s + d.y * rot_i_c);
      p = vec2<f32>(0.5) + d + offset_xy;
    }
    return vec4<f32>(acc / max(total_weight, 0.001), src.a);
  }
  return src;
}
