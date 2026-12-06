  if (code == 85u) {
    // CIRCUIT BOARD — traces and pads etched from the image, signal pulses.
    let sp = uv * u.resolution_time.xy / max(6.0, 18.0 - amount);
    let cid = floor(sp);
    let f = fract(sp);
    let l = luma(sample_rgb((cid + 0.5) * max(6.0, 18.0 - amount) / u.resolution_time.xy));
    let h = hash21(cid);
    var trace = 0.0;
    if (h < 0.4) { trace = step(abs(f.y - 0.5), 0.08); }
    else if (h < 0.8) { trace = step(abs(f.x - 0.5), 0.08); }
    else { trace = step(abs(f.x - f.y), 0.11); }
    trace *= step(0.25, l);
    let pad = smoothstep(0.16, 0.10, length(f - 0.5)) * step(0.55, l);
    let pulse = pow(fract1(h * 7.0 - u.resolution_time.z * (0.4 + h)), 8.0);
    let board = vec3<f32>(0.02, 0.10, 0.05) + color * 0.08;
    let copper = vec3<f32>(0.75, 0.55, 0.25) * (0.5 + l);
    let glow = vec3<f32>(0.3, 1.0, 0.55) * pulse * 1.6;
    return vec4<f32>(board + copper * max(trace, pad) + glow * trace, src.a);
  }
  if (code == 86u) {
    // STAINED GLASS - voronoi panes, lead came, angled light.
    // Generic family slots: params0.x = amount2 (lead width), params0.y =
    // amount3 (saturation). amount = cell count.
    let lead_thick = mix(0.02, 0.22, clamp(u.params0.x, 0.0, 1.0));
    let sat_boost = clamp(u.params0.y, 0.0, 1.0) * 1.5;
    let cell_scale = (3.0 + amount * 5.0) * vec2<f32>(u.resolution_time.x / u.resolution_time.y, 1.0);
    let sp = uv * cell_scale;
    let i = floor(sp);
    let f = fract(sp);
    var md = 8.0; var md2 = 8.0; var mc = vec2<f32>(0.0);
    for (var yy = -1; yy <= 1; yy = yy + 1) {
      for (var xx = -1; xx <= 1; xx = xx + 1) {
        let g = vec2<f32>(f32(xx), f32(yy));
        let o = vec2<f32>(hash21(i + g), hash21(i + g + vec2<f32>(19.7)));
        let r = g + o - f;
        let d = dot(r, r);
        if (d < md) { md2 = md; md = d; mc = i + g + o; }
        else if (d < md2) { md2 = d; }
      }
    }
    let edge = sqrt(md2) - sqrt(md);
    let pane = sample_rgb(clamp(mc / cell_scale, vec2<f32>(0.0), vec2<f32>(1.0)));
    var glass = pow(pane, vec3<f32>(0.75)) * 1.15;
    glass = max(mix(vec3<f32>(luma(glass)), glass, 1.0 + sat_boost), vec3<f32>(0.0));
    glass *= 0.85 + 0.3 * hash21(mc);
    let lead = smoothstep(lead_thick, lead_thick * 0.25, edge);
    let light_angle = 0.65 + 0.35 * sin(dot(mc, vec2<f32>(0.7, 1.3)) + u.resolution_time.z * 0.1);
    return vec4<f32>(mix(glass * light_angle, vec3<f32>(0.05, 0.05, 0.06), lead), src.a);
  }
  if (code == 87u) {
    // WOVEN FABRIC — over/under warp and weft strips carrying the image.
    let stripe = max(4.0, 20.0 - amount);
    let sp = uv * u.resolution_time.xy / stripe;
    let wx = floor(sp.x); let wy = floor(sp.y);
    let over = step(0.5, fract((wx + wy) * 0.5));
    let fx2 = fract(sp.x); let fy2 = fract(sp.y);
    let warp_shade = 0.72 + 0.28 * sin(fx2 * 3.14159);
    let weft_shade = 0.72 + 0.28 * sin(fy2 * 3.14159);
    let cw = sample_rgb(vec2<f32>((wx + 0.5) * stripe / u.resolution_time.x, uv.y));
    let cf = sample_rgb(vec2<f32>(uv.x, (wy + 0.5) * stripe / u.resolution_time.y));
    let thread = select(cf * weft_shade, cw * warp_shade, over > 0.5);
    let gap = smoothstep(0.02, 0.12, fx2) * smoothstep(1.0 - 0.02, 1.0 - 0.12, fx2)
            * smoothstep(0.02, 0.12, fy2) * smoothstep(1.0 - 0.02, 1.0 - 0.12, fy2);
    return vec4<f32>(thread * max(gap, 0.25), src.a);
  }
  if (code == 88u) {
    // MOSAIC TILE — grouted tiles with glaze specular.
    let cell = max(8.0, 42.0 - amount * 2.0);
    let gridp = uv * u.resolution_time.xy / cell;
    let cid = floor(gridp);
    let f = fract(gridp);
    var tile = sample_rgb((cid + 0.5) * cell / u.resolution_time.xy);
    tile *= 0.9 + hash21(cid) * 0.2;
    let grout = smoothstep(0.04, 0.10, f.x) * smoothstep(0.96, 0.90, f.x)
              * smoothstep(0.04, 0.10, f.y) * smoothstep(0.96, 0.90, f.y);
    let spec = pow(max(0.0, 1.0 - length(f - vec2<f32>(0.35, 0.3)) * 1.8), 3.0) * 0.35;
    return vec4<f32>(mix(vec3<f32>(0.82, 0.8, 0.76), tile + spec, grout), src.a);
  }
  if (code == 89u) {
    // NEON OUTLINE — edges as glowing tubes over darkness.
    let px = 1.0 / u.resolution_time.xy;
    var gx = 0.0; var gy = 0.0;
    gx = luma(sample_rgb(uv + px * vec2<f32>(1.5, 0.0))) - luma(sample_rgb(uv - px * vec2<f32>(1.5, 0.0)));
    gy = luma(sample_rgb(uv + px * vec2<f32>(0.0, 1.5))) - luma(sample_rgb(uv - px * vec2<f32>(0.0, 1.5)));
    let e = length(vec2<f32>(gx, gy));
    let core = smoothstep(0.10, 0.5, e * (1.0 + amount * 2.0));
    var halo = 0.0;
    for (var k = 0u; k < 4u; k = k + 1u) {
      let a = f32(k) * 1.5707963;
      let off = vec2<f32>(cos(a), sin(a)) * px * 3.0;
      let hgx = luma(sample_rgb(uv + off + px * vec2<f32>(1.5, 0.0))) - luma(sample_rgb(uv + off - px * vec2<f32>(1.5, 0.0)));
      let hgy = luma(sample_rgb(uv + off + px * vec2<f32>(0.0, 1.5))) - luma(sample_rgb(uv + off - px * vec2<f32>(0.0, 1.5)));
      halo += smoothstep(0.10, 0.5, length(vec2<f32>(hgx, hgy)) * (1.0 + amount * 2.0));
    }
    halo *= 0.25;
    let neon = normalize(color + vec3<f32>(0.15, 0.1, 0.3)) * 1.4;
    return vec4<f32>(color * 0.06 + neon * (core * 1.5 + halo * 0.6), src.a);
  }
  if (code == 90u) {
    // TOPO MAP - hypsometric tint + contour lines from luma elevation.
    // Generic family slots: amount = contour density; params0.x = amount2
    // (line thickness), params0.y = amount3 (color fill), params1.zw +
    // params2.x = red/green/blue contour ink.
    let line_thick = clamp(u.params0.x, 0.0, 1.0);
    let color_fill = clamp(u.params0.y, 0.0, 1.0);
    let user_ink = vec3<f32>(u.params1.z, u.params1.w, u.params2.x);
    let elev = luma(sample_rgb(uv)) + fbm2d(uv * 5.0) * 0.06;
    let bands = 8.0 + amount * 10.0;
    let w_hi = mix(0.04, 0.16, line_thick);
    let w_lo = w_hi * 0.2;
    let contour = abs(fract(elev * bands) - 0.5);
    let line = smoothstep(w_hi, w_lo, contour);
    let major = smoothstep(w_hi * 1.4, w_lo, abs(fract(elev * bands / 5.0) - 0.5)) * 0.6;
    var terrain = mix(vec3<f32>(0.15, 0.32, 0.22), vec3<f32>(0.75, 0.68, 0.5), elev);
    terrain = mix(terrain, vec3<f32>(0.9, 0.9, 0.92), smoothstep(0.8, 0.98, elev));
    terrain = mix(terrain, color * 0.8 + terrain * 0.2, color_fill);
    // The pack's unset colour default is 0.5-grey; treat that as "no user
    // colour" and keep the classic dark-brown ink.
    let ink_dev = abs(user_ink - vec3<f32>(0.5));
    let has_ink = step(0.004, max(max(ink_dev.x, ink_dev.y), ink_dev.z));
    let inkline = mix(vec3<f32>(0.25, 0.16, 0.1), user_ink, has_ink);
    return vec4<f32>(mix(terrain, inkline, clamp(max(line * 0.75, major), 0.0, 1.0)), src.a);
  }
  if (code == 91u) {
    // LED WALL - RGB triads, panel seams, hot pixel bloom.
    // Generic family slots: amount = LED pitch; params0.x = amount2
    // (roundness), params0.y = amount3 (bloom).
    let roundness = clamp(u.params0.x, 0.0, 1.0);
    let bloom_amt = clamp(u.params0.y, 0.0, 1.0);
    let pitch = max(3.0, 14.0 - amount * 0.5);
    let gridp = uv * u.resolution_time.xy / pitch;
    let base = sample_rgb((floor(gridp) + vec2<f32>(0.5)) * pitch / u.resolution_time.xy);
    let f = fract(gridp);
    let led_gap = 0.08;
    let corner = mix(0.001, 0.42, roundness);
    let hp = abs(f - vec2<f32>(0.5)) - (vec2<f32>(0.5 - led_gap) - vec2<f32>(corner));
    let rr = length(max(hp, vec2<f32>(0.0))) + min(max(hp.x, hp.y), 0.0) - corner;
    let led_mask = 1.0 - smoothstep(-0.02, 0.02, rr);
    let sub = u32(floor(f.x * 3.0));
    var channel = vec3<f32>(0.0);
    if (sub == 0u) { channel = vec3<f32>(1.0, 0.0, 0.0); }
    else if (sub == 1u) { channel = vec3<f32>(0.0, 1.0, 0.0); }
    else { channel = vec3<f32>(0.0, 0.0, 1.0); }
    let px_mask = smoothstep(0.5, 0.32, abs(fract(f.x * 3.0) - 0.5))
                * smoothstep(0.5, 0.3, abs(f.y - 0.5)) * led_mask;
    let panel = step(0.02, fract(gridp.x / 16.0)) * step(0.02, fract(gridp.y / 16.0));
    let lit = dot(base, channel);
    let gd = length(f - vec2<f32>(0.5));
    let bloom = base * (0.44 * bloom_amt)
              + base * exp(-gd * gd * 8.0) * luma(base) * bloom_amt * 0.5;
    return vec4<f32>((channel * lit * px_mask * 2.1 + bloom) * panel, src.a);
  }
  if (code == 92u) {
    // HEX GRID - hexagonal mosaic with edge glow.
    // Generic family slots: amount = blend; params0.x = amount2 (hex size),
    // params0.y = amount3 (pop speed), params0.z = threshold (gap).
    let hex_size = clamp(u.params0.x, 0.0, 1.0);
    let pop_slider = clamp(u.params0.y, 0.0, 1.0);
    let gap_amt = clamp(u.params0.z, 0.0, 1.0);
    let blend = clamp(amount, 0.0, 1.0);
    let scale = 6.0 + hex_size * 14.0;
    let aspect2 = u.resolution_time.x / u.resolution_time.y;
    let p = uv * vec2<f32>(aspect2, 1.0) * scale;
    let hx = vec2<f32>(p.x * 1.1547, p.y + p.x * 0.5774);
    let a2 = fract(hx) - vec2<f32>(0.5);
    let id_a = floor(hx);
    let hb = vec2<f32>(hx.x - 0.5, hx.y - 0.5);
    let b2 = fract(hb) - vec2<f32>(0.5);
    let id_b = floor(hb);
    var hid = id_a; var hf = a2;
    if (dot(b2, b2) < dot(a2, a2)) { hid = id_b + vec2<f32>(0.5); hf = b2; }
    let center = (hid + vec2<f32>(0.5)) / scale;
    let hexuv = clamp(vec2<f32>(center.x / 1.1547, center.y - center.x / 1.1547 * 0.5774) / vec2<f32>(aspect2, 1.0), vec2<f32>(0.0), vec2<f32>(1.0));
    let hex_col = sample_rgb(hexuv);
    let hd = max(abs(hf.x) * 1.1547, abs(hf.x) * 0.5774 + abs(hf.y));
    let hex_edge = 0.5 - 0.02 - gap_amt * 0.16;
    let in_hex = smoothstep(hex_edge + 0.015, hex_edge - 0.015, hd);
    let rim = smoothstep(hex_edge - 0.06, hex_edge, hd);
    let rnd = hash21(hid);
    let pop = sin(u.resolution_time.z * pop_slider * 3.0 + rnd * 6.2831853) * 0.5 + 0.5;
    let pop_str = clamp(pop_slider * 3.0, 0.0, 1.0);
    let lighting = mix(1.0, 0.66 + pop * 0.5, pop_str);
    var hcol = hex_col * lighting;
    hcol = mix(hcol, hcol * 0.3 + vec3<f32>(0.05, 0.1, 0.14), rim);
    hcol += vec3<f32>(0.4, 0.5, 0.7) * rim * 0.3 * pop * pop_str;
    hcol = mix(vec3<f32>(0.012), hcol, in_hex);
    return vec4<f32>(mix(color, hcol, blend), src.a);
  }
  if (code == 93u) {
    // GEOMETRIC TILE - mirror/rotate/tile/quilt square tiling.
    // params0 = (mode 0..3, tile count 1..16, rotation deg, row offset 0..1)
    // params1 = (mix 0..1, -, -, -)
    let mode = u32(round(clamp(u.params0.x, 0.0, 3.0)));
    let tiles_in = clamp(u.params0.y, 1.0, 16.0);
    let rot_amt = u.params0.z * 0.0174533;
    let row_off = clamp(u.params0.w, 0.0, 1.0);
    let tile_mix = clamp(u.params1.x, 0.0, 1.0);
    // Amount keeps its legacy density role on top of the explicit tile count.
    let reps = max(1.0, floor(tiles_in * (0.5 + amount) + 0.5));
    let t = uv * reps;
    let cellid = floor(t);
    var cuv = fract(t);
    let odd_x = fract(cellid.x * 0.5) * 2.0;
    let odd_y = fract(cellid.y * 0.5) * 2.0;
    if (mode == 0u) {
      if (odd_x > 0.5) { cuv.x = 1.0 - cuv.x; }
      if (odd_y > 0.5) { cuv.y = 1.0 - cuv.y; }
    } else if (mode == 1u) {
      let rot = fract((cellid.x + cellid.y) * 0.5) * 2.0 * rot_amt;
      let d = cuv - vec2<f32>(0.5);
      let c = cos(rot); let sn = sin(rot);
      cuv = vec2<f32>(d.x * c - d.y * sn, d.x * sn + d.y * c) + vec2<f32>(0.5);
    } else if (mode == 2u) {
      cuv.x = fract(cuv.x + odd_y * row_off);
    } else {
      if (odd_x > 0.5) { cuv.x = 1.0 - cuv.x; }
      let rot = odd_y * rot_amt;
      let d = cuv - vec2<f32>(0.5);
      let c = cos(rot); let sn = sin(rot);
      cuv = vec2<f32>(d.x * c - d.y * sn, d.x * sn + d.y * c) + vec2<f32>(0.5);
    }
    // Legacy slow drift keeps the native pass's kaleidoscopic motion.
    let rot_t = u.resolution_time.z * 0.05;
    let cs = cos(rot_t); let sn2 = sin(rot_t);
    let dd = cuv - vec2<f32>(0.5);
    let c2 = vec2<f32>(dd.x * cs - dd.y * sn2, dd.x * sn2 + dd.y * cs) + vec2<f32>(0.5);
    let tiled = sample_rgb(clamp(c2, vec2<f32>(0.0), vec2<f32>(1.0)));
    return vec4<f32>(mix(color, tiled, tile_mix), src.a);
  }
  if (code == 94u) {
    // SPIRAL TILE - log-spiral remap of the frame.
    // Generic family slots: amount = blend; params0.x = amount2 (arms/rings),
    // params0.y = amount3 (spin speed), params0.z = threshold (gap).
    let arms_t = clamp(u.params0.x, 0.0, 1.0);
    let spin_rate = clamp(u.params0.y, 0.0, 1.0) * 0.35;
    let gap = clamp(u.params0.z, 0.0, 1.0) * 0.08 + 1e-4;
    let blend = clamp(amount, 0.0, 1.0);
    let centered = (uv - vec2<f32>(0.5)) * vec2<f32>(u.resolution_time.x / u.resolution_time.y, 1.0);
    let r = max(length(centered), 1e-4);
    let theta = atan2(centered.y, centered.x);
    let twist = 1.0 + arms_t * 2.0;
    let arms = 2.0 + floor(arms_t * 3.0);
    let spiral = log(r) * twist + theta / 6.2831853 * arms;
    let sx = fract(spiral - u.resolution_time.z * spin_rate);
    let sy = fract(theta / 6.2831853 + 0.5 + r * 0.3);
    var col2 = sample_rgb(vec2<f32>(sx, sy));
    let seam = (smoothstep(0.0, gap, sx) * smoothstep(1.0, 1.0 - gap, sx))
             * (smoothstep(0.0, gap * 2.0, sy) * smoothstep(1.0, 1.0 - gap * 2.0, sy));
    col2 = mix(vec3<f32>(0.015), col2, seam);
    return vec4<f32>(mix(color, col2 * (0.65 + 0.35 * smoothstep(1.3, 0.2, r)), blend), src.a);
  }
  if (code == 95u) {
    // VORONOI SHATTER - drifting glass shards, dark gaps, crack glints.
    // Generic family slots: params0.x = amount2 (cell count), params0.y =
    // amount3 (drift speed), params0.z = threshold (gap). amount = blend.
    let blend = clamp(amount, 0.0, 1.0);
    let scale = mix(4.0, 24.0, clamp(u.params0.x, 0.0, 1.0));
    let drift = clamp(u.params0.y, 0.0, 1.0) * 1.5;
    let gap = clamp(u.params0.z, 0.0, 1.0) * 0.06;
    let aspect = vec2<f32>(u.resolution_time.x / u.resolution_time.y, 1.0);
    let sp = uv * scale * aspect;
    let i = floor(sp);
    var md = 8.0; var md2 = 8.0; var mc = vec2<f32>(0.0); var mp = vec2<f32>(0.0);
    for (var yy = -1; yy <= 1; yy = yy + 1) {
      for (var xx = -1; xx <= 1; xx = xx + 1) {
        let g = vec2<f32>(f32(xx), f32(yy));
        let cell_id = i + g;
        let rnd = vec2<f32>(hash21(cell_id), hash21(cell_id + vec2<f32>(11.3)));
        let p = cell_id + vec2<f32>(0.5) + 0.35 * sin(vec2<f32>(u.resolution_time.z * drift) + rnd * 6.2831853);
        let r = p - sp;
        let d = dot(r, r);
        if (d < md) { md2 = md; md = d; mc = cell_id; mp = p; }
        else if (d < md2) { md2 = d; }
      }
    }
    let edge_d = sqrt(md2) - sqrt(md);
    let edge = smoothstep(gap, gap + 0.04, edge_d);
    let cell_rnd = vec2<f32>(hash21(mc + vec2<f32>(5.1)), hash21(mc + vec2<f32>(9.7)));
    let shard_ang = sin(u.resolution_time.z * drift * 0.7 + cell_rnd.x * 6.2831853) * 0.2;
    let ca = cos(shard_ang); let sa = sin(shard_ang);
    let local = (sp - mp) / scale / aspect;
    let rl = vec2<f32>(local.x * ca - local.y * sa, local.x * sa + local.y * ca);
    let cell_uv = mp / scale / aspect;
    let shard = sample_rgb(clamp(cell_uv + rl, vec2<f32>(0.0), vec2<f32>(1.0)));
    let lighting = 0.6 + cell_rnd.y * 0.4 + (mp.x - sp.x) * 0.2;
    let glint = pow(1.0 - clamp(sqrt(md), 0.0, 1.0), 6.0) * 0.15;
    let highlight = smoothstep(gap + 0.06, gap + 0.01, edge_d) * edge;
    var col = shard * lighting * edge + vec3<f32>(0.3, 0.35, 0.5) * highlight * 0.4 + vec3<f32>(0.9, 0.95, 1.0) * glint;
    col = mix(vec3<f32>(0.01), col, edge);
    return vec4<f32>(mix(color, clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)), blend), src.a);
  }
  if (code == 96u) {
    // THERMAL CONTOUR - palette-mapped heat with isotherm rings.
    // params0 = (palette, contour count, contour width, contour glow);
    // params1.x = track blobs; amount = intensity; pass mix carries tcMix.
    let palette = u32(round(clamp(u.params0.x, 0.0, 3.0)));
    let contour_count = clamp(u.params0.y, 1.0, 12.0);
    let contour_width = max(0.001, u.params0.z);
    let contour_glow = clamp(u.params0.w, 0.0, 1.0);
    let track_blobs = clamp(u.params1.x, 0.0, 1.0);
    let intensity = clamp(amount, 0.0, 2.0);
    let heat = luma(color);
    var thermal = vec3<f32>(0.0);
    if (palette == 1u) {
      thermal = vec3<f32>(
        smoothstep(0.35, 0.65, heat) - smoothstep(0.85, 1.0, heat),
        smoothstep(0.0, 0.35, heat) - smoothstep(0.65, 1.0, heat),
        smoothstep(0.0, 0.15, heat) - smoothstep(0.5, 0.7, heat)
      );
    } else if (palette == 2u) {
      thermal = vec3<f32>(0.27 + 0.5 * heat, 0.005 + 0.9 * heat, 0.33 + 0.5 * (1.0 - heat));
    } else if (palette == 3u) {
      var c = mix(vec3<f32>(0.0), vec3<f32>(0.4, 0.0, 0.4), smoothstep(0.0, 0.3, heat));
      c = mix(c, vec3<f32>(0.95, 0.4, 0.1), smoothstep(0.3, 0.65, heat));
      c = mix(c, vec3<f32>(1.0, 1.0, 0.6), smoothstep(0.65, 1.0, heat));
      thermal = c;
    } else {
      var c = mix(vec3<f32>(0.0, 0.0, 0.3), vec3<f32>(0.5, 0.0, 0.5), smoothstep(0.0, 0.25, heat));
      c = mix(c, vec3<f32>(1.0, 0.3, 0.0), smoothstep(0.25, 0.55, heat));
      c = mix(c, vec3<f32>(1.0, 1.0, 0.2), smoothstep(0.55, 0.85, heat));
      c = mix(c, vec3<f32>(1.0), smoothstep(0.85, 1.0, heat));
      thermal = c;
    }
    thermal = thermal * intensity;
    let band_pos = fract(heat * contour_count);
    let contour = smoothstep(contour_width, 0.0, abs(band_pos - 0.5)) * contour_glow;
    thermal = thermal + vec3<f32>(contour);
    if (track_blobs > 0.001) {
      // Stateless luma-cluster highlight: bright low-gradient regions lift.
      let texel = vec2<f32>(1.0) / max(u.resolution_time.xy, vec2<f32>(2.0));
      let l_n = luma(sample_rgb(uv + texel * vec2<f32>(0.0, 4.0)));
      let l_s = luma(sample_rgb(uv - texel * vec2<f32>(0.0, 4.0)));
      let l_e = luma(sample_rgb(uv + texel * vec2<f32>(4.0, 0.0)));
      let l_w = luma(sample_rgb(uv - texel * vec2<f32>(4.0, 0.0)));
      let grad_mag = abs(heat - l_n) + abs(heat - l_s) + abs(heat - l_e) + abs(heat - l_w);
      thermal = thermal + vec3<f32>(0.2, 1.0, 0.8) * smoothstep(0.6, 1.0, heat) * track_blobs * max(0.0, 1.0 - grad_mag);
    }
    return vec4<f32>(clamp(thermal, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 97u) {
    // phase-lab: scientific-imaging false-color modes (BOS/photoelastic/Lippmann/InSAR/catoptric/DTI)
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let mode = u32(round(u.params0.x));
    let pl_scale = max(0.1, u.params0.y);
    let pl_speed = u.params0.z;
    let pl_phase = u.params0.w;
    let color_gain = max(0.0, u.params1.x);
    let source_bleed = clamp(u.params1.y, 0.0, 1.0);
    let edge_boost = max(0.0, u.params1.z);
    let distortion = u.params1.w;
    let line_density = max(0.1, u.params2.x);
    let polarizer_deg = u.params2.y;
    let spectral_shift = u.params2.z;
    let pl_focus = max(0.08, u.params2.w);
    let intensity = amount * (1.0 + clamp(u.params3.z, 0.0, 4.5));
    let tau = 6.283185307179586;
    let texel = 1.0 / max(res, vec2<f32>(2.0));

    // luma gradient (BT.709)
    let g_step = texel * max(1.0, 1.0 + pl_scale * 0.08);
    let lum_l = dot(sample_rgb(uv - vec2<f32>(g_step.x, 0.0)), vec3<f32>(0.2126, 0.7152, 0.0722));
    let lum_r = dot(sample_rgb(uv + vec2<f32>(g_step.x, 0.0)), vec3<f32>(0.2126, 0.7152, 0.0722));
    let lum_d = dot(sample_rgb(uv - vec2<f32>(0.0, g_step.y)), vec3<f32>(0.2126, 0.7152, 0.0722));
    let lum_u = dot(sample_rgb(uv + vec2<f32>(0.0, g_step.y)), vec3<f32>(0.2126, 0.7152, 0.0722));
    let lum_c = dot(src.rgb, vec3<f32>(0.2126, 0.7152, 0.0722));
    let grad = vec2<f32>(lum_r - lum_l, lum_u - lum_d) * 0.5;
    let lapl = lum_l + lum_r + lum_d + lum_u - 4.0 * lum_c;

    var col = src.rgb;
    if (mode == 0u || mode >= 7u) {
      // BOS schlieren
      let g = grad * edge_boost * 4.0;
      let curl = vec2<f32>(
        fbm2d(uv * pl_scale + vec2<f32>(0.0, time * pl_speed)) - 0.5,
        fbm2d(uv.yx * pl_scale + vec2<f32>(4.7, -time * pl_speed * 0.77)) - 0.5
      );
      let flow = g + 0.18 * curl;
      let refracted = sample_rgb(uv + flow * distortion * intensity);
      let edge = pow(clamp(length(g) * intensity * 5.0 + abs(lapl) * 2.0, 0.0, 1.0), 0.55);
      let angle01 = atan2(flow.y, flow.x) / tau + 0.5;
      let hh = fract(angle01 + edge * 0.32 + pl_phase + time * pl_speed * 0.05);
      let false_color = clamp(vec3<f32>(0.55, 0.48, 0.42) + vec3<f32>(0.48, 0.54, 0.58) * cos(tau * (vec3<f32>(hh) + vec3<f32>(0.0, 0.22, 0.58))), vec3<f32>(0.0), vec3<f32>(1.0));
      let ca = vec3<f32>(
        sample_rgb(uv + flow * distortion * 1.35).r,
        sample_rgb(uv + flow * distortion * 0.70).g,
        sample_rgb(uv - flow * distortion * 1.10).b
      );
      col = clamp(false_color * edge * color_gain + ca * (0.25 + 0.55 * edge), vec3<f32>(0.0), vec3<f32>(1.0));
      col = mix(refracted, col, 0.92);
    } else if (mode == 1u) {
      // Photoelastic stress fringes
      let g = grad * edge_boost;
      let angle = atan2(g.y, g.x) + polarizer_deg * 0.017453292;
      let stress = length(g) * intensity * 14.0 + fbm2d(uv * pl_scale + vec2<f32>(time * pl_speed * 0.15, 0.0)) * 2.2;
      let ph = stress * line_density + pl_phase + 1.8 * sin(angle * 2.0 + time * pl_speed);
      let iso = 0.5 + 0.5 * cos(vec3<f32>(0.0, 2.15, 4.32) + vec3<f32>(ph));
      let isoclinic = pow(abs(sin(2.0 * angle)), 0.55);
      let fringe = clamp(iso * (0.25 + 0.85 * isoclinic), vec3<f32>(0.0), vec3<f32>(1.0));
      let dark = smoothstep(0.04, 0.42, abs(sin(ph * 0.5)));
      let gh = fract(ph / tau + spectral_shift);
      let glow = clamp(vec3<f32>(0.55, 0.48, 0.42) + vec3<f32>(0.48, 0.54, 0.58) * cos(tau * (vec3<f32>(gh) + vec3<f32>(0.0, 0.22, 0.58))), vec3<f32>(0.0), vec3<f32>(1.0)) * (0.25 + length(g) * 3.0);
      col = clamp((fringe * dark + glow * 0.28) * color_gain, vec3<f32>(0.0), vec3<f32>(1.0));
    } else if (mode == 2u) {
      // Lippmann interference iridescence
      let view = (uv.x - 0.5) * 2.0 + sin(time * pl_speed) * 0.25 + spectral_shift;
      let micro = fbm2d(uv * pl_scale * 2.0 + vec2<f32>(time * pl_speed * 0.05, 0.0));
      let standing = vec3<f32>(
        cos(lum_c * 42.0 + view * 5.5 + micro * 6.0 + pl_phase),
        cos(lum_c * 55.0 + view * 7.0 + micro * 4.5 + pl_phase + 1.8),
        cos(lum_c * 69.0 + view * 8.5 + micro * 3.5 + pl_phase + 3.4)
      ) * 0.5 + vec3<f32>(0.5);
      let sh = fract(lum_c * 1.8 + view * 0.22 + micro * 0.35);
      let spectral = clamp(vec3<f32>(0.55, 0.48, 0.42) + vec3<f32>(0.48, 0.54, 0.58) * cos(tau * (vec3<f32>(sh) + vec3<f32>(0.0, 0.22, 0.58))), vec3<f32>(0.0), vec3<f32>(1.0));
      let irid = clamp(src.rgb * (vec3<f32>(0.35) + 0.9 * standing) + spectral * 0.45, vec3<f32>(0.0), vec3<f32>(1.0));
      let glint = pow(clamp(standing.r * standing.g * standing.b, 0.0, 1.0), 3.0);
      col = clamp((irid + glint * vec3<f32>(0.9, 0.95, 1.0)) * color_gain, vec3<f32>(0.0), vec3<f32>(1.0));
    } else if (mode == 3u) {
      // InSAR wrapped-phase fringes
      let p = (uv - vec2<f32>(0.5)) * vec2<f32>(res.x / max(1.0, res.y), 1.0);
      let elev = lum_c * intensity * 7.0 + fbm2d(uv * pl_scale + vec2<f32>(time * pl_speed * 0.08, 1.7)) * 2.0 + length(p) * 5.0;
      let ph = elev * line_density + pl_phase + time * pl_speed;
      let wrapped = fract(ph / tau);
      let hp = abs(fract(vec3<f32>(wrapped) + vec3<f32>(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - vec3<f32>(3.0));
      let fringe = 1.0 * mix(vec3<f32>(1.0), clamp(hp - vec3<f32>(1.0), vec3<f32>(0.0), vec3<f32>(1.0)), 0.86);
      let contour = 1.0 - smoothstep(0.0, 0.055, abs(wrapped - 0.5));
      let speckle_cell = floor(uv * res / max(1.0, pl_scale * 0.25));
      let speckle = pow(fx_hash_key(speckle_cell, floor(time * 12.0), 0xfu), 1.8);
      col = clamp((fringe * (0.62 + speckle * 0.55) + contour * vec3<f32>(0.9, 1.0, 1.0) * 0.35) * color_gain, vec3<f32>(0.0), vec3<f32>(1.0));
    } else if (mode == 4u || mode == 5u) {
      // Catoptric anamorphic mirror
      let p = uv - vec2<f32>(0.5);
      let r = length(p);
      let a = atan2(p.y, p.x);
      let radius = clamp(p_or(u.params3.x, 0.16), 0.03, 0.45);
      let ring_start = radius * 1.05;
      let ring_end = 0.72;
      let ring_t = clamp((r - ring_start) / max(0.001, ring_end - ring_start), 0.0, 1.0);
      let exponent = select(pl_focus, max(0.08, p_or(u.params3.y, 1.2)), mode == 5u);
      let y = pow(ring_t, exponent);
      let x = fract(a / tau + 0.5 + 0.03 * sin(time * pl_speed + y * tau));
      let warped = sample_rgb(vec2<f32>(x, 1.0 - y));
      let annulus = smoothstep(ring_start, ring_start + 0.02, r) * (1.0 - smoothstep(ring_end - 0.02, ring_end, r));
      let mirror_body = 1.0 - smoothstep(radius * 0.85, radius, r);
      let metal = vec3<f32>(0.78, 0.82, 0.86) * (0.35 + 0.65 * pow(1.0 - clamp(r / radius, 0.0, 1.0), 1.8));
      let reflected = sample_rgb(vec2<f32>(fract(a / tau + 0.5), clamp(r / radius, 0.0, 1.0)));
      let grid = 0.18 * (1.0 - smoothstep(0.01, 0.035, abs(fract(x * 24.0) - 0.5)));
      let ph2 = fract(a / tau + time * 0.02);
      let pal = clamp(vec3<f32>(0.55, 0.48, 0.42) + vec3<f32>(0.48, 0.54, 0.58) * cos(tau * (vec3<f32>(ph2) + vec3<f32>(0.0, 0.22, 0.58))), vec3<f32>(0.0), vec3<f32>(1.0));
      let gh = fract(x + y + pl_phase);
      let glow_pal = clamp(vec3<f32>(0.55, 0.48, 0.42) + vec3<f32>(0.48, 0.54, 0.58) * cos(tau * (vec3<f32>(gh) + vec3<f32>(0.0, 0.22, 0.58))), vec3<f32>(0.0), vec3<f32>(1.0));
      col = clamp((warped * annulus + (mix(metal, reflected, 0.35) + pal * 0.18) * mirror_body + glow_pal * grid * annulus) * color_gain, vec3<f32>(0.0), vec3<f32>(1.0));
    } else {
      // DTI fiber-orientation ribbons
      let g = grad * edge_boost;
      let n = fbm2d(uv * pl_scale + vec2<f32>(time * pl_speed * 0.08, 0.0));
      let angle = atan2(g.y, g.x) + (n - 0.5) * 3.14159265 * 1.2 + pl_phase;
      let dir = vec2<f32>(cos(angle), sin(angle));
      let normal = vec2<f32>(-dir.y, dir.x);
      let along = dot(uv - vec2<f32>(0.5), dir);
      let across = dot(uv - vec2<f32>(0.5), normal);
      let ribbon_phase = across * line_density + sin(along * pl_scale * 8.0 + time * pl_speed) * 0.9;
      let stripe = pow(1.0 - smoothstep(0.0, 0.42, abs(fract(ribbon_phase) - 0.5)), 1.7);
      let anisotropy = clamp(length(g) * intensity * 7.0 + n * 0.4, 0.0, 1.0);
      let twist = 0.5 + 0.5 * sin(along * line_density * 0.7 + time * pl_speed + angle * 2.0);
      let fh = fract(angle / tau + twist * 0.18 + spectral_shift);
      let fiber = clamp(vec3<f32>(0.55, 0.48, 0.42) + vec3<f32>(0.48, 0.54, 0.58) * cos(tau * (vec3<f32>(fh) + vec3<f32>(0.0, 0.22, 0.58))), vec3<f32>(0.0), vec3<f32>(1.0)) * stripe * (0.25 + anisotropy);
      col = clamp((src.rgb * (0.18 + source_bleed) + fiber * (1.0 + anisotropy)) * color_gain, vec3<f32>(0.0), vec3<f32>(1.0));
    }
    return vec4<f32>(col, src.a);
  }
  if (code == 98u) {
    // lens-dirt: dust/scratch overlay gated on bright areas
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let d_scale = max(0.5, u.params0.x);
    let threshold = u.params0.y;
    let tint_warmth = clamp(u.params0.z, 0.0, 1.0);
    let scratches_amt = u.params0.w;
    let spots_amt = u.params1.x;
    let d_mode = u32(round(u.params1.y));
    let anim_speed = u.params1.z;
    let drift_uv = uv + vec2<f32>(time * anim_speed * 0.01, time * anim_speed * 0.005);
    var spots = 0.0;
    if (spots_amt > 0.001) {
      let n1 = value_noise2d(drift_uv * d_scale * 4.0);
      let n2 = value_noise2d(drift_uv * d_scale * 8.0 + vec2<f32>(13.7, 9.1));
      let n3 = value_noise2d(drift_uv * d_scale * 12.0 + vec2<f32>(45.2, 71.3));
      spots = smoothstep(0.3, 0.6, n1 * n2 * n3 * 4.0) * spots_amt;
    }
    var scratches = 0.0;
    if (scratches_amt > 0.001) {
      let xn = fx_hash_key(vec2<f32>(floor(drift_uv.x * res.x * 0.05), 0.0), 0.0, 0x10u);
      scratches = step(0.97, xn) * scratches_amt * 0.7;
    }
    var dirt = clamp(spots + scratches, 0.0, 1.0);
    let bright = smoothstep(threshold, threshold + 0.2, luma(src.rgb));
    dirt = dirt * bright * amount;
    let dust_color = mix(vec3<f32>(0.9, 0.95, 1.0), vec3<f32>(1.0, 0.85, 0.65), tint_warmth);
    let dirt_rgb = dust_color * dirt;
    var result = src.rgb;
    if (d_mode == 0u) {
      result = vec3<f32>(1.0) - (vec3<f32>(1.0) - src.rgb) * (vec3<f32>(1.0) - dirt_rgb);
    } else if (d_mode == 1u) {
      result = src.rgb + dirt_rgb;
    } else {
      result = src.rgb * (1.0 - dirt * 0.5);
    }
    return vec4<f32>(result, src.a);
  }
  if (code == 99u) {
    // diffusion-promist: highlight bloom + shadow lift + haze
    let res = u.resolution_time.xy;
    let radius = max(1.0, u.params0.x);
    let threshold = u.params0.y;
    let shadow_lift = u.params0.z;
    let highlight_bloom = u.params0.w;
    let haze = u.params1.x;
    let haze_warmth = clamp(u.params1.y, 0.0, 1.0);
    let texel = 1.0 / max(res, vec2<f32>(2.0));
    var bloom = vec3<f32>(0.0);
    var wsum = 0.0;
    for (var y = -5; y <= 5; y = y + 1) {
      for (var x = -5; x <= 5; x = x + 1) {
        if (abs(x) + abs(y) > 7) { continue; }
        let off = vec2<f32>(f32(x), f32(y)) * texel * radius * 0.4;
        let s_col = sample_rgb(uv + off);
        let gate = smoothstep(threshold, threshold + 0.2, luma(s_col));
        let w = exp(-f32(x * x + y * y) / (2.0 * radius * radius));
        bloom = bloom + s_col * gate * w;
        wsum = wsum + w;
      }
    }
    if (wsum > 0.0) { bloom = bloom / wsum; }
    bloom = bloom * highlight_bloom * 1.5;
    let lifted = src.rgb + (vec3<f32>(1.0) - src.rgb) * shadow_lift * 0.15;
    let haze_color = mix(vec3<f32>(0.7, 0.75, 0.8), vec3<f32>(0.95, 0.85, 0.7), haze_warmth);
    let hazed = mix(lifted, haze_color, haze * 0.3);
    let screened = vec3<f32>(1.0) - (vec3<f32>(1.0) - hazed) * (vec3<f32>(1.0) - bloom);
    return vec4<f32>(mix(src.rgb, screened, clamp(amount, 0.0, 1.0)), src.a);
  }
  if (code == 100u) {
    // compression-artifacts: block quantize + chroma subsample + banding
    let res = u.resolution_time.xy;
    let block_size = max(2.0, u.params0.x);
    let quality = clamp(u.params0.y, 0.0, 1.0);
    let chroma_subsample = u.params0.z;
    let block_noise = u.params0.w;
    let c_mode = u32(round(u.params1.x));
    let px = uv * res;
    let block_id = floor(px / block_size);
    var avg = vec3<f32>(0.0);
    for (var y = 0; y < 4; y = y + 1) {
      for (var x = 0; x < 4; x = x + 1) {
        let sp = (block_id * block_size + vec2<f32>(f32(x), f32(y)) * block_size * 0.25) / res;
        avg = avg + sample_rgb(sp);
      }
    }
    avg = avg / 16.0;
    var result = src.rgb;
    if (c_mode == 0u || c_mode == 1u) {
      let q_step = mix(0.01, 0.2, 1.0 - quality);
      let quant = floor(src.rgb / q_step) * q_step;
      let block_bias = select(0.45, 0.65, c_mode == 1u);
      result = mix(quant, avg, block_bias * (1.0 - quality));
      if (block_noise > 0.001) {
        let bn = (hash21(block_id) - 0.5) * block_noise * 0.15;
        result = result + vec3<f32>(bn);
      }
    } else {
      let ycc = vec3<f32>(
        0.299 * src.r + 0.587 * src.g + 0.114 * src.b,
        -0.169 * src.r - 0.331 * src.g + 0.5 * src.b + 0.5,
        0.5 * src.r - 0.419 * src.g - 0.081 * src.b + 0.5
      );
      let y_step = mix(0.005, 0.05, 1.0 - quality);
      let c_step = mix(0.02, 0.2, 1.0 - quality);
      let qy = floor(ycc.x / y_step) * y_step;
      let qcb = floor(ycc.y / c_step) * c_step - 0.5;
      let qcr = floor(ycc.z / c_step) * c_step - 0.5;
      result = vec3<f32>(qy + 1.402 * qcr, qy - 0.344 * qcb - 0.714 * qcr, qy + 1.772 * qcb);
    }
    if (chroma_subsample > 0.001) {
      let sub_y = 0.299 * avg.r + 0.587 * avg.g + 0.114 * avg.b;
      let sub_cb = -0.169 * avg.r - 0.331 * avg.g + 0.5 * avg.b;
      let sub_cr = 0.5 * avg.r - 0.419 * avg.g - 0.081 * avg.b;
      let here_y = 0.299 * result.r + 0.587 * result.g + 0.114 * result.b;
      let here_cb = -0.169 * result.r - 0.331 * result.g + 0.5 * result.b;
      let here_cr = 0.5 * result.r - 0.419 * result.g - 0.081 * result.b;
      let cb = mix(here_cb, sub_cb, chroma_subsample);
      let cr = mix(here_cr, sub_cr, chroma_subsample);
      result = vec3<f32>(here_y + 1.402 * cr, here_y - 0.344 * cb - 0.714 * cr, here_y + 1.772 * cb);
    }
    return vec4<f32>(mix(src.rgb, clamp(result, vec3<f32>(0.0), vec3<f32>(1.0)), clamp(amount, 0.0, 1.0)), src.a);
  }
  if (code == 101u) {
    // datamosh-lite: pixel-sort-style offset by luminance bands
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let intensity = amount;
    let band_width = 5.0 + u.params0.x * 30.0;
    let color_shift = u.params0.y;
    let l = dot(src.rgb, vec3<f32>(0.2126, 0.7152, 0.0722));
    let band = floor(l * band_width) / band_width;
    let sort_offset = (band - 0.5) * intensity * 0.15;
    let jitter = fx_hash_key(vec2<f32>(floor(uv.y * res.y * 0.5), 0.0), floor(time * 3.0), 0x11u) * 0.02 * intensity;
    let sample_uv = uv + vec2<f32>(sort_offset + jitter, 0.0);
    var col = sample_rgb(sample_uv);
    if (color_shift > 0.01) {
      col.r = sample_rgb(sample_uv + vec2<f32>(color_shift * 0.01, 0.0)).r;
      col.b = sample_rgb(sample_uv - vec2<f32>(color_shift * 0.01, 0.0)).b;
    }
    return vec4<f32>(col, src.a);
  }
  if (code == 102u) {
    // scanline-drift: per-line horizontal drift with waveform select
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let frequency = max(1.0, u.params0.x);
    let speed = u.params0.y;
    let waveform = u32(round(u.params0.z));
    let chroma_split = u.params0.w;
    let chunkiness = u.params1.x;
    var y_line = uv.y;
    if (chunkiness > 0.001) {
      let chunk = mix(1.0, 32.0, chunkiness);
      y_line = floor(uv.y * res.y / chunk) * chunk / res.y;
    }
    let t = time * speed;
    var drift = 0.0;
    if (waveform == 0u) {
      drift = sin(y_line * frequency + t);
    } else if (waveform == 1u) {
      drift = (fx_hash_key(vec2<f32>(floor(y_line * frequency) + floor(t * 8.0), 0.0), 0.0, 0x12u) - 0.5) * 2.0;
    } else {
      drift = fract(y_line * frequency + t) * 2.0 - 1.0;
    }
    drift = drift * amount * 0.05;
    var col = vec3<f32>(0.0);
    if (chroma_split > 0.001) {
      col.r = sample_rgb(vec2<f32>(uv.x + drift * (1.0 + chroma_split * 0.3), uv.y)).r;
      col.g = sample_rgb(vec2<f32>(uv.x + drift, uv.y)).g;
      col.b = sample_rgb(vec2<f32>(uv.x + drift * (1.0 - chroma_split * 0.3), uv.y)).b;
    } else {
      col = sample_rgb(vec2<f32>(uv.x + drift, uv.y));
    }
    return vec4<f32>(col, src.a);
  }
  if (code == 103u) {
    // tape-dropout: random horizontal noise stripes
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let stripe_len = u.params0.x;
    let color_mode = u32(round(u.params0.y));
    let speed = u.params0.z;
    let noise_amp = u.params0.w;
    let tick = floor(time * speed * 8.0);
    let y_bucket = floor(uv.y * 80.0);
    let trigger = fx_hash_key(vec2<f32>(y_bucket, 0.0), tick, 0x13u);
    let len_h = fx_hash_key(vec2<f32>(y_bucket, 0.0), tick, 0x14u);
    let start_x = fx_hash_key(vec2<f32>(y_bucket, 0.0), tick, 0x15u);
    let seg_len = stripe_len * mix(0.05, 0.5, len_h);
    let in_stripe = step(1.0 - amount * 0.4, trigger) * step(start_x, uv.x) * step(uv.x, start_x + seg_len);
    if (in_stripe < 0.5) { return src; }
    let n = fx_hash_key(vec2<f32>(floor(uv.x * res.x), 0.0), tick, 0x16u);
    var stripe = vec3<f32>(n);
    if (color_mode == 1u) {
      stripe = vec3<f32>(n * 0.6 + 0.2);
    } else if (color_mode >= 2u) {
      let hue = fx_hash_key(vec2<f32>(y_bucket, 0.0), tick, 0x17u);
      stripe = mix(vec3<f32>(1.0, 0.0, 0.4), vec3<f32>(0.0, 1.0, 0.6), hue);
      stripe = mix(stripe, vec3<f32>(0.4, 0.4, 1.0), n);
    }
    stripe = mix(stripe, src.rgb, 1.0 - noise_amp);
    return vec4<f32>(mix(src.rgb, stripe, in_stripe), src.a);
  }
