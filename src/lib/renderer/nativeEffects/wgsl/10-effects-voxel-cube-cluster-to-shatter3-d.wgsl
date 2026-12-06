  if (code == 152u) {
    // voxel-cube-cluster: grid of luma-displaced cubes
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let grid_f = clamp(round(u.params0.x), 1.0, 6.0);
    let cube_size = u.params0.y;
    let spacing = u.params0.z;
    let spin = u.params0.w;
    let tilt = u.params1.x;
    let cam_distance = u.params1.y;
    let specular = u.params1.z;
    let ambient = u.params1.w;
    let bg_color = vec3<f32>(u.params2.x, u.params2.y, u.params2.z);
    let horizon_fade = u.params2.w;
    var p = (uv * 2.0 - vec2<f32>(1.0));
    p.x = p.x * (res.x / max(1.0, res.y));
    p.y = -p.y;
    let rot = w4_rot_y(time * spin * 0.3) * w4_rot_x((tilt - 0.5) * 3.14159265 * 0.6);
    var ro = rot * vec3<f32>(0.0, 0.0, cam_distance);
    var rd = rot * normalize(vec3<f32>(p, -1.5));
    let grid = i32(grid_f);
    var best_t = 1e9;
    var best_n = vec3<f32>(0.0);
    var best_center = vec3<f32>(0.0);
    let half_grid = f32(grid - 1) * 0.5 * spacing;
    for (var i = 0; i < 6; i = i + 1) {
      if (i >= grid) { break; }
      for (var j = 0; j < 6; j = j + 1) {
        if (j >= grid) { break; }
        for (var k = 0; k < 6; k = k + 1) {
          if (k >= grid) { break; }
          let cell_center = vec3<f32>(f32(i) * spacing - half_grid, f32(j) * spacing - half_grid, f32(k) * spacing - half_grid);
          let s_uv = vec2<f32>(f32(i) / max(1.0, f32(grid - 1)), f32(j) / max(1.0, f32(grid - 1)));
          let c = sample_rgb(s_uv);
          let l = dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
          let dir0 = normalize(cell_center + vec3<f32>(1e-4));
          let cube_pos = cell_center + dir0 * l * amount * 0.8;
          let box = w4_isect_box(ro - cube_pos, rd, vec3<f32>(cube_size));
          if (box.w > 0.0 && box.w < best_t) {
            best_t = box.w;
            best_n = box.xyz;
            best_center = cube_pos;
          }
        }
      }
    }
    if (best_t > 1e8) {
      return vec4<f32>(bg_color, (1.0 - horizon_fade) * src.a);
    }
    let hit = ro + rd * best_t;
    let local_pos = hit - best_center;
    let an = abs(best_n);
    var face_uv = (local_pos.xy / cube_size) * 0.5 + vec2<f32>(0.5);
    if (an.x > 0.5) { face_uv = (local_pos.zy / cube_size) * 0.5 + vec2<f32>(0.5); }
    else if (an.y > 0.5) { face_uv = (local_pos.xz / cube_size) * 0.5 + vec2<f32>(0.5); }
    let face_col = sample_rgb(clamp(face_uv, vec2<f32>(0.0), vec2<f32>(1.0)));
    let light_dir = normalize(vec3<f32>(0.5, 0.7, 0.5));
    let diff = max(dot(best_n, light_dir), 0.0);
    let spec = pow(max(dot(reflect(-light_dir, best_n), -rd), 0.0), 32.0) * specular;
    let col = face_col * (ambient + diff * 0.85) + vec3<f32>(spec);
    let fade = 1.0 - clamp((best_t - cam_distance + 2.0) / 4.0, 0.0, 1.0);
    let alpha = mix(1.0, fade, horizon_fade);
    return vec4<f32>(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)), alpha * src.a);
  }
  if (code == 153u) {
    // mobius-lattice: ribbon of boxes along a mobius loop with lattice lines
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let major_r = u.params0.x;
    let ribbon_w = u.params0.y;
    let twists = u.params0.z;
    let spin = u.params0.w;
    let tilt = u.params1.x;
    let line_density = u.params1.y;
    let line_width = max(0.002, u.params1.z);
    let line_color = vec3<f32>(u.params1.w, u.params2.x, u.params2.y);
    let horizon_fade = u.params2.z;
    let tau = 6.28318530718;
    var p = (uv * 2.0 - vec2<f32>(1.0));
    p.x = p.x * (res.x / max(1.0, res.y));
    p.y = -p.y;
    let rot = w4_rot_y(time * spin * 0.3) * w4_rot_x(tilt * 3.14159265 * 0.6);
    var ro = rot * vec3<f32>(0.0, 0.0, 3.0);
    var rd = rot * normalize(vec3<f32>(p, -1.5));
    var best_t = 1e9;
    var best_uv = vec2<f32>(0.0);
    for (var i = 0; i < 24; i = i + 1) {
      let u0 = f32(i) / 24.0 * tau;
      for (var j = -1; j <= 1; j = j + 1) {
        let v0 = f32(j);
        let half_twist = u0 * twists * 0.5;
        let r = major_r + v0 * ribbon_w * cos(half_twist);
        let pt = vec3<f32>(r * cos(u0), v0 * ribbon_w * sin(half_twist), r * sin(u0));
        let box = w4_isect_box(ro - pt, rd, vec3<f32>(ribbon_w * 0.55));
        if (box.w > 0.0 && box.w < best_t) {
          best_t = box.w;
          best_uv = vec2<f32>(u0 / tau, v0 * 0.5 + 0.5);
        }
      }
    }
    if (best_t > 1e8) {
      return vec4<f32>(line_color * 0.05, (1.0 - horizon_fade) * src.a);
    }
    let tex = sample_rgb(best_uv);
    let lin_u = 1.0 - smoothstep(line_width, line_width * 1.8, abs(fract(best_uv.x * line_density) - 0.5));
    let lin_v = 1.0 - smoothstep(line_width, line_width * 1.8, abs(fract(best_uv.y * line_density * 0.3) - 0.5));
    let lat = max(lin_u, lin_v);
    let col = tex * amount + line_color * lat;
    let fade = 1.0 - clamp((best_t - 2.0) / 2.5, 0.0, 1.0);
    let alpha = mix(1.0, fade, horizon_fade);
    return vec4<f32>(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)), alpha * src.a);
  }
  if (code == 154u) {
    // crystal-shard-field: floating refractive shards
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let shard_count = clamp(round(u.params0.x), 4.0, 32.0);
    let shard_size = u.params0.y;
    let spread = u.params0.z;
    let chroma_edge = u.params0.w;
    let refraction = u.params1.x;
    let spin = u.params1.y;
    let tint = vec3<f32>(u.params1.z, u.params1.w, u.params2.x);
    let horizon_fade = u.params2.y;
    var p = (uv * 2.0 - vec2<f32>(1.0));
    p.x = p.x * (res.x / max(1.0, res.y));
    p.y = -p.y;
    let rot = w4_rot_y(time * spin * 0.2);
    var ro = rot * vec3<f32>(0.0, 0.0, 3.0);
    var rd = rot * normalize(vec3<f32>(p, -1.5));
    let n = i32(shard_count);
    var best_t = 1e9;
    var best_n = vec3<f32>(0.0);
    for (var i = 0; i < 32; i = i + 1) {
      if (i >= n) { break; }
      let fi = f32(i);
      var center = vec3<f32>(
        (w4_hash13(vec3<f32>(fi, 0.0, 0.0)) - 0.5) * 2.0 * spread,
        (w4_hash13(vec3<f32>(fi, 1.0, 0.0)) - 0.5) * 2.0 * spread,
        (w4_hash13(vec3<f32>(fi, 2.0, 0.0)) - 0.5) * 2.0 * spread
      );
      center.y = center.y + sin(time * 0.3 + fi * 2.7) * 0.1;
      center.x = center.x + cos(time * 0.4 + fi * 1.7) * 0.1;
      let s_rot = w4_rot_y(fi * 1.7 + time * 0.1) * w4_rot_x(fi * 0.7);
      let lro = s_rot * (ro - center);
      let lrd = s_rot * rd;
      let bs = shard_size * (0.6 + w4_hash13(vec3<f32>(fi, 5.0, 0.0)));
      let box = w4_isect_box(lro, lrd, vec3<f32>(bs, bs * 0.4, bs));
      if (box.w > 0.0 && box.w < best_t) {
        best_t = box.w;
        best_n = transpose(s_rot) * box.xyz;
      }
    }
    if (best_t > 1e8) {
      return vec4<f32>(tint * 0.04, (1.0 - horizon_fade) * src.a);
    }
    let best_pos = ro + rd * best_t;
    let s_uv = best_pos.xy * 0.3 + vec2<f32>(0.5);
    let refract_dir = best_n.xy * refraction * 0.06;
    var col = vec3<f32>(0.0);
    if (chroma_edge > 0.001) {
      col.r = sample_rgb(s_uv + refract_dir + best_n.xy * chroma_edge * 0.02).r;
      col.g = sample_rgb(s_uv + refract_dir).g;
      col.b = sample_rgb(s_uv + refract_dir - best_n.xy * chroma_edge * 0.02).b;
    } else {
      col = sample_rgb(clamp(s_uv + refract_dir, vec2<f32>(0.0), vec2<f32>(1.0)));
    }
    col = col * tint;
    let light_dir = normalize(vec3<f32>(0.5, 0.7, 0.5));
    let spec = pow(max(dot(reflect(-light_dir, best_n), -rd), 0.0), 16.0);
    col = (col + vec3<f32>(spec) * 0.6) * amount;
    let fade = 1.0 - clamp((best_t - 2.0) / 3.0, 0.0, 1.0);
    let alpha = mix(1.0, fade, horizon_fade);
    return vec4<f32>(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)), alpha * src.a);
  }
  if (code == 155u) {
    // tube-lattice: ring of vertical tubes wrapped with source
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let tube_count = clamp(round(u.params0.x), 1.0, 12.0);
    let tube_radius = u.params0.y;
    let spread = u.params0.z;
    let spin = u.params0.w;
    let tilt = u.params1.x;
    let twist = u.params1.y;
    let rim_color = vec3<f32>(u.params1.z, u.params1.w, u.params2.x);
    let horizon_fade = u.params2.y;
    let tau = 6.28318530718;
    var p = (uv * 2.0 - vec2<f32>(1.0));
    p.x = p.x * (res.x / max(1.0, res.y));
    p.y = -p.y;
    let rot = w4_rot_y(time * spin * 0.3) * w4_rot_x(tilt * 3.14159265 * 0.5);
    var ro = rot * vec3<f32>(0.0, 0.0, 3.0);
    var rd = rot * normalize(vec3<f32>(p, -1.5));
    let n = i32(tube_count);
    var best_t = 1e9;
    var best_n = vec3<f32>(0.0);
    var best_hit = vec3<f32>(0.0);
    for (var i = 0; i < 12; i = i + 1) {
      if (i >= n) { break; }
      let fi = f32(i);
      let ang = fi / tube_count * tau;
      var offset = vec3<f32>(cos(ang), 0.0, sin(ang)) * spread;
      offset = w4_rot_z(twist * sin(time * 0.2 + fi)) * offset;
      let cyl = w4_isect_cyl_y(ro - offset, rd, tube_radius);
      if (cyl.w > 0.0 && cyl.w < best_t) {
        let hit = ro + rd * cyl.w;
        if (abs(hit.y - offset.y) > 1.5) { continue; }
        best_t = cyl.w;
        best_n = cyl.xyz;
        best_hit = hit;
      }
    }
    if (best_t > 1e8) {
      return vec4<f32>(rim_color * 0.04, (1.0 - horizon_fade) * src.a);
    }
    let ang2 = atan2(best_n.z, best_n.x) / tau + 0.5;
    let y_u = best_hit.y * 0.5 + 0.5;
    let tex = sample_rgb(vec2<f32>(ang2, y_u));
    let rim = w4_fresnel(best_n, rd, 1.6);
    let col = tex * amount + rim_color * rim * 0.7;
    let fade = 1.0 - clamp((best_t - 2.0) / 3.0, 0.0, 1.0);
    let alpha = mix(1.0, fade, horizon_fade);
    return vec4<f32>(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)), alpha * src.a);
  }
  if (code == 156u) {
    // disco-mirror-ball: faceted mirror sphere with chase lights
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let radius = u.params0.x;
    let facet_count = max(2.0, u.params0.y);
    let spin = u.params0.z;
    let tilt = u.params0.w;
    let chase_speed = u.params1.x;
    let chase_hue_width = u.params1.y;
    let sparkle = u.params1.z;
    let highlight = vec3<f32>(u.params1.w, u.params2.x, u.params2.y);
    let horizon_fade = u.params2.z;
    var p = (uv * 2.0 - vec2<f32>(1.0));
    p.x = p.x * (res.x / max(1.0, res.y));
    p.y = -p.y;
    let ro = vec3<f32>(0.0, 0.0, 2.8);
    let rd = normalize(vec3<f32>(p, -1.7));
    let t = w4_isect_sphere(ro, rd, radius);
    if (t < 0.0) {
      return vec4<f32>(highlight * 0.04, (1.0 - horizon_fade) * src.a);
    }
    let pos = ro + rd * t;
    var n = normalize(pos);
    n = w4_rot_y(time * spin * 0.3) * w4_rot_x(tilt * 3.14159265 * 0.5) * n;
    let suv = w4_sphere_uv(n);
    let facet_size = vec2<f32>(1.0 / facet_count, 1.0 / (facet_count * 0.5));
    let facet_idx = floor(suv / facet_size);
    let facet_center = (facet_idx + vec2<f32>(0.5)) * facet_size;
    let tex = sample_rgb(facet_center);
    let in_facet = fract(suv / facet_size);
    var edge = smoothstep(0.92, 1.0, max(in_facet.x, in_facet.y)) + smoothstep(0.92, 1.0, max(1.0 - in_facet.x, 1.0 - in_facet.y));
    edge = clamp(edge, 0.0, 1.0);
    let chase = sin(time * chase_speed + facet_idx.x * 1.7 + facet_idx.y * 2.3) * 0.5 + 0.5;
    let chase_tint = w4_hsv2rgb(vec3<f32>(fract(time * 0.05 + chase * chase_hue_width), 0.8, 1.0));
    var col = mix(tex, tex * chase_tint, chase * 0.5);
    let spark = step(1.0 - sparkle * 0.3, fx_hash_key(facet_idx, floor(time * 4.0), 0x2eu));
    col = col + highlight * spark * 1.5 + highlight * edge * 0.5;
    col = col * amount;
    let rim = w4_fresnel(n, rd, 2.5);
    col = col + highlight * rim * 0.4;
    let alpha = clamp(1.0 - rim * horizon_fade * 0.5, 0.0, 1.0);
    return vec4<f32>(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)), alpha * src.a);
  }
  if (code == 157u) {
    // lissajous-knot: tube along a 3D lissajous curve
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let ratio = vec3<f32>(u.params0.x, u.params0.y, u.params0.z);
    let phase_x = u.params0.w;
    let phase_y = u.params1.x;
    let tube_radius = u.params1.y;
    let k_scale = u.params1.z;
    let spin = u.params1.w;
    let tilt = u.params2.x;
    let tube_color = vec3<f32>(u.params2.y, u.params2.z, u.params2.w);
    let horizon_fade = clamp(p_or(u.params3.x, 0.6), 0.0, 1.0);
    let tau = 6.28318530718;
    var p = (uv * 2.0 - vec2<f32>(1.0));
    p.x = p.x * (res.x / max(1.0, res.y));
    p.y = -p.y;
    let rot = w4_rot_y(time * spin * 0.3) * w4_rot_x(tilt * 3.14159265 * 0.5);
    var ro = rot * vec3<f32>(0.0, 0.0, 3.0);
    var rd = rot * normalize(vec3<f32>(p, -1.5));
    var best_t = 1e9;
    var best_pt = vec3<f32>(0.0);
    var best_u = 0.0;
    for (var i = 0; i < 64; i = i + 1) {
      let ti = f32(i) / 63.0 * tau;
      let pt = vec3<f32>(
        sin(ratio.x * ti + phase_x * tau),
        sin(ratio.y * ti + phase_y * tau),
        sin(ratio.z * ti)
      ) * k_scale;
      let t = w4_isect_sphere(ro - pt, rd, tube_radius);
      if (t > 0.0 && t < best_t) {
        best_t = t;
        best_pt = pt;
        best_u = ti / tau;
      }
    }
    if (best_t > 1e8) {
      return vec4<f32>(tube_color * 0.05, (1.0 - horizon_fade) * src.a);
    }
    let hit = ro + rd * best_t;
    let n = normalize(hit - best_pt);
    let ang = atan2(n.z, n.x) / tau + 0.5;
    let tex = sample_rgb(vec2<f32>(best_u, ang));
    let light_dir = normalize(vec3<f32>(0.5, 0.7, 0.5));
    let diff = max(dot(n, light_dir), 0.0);
    let col = (tex * amount + tube_color * 0.3) * (0.4 + diff * 0.7);
    let fade = 1.0 - clamp((best_t - 2.0) / 2.5, 0.0, 1.0);
    let alpha = mix(1.0, fade, horizon_fade);
    return vec4<f32>(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)), alpha * src.a);
  }
  if (code == 158u) {
    // helix-particle-stream: rising helix particle tubes
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let helices = clamp(round(u.params0.x), 1.0, 6.0);
    let helix_radius = u.params0.y;
    let turns = u.params0.z;
    let height = u.params0.w;
    let tube_radius = u.params1.x;
    let rise_speed = u.params1.y;
    let spin = u.params1.z;
    let tilt = u.params1.w;
    let tint = vec3<f32>(u.params2.x, u.params2.y, u.params2.z);
    let horizon_fade = u.params2.w;
    let tau = 6.28318530718;
    var p = (uv * 2.0 - vec2<f32>(1.0));
    p.x = p.x * (res.x / max(1.0, res.y));
    p.y = -p.y;
    let rot = w4_rot_y(time * spin * 0.3) * w4_rot_x(tilt * 3.14159265 * 0.5);
    var ro = rot * vec3<f32>(0.0, 0.0, 3.0);
    var rd = rot * normalize(vec3<f32>(p, -1.5));
    let n_helix = i32(helices);
    var best_t = 1e9;
    var best_u = 0.0;
    var best_pt = vec3<f32>(0.0);
    var best_h = 0.0;
    for (var h = 0; h < 6; h = h + 1) {
      if (h >= n_helix) { break; }
      for (var i = 0; i < 40; i = i + 1) {
        var ti = f32(i) / 39.0;
        ti = fract(ti + time * rise_speed * 0.05);
        let ang = ti * turns * tau + f32(h) * (tau / helices);
        let pt = vec3<f32>(cos(ang) * helix_radius, (ti - 0.5) * height, sin(ang) * helix_radius);
        let t = w4_isect_sphere(ro - pt, rd, tube_radius);
        if (t > 0.0 && t < best_t) {
          best_t = t;
          best_u = ti;
          best_pt = pt;
          best_h = f32(h);
        }
      }
    }
    if (best_t > 1e8) {
      return vec4<f32>(tint * 0.04, (1.0 - horizon_fade) * src.a);
    }
    let hit = ro + rd * best_t;
    let n = normalize(hit - best_pt);
    let tex = sample_rgb(vec2<f32>(best_u, best_h / helices));
    let light_dir = normalize(vec3<f32>(0.5, 0.7, 0.5));
    let diff = max(dot(n, light_dir), 0.0);
    let col = tex * amount * (0.5 + diff * 0.7);
    let fade = 1.0 - clamp((best_t - 2.0) / 2.5, 0.0, 1.0);
    let alpha = mix(1.0, fade, horizon_fade);
    return vec4<f32>(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)), alpha * src.a);
  }
  if (code == 159u) {
    // donut-constellation: textured torus with orbiting stars
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let major_r = u.params0.x;
    let minor_r = u.params0.y;
    let star_count = clamp(round(u.params0.z), 4.0, 32.0);
    let star_size = u.params0.w;
    let spin = u.params1.x;
    let tilt = u.params1.y;
    let torus_color = vec3<f32>(u.params1.z, u.params1.w, u.params2.x);
    let star_color = vec3<f32>(u.params2.y, u.params2.z, u.params2.w);
    let horizon_fade = clamp(p_or(u.params3.x, 0.6), 0.0, 1.0);
    let tau = 6.28318530718;
    var p = (uv * 2.0 - vec2<f32>(1.0));
    p.x = p.x * (res.x / max(1.0, res.y));
    p.y = -p.y;
    let rot = w4_rot_y(time * spin * 0.3) * w4_rot_x(tilt * 3.14159265 * 0.6);
    var ro = rot * vec3<f32>(0.0, 0.0, 3.0);
    var rd = rot * normalize(vec3<f32>(p, -1.5));
    var t = 0.0;
    var hit = false;
    var hp = ro;
    for (var i = 0; i < 72; i = i + 1) {
      hp = ro + rd * t;
      let d = w4_sd_torus(hp, major_r, minor_r);
      if (d < 0.002) { hit = true; break; }
      t = t + max(d * 0.8, 0.005);
      if (t > 8.0) { break; }
    }
    if (!hit) {
      return vec4<f32>(torus_color * 0.04, (1.0 - horizon_fade) * src.a);
    }
    let ring = normalize(vec3<f32>(hp.x, 0.0, hp.z)) * major_r;
    let n = normalize(hp - ring);
    let u_c = atan2(hp.z, hp.x) / tau + 0.5;
    let v_c = atan2(hp.y, length(hp.xz) - major_r) / tau + 0.5;
    let tex = sample_rgb(vec2<f32>(u_c, v_c));
    let rim = w4_fresnel(n, rd, 2.5);
    var col = tex * amount + torus_color * rim * 0.5;
    let stars = i32(star_count);
    for (var i = 0; i < 32; i = i + 1) {
      if (i >= stars) { break; }
      let fi = f32(i);
      let star_ang = fi / star_count * tau + time * 0.05;
      let star_pos = vec3<f32>(cos(star_ang) * major_r, 0.0, sin(star_ang) * major_r);
      let d_star = distance(hp, star_pos);
      col = col + star_color * smoothstep(star_size, 0.0, d_star) * 1.5;
    }
    let fade = 1.0 - clamp((t - 2.0) / 3.0, 0.0, 1.0);
    let alpha = mix(1.0, fade, horizon_fade);
    return vec4<f32>(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)), alpha * src.a);
  }
  if (code == 160u) {
    // sphere-project: image projected on a lit sphere
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let roughness = u.params0.x;
    let spin_spd = u.params0.y * 2.0;
    let rim_glow = u.params0.z;
    let tint = vec3<f32>(u.params0.w, u.params1.x, u.params1.y);
    let tau = 6.28318530718;
    var centered = (uv - vec2<f32>(0.5)) * vec2<f32>(res.x / max(1.0, res.y), 1.0);
    centered.y = -centered.y;
    let r = length(centered);
    let sphere_r = 0.45;
    if (r < sphere_r) {
      let z = sqrt(sphere_r * sphere_r - r * r);
      let normal = normalize(vec3<f32>(centered, z));
      let angle = time * spin_spd;
      let ca = cos(angle); let sa = sin(angle);
      let rot_n = vec3<f32>(normal.x * ca - normal.z * sa, normal.y, normal.x * sa + normal.z * ca);
      let suv = vec2<f32>(atan2(rot_n.z, rot_n.x) / tau + 0.5, asin(clamp(rot_n.y, -1.0, 1.0)) / 3.14159265 + 0.5);
      let tex_color = sample_rgb(suv);
      let light_dir = normalize(vec3<f32>(0.5, 0.7, 1.0));
      let diff = max(dot(normal, light_dir), 0.0);
      let spec = pow(max(dot(reflect(-light_dir, normal), vec3<f32>(0.0, 0.0, 1.0)), 0.0), mix(4.0, 64.0, roughness));
      let fres = pow(1.0 - abs(normal.z), 3.0) * rim_glow;
      let lit = tex_color * (diff * 0.7 + 0.3) * tint + vec3<f32>(spec * 0.3) + vec3<f32>(fres) * tint;
      return vec4<f32>(clamp(mix(src.rgb, lit, amount), vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
    }
    let edge_fade = smoothstep(sphere_r + 0.02, sphere_r, r);
    return vec4<f32>(mix(src.rgb, src.rgb * 0.3, edge_fade * amount * 0.5), src.a);
  }
  if (code == 161u) {
    // cube-project: image on the faces of a spinning cube
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let cube_size = 0.3 + u.params0.x * 0.5;
    let edge_glow = u.params0.x;
    let spin_spd = u.params0.y * 1.5;
    let manual_rot = u.params0.z;
    let tint = vec3<f32>(u.params0.w, u.params1.x, u.params1.y);
    var centered = (uv - vec2<f32>(0.5)) * vec2<f32>(res.x / max(1.0, res.y), 1.0);
    centered.y = -centered.y;
    var ro = vec3<f32>(0.0, 0.0, -2.5);
    var rd = normalize(vec3<f32>(centered, 1.0));
    let angle = time * spin_spd + manual_rot;
    let tilt = 0.4;
    let ca = cos(angle); let sa = sin(angle);
    rd = vec3<f32>(ca * rd.x - sa * rd.z, rd.y, sa * rd.x + ca * rd.z);
    ro = vec3<f32>(ca * ro.x - sa * ro.z, ro.y, sa * ro.x + ca * ro.z);
    let ct = cos(tilt); let st = sin(tilt);
    rd = vec3<f32>(rd.x, ct * rd.y - st * rd.z, st * rd.y + ct * rd.z);
    ro = vec3<f32>(ro.x, ct * ro.y - st * ro.z, st * ro.y + ct * ro.z);
    let inv_rd = 1.0 / rd;
    let t1 = (vec3<f32>(-cube_size) - ro) * inv_rd;
    let t2 = (vec3<f32>(cube_size) - ro) * inv_rd;
    let t_min = min(t1, t2);
    let t_max = max(t1, t2);
    let t_near = max(max(t_min.x, t_min.y), t_min.z);
    let t_far = min(min(t_max.x, t_max.y), t_max.z);
    if (t_near < t_far && t_far > 0.0) {
      let t = select(t_far, t_near, t_near > 0.0);
      let hit_pos = ro + rd * t;
      let abs_hit = abs(hit_pos);
      var face_uv = hit_pos.xy / cube_size * 0.5 + vec2<f32>(0.5);
      var normal = vec3<f32>(0.0, 0.0, sign(hit_pos.z));
      if (abs_hit.x > abs_hit.y - 0.001 && abs_hit.x > abs_hit.z - 0.001) {
        face_uv = hit_pos.yz / cube_size * 0.5 + vec2<f32>(0.5);
        normal = vec3<f32>(sign(hit_pos.x), 0.0, 0.0);
      } else if (abs_hit.y > abs_hit.z - 0.001) {
        face_uv = hit_pos.xz / cube_size * 0.5 + vec2<f32>(0.5);
        normal = vec3<f32>(0.0, sign(hit_pos.y), 0.0);
      }
      let tex_color = sample_rgb(clamp(face_uv, vec2<f32>(0.0), vec2<f32>(1.0)));
      let light_dir = normalize(vec3<f32>(0.5, 0.7, 1.0));
      let diff = max(dot(normal, light_dir), 0.0) * 0.7 + 0.3;
      var lit = tex_color * diff * tint;
      let edge_dist = vec2<f32>(1.0) - abs(face_uv * 2.0 - vec2<f32>(1.0));
      let edge = smoothstep(0.02, 0.08, min(edge_dist.x, edge_dist.y));
      lit = lit + vec3<f32>(1.0 - edge) * edge_glow * tint;
      return vec4<f32>(clamp(lit, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
    }
    return vec4<f32>(src.rgb * 0.15, src.a);
  }
  if (code == 162u) {
    // cylinder-wrap: image wrapped on a spinning cylinder
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let radius = 0.2 + u.params0.x * 0.8;
    let spin_speed = u.params0.y * 2.0;
    let perspective = 0.5 + u.params0.z * 2.0;
    let tau = 6.28318530718;
    var p = (uv - vec2<f32>(0.5)) * 2.0;
    p.x = p.x * (res.x / max(1.0, res.y));
    p.y = -p.y;
    let angle = time * spin_speed;
    let ro = vec3<f32>(0.0, 0.0, -2.0 - perspective);
    let rd = normalize(vec3<f32>(p, 2.0));
    let a = rd.x * rd.x + rd.z * rd.z;
    let b = 2.0 * (ro.x * rd.x + ro.z * rd.z);
    let c = ro.x * ro.x + ro.z * ro.z - radius * radius;
    let disc = b * b - 4.0 * a * c;
    var col = src.rgb * 0.1;
    if (disc > 0.0) {
      let t = (-b - sqrt(disc)) / (2.0 * a);
      if (t > 0.0) {
        let hit = ro + t * rd;
        if (abs(hit.y) < 1.0) {
          let theta = atan2(hit.x, hit.z) + angle;
          let tex_u = fract(theta / tau);
          let tex_v = hit.y * 0.5 + 0.5;
          let tex_col = sample_rgb(vec2<f32>(tex_u, tex_v));
          let normal = normalize(vec3<f32>(hit.x, 0.0, hit.z));
          let light_dir = normalize(vec3<f32>(0.5, 0.7, -1.0));
          let diff = max(dot(normal, light_dir), 0.0) * 0.6 + 0.4;
          let view_dir = normalize(-rd);
          let half_dir = normalize(light_dir + view_dir);
          let spec = pow(max(dot(normal, half_dir), 0.0), 32.0) * 0.5;
          col = tex_col * diff + vec3<f32>(spec);
        }
      }
    }
    return vec4<f32>(clamp(mix(src.rgb, col, amount), vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 163u) {
    // torus-tunnel: fly through the inside of a torus
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let tube_radius = 0.3 + u.params0.x * 0.7;
    let fly_speed = u.params0.y * 1.5;
    let twist = u.params0.z * 4.0;
    let tau = 6.28318530718;
    var p = (uv - vec2<f32>(0.5)) * 2.0;
    p.x = p.x * (res.x / max(1.0, res.y));
    p.y = -p.y;
    let major_r = 1.5;
    let t = time * fly_speed;
    let cam_angle = t;
    var cam_pos = vec3<f32>(cos(cam_angle) * major_r, 0.0, sin(cam_angle) * major_r);
    let cam_fwd = normalize(vec3<f32>(-sin(cam_angle), 0.0, cos(cam_angle)));
    var cam_up = vec3<f32>(0.0, 1.0, 0.0);
    let cam_right = normalize(cross(cam_fwd, cam_up));
    cam_up = cross(cam_right, cam_fwd);
    let tw = t * twist;
    let t_right = cam_right * cos(tw) + cam_up * sin(tw);
    let t_up = -cam_right * sin(tw) + cam_up * cos(tw);
    let rd = normalize(cam_fwd + p.x * t_right * 0.8 + p.y * t_up * 0.8);
    cam_pos = cam_pos + cam_fwd * 0.01;
    var col = vec3<f32>(0.0);
    var total_dist = 0.0;
    var hit = false;
    for (var i = 0; i < 60; i = i + 1) {
      let pos = cam_pos + rd * total_dist;
      let d = -w4_sd_torus(pos, major_r, tube_radius);
      if (d < 0.002) { hit = true; break; }
      if (total_dist > 10.0) { break; }
      total_dist = total_dist + max(d, 0.005);
    }
    if (hit) {
      let hit_pos = cam_pos + rd * total_dist;
      let ring_angle = atan2(hit_pos.z, hit_pos.x);
      let local_p = vec2<f32>(length(hit_pos.xz) - major_r, hit_pos.y);
      let tube_angle = atan2(local_p.y, local_p.x);
      let tex_uv = vec2<f32>(fract(ring_angle / tau + 0.5), fract(tube_angle / tau + 0.5));
      let tex_col = sample_rgb(tex_uv);
      let fog = exp(-total_dist * 0.3);
      col = tex_col * fog + vec3<f32>(0.02, 0.01, 0.03);
    }
    return vec4<f32>(clamp(mix(src.rgb, col, amount), vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 164u) {
    // diamond-gem: faceted gem with refraction + rainbow caustics
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let facets = 4.0 + u.params0.x * 16.0;
    let rot_speed = u.params0.y * 2.0;
    let sparkle = u.params0.z;
    let tau = 6.28318530718;
    var p = (uv - vec2<f32>(0.5)) * 2.0;
    p.x = p.x * (res.x / max(1.0, res.y));
    p.y = -p.y;
    let t = time * rot_speed;
    let ca = cos(t); let sa = sin(t);
    let rp = vec2<f32>(p.x * ca - p.y * sa * 0.3, p.x * sa * 0.3 + p.y * ca);
    let ax = abs(rp.x);
    let top_width = 0.6;
    let equator_y = -0.15;
    let crown_y = -0.55;
    let point_y = 0.75;
    let t_crown = clamp((rp.y - equator_y) / (crown_y - equator_y), 0.0, 1.0);
    let crown_width = mix(top_width, top_width * 0.7, t_crown);
    let t_pav = clamp((rp.y - equator_y) / (point_y - equator_y), 0.0, 1.0);
    let pav_width = mix(top_width, 0.0, t_pav);
    let half_width = mix(pav_width, crown_width, step(rp.y, equator_y));
    let in_diamond = step(ax, half_width) * step(crown_y, rp.y) * step(rp.y, point_y);
    let angle = atan2(rp.y - equator_y, rp.x);
    let q_angle = floor(angle * facets / tau + 0.5) * tau / facets;
    let facet_n2 = vec2<f32>(cos(q_angle), sin(q_angle));
    let facet_normal = normalize(vec3<f32>(facet_n2.x, facet_n2.y, 0.6));
    let ref_xy = facet_n2 * 0.4;
    let tex_col = sample_rgb(clamp(uv + ref_xy * 0.15, vec2<f32>(0.0), vec2<f32>(1.0)));
    let tex_r = sample_rgb(clamp(uv + ref_xy * 0.20, vec2<f32>(0.0), vec2<f32>(1.0)));
    let tex_b = sample_rgb(clamp(uv + ref_xy * 0.10, vec2<f32>(0.0), vec2<f32>(1.0)));
    let dispersed = vec3<f32>(tex_r.r, tex_col.g, tex_b.b);
    let light_dir = normalize(vec3<f32>(0.5, -0.8, 1.0));
    let diff = max(dot(facet_normal, light_dir), 0.0);
    let view_dir = vec3<f32>(0.0, 0.0, 1.0);
    let half_v = normalize(light_dir + view_dir);
    let spec = pow(max(dot(facet_normal, half_v), 0.0), 80.0);
    let fres = pow(1.0 - max(dot(view_dir, facet_normal), 0.0), 3.0);
    let caustic_angle = angle + t * 0.5;
    let rainbow = vec3<f32>(0.5) + 0.5 * cos(tau * (vec3<f32>(caustic_angle / tau) + vec3<f32>(0.0, 0.33, 0.67)));
    var gem_col = dispersed * (diff * 0.6 + 0.4);
    gem_col = gem_col + rainbow * fres * 0.4 + vec3<f32>(spec) * sparkle * 3.0 + rainbow * spec * sparkle * 0.5;
    let edge_dist = abs(ax - half_width * 0.97);
    let edge = smoothstep(0.02, 0.0, edge_dist) * in_diamond;
    gem_col = gem_col + vec3<f32>(0.8, 0.85, 1.0) * edge * 0.5;
    var col = mix(src.rgb * 0.15, gem_col, in_diamond);
    col = mix(src.rgb, col, amount);
    return vec4<f32>(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 165u) {
    // shatter-3d: voronoi shards exploding with gravity + rotation
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let force = amount * 2.0;
    let shard_size = mix(4.0, 20.0, u.params0.x);
    let speed = 0.5 + u.params0.y * 2.0;
    let gravity = u.params0.z * 0.5;
    let tau = 6.28318530718;
    let phase = sin(time * speed) * 0.5 + 0.5;
    let explode = phase * force;
    let cell_size = vec2<f32>(shard_size) / res;
    let cell_id = floor(uv / cell_size);
    var min_dist = 10.0;
    var closest_id = cell_id;
    var closest_center = vec2<f32>(0.5);
    for (var y = -1; y <= 1; y = y + 1) {
      for (var x = -1; x <= 1; x = x + 1) {
        let neighbor = cell_id + vec2<f32>(f32(x), f32(y));
        let point = vec2<f32>(hash21(neighbor), hash21(neighbor + vec2<f32>(57.0)));
        let diff2 = neighbor + point - uv / cell_size;
        let d = dot(diff2, diff2);
        if (d < min_dist) {
          min_dist = d;
          closest_id = neighbor;
          closest_center = neighbor + point;
        }
      }
    }
    let shard_angle = hash21(closest_id) * tau;
    let shard_delay = hash21(closest_id + vec2<f32>(57.0)) * 0.5;
    let local_explode = max(explode - shard_delay, 0.0);
    let dir = normalize(closest_center * cell_size - vec2<f32>(0.5) + vec2<f32>(1e-6));
    var offset = dir * local_explode * 0.3;
    offset.y = offset.y - gravity * local_explode * local_explode;
    let rot = local_explode * shard_angle * 2.0;
    let center = closest_center * cell_size;
    var rot_uv = uv - center;
    let cs = cos(rot); let sn = sin(rot);
    rot_uv = vec2<f32>(rot_uv.x * cs - rot_uv.y * sn, rot_uv.x * sn + rot_uv.y * cs) + center;
    let sample_uv = rot_uv - offset;
    let edge = smoothstep(0.01, 0.03, sqrt(min_dist));
    let depth = 1.0 - local_explode * 0.3;
    var col = sample_rgb(clamp(sample_uv, vec2<f32>(0.0), vec2<f32>(1.0))) * depth * edge;
    let edge_highlight = 1.0 - smoothstep(0.02, 0.06, sqrt(min_dist));
    col = col + edge_highlight * vec3<f32>(0.3) * local_explode;
    return vec4<f32>(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
