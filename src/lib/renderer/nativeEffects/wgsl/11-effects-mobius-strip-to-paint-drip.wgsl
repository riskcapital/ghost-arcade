  if (code == 166u) {
    // mobius-strip: image wrapped along a rotating mobius band
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let strip_w = 0.1 + u.params0.x * 0.5;
    let rot_speed = u.params0.y * 1.5;
    let twist_amt = 1.0 + u.params0.z * 4.0;
    let tau = 6.28318530718;
    var p = (uv - vec2<f32>(0.5)) * 2.0;
    p.x = p.x * (res.x / max(1.0, res.y));
    p.y = -p.y;
    let t = time * rot_speed;
    let ro = vec3<f32>(0.0, 1.2, -3.0);
    let fwd = normalize(-ro);
    let right = normalize(cross(fwd, vec3<f32>(0.0, 1.0, 0.0)));
    let up = cross(right, fwd);
    let rd = normalize(fwd + p.x * right + p.y * up);
    var min_dist = 100.0;
    var best_u = 0.0;
    var best_v = 0.0;
    for (var i = 0; i < 48; i = i + 1) {
      let u0 = f32(i) / 48.0 * tau;
      for (var j = 0; j < 6; j = j + 1) {
        let v0 = f32(j) / 5.0 * 2.0 - 1.0;
        let half_twist = u0 * twist_amt * 0.5;
        let big_r = 1.2;
        let mp = vec3<f32>(
          (big_r + v0 * strip_w * cos(half_twist)) * cos(u0 + t),
          v0 * strip_w * sin(half_twist),
          (big_r + v0 * strip_w * cos(half_twist)) * sin(u0 + t)
        );
        let diff3 = mp - ro;
        let along = dot(diff3, rd);
        if (along > 0.0) {
          let closest = ro + rd * along;
          let d = length(mp - closest);
          if (d < min_dist) {
            min_dist = d;
            best_u = u0;
            best_v = v0;
          }
        }
      }
    }
    var col = src.rgb * 0.08;
    if (min_dist < 0.08) {
      var tex_col = sample_rgb(vec2<f32>(fract(best_u / tau), best_v * 0.5 + 0.5));
      let shade = smoothstep(0.08, 0.01, min_dist);
      let light = 0.5 + 0.5 * sin(best_u * 2.0 + t);
      tex_col = tex_col * (0.6 + 0.4 * light);
      col = tex_col * shade;
    }
    return vec4<f32>(clamp(mix(src.rgb, col, amount), vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 167u) {
    // voxel-displace: isometric voxel height blocks from luma
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let depth_scale = 0.3 + amount * 1.5;
    let grid_res = floor(mix(6.0, 32.0, u.params0.x));
    let rot_angle = time * u.params0.y * 0.8;
    let gap = u.params0.z * 0.3;
    var p = (uv - vec2<f32>(0.5)) * 2.0;
    p.x = p.x * (res.x / max(1.0, res.y));
    p.y = -p.y;
    let ca = cos(rot_angle); let sa = sin(rot_angle);
    let rp = vec2<f32>(p.x * ca - p.y * sa, p.x * sa + p.y * ca);
    let iso_p = vec2<f32>(rp.x, rp.y / 0.65);
    let grid_uv = iso_p * 0.5 + vec2<f32>(0.5);
    let voxel_id = floor(grid_uv * grid_res);
    let cell_uv = fract(grid_uv * grid_res);
    let tex_coord = (voxel_id + vec2<f32>(0.5)) / grid_res;
    let tex_col = sample_rgb(clamp(tex_coord, vec2<f32>(0.0), vec2<f32>(1.0)));
    let height = dot(tex_col, vec3<f32>(0.2126, 0.7152, 0.0722)) * depth_scale;
    let in_grid = step(0.0, grid_uv.x) * step(grid_uv.x, 1.0) * step(0.0, grid_uv.y) * step(grid_uv.y, 1.0);
    let half_gap = gap * 0.5;
    let in_cell = step(half_gap, cell_uv.x) * step(cell_uv.x, 1.0 - half_gap) * step(half_gap, cell_uv.y) * step(cell_uv.y, 1.0 - half_gap);
    let left_tex = sample_rgb(clamp((voxel_id + vec2<f32>(-0.5, 0.5)) / grid_res, vec2<f32>(0.0), vec2<f32>(1.0)));
    let front_tex = sample_rgb(clamp((voxel_id + vec2<f32>(0.5, 1.5)) / grid_res, vec2<f32>(0.0), vec2<f32>(1.0)));
    let left_h = dot(left_tex, vec3<f32>(0.2126, 0.7152, 0.0722)) * depth_scale;
    let front_h = dot(front_tex, vec3<f32>(0.2126, 0.7152, 0.0722)) * depth_scale;
    let side_exposure_x = max(height - left_h, 0.0);
    let side_exposure_y = max(height - front_h, 0.0);
    let top_face = in_cell;
    let right_side = step(0.0, side_exposure_x) * step(cell_uv.x, half_gap * 3.0) * (1.0 - step(half_gap, cell_uv.x));
    let front_side = step(0.0, side_exposure_y) * step(1.0 - half_gap * 3.0, cell_uv.y) * step(cell_uv.y, 1.0);
    let voxel_col = tex_col * 1.1 * top_face + tex_col * 0.6 * right_side + tex_col * 0.4 * front_side;
    let show_voxel = in_grid * max(top_face, max(right_side, front_side));
    var col = mix(vec3<f32>(0.02), voxel_col, show_voxel);
    let ao = smoothstep(0.0, half_gap * 2.0, min(cell_uv.x, min(cell_uv.y, min(1.0 - cell_uv.x, 1.0 - cell_uv.y))));
    col = col * mix(0.7, 1.0, ao);
    col = col * (0.6 + height * 0.6);
    return vec4<f32>(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 168u) {
    // wave-surface: refracting water plane
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let amp = 0.05 + amount * 0.3;
    let freq = 2.0 + u.params0.x * 10.0;
    let speed = 0.5 + u.params0.y * 3.0;
    let specular = u.params0.z;
    let t = time * speed;
    var p = (uv - vec2<f32>(0.5)) * 2.0;
    p.x = p.x * (res.x / max(1.0, res.y));
    p.y = -p.y;
    let ro = vec3<f32>(0.0, 2.0, -1.5);
    let rd = normalize(vec3<f32>(p.x, -1.2, p.y + 0.5));
    let t_plane = -ro.y / rd.y;
    var col = vec3<f32>(0.01, 0.02, 0.05);
    if (t_plane > 0.0) {
      let hit_pos = ro + rd * t_plane;
      let sp = hit_pos.xz;
      let eps = 0.01;
      var h = 0.0; var h_l = 0.0; var h_r = 0.0; var h_d = 0.0; var h_u = 0.0;
      var f_muls = array<f32, 5>(1.0, 0.7, 0.5, 0.8, 2.0);
      var t_muls = array<f32, 5>(1.3, 0.9, 1.7, 2.1, 2.5);
      var a_muls = array<f32, 5>(0.5, 0.3, 0.2, 0.15, 0.1);
      var dirs_a = array<vec2<f32>, 5>(vec2<f32>(1.0, 0.0), vec2<f32>(0.0, 1.0), vec2<f32>(1.0, 1.0), vec2<f32>(1.0, -1.0), vec2<f32>(2.0, 1.5));
      for (var w = 0; w < 5; w = w + 1) {
        let f_mul = f_muls[w];
        let t_mul = t_muls[w];
        let a_mul = a_muls[w];
        let dir_a = dirs_a[w];
        let norm_d = max(1.0, length(dir_a));
        h = h + sin(dot(sp, dir_a) * freq * f_mul / norm_d + t * t_mul) * a_mul;
        h_l = h_l + sin(dot(sp - vec2<f32>(eps, 0.0), dir_a) * freq * f_mul / norm_d + t * t_mul) * a_mul;
        h_r = h_r + sin(dot(sp + vec2<f32>(eps, 0.0), dir_a) * freq * f_mul / norm_d + t * t_mul) * a_mul;
        h_d = h_d + sin(dot(sp - vec2<f32>(0.0, eps), dir_a) * freq * f_mul / norm_d + t * t_mul) * a_mul;
        h_u = h_u + sin(dot(sp + vec2<f32>(0.0, eps), dir_a) * freq * f_mul / norm_d + t * t_mul) * a_mul;
      }
      let normal = normalize(vec3<f32>((h_l - h_r) * amp, 2.0 * eps, (h_d - h_u) * amp));
      let refr = refract(rd, normal, 0.75);
      let tex_uv = fract(sp * 0.3 + vec2<f32>(0.5) + refr.xz * 0.1);
      let tex_col = sample_rgb(tex_uv);
      let light_dir = normalize(vec3<f32>(0.3, 1.0, -0.5));
      let diff = max(dot(normal, light_dir), 0.0) * 0.6 + 0.4;
      let view_dir = normalize(-rd);
      let refl_dir = reflect(-light_dir, normal);
      let spec = pow(max(dot(view_dir, refl_dir), 0.0), 32.0) * specular;
      let fres = pow(1.0 - max(dot(view_dir, normal), 0.0), 4.0) * 0.3;
      col = tex_col * diff + vec3<f32>(0.4, 0.6, 0.9) * fres + vec3<f32>(spec);
      col = col * exp(-t_plane * 0.15);
    }
    return vec4<f32>(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 169u) {
    // prism-split: triangular prism with chromatic dispersion
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let separation = amount * 0.15;
    let prism_angle = u.params0.x * 3.14159265;
    let rotation = u.params0.y * 6.28318530718;
    let tint_intensity = u.params0.z;
    let tint = vec3<f32>(u.params0.w, u.params1.x, u.params1.y);
    let tau = 6.28318530718;
    var p = (uv - vec2<f32>(0.5)) * 2.0;
    p.x = p.x * (res.x / max(1.0, res.y));
    p.y = -p.y;
    let ra = rotation + time * 0.3;
    let cra = cos(ra); let sra = sin(ra);
    p = vec2<f32>(cra * p.x - sra * p.y, sra * p.x + cra * p.y);
    let prism_size = 0.4 + prism_angle * 0.3;
    // sdTriangle
    let k = sqrt(3.0);
    var tp = p;
    tp.x = abs(tp.x) - prism_size;
    tp.y = tp.y + prism_size / k;
    if (tp.x + k * tp.y > 0.0) { tp = vec2<f32>(tp.x - k * tp.y, -k * tp.x - tp.y) / 2.0; }
    tp.x = tp.x - clamp(tp.x, -2.0 * prism_size, 0.0);
    let dist = -length(tp) * sign(tp.y);
    let in_prism = smoothstep(0.02, -0.02, dist);
    let base_angle = atan2(p.y, p.x);
    let base_dist = length(p);
    var red_offset = vec2<f32>(cos(base_angle - separation), sin(base_angle - separation)) * separation * base_dist;
    var blue_offset = vec2<f32>(cos(base_angle + separation), sin(base_angle + separation)) * separation * base_dist;
    red_offset = red_offset * (1.0 + in_prism * 4.0);
    blue_offset = blue_offset * (1.0 + in_prism * 4.0);
    var col = vec3<f32>(
      sample_rgb(uv + red_offset).r,
      src.g,
      sample_rgb(uv + blue_offset).b
    );
    col = col * mix(vec3<f32>(1.0), tint, tint_intensity * in_prism);
    let edge_glow = smoothstep(0.05, 0.0, abs(dist)) * 0.6;
    let rainbow = vec3<f32>(0.5) + 0.5 * cos(tau * (vec3<f32>(base_angle / tau) + vec3<f32>(0.0, 0.33, 0.67)));
    col = col + rainbow * edge_glow * separation * 5.0;
    let highlight = pow(max(1.0 - abs(dist) * 5.0, 0.0), 8.0) * 0.2;
    col = col + vec3<f32>(highlight);
    return vec4<f32>(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 170u) {
    // origami-fold: animated paper folds with creases
    let time = u.resolution_time.z;
    let fold_depth = 0.1 + amount * 0.9;
    let fold_count = 2.0 + floor(u.params0.x * 10.0);
    let speed = 0.5 + u.params0.y * 2.0;
    let crease_sharpen = 2.0 + u.params0.z * 20.0;
    let t = time * speed;
    let fold_anim = (sin(t) * 0.5 + 0.5) * fold_depth;
    let h_fold = uv.y * fold_count;
    let h_fold_id = floor(h_fold);
    let h_fold_frac = fract(h_fold);
    let v_fold = uv.x * fold_count;
    let v_fold_id = floor(v_fold);
    let v_fold_frac = fract(v_fold);
    let h_dir = (h_fold_id - floor(h_fold_id * 0.5) * 2.0) * 2.0 - 1.0;
    let v_dir = (v_fold_id - floor(v_fold_id * 0.5) * 2.0) * 2.0 - 1.0;
    let h_angle = (h_fold_frac - 0.5) * 2.0 * h_dir;
    let v_angle = (v_fold_frac - 0.5) * 2.0 * v_dir;
    let fold_normal_z = cos(h_angle * fold_anim * 3.14159265 * 0.5) * cos(v_angle * fold_anim * 3.14159265 * 0.5);
    let fold_normal_x = sin(v_angle * fold_anim * 3.14159265 * 0.5) * 0.5;
    let fold_normal_y = sin(h_angle * fold_anim * 3.14159265 * 0.5) * 0.5;
    let normal = normalize(vec3<f32>(fold_normal_x, fold_normal_y, fold_normal_z));
    let light_dir = normalize(vec3<f32>(0.5, 0.7, 1.0));
    let diff = max(dot(normal, light_dir), 0.0) * 0.6 + 0.4;
    let half_dir = normalize(light_dir + vec3<f32>(0.0, 0.0, 1.0));
    let spec = pow(max(dot(normal, half_dir), 0.0), 16.0) * 0.3;
    let disp_uv = clamp(uv + vec2<f32>(fold_normal_x, fold_normal_y) * fold_anim * 0.02, vec2<f32>(0.0), vec2<f32>(1.0));
    let tex_col = sample_rgb(disp_uv);
    let h_crease = pow(abs(h_fold_frac - 0.5) * 2.0, crease_sharpen);
    let v_crease = pow(abs(v_fold_frac - 0.5) * 2.0, crease_sharpen);
    let crease_dark = mix(0.6, 1.0, min(h_crease, v_crease));
    let shadow = mix(1.0, fold_normal_z, fold_anim);
    var col = tex_col * diff * crease_dark * shadow + vec3<f32>(spec) * fold_anim;
    let edge_dist = min(abs(h_fold_frac - 0.5), abs(v_fold_frac - 0.5));
    col = col + vec3<f32>(smoothstep(0.02, 0.0, edge_dist) * fold_anim * 0.4);
    return vec4<f32>(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 171u) {
    // mirror-room: bouncing reflections inside a textured box
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let room_size = 0.5 + u.params0.x * 2.0;
    let cam_speed = u.params0.y * 0.5;
    let refl_fade = 0.3 + u.params0.z * 0.65;
    var p = (uv - vec2<f32>(0.5)) * 2.0;
    p.x = p.x * (res.x / max(1.0, res.y));
    p.y = -p.y;
    let t = time;
    let ro = vec3<f32>(
      sin(t * cam_speed * 0.7) * room_size * 0.3,
      sin(t * cam_speed * 0.5) * room_size * 0.2,
      cos(t * cam_speed * 0.6) * room_size * 0.3
    );
    let look_angle = t * cam_speed * 0.4;
    let fwd = normalize(vec3<f32>(cos(look_angle), sin(t * cam_speed * 0.2) * 0.3, sin(look_angle)));
    let right = normalize(cross(fwd, vec3<f32>(0.0, 1.0, 0.0)));
    let up = cross(right, fwd);
    var ray_pos = ro;
    var ray_dir = normalize(fwd + p.x * right * 0.8 + p.y * up * 0.8);
    var col = vec3<f32>(0.0);
    var energy = 1.0;
    for (var bounce = 0; bounce < 6; bounce = bounce + 1) {
      let t_min = (vec3<f32>(-room_size) - ray_pos) / ray_dir;
      let t_max = (vec3<f32>(room_size) - ray_pos) / ray_dir;
      let t2 = max(t_min, t_max);
      var hit_t = min(min(t2.x, t2.y), t2.z);
      if (hit_t < 0.001) { hit_t = 0.001; }
      let hit_pos = ray_pos + ray_dir * hit_t;
      let abs_hit = abs(hit_pos);
      var normal = vec3<f32>(0.0, 0.0, -sign(ray_dir.z));
      var face_uv = hit_pos.xy / room_size * 0.5 + vec2<f32>(0.5);
      if (abs_hit.x >= abs_hit.y - 0.001 && abs_hit.x >= abs_hit.z - 0.001) {
        normal = vec3<f32>(-sign(ray_dir.x), 0.0, 0.0);
        face_uv = hit_pos.yz / room_size * 0.5 + vec2<f32>(0.5);
      } else if (abs_hit.y >= abs_hit.z - 0.001) {
        normal = vec3<f32>(0.0, -sign(ray_dir.y), 0.0);
        face_uv = hit_pos.xz / room_size * 0.5 + vec2<f32>(0.5);
      }
      let tex_col = sample_rgb(clamp(face_uv, vec2<f32>(0.0), vec2<f32>(1.0)));
      col = col + tex_col * energy * 0.35;
      energy = energy * refl_fade;
      if (energy < 0.01) { break; }
      ray_pos = hit_pos + normal * 0.01;
      ray_dir = reflect(ray_dir, normal);
    }
    return vec4<f32>(clamp(mix(src.rgb, col, amount), vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 172u) {
    // geometric-tile-pro: 3D flip-board tiles
    let time = u.resolution_time.z;
    let tile_count = 3.0 + amount * 15.0;
    let flip_range = u.params0.x * 3.14159265;
    let speed = u.params0.y * 2.0;
    let gap_size = u.params0.z * 0.1;
    let tau = 6.28318530718;
    let tile_id = floor(uv * tile_count);
    let tile_uv = fract(uv * tile_count);
    let border = step(vec2<f32>(gap_size), tile_uv) * step(vec2<f32>(gap_size), vec2<f32>(1.0) - tile_uv);
    let in_tile = border.x * border.y;
    if (in_tile > 0.5) {
      let rnd = hash21(tile_id);
      let flip_angle = sin(time * speed + rnd * tau) * flip_range;
      let centered = tile_uv - vec2<f32>(0.5);
      let cos_a = cos(flip_angle);
      let persp_x = centered.x * cos_a;
      let persp_scale = 1.0 / (1.0 + abs(centered.x * sin(flip_angle)) * 0.5);
      let rotated_uv = vec2<f32>(persp_x, centered.y) * persp_scale + vec2<f32>(0.5);
      let src_uv = (tile_id + clamp(rotated_uv, vec2<f32>(0.01), vec2<f32>(0.99))) / tile_count;
      let tile_color = sample_rgb(src_uv);
      let lighting = 0.6 + 0.4 * cos_a;
      return vec4<f32>(clamp(tile_color * lighting, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
    }
    return vec4<f32>(vec3<f32>(0.02), src.a);
  }
  if (code == 173u) {
    // shingle-stack: overlapping animated shingles with parallax
    let time = u.resolution_time.z;
    let tile_count = floor(mix(3.0, 14.0, u.params0.x));
    let slide_speed = u.params0.y * 2.0;
    let overlap = 0.2 + u.params0.z * 0.4;
    let tau = 6.28318530718;
    var scaled = uv * tile_count;
    let row = floor(scaled.y);
    let row_offset = (row - floor(row * 0.5) * 2.0) * 0.5;
    scaled.x = scaled.x + row_offset;
    let tile_id = floor(scaled);
    let tile_frac = fract(scaled);
    let rnd = hash21(tile_id);
    let rnd2 = hash21(tile_id + vec2<f32>(100.0));
    let lift = sin(rnd * tau + time * slide_speed) * 0.5 + 0.5;
    let parallax_amount = lift * overlap * 0.3;
    let parallax_offset = vec2<f32>((rnd2 - 0.5) * parallax_amount, -parallax_amount * 0.5);
    let tile_uv = (tile_id - vec2<f32>(row_offset, 0.0) + tile_frac) / tile_count;
    let tex_col = sample_rgb(clamp(tile_uv + parallax_offset, vec2<f32>(0.0), vec2<f32>(1.0)));
    let shadow_above = smoothstep(overlap, 0.0, tile_frac.y) * 0.4;
    let shadow_side = smoothstep(overlap * 0.5, 0.0, tile_frac.x) * 0.2;
    let lighting = 0.5 + lift * 0.5;
    let edge_x = min(tile_frac.x, 1.0 - tile_frac.x);
    let edge_y = min(tile_frac.y, 1.0 - tile_frac.y);
    let bevel = smoothstep(0.0, 0.08, min(edge_x, edge_y));
    var col = tex_col * lighting;
    col = col * (1.0 - shadow_above - shadow_side);
    col = col + vec3<f32>((1.0 - bevel) * lift * 0.3);
    col = col * (bevel * 0.3 + 0.7);
    return vec4<f32>(clamp(mix(src.rgb, col, amount), vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 174u) {
    // time-smear: temporal smear approximated with decaying directional/zoom taps
    let time = u.resolution_time.z;
    let blend2 = u.params0.x;
    let decay = clamp(u.params0.y, 0.0, 0.98);
    let s_mode = u32(round(u.params0.z));
    let speed = u.params0.w;
    let t = time * speed;
    let dir = vec2<f32>(cos(t * 0.7), sin(t * 0.7));
    var acc = vec3<f32>(0.0);
    var wsum = 0.0;
    var w = 1.0;
    for (var i = 0u; i < 16u; i = i + 1u) {
      let fi = f32(i);
      var s_uv = uv - dir * amount * 0.02 * fi * blend2;
      if (s_mode >= 1u) {
        s_uv = vec2<f32>(0.5) + (s_uv - vec2<f32>(0.5)) * (1.0 + fi * amount * 0.015);
      }
      acc = acc + sample_rgb(clamp(s_uv, vec2<f32>(0.0), vec2<f32>(1.0))) * w;
      wsum = wsum + w;
      w = w * (0.55 + decay * 0.45);
      if (w < 0.01) { break; }
    }
    return vec4<f32>(acc / max(wsum, 0.001), src.a);
  }
  if (code == 175u) {
    // chronophoto: strip-sequenced time-phase offsets
    let time = u.resolution_time.z;
    let strip_factor = u.params0.x;
    let phase_amt = u.params0.y;
    let c_mode = u32(round(u.params0.z));
    let speed = u.params0.w;
    let strips = 4.0 + strip_factor * 28.0;
    var coord = uv.x;
    if (c_mode >= 1u) { coord = uv.y; }
    let strip_id = floor(coord * strips);
    let golden = 2.39996;
    let phase = sin(time * speed + strip_id * golden * phase_amt) * amount * 0.08;
    var s_uv = uv + vec2<f32>(phase, 0.0);
    if (c_mode >= 1u) { s_uv = uv + vec2<f32>(0.0, phase); }
    var col = sample_rgb(clamp(s_uv, vec2<f32>(0.0), vec2<f32>(1.0)));
    // older strips desaturate + darken slightly (sequence-photography feel)
    let age = fract(strip_id / strips + time * speed * 0.05);
    let l = luma(col);
    col = mix(col, vec3<f32>(l), age * amount * 0.6);
    col = col * (1.0 - age * amount * 0.25);
    // strip seams
    let seam = smoothstep(0.02, 0.0, abs(fract(coord * strips) - 0.5) - 0.47);
    col = col * (1.0 - seam * amount * 0.5);
    return vec4<f32>(col, src.a);
  }
  if (code == 176u) {
    // optical-flow-datamosh: block-quantized gradient-flow displacement
    let res = u.resolution_time.xy;
    let time = u.resolution_time.z;
    let motion_scale = u.params0.x;
    let persistence = u.params0.y;
    let chroma_split = u.params0.z;
    let block_size = max(2.0, u.params0.w);
    let freeze = u.params1.x;
    let texel = 1.0 / max(res, vec2<f32>(2.0));
    let block_id = floor(uv * res / block_size);
    let block_center = (block_id + vec2<f32>(0.5)) * block_size / res;
    let g_step = texel * block_size * 0.5;
    let l_l = luma(sample_rgb(block_center - vec2<f32>(g_step.x, 0.0)));
    let l_r = luma(sample_rgb(block_center + vec2<f32>(g_step.x, 0.0)));
    let l_d = luma(sample_rgb(block_center - vec2<f32>(0.0, g_step.y)));
    let l_u = luma(sample_rgb(block_center + vec2<f32>(0.0, g_step.y)));
    var flow = vec2<f32>(l_r - l_l, l_u - l_d) * motion_scale;
    // temporal jitter per block, like drifting mosh vectors
    let jit = vec2<f32>(
      fx_hash_key(block_id, floor(time * 3.0), 0x2fu) - 0.5,
      fx_hash_key(block_id, floor(time * 3.0), 0x30u) - 0.5
    ) * 0.35 * (1.0 - freeze);
    flow = (flow + jit * length(flow + vec2<f32>(0.05))) * amount * persistence;
    var col = vec3<f32>(0.0);
    if (chroma_split > 0.001) {
      col.r = sample_rgb(clamp(uv - flow * (1.0 + chroma_split * 0.5), vec2<f32>(0.0), vec2<f32>(1.0))).r;
      col.g = sample_rgb(clamp(uv - flow, vec2<f32>(0.0), vec2<f32>(1.0))).g;
      col.b = sample_rgb(clamp(uv - flow * (1.0 - chroma_split * 0.5), vec2<f32>(0.0), vec2<f32>(1.0))).b;
    } else {
      col = sample_rgb(clamp(uv - flow, vec2<f32>(0.0), vec2<f32>(1.0)));
    }
    // smear along flow within the block for mosh streaks
    var acc = col;
    var wsum = 1.0;
    for (var i = 1; i <= 5; i = i + 1) {
      let fi = f32(i) / 5.0;
      let s = sample_rgb(clamp(uv - flow * (1.0 + fi * 2.0), vec2<f32>(0.0), vec2<f32>(1.0)));
      let w = (1.0 - fi) * persistence;
      acc = acc + s * w;
      wsum = wsum + w;
    }
    return vec4<f32>(acc / wsum, src.a);
  }
  if (code == 177u) {
    // flow-field-trails: curl-noise advected luminance trails
    let time = u.resolution_time.z;
    let flow_scale = max(0.5, u.params0.x);
    let samples = clamp(round(u.params0.y), 4.0, 32.0);
    let speed = u.params0.z;
    let chroma_split = u.params0.w;
    let contrast = max(0.1, u.params1.x);
    let color_cycle = u.params1.z;
    var p = uv;
    var acc = vec3<f32>(0.0);
    var wsum = 0.0;
    let steps = i32(samples);
    for (var i = 0; i < 32; i = i + 1) {
      if (i >= steps) { break; }
      let fi = f32(i);
      var s = sample_rgb(clamp(p, vec2<f32>(0.0), vec2<f32>(1.0)));
      if (color_cycle > 0.001) {
        s = hue_rotate(s, fi * color_cycle * 0.03);
      }
      let l = pow(luma(s), contrast);
      let w = (1.0 - fi / samples) * l;
      acc = acc + s * w;
      wsum = wsum + w;
      let noise_pos = p * flow_scale + vec2<f32>(time * speed * 0.3);
      let n0 = fbm2d(noise_pos);
      let nx = fbm2d(noise_pos + vec2<f32>(0.01, 0.0));
      let ny = fbm2d(noise_pos + vec2<f32>(0.0, 0.01));
      let flow = vec2<f32>(-(ny - n0), nx - n0) / 0.01;
      p = p + normalize(flow + vec2<f32>(0.001)) * 0.01 * amount * 2.5;
    }
    var trails = vec3<f32>(0.0);
    if (wsum > 0.01) { trails = acc / wsum; }
    if (chroma_split > 0.001) {
      let cd = vec2<f32>(chroma_split * 0.004, 0.0);
      trails.r = mix(trails.r, sample_rgb(clamp(p + cd, vec2<f32>(0.0), vec2<f32>(1.0))).r, 0.3);
      trails.b = mix(trails.b, sample_rgb(clamp(p - cd, vec2<f32>(0.0), vec2<f32>(1.0))).b, 0.3);
    }
    let result = max(src.rgb * 0.35, trails);
    return vec4<f32>(clamp(result, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 178u) {
    // reaction-diffusion: stateless Turing-pattern overlay masked by luma
    let time = u.resolution_time.z;
    let pattern_scale = max(0.1, u.params0.x);
    let luma_mask = u.params0.y;
    let rd_color = vec3<f32>(u.params0.w, u.params1.x, u.params1.y);
    let feed = u.params1.z;
    let kill = u.params1.w;
    let diff_a = clamp(p_or(u.params2.x, 1.0), 0.5, 1.5);
    let diff_b = clamp(p_or(u.params2.y, 0.5), 0.2, 1.0);
    let reseed = clamp(u.params2.z, 0.0, 1.0);
    let scale = pattern_scale * 9.0;
    let a = fbm2d(uv * scale / diff_a + vec2<f32>(time * 0.03));
    let b = cellular2d(uv * scale * 0.8 / max(0.2, diff_b) + vec2<f32>(7.3, 2.1));
    let field = a - b * 0.9;
    // feed/kill shift the pattern threshold + width (coral vs spots vs stripes)
    let center = (kill - feed) * 8.0;
    let width = 0.06 + feed * 1.5;
    var spots = smoothstep(center - width, center, field) * smoothstep(center + width, center, field);
    let stripes = smoothstep(0.0, 0.08, abs(fract(field * 6.0 + time * 0.05) - 0.5) - 0.2);
    spots = max(spots, (1.0 - stripes) * 0.6);
    let l = luma(src.rgb);
    if (reseed > 0.001) {
      // bright content re-seeds the pattern
      spots = max(spots, smoothstep(1.0 - reseed * 0.55, 1.02, l));
    }
    let mask = mix(1.0, smoothstep(luma_mask - 0.25, luma_mask + 0.25, l), 0.85);
    let pattern = spots * mask;
    let result = mix(src.rgb, mix(src.rgb * 0.35, rd_color, pattern), amount * clamp(pattern + 0.25, 0.0, 1.0));
    return vec4<f32>(clamp(result, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 179u) {
    // feedback-zoom: unrolled recursive zoom feedback with hue cycling.
    // amount = feedback mix, params0 = (zoom/frame, rot/frame, decay, centerX),
    // params1 = (centerY, hue shift, center mask)
    let fb_zoom = clamp(p_or(u.params0.x, 1.02), 0.85, 1.15);
    let rot_per_iter = clamp(u.params0.y, -0.2, 0.2);
    let decay = clamp(u.params0.z, 0.0, 1.0);
    let center = vec2<f32>(u.params0.w, u.params1.x);
    let hue_cycle = u.params1.y * 0.15;
    let center_mask = clamp(u.params1.z, 0.0, 1.0);
    let fb_mix = clamp(amount, 0.0, 1.0);
    let persist = clamp((1.0 - decay) * 0.98, 0.02, 0.98);
    let inv_zoom = 1.0 / fb_zoom;
    var p = uv;
    var acc = vec3<f32>(0.0);
    var wsum = 0.0;
    let cr = cos(rot_per_iter); let sr = sin(rot_per_iter);
    for (var i = 0u; i < 16u; i = i + 1u) {
      let fi = f32(i);
      var w = pow(persist, fi) * fb_mix;
      if (i == 0u) { w = 1.0; }
      if (center_mask > 0.001 && i > 0u) {
        w = w * mix(1.0, smoothstep(0.0, 0.35, length(p - center)), center_mask);
      }
      if (w < 0.01 && i > 0u) { break; }
      var s = sample_rgb(clamp(p, vec2<f32>(0.0), vec2<f32>(1.0)));
      if (hue_cycle > 0.0001) {
        s = hue_rotate(s, fi * hue_cycle);
      }
      acc = acc + s * w;
      wsum = wsum + w;
      p = (p - center) * inv_zoom + center;
      let d = p - center;
      p = center + vec2<f32>(d.x * cr - d.y * sr, d.x * sr + d.y * cr);
    }
    return vec4<f32>(acc / max(wsum, 0.001), src.a);
  }
  if (code == 180u) {
    // motion-trails: directional luma-gated trail accumulation
    let angle_deg = u.params0.x;
    let samples = clamp(round(u.params0.y), 4.0, 32.0);
    let falloff = u.params0.z;
    let chroma_split = u.params0.w;
    let ang = angle_deg * 0.017453292;
    let trail_dir = vec2<f32>(cos(ang), sin(ang));
    let step_size = amount * 0.02;
    var acc = src.rgb;
    var total_weight = 1.0;
    let steps = i32(samples);
    for (var i = 1; i <= 32; i = i + 1) {
      if (i > steps) { break; }
      let fi = f32(i);
      let sample_uv = uv - trail_dir * fi * step_size;
      if (sample_uv.x < 0.0 || sample_uv.x > 1.0 || sample_uv.y < 0.0 || sample_uv.y > 1.0) { break; }
      var s = sample_rgb(sample_uv);
      if (chroma_split > 0.001) {
        let cd = trail_dir * chroma_split * 0.004 * fi;
        s.r = sample_rgb(clamp(sample_uv + cd, vec2<f32>(0.0), vec2<f32>(1.0))).r;
        s.b = sample_rgb(clamp(sample_uv - cd, vec2<f32>(0.0), vec2<f32>(1.0))).b;
      }
      let l = luma(s);
      if (l > 0.25) {
        let weight = mix(1.0 - fi / samples, pow(0.85, fi), falloff);
        acc = acc + s * weight;
        total_weight = total_weight + weight;
      }
    }
    return vec4<f32>(acc / total_weight, src.a);
  }
  if (code == 181u) {
    // echo-repeat: offset/scaled echo copies with hue drift
    let count = clamp(round(u.params0.x), 2.0, 12.0);
    let offset_xy = vec2<f32>(u.params0.y, u.params0.z);
    let hue_shift = u.params0.w;
    let fade_rate = clamp(amount, 0.05, 0.95);
    var acc = src.rgb;
    var total_weight = 1.0;
    let n = i32(count);
    for (var i = 1; i <= 12; i = i + 1) {
      if (i >= n) { break; }
      let fi = f32(i);
      let fade = pow(fade_rate, fi);
      let scl = pow(0.92, fi);
      let echo_uv = (uv - vec2<f32>(0.5) - offset_xy * fi) / scl + vec2<f32>(0.5);
      if (echo_uv.x >= 0.0 && echo_uv.x <= 1.0 && echo_uv.y >= 0.0 && echo_uv.y <= 1.0) {
        var s = sample_rgb(echo_uv);
        if (hue_shift > 0.0001) {
          s = hue_rotate(s, fi * hue_shift);
        }
        acc = acc + s * fade;
        total_weight = total_weight + fade;
      }
    }
    return vec4<f32>(acc / total_weight, src.a);
  }
  if (code == 182u) {
    // light-paint: flow-advected glowing trails from bright pixels
    let time = u.resolution_time.z;
    let threshold = u.params0.x;
    let trail_length = u.params0.y;
    let flow_angle = u.params0.z * 0.017453292;
    let flow_scale = max(0.5, u.params0.w);
    let chroma_shift = u.params1.x;
    let tint = vec3<f32>(u.params1.y, u.params1.z, u.params1.w);
    var p = uv;
    var acc = vec3<f32>(0.0);
    var total_weight = 0.0;
    let steps = 4 + i32(trail_length * 12.0);
    let bias = vec2<f32>(cos(flow_angle), sin(flow_angle)) * 0.3;
    for (var i = 0; i < 16; i = i + 1) {
      if (i >= steps) { break; }
      let fi = f32(i);
      var s = sample_rgb(clamp(p, vec2<f32>(0.0), vec2<f32>(1.0)));
      if (chroma_shift > 0.001) {
        s = hue_rotate(s, fi * chroma_shift * 0.02);
      }
      let l = luma(s);
      if (l > threshold) {
        let weight = 1.0 - fi / f32(steps);
        acc = acc + s * tint * weight;
        total_weight = total_weight + weight;
      }
      let noise_pos = p * flow_scale + vec2<f32>(time * 0.6);
      let n0 = fbm2d(noise_pos);
      let nx = fbm2d(noise_pos + vec2<f32>(0.01, 0.0));
      let ny = fbm2d(noise_pos + vec2<f32>(0.0, 0.01));
      let flow = vec2<f32>(-(ny - n0), nx - n0) / 0.01 + bias;
      p = p + normalize(flow + vec2<f32>(0.001)) * 0.01;
    }
    var result = src.rgb;
    if (total_weight > 0.01) {
      result = max(src.rgb, (acc / total_weight) * 0.8 * amount * 1.4);
    }
    return vec4<f32>(clamp(result, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 185u) {
    // paint-drip: the picture runs down the surface in rounded drips
    let time = u.resolution_time.z;
    let cols = max(4.0, u.params0.x);
    let speed = u.params0.y;
    let wobble = u.params0.z;
    let gloss = u.params0.w;
    let streak = clamp(u.params1.x, 0.0, 1.0);
    let aspect = u.resolution_time.x / max(u.resolution_time.y, 1.0);
    var run = 0.0;
    for (var layer = 0; layer < 3; layer = layer + 1) {
      let fl = f32(layer);
      let n = cols * (1.0 + fl * 0.85);
      let sway = (value_noise2d(vec2<f32>(uv.y * 3.0 + fl * 7.0, fl * 2.3)) - 0.5) * wobble * 0.03;
      let x = (uv.x + sway) * n + fl * 13.7;
      let id = floor(x);
      let fx = fract(x) * 2.0 - 1.0;
      let h1 = hash21(vec2<f32>(id, fl * 3.1 + 1.0));
      let h2 = hash21(vec2<f32>(id, fl * 5.7 + 9.0));
      let h3 = hash21(vec2<f32>(id, fl * 9.3 + 4.0));
      let half_width = 0.3 + 0.55 * h2;
      let across = abs(fx) / half_width;
      // Straight sides and a round bead at the end, as paint runs.
      let bead = half_width / n * aspect * (1.0 - sqrt(max(0.0, 1.0 - min(across, 1.0) * min(across, 1.0))));
      let inside = 1.0 - smoothstep(0.86, 1.0, across);
      // Each drip runs out, hangs, then lets go, on its own clock.
      let cycle = fract(time * speed * (0.12 + 0.2 * h1) + h2 * 17.0);
      let grow = smoothstep(0.0, 0.7, cycle) * (1.0 - smoothstep(0.92, 1.0, cycle));
      let wet = step(0.3, h3);
      let reach = max(0.0, amount * (0.25 + 0.75 * h1) * grow / (1.0 + fl * 0.6) - bead) * inside * wet;
      run = max(run, reach);
    }
    let top = uv.y - run;
    let moved = sample_rgb(vec2<f32>(uv.x, top));
    var smear = vec3<f32>(0.0);
    for (var i = 0; i < 8; i = i + 1) {
      let f = f32(i) / 7.0;
      smear = smear + sample_rgb(vec2<f32>(uv.x, top + run * 0.65 * f));
    }
    var result = mix(moved, smear / 8.0, streak);
    if (gloss > 0.001) {
      let slope = clamp(dpdx(run) * u.resolution_time.x * 0.5, -1.0, 1.0);
      let body = smoothstep(0.0, 0.02, run);
      result = result + vec3<f32>(slope * gloss * 0.22 * body);
    }
    return vec4<f32>(clamp(result, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
