  if (code == 41u) {
    let top = clamp(u.params0.x, 0.0, 1.0);
    let bottom = clamp(u.params0.y, 0.0, 1.0);
    let left = clamp(u.params0.z, 0.0, 1.0);
    let right = clamp(u.params0.w, 0.0, 1.0);
    let softness = clamp(u.params1.x, 0.0, 2.0);
    let feather_gamma = max(0.0001, u.params1.y);
    let matte_preview = u.params1.z > 0.5;
    // Measured from the edges the layer shows: with Fill, params1.w is the
    // margin hidden on each side (+ across x, - across y).
    let inset = clamp(u.params1.w, -0.499, 0.499);
    var fuv = uv;
    if (inset > 0.0001) {
      fuv.x = (uv.x - inset) / (1.0 - 2.0 * inset);
    } else if (inset < -0.0001) {
      fuv.y = (uv.y + inset) / (1.0 + 2.0 * inset);
    }
    var alpha = 1.0;
    if (top > 0.0001) {
      alpha *= 1.0 - smoothstep(1.0 - top, 1.0, fuv.y);
    }
    if (bottom > 0.0001) {
      alpha *= smoothstep(0.0, bottom, fuv.y);
    }
    if (left > 0.0001) {
      alpha *= smoothstep(0.0, left, fuv.x);
    }
    if (right > 0.0001) {
      alpha *= 1.0 - smoothstep(1.0 - right, 1.0, fuv.x);
    }
    alpha = pow(clamp(alpha, 0.0, 1.0), 1.0 / max(softness + 0.5, 0.1));
    alpha = pow(alpha, feather_gamma) * clamp(amount, 0.0, 1.0);
    if (matte_preview) {
      return vec4<f32>(mix(vec3<f32>(0.0), vec3<f32>(1.0, 0.0, 0.0), 1.0 - alpha), src.a);
    }
    return vec4<f32>(color, src.a * alpha);
  }
  if (code == 42u) {
    let kind = u32(round(clamp(u.params0.x, 0.0, 4.0)));
    let scale = max(0.5, u.params0.y);
    let depth = max(1.0, floor(u.params0.z + 0.5));
    let palette = u32(round(clamp(u.params0.w, 0.0, 5.0)));
    let pixel_lock = u.params1.x > 0.5;
    var cell = uv * u.resolution_time.xy / scale;
    if (pixel_lock) {
      cell = floor(cell);
    }
    let threshold = (dither_threshold(kind, floor(cell), uv, color) - 0.5) * clamp(amount, 0.0, 1.0);
    let levels = max(2.0, pow(2.0, depth));
    var dithered = color + vec3<f32>(threshold / levels);
    dithered = floor(clamp(dithered, vec3<f32>(0.0), vec3<f32>(1.0)) * levels + vec3<f32>(0.5)) / levels;
    dithered = dither_palette_snap(dithered, palette);
    return vec4<f32>(clamp(dithered, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 43u) {
    let thickness = max(0.25, amount);
    let outline_color = clamp(u.params0.xyz, vec3<f32>(0.0), vec3<f32>(1.5));
    let only = u.params0.w > 0.5;
    let glow = clamp(u.params1.x, 0.0, 1.0);
    let position = u32(round(clamp(u.params1.y, 0.0, 2.0)));
    let crawl = clamp(u.params1.z, 0.0, 1.0);
    let alpha_aware = clamp(u.params1.w, 0.0, 1.0);
    let glow_falloff = clamp(p_or(u.params2.x, 1.0), 0.1, 4.0);
    let tx = effect_texel() * thickness;
    let center_value = mix(luma(color), src.a, alpha_aware);
    var edge = 0.0;
    var inside_sum = 0.0;
    var outside_sum = 0.0;
    for (var yy = 0u; yy < 3u; yy = yy + 1u) {
      let fy = f32(yy) - 1.0;
      for (var xx = 0u; xx < 3u; xx = xx + 1u) {
        let fx = f32(xx) - 1.0;
        if (!(xx == 1u && yy == 1u)) {
          let nb4 = sample_clamped(uv + vec2<f32>(fx, fy) * tx);
          let nb = mix(luma(nb4.rgb), nb4.a, alpha_aware);
          let diff = nb - center_value;
          edge += abs(diff);
          if (diff < 0.0) {
            inside_sum += -diff;
          } else {
            outside_sum += diff;
          }
        }
      }
    }
    edge = smoothstep(0.05, 0.15, edge / 8.0);
    if (position == 0u) {
      edge *= smoothstep(0.0, 0.1, outside_sum / 8.0);
    } else if (position == 1u) {
      edge *= smoothstep(0.0, 0.1, inside_sum / 8.0);
    }
    if (crawl > 0.001) {
      let ants = sin((uv.x + uv.y) * 80.0 - u.resolution_time.z * crawl * 6.0) * 0.5 + 0.5;
      edge *= ants;
    }
    var glow_edge = 0.0;
    if (glow > 0.001) {
      for (var gy = 0u; gy < 5u; gy = gy + 1u) {
        let fy = f32(gy) - 2.0;
        for (var gx = 0u; gx < 5u; gx = gx + 1u) {
          let fx = f32(gx) - 2.0;
          let nb4 = sample_clamped(uv + vec2<f32>(fx, fy) * tx * 2.0);
          let nb = mix(luma(nb4.rgb), nb4.a, alpha_aware);
          glow_edge += abs(nb - center_value);
        }
      }
      glow_edge = pow(smoothstep(0.02, 0.1, glow_edge / 24.0), glow_falloff) * glow * 0.7;
    }
    let outline_mask = max(edge, glow_edge);
    let outlined = outline_color * outline_mask;
    if (only) {
      return vec4<f32>(outlined, src.a * outline_mask);
    }
    return vec4<f32>(color + outlined, src.a);
  }
  if (code == 44u) {
    let angle = u.params0.x * 0.01745329252;
    let height = clamp(u.params0.y, 0.0, 4.0);
    let normal_preview = u.params2.x >= 0.5;
    let metallic = clamp(u.params2.y, 0.0, 1.0);
    let highlight = clamp(vec3<f32>(u.params0.z, u.params0.w, u.params1.x), vec3<f32>(0.0), vec3<f32>(1.5));
    let shadow = clamp(u.params1.yzw, vec3<f32>(0.0), vec3<f32>(1.5));
    let tx = effect_texel();
    let l_l = luma(sample_rgb(uv - vec2<f32>(tx.x, 0.0)));
    let l_r = luma(sample_rgb(uv + vec2<f32>(tx.x, 0.0)));
    let l_d = luma(sample_rgb(uv - vec2<f32>(0.0, tx.y)));
    let l_u = luma(sample_rgb(uv + vec2<f32>(0.0, tx.y)));
    let dir = vec2<f32>(cos(angle), sin(angle));
    let dx = (l_r - l_l) * (1.0 + height * 4.0);
    let dy = (l_u - l_d) * (1.0 + height * 4.0);
    let normal = normalize(vec3<f32>(-dx, -dy, 1.0));
    if (normal_preview) {
      return vec4<f32>(normal * 0.5 + vec3<f32>(0.5), src.a);
    }
    let light = normalize(vec3<f32>(dir.x, dir.y, 0.5));
    let diff = max(dot(normal, light), 0.0);
    let along = (l_r - l_l) * dir.x + (l_u - l_d) * dir.y;
    let embossed = clamp(along * amount + 0.5, 0.0, 1.0);
    let spec = pow(diff, mix(18.0, 5.0, metallic)) * mix(0.18, 0.55, metallic);
    let relit = color * mix(0.48, 0.3, metallic) + mix(shadow, highlight, embossed) + vec3<f32>(spec);
    return vec4<f32>(clamp(relit, vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
  }
  if (code == 45u) {
    let scan_count = max(32.0, u.params0.x);
    let mask_amount = clamp(u.params0.y, 0.0, 1.0);
    let mask_type = u32(round(clamp(u.params0.z, 0.0, 2.0)));
    let curvature = clamp(u.params0.w, 0.0, 1.0);
    let vignette = clamp(u.params1.x, 0.0, 1.0);
    let glow = clamp(u.params1.y, 0.0, 1.0);
    let rolling = clamp(u.params1.z, 0.0, 1.0);
    let chromatic = clamp(u.params1.w, 0.0, 1.0);
    var crt_uv = uv;
    if (curvature > 0.001) {
      var p = uv * 2.0 - vec2<f32>(1.0);
      let offset = abs(p.yx) / vec2<f32>(6.0, 4.0);
      p = p + p * offset * offset * curvature;
      crt_uv = p * 0.5 + vec2<f32>(0.5);
      if (crt_uv.x < 0.0 || crt_uv.x > 1.0 || crt_uv.y < 0.0 || crt_uv.y > 1.0) {
        return vec4<f32>(0.0, 0.0, 0.0, src.a);
      }
    }
    var crt_col = sample_rgb(crt_uv);
    if (chromatic > 0.001) {
      let cd = (crt_uv - vec2<f32>(0.5)) * chromatic * 0.01;
      crt_col = vec3<f32>(
        sample_rgb(crt_uv + cd).r,
        sample_rgb(crt_uv).g,
        sample_rgb(crt_uv - cd).b,
      );
    }
    if (mask_amount > 0.001) {
      let px = crt_uv * u.resolution_time.xy;
      let stripe = fract(px.x / 3.0) * 3.0;
      var mask_col = vec3<f32>(0.62);
      if (stripe < 1.0) {
        mask_col = vec3<f32>(1.4, 0.62, 0.62);
      } else if (stripe < 2.0) {
        mask_col = vec3<f32>(0.62, 1.4, 0.62);
      } else {
        mask_col = vec3<f32>(0.62, 0.62, 1.4);
      }
      if (mask_type == 2u) {
        mask_col *= mix(0.75, 1.0, step(0.5, fract(px.y * 0.5)));
      } else if (mask_type == 1u) {
        mask_col *= 1.0 - step(0.96, fract(px.y * 0.02)) * 0.3;
      }
      crt_col = mix(crt_col, crt_col * mask_col, mask_amount);
    }
    let scan = sin(crt_uv.y * scan_count * 3.14159) * 0.5 + 0.5;
    crt_col *= mix(1.0, scan, clamp(amount, 0.0, 1.0));
    if (glow > 0.001) {
      let tx = effect_texel();
      let g = sample_rgb(crt_uv + vec2<f32>(tx.x, 0.0)) +
        sample_rgb(crt_uv - vec2<f32>(tx.x, 0.0)) +
        sample_rgb(crt_uv + vec2<f32>(0.0, tx.y)) +
        sample_rgb(crt_uv - vec2<f32>(0.0, tx.y));
      crt_col += g * glow * 0.05;
    }
    if (rolling > 0.001) {
      let bar = smoothstep(0.7, 1.0, sin(crt_uv.y * 6.0 - u.resolution_time.z * 1.5));
      crt_col += vec3<f32>(bar * rolling * 0.18);
    }
    if (vignette > 0.001) {
      let d = distance(crt_uv, vec2<f32>(0.5));
      crt_col *= 1.0 - smoothstep(0.3, 0.78, d) * vignette;
    }
    return vec4<f32>(crt_col, src.a);
  }
  if (code == 46u) {
    let palette = u32(round(clamp(u.params0.x, 0.0, 4.0)));
    let shimmer = clamp(u.params0.y, 0.0, 1.0);
    let sensor_noise = clamp(u.params0.z, 0.0, 1.0);
    var thermal_uv = uv;
    if (shimmer > 0.001) {
      let lum0 = luma(color);
      let wobble = sin(uv.y * 60.0 + u.resolution_time.z * 4.0) * 0.5 + sin(uv.x * 35.0 + u.resolution_time.z * 3.0) * 0.5;
      thermal_uv += vec2<f32>(wobble * shimmer * lum0 * 0.006, wobble * shimmer * lum0 * 0.003);
    }
    let thermal_src = sample_clamped(thermal_uv);
    var temp = pow(luma(thermal_src.rgb), 1.0 / max(amount, 0.05));
    if (sensor_noise > 0.001) {
      let band = fx_hash_key(vec2<f32>(floor(uv.y * u.resolution_time.y * 0.5), 0.0), floor(u.resolution_time.z * 8.0), 0x7u);
      temp = clamp(temp + (band - 0.5) * sensor_noise * 0.18, 0.0, 1.0);
    }
    return vec4<f32>(thermal_palette_native(temp, palette), thermal_src.a);
  }
  if (code == 47u) {
    let noise_amount = clamp(u.params0.x, 0.0, 1.0);
    let vignette = clamp(u.params0.y, 0.0, 1.0);
    let phosphor = u32(round(clamp(u.params0.z, 0.0, 2.0)));
    let bloom = clamp(u.params0.w, 0.0, 2.0);
    let scope_mask = u32(round(clamp(u.params1.x, 0.0, 2.0)));
    let rolling_noise = clamp(u.params1.y, 0.0, 1.0);
    var lum = pow(luma(color), 0.8) * amount;
    var nv = night_vision_tint(lum, phosphor);
    let scanline = sin(uv.y * u.resolution_time.y * 2.0) * 0.5 + 0.5;
    nv *= 0.95 + scanline * 0.05;
    if (rolling_noise > 0.001) {
      let band_y = floor((uv.y + u.resolution_time.z * 0.15) * 80.0);
      let band_rand = fx_hash_key(vec2<f32>(band_y, 0.0), floor(u.resolution_time.z * 4.0), 0x8u);
      nv += vec3<f32>(band_rand - 0.5) * rolling_noise * 0.4 * vec3<f32>(0.0, 1.0, 0.0);
    }
    if (noise_amount > 0.001) {
      let n = fx_hash_key(floor(uv * u.resolution_time.xy), floor(u.resolution_time.z * 60.0), 0x9u);
      nv += vec3<f32>(n - 0.5) * noise_amount * 0.2;
    }
    if (bloom > 0.001) {
      let tx = effect_texel() * (3.0 + bloom * 2.0);
      var glow_sum = 0.0;
      for (var by = 0u; by < 5u; by = by + 1u) {
        let fy = f32(by) - 2.0;
        for (var bx = 0u; bx < 5u; bx = bx + 1u) {
          let fx = f32(bx) - 2.0;
          glow_sum += luma(sample_rgb(uv + vec2<f32>(fx, fy) * tx));
        }
      }
      nv += night_vision_tint(glow_sum / 25.0, phosphor) * bloom * 0.45;
    }
    let dist = distance(uv, vec2<f32>(0.5));
    if (vignette > 0.001) {
      nv *= 1.0 - smoothstep(0.35, 0.78, dist) * vignette;
    }
    if (scope_mask == 1u) {
      nv *= 1.0 - smoothstep(0.47, 0.50, dist);
    } else if (scope_mask == 2u) {
      let circle = 1.0 - smoothstep(0.47, 0.50, dist);
      let cross = 1.0 - min(step(0.005, abs(uv.x - 0.5)), step(0.005, abs(uv.y - 0.5)));
      nv = mix(nv * circle, vec3<f32>(0.0, 1.0, 0.0), cross * 0.35);
    }
    return vec4<f32>(clamp(nv, vec3<f32>(0.0), vec3<f32>(1.5)), src.a);
  }
  if (code == 48u) {
    let threshold = clamp(u.params0.x, 0.0, 1.0);
    let shape_idx = u32(round(clamp(u.params0.y, 0.0, 4.0)));
    let color_idx = u32(round(clamp(u.params0.z, 0.0, 7.0)));
    let thickness = clamp(u.params0.w, 0.25, 8.0);
    let grid_res = max(4.0, floor(u.params1.x + 0.5));
    let flags = u32(round(clamp(u.params1.y, 0.0, 7.0)));
    let trail = clamp(u.params1.z, 0.0, 1.0);
    let min_size = clamp(u.params1.w, 0.0, 1.0);
    let bt_color_mode = u32(round(clamp(u.params2.x, 0.0, 2.0)));
    let bt_fixed_color = clamp(vec3<f32>(u.params2.y, u.params2.z, u.params2.w), vec3<f32>(0.0), vec3<f32>(1.0));
    let marker_scale = clamp(p_or(u.params3.x, 1.0), 0.2, 3.0);
    let bt_blend_mode = u32(round(clamp(u.params3.y, 0.0, 4.0)));
    let aspect = u.resolution_time.x / max(1.0, u.resolution_time.y);
    let pix_w = thickness / max(1.0, u.resolution_time.x);
    let cell_size = 1.0 / grid_res;
    let my_cell = floor(uv * grid_res);
    let show_bbox = (flags & 2u) == 2u;
    let show_center = (flags & 4u) == 4u;
    var overlay = vec3<f32>(0.0);

    for (var dy: i32 = -3; dy <= 3; dy = dy + 1) {
      for (var dx: i32 = -3; dx <= 3; dx = dx + 1) {
        let c_idx = my_cell + vec2<f32>(f32(dx), f32(dy));
        if (c_idx.x < 0.0 || c_idx.y < 0.0 || c_idx.x >= grid_res || c_idx.y >= grid_res) {
          continue;
        }
        let brightness = blob_cell_bright(c_idx, grid_res);
        if (brightness < threshold || !blob_is_peak(c_idx, grid_res, threshold)) {
          continue;
        }
        let center = (c_idx + vec2<f32>(0.5)) / grid_res;
        let blob_r = cell_size * mix(0.25, 0.7, brightness) * (0.6 + thickness * 0.2);
        if (blob_r < min_size * cell_size) {
          continue;
        }
        let pulse = 1.0 + 0.1 * sin(u.resolution_time.z * 3.0 + c_idx.x * 3.7 + c_idx.y * 5.3);
        let r = blob_r * pulse * marker_scale;
        let source_color = sample_rgb(center);
        var track_color = blob_track_color(color_idx, source_color);
        if (bt_color_mode == 1u) {
          track_color = bt_fixed_color;
        } else if (bt_color_mode == 2u) {
          track_color = hue_rotate(vec3<f32>(1.0, 0.25, 0.25), hash21(c_idx) * 6.28318);
        }
        track_color *= mix(1.8, 0.9, brightness);

        var diff = uv - center;
        diff.x *= aspect;
        let dist = length(diff);
        var marker_alpha = 0.0;
        if (shape_idx == 0u) {
          marker_alpha = smoothstep(pix_w, 0.0, abs(dist - r));
        } else if (shape_idx == 1u) {
          let ad = abs(diff);
          let box_dist = max(ad.x - r, ad.y - r);
          marker_alpha = smoothstep(pix_w, 0.0, abs(box_dist));
        } else if (shape_idx == 2u) {
          let k = 1.7320508;
          let e1 = diff.y + r * 0.5;
          let e2 = -0.5 * diff.y + k * 0.5 * diff.x - r * 0.5;
          let e3 = -0.5 * diff.y - k * 0.5 * diff.x - r * 0.5;
          let min_e = min(min(abs(e1), abs(e2)), abs(e3));
          marker_alpha = smoothstep(pix_w * 1.5, 0.0, min_e) * step(dist, r * 2.0);
        } else if (shape_idx == 3u) {
          let diamond_dist = abs(diff.x) + abs(diff.y) - r;
          marker_alpha = smoothstep(pix_w, 0.0, abs(diamond_dist));
        } else {
          let arm_h = smoothstep(pix_w * 1.2, 0.0, abs(diff.y)) * step(dist, r * 1.3);
          let arm_v = smoothstep(pix_w * 1.2, 0.0, abs(diff.x)) * step(dist, r * 1.3);
          let ring = smoothstep(pix_w, 0.0, abs(dist - r * 0.7));
          marker_alpha = max(max(arm_h, arm_v), ring);
        }
        overlay += track_color * marker_alpha;

        if (show_center) {
          let center_dot = smoothstep(pix_w * 3.0, 0.0, dist);
          overlay += track_color * center_dot * 0.9;
        }
        if (show_bbox) {
          let bbox_r = r * 1.6;
          let b_min = center - vec2<f32>(bbox_r / aspect, bbox_r);
          let b_max = center + vec2<f32>(bbox_r / aspect, bbox_r);
          let in_x = step(b_min.x, uv.x) * step(uv.x, b_max.x);
          let in_y = step(b_min.y, uv.y) * step(uv.y, b_max.y);
          let b_l = smoothstep(pix_w * 0.6, 0.0, abs(uv.x - b_min.x)) * in_y;
          let b_r = smoothstep(pix_w * 0.6, 0.0, abs(uv.x - b_max.x)) * in_y;
          let b_t = smoothstep(pix_w * 0.6, 0.0, abs(uv.y - b_max.y)) * in_x;
          let b_b = smoothstep(pix_w * 0.6, 0.0, abs(uv.y - b_min.y)) * in_x;
          overlay += track_color * min(max(max(b_l, b_r), max(b_t, b_b)), 1.0) * 0.5;
        }
        if (trail > 0.01) {
          let line_w = pix_w * mix(2.0, 8.0, clamp((thickness - 0.5) / 4.5, 0.0, 1.0));
          let max_dist = trail * 0.5;
          for (var cy: i32 = -2; cy <= 2; cy = cy + 1) {
            for (var cx: i32 = -2; cx <= 2; cx = cx + 1) {
              if ((cx == 0 && cy == 0) || cy < 0 || (cy == 0 && cx < 0)) {
                continue;
              }
              let other_cell = c_idx + vec2<f32>(f32(cx), f32(cy));
              if (other_cell.x < 0.0 || other_cell.y < 0.0 || other_cell.x >= grid_res || other_cell.y >= grid_res) {
                continue;
              }
              let other_b = blob_cell_bright(other_cell, grid_res);
              if (other_b < threshold || !blob_is_peak(other_cell, grid_res, threshold)) {
                continue;
              }
              let other_center = (other_cell + vec2<f32>(0.5)) / grid_res;
              let ab = other_center - center;
              let ab_len = length(ab * vec2<f32>(aspect, 1.0));
              if (ab_len > max_dist || ab_len < 0.001) {
                continue;
              }
              let pa = uv - center;
              let t = clamp(dot(pa, ab) / max(0.00001, dot(ab, ab)), 0.0, 1.0);
              let closest = center + ab * t;
              let ld = length((uv - closest) * vec2<f32>(aspect, 1.0));
              let fade = 1.0 - ab_len / max_dist;
              let dash = step(0.4, fract(t * 8.0 + u.resolution_time.z * 2.0));
              overlay += track_color * smoothstep(line_w, 0.0, ld) * fade * dash * 0.7;
            }
          }
        }
      }
    }
    let o_clamped = clamp(overlay, vec3<f32>(0.0), vec3<f32>(1.0));
    let o_mask = clamp(length(overlay) * 2.0, 0.0, 1.0);
    var blended = color + overlay;
    if (bt_blend_mode == 1u) {
      blended = vec3<f32>(1.0) - (vec3<f32>(1.0) - color) * (vec3<f32>(1.0) - o_clamped);
    } else if (bt_blend_mode == 2u) {
      blended = mix(color, color * o_clamped, o_mask);
    } else if (bt_blend_mode == 3u) {
      let over = mix(
        2.0 * color * o_clamped,
        vec3<f32>(1.0) - 2.0 * (vec3<f32>(1.0) - color) * (vec3<f32>(1.0) - o_clamped),
        step(vec3<f32>(0.5), color),
      );
      blended = mix(color, over, o_mask);
    } else if (bt_blend_mode == 4u) {
      blended = mix(color, o_clamped, o_mask);
    }
    let final_rgb = mix(color, blended, clamp(amount, 0.0, 1.0));
    let overlay_presence = step(0.001, length(overlay));
    return vec4<f32>(final_rgb, max(src.a, overlay_presence * clamp(amount, 0.0, 1.0)));
  }
  if (code == 49u) {
    let threshold = clamp(u.params0.x, 0.0, 1.0);
    let style = u32(round(clamp(u.params0.y, 0.0, 2.0)));
    let color_idx = u32(round(clamp(u.params0.z, 0.0, 7.0)));
    let thickness = clamp(u.params0.w, 0.25, 8.0);
    let flags = u32(round(clamp(u.params1.y, 0.0, 7.0)));
    let glow = clamp(u.params1.z, 0.0, 1.0);
    let levels = max(1.0, floor(clamp(u.params1.w, 0.0, 1.0) * 20.0 + 0.5));
    let tx = effect_texel();
    let tl = luma(sample_rgb(uv + vec2<f32>(-tx.x, tx.y)));
    let t = luma(sample_rgb(uv + vec2<f32>(0.0, tx.y)));
    let tr = luma(sample_rgb(uv + vec2<f32>(tx.x, tx.y)));
    let l = luma(sample_rgb(uv + vec2<f32>(-tx.x, 0.0)));
    let c = luma(color);
    let r = luma(sample_rgb(uv + vec2<f32>(tx.x, 0.0)));
    let bl = luma(sample_rgb(uv + vec2<f32>(-tx.x, -tx.y)));
    let b = luma(sample_rgb(uv + vec2<f32>(0.0, -tx.y)));
    let br = luma(sample_rgb(uv + vec2<f32>(tx.x, -tx.y)));
    let gx = -tl - 2.0 * l - bl + tr + 2.0 * r + br;
    let gy = -tl - 2.0 * t - tr + bl + 2.0 * b + br;
    let edge = sqrt(gx * gx + gy * gy);
    let line_w = thickness * 0.3 * tx.x * 0.5;
    var contour = 0.0;
    for (var i = 1u; i <= 20u; i = i + 1u) {
      let fi = f32(i);
      let enabled = step(fi, levels);
      let level_value = fi / (levels + 1.0);
      let dist = abs(c - level_value);
      var line = 0.0;
      if (style == 0u) {
        line = smoothstep(line_w, 0.0, dist);
      } else if (style == 1u) {
        line = step(dist, line_w);
      } else {
        let dash_phase = fract(uv.x * u.resolution_time.x * 0.05 + u.resolution_time.z * 2.0);
        line = smoothstep(line_w, 0.0, dist) * step(0.4, dash_phase);
      }
      contour = max(contour, line * enabled);
    }
    let edge_line = smoothstep(threshold * 0.5, threshold, edge);
    contour = max(contour * 0.8, edge_line * 0.6);
    let track_color = blob_track_color(color_idx, color);
    var overlay = track_color * contour * (1.0 + glow * 2.0 * contour);
    if ((flags & 1u) == 1u) {
      let cell_uv = fract(uv * 20.0);
      let grid_line = 1.0 - smoothstep(0.0, 0.04, min(min(cell_uv.x, cell_uv.y), min(1.0 - cell_uv.x, 1.0 - cell_uv.y)));
      overlay += track_color * grid_line * 0.12;
    }
    let final_rgb = mix(color, color + overlay, clamp(amount, 0.0, 1.0));
    let overlay_presence = step(0.001, contour + length(overlay));
    return vec4<f32>(final_rgb, max(src.a, overlay_presence * clamp(amount, 0.0, 1.0)));
  }
  if (code == 50u) {
    let threshold = clamp(u.params0.x, 0.0, 1.0);
    let style = u32(round(clamp(u.params0.y, 0.0, 2.0)));
    let palette = u32(round(clamp(u.params0.z, 0.0, 3.0)));
    let thickness = clamp(u.params0.w, 0.25, 8.0);
    let grid_res = max(4.0, floor(u.params1.x + 0.5));
    let flags = u32(round(clamp(u.params1.y, 0.0, 7.0)));
    let cell_idx = floor(uv * grid_res);
    let cell_center = (cell_idx + vec2<f32>(0.5)) / grid_res;
    let cell_b = luma(sample_rgb(cell_center));
    var intensity = smoothstep(threshold * 0.5, threshold + 0.3, cell_b);
    if (style == 1u) {
      intensity = floor(intensity * 8.0) / 8.0;
    }
    var heat = blob_heat_color(intensity, palette);
    if (style >= 2u) {
      heat += vec3<f32>(fx_hash_key(floor(uv * u.resolution_time.xy), floor(u.resolution_time.z * 60.0), 0xau) * 0.05);
    }
    heat *= intensity;
    let cell_uv = fract(uv * grid_res);
    var overlay = heat;
    if ((flags & 2u) == 2u) {
      let lw = thickness * 0.002;
      let grid_overlay = min(
        step(cell_uv.x, lw) + step(1.0 - lw, cell_uv.x) + step(cell_uv.y, lw) + step(1.0 - lw, cell_uv.y),
        1.0,
      ) * 0.3;
      overlay += blob_heat_color(1.0, palette) * grid_overlay;
    }
    if ((flags & 4u) == 4u && intensity > 0.8) {
      let cu = cell_uv - vec2<f32>(0.5);
      var peak = smoothstep(0.003, 0.0, abs(length(cu) - 0.15));
      peak += smoothstep(0.003, 0.0, abs(cu.x)) * step(abs(cu.y), 0.2);
      peak += smoothstep(0.003, 0.0, abs(cu.y)) * step(abs(cu.x), 0.2);
      overlay += blob_heat_color(1.0, palette) * peak * 0.8;
    }
    let final_rgb = mix(color, overlay, clamp(amount, 0.0, 1.0));
    let overlay_presence = step(0.001, length(overlay));
    return vec4<f32>(final_rgb, max(src.a, overlay_presence * clamp(amount, 0.0, 1.0)));
  }
  if (code == 51u) {
    let mode = u32(round(clamp(u.params0.x, 0.0, 3.0)));
    let focus_y = clamp(u.params0.y, 0.0, 1.0);
    let focus_x = clamp(u.params0.z, 0.0, 1.0);
    let band = max(0.001, u.params0.w);
    let falloff = max(0.001, u.params1.x);
    let max_blur = clamp(u.params1.y, 0.0, 1.0);
    let angle = u.params1.z * 0.01745329252;
    let saturation = clamp(u.params1.w, 0.0, 2.0);
    var blur_mask = 0.0;
    if (mode == 0u) {
      blur_mask = smoothstep(band * 0.5, band * 0.5 + falloff, abs(uv.y - focus_y));
    } else if (mode == 1u) {
      blur_mask = smoothstep(band * 0.5, band * 0.5 + falloff, abs(uv.x - focus_x));
    } else if (mode == 2u) {
      blur_mask = smoothstep(band * 0.5, band * 0.5 + falloff, length(uv - vec2<f32>(focus_x, focus_y)));
    } else {
      let dir = vec2<f32>(cos(angle), sin(angle));
      let t = abs(dot(uv - vec2<f32>(focus_x, focus_y), dir));
      blur_mask = smoothstep(band * 0.5, band * 0.5 + falloff, t);
    }
    let radius = blur_mask * max_blur * 14.0;
    let tx = effect_texel() * radius;
    var acc = color * 0.22;
    var wsum = 0.22;
    let offsets = array<vec2<f32>, 12>(
      vec2<f32>( 1.0,  0.0), vec2<f32>(-1.0,  0.0),
      vec2<f32>( 0.0,  1.0), vec2<f32>( 0.0, -1.0),
      vec2<f32>( 0.7,  0.7), vec2<f32>(-0.7,  0.7),
      vec2<f32>( 0.7, -0.7), vec2<f32>(-0.7, -0.7),
      vec2<f32>( 1.6,  0.0), vec2<f32>(-1.6,  0.0),
      vec2<f32>( 0.0,  1.6), vec2<f32>( 0.0, -1.6),
    );
    for (var i = 0u; i < 12u; i = i + 1u) {
      let weight = select(0.055, 0.095, i < 8u);
      acc += sample_rgb(uv + offsets[i] * tx) * weight;
      wsum += weight;
    }
    var blurred = acc / max(0.0001, wsum);
    let gray = vec3<f32>(luma(blurred));
    blurred = mix(gray, blurred, saturation);
    return vec4<f32>(mix(color, blurred, blur_mask * clamp(amount, 0.0, 1.0)), src.a);
  }
  if (code == 52u) {
    let radius = max(0.0, u.params0.x);
    let threshold = clamp(u.params0.y, 0.0, 1.0);
    let tint = clamp(u.params0.zw, vec2<f32>(0.0), vec2<f32>(1.5));
    let tint_b = clamp(u.params1.x, 0.0, 1.5);
    let mode = u32(round(clamp(u.params1.y, 0.0, 2.0)));
    let wet = clamp(u.params1.z, 0.0, 1.0);
    let tx = effect_texel();
    let r = radius * mix(0.35, 1.1, clamp(amount * 0.5, 0.0, 1.0));
    var bleed = bloom_threshold_knee(color, threshold, 0.18) * 0.20;
    var wsum = 0.20;
    let offsets = array<vec2<f32>, 12>(
      vec2<f32>( 1.0,  0.0), vec2<f32>(-1.0,  0.0),
      vec2<f32>( 0.0,  1.0), vec2<f32>( 0.0, -1.0),
      vec2<f32>( 0.7,  0.7), vec2<f32>(-0.7,  0.7),
      vec2<f32>( 0.7, -0.7), vec2<f32>(-0.7, -0.7),
      vec2<f32>( 1.7,  0.0), vec2<f32>(-1.7,  0.0),
      vec2<f32>( 0.0,  1.7), vec2<f32>( 0.0, -1.7),
    );
    for (var i = 0u; i < 12u; i = i + 1u) {
      let weight = select(0.055, 0.095, i < 8u);
      bleed += bloom_threshold_knee(sample_rgb(uv + offsets[i] * tx * r), threshold, 0.18) * weight;
      wsum += weight;
    }
    bleed = (bleed / max(0.0001, wsum)) * vec3<f32>(tint.x, tint.y, tint_b) * amount * 1.7;
    var result = color + bleed;
    if (mode == 0u) {
      result = vec3<f32>(1.0) - (vec3<f32>(1.0) - color) * (vec3<f32>(1.0) - bleed);
    } else if (mode == 2u) {
      let a = 2.0 * color * bleed + color * color * (vec3<f32>(1.0) - 2.0 * bleed);
      let b = sqrt(max(color, vec3<f32>(0.0))) * (2.0 * bleed - vec3<f32>(1.0)) + 2.0 * color * (vec3<f32>(1.0) - bleed);
      result = mix(a, b, step(vec3<f32>(0.5), bleed));
    }
    return vec4<f32>(mix(color, result, wet), src.a);
  }
  if (code == 53u) {
    let streak_len = clamp(u.params0.x, 0.0, 1.0);
    let threshold = clamp(u.params0.y, 0.0, 1.0);
    let tint = clamp(vec3<f32>(u.params0.z, u.params0.w, u.params1.x), vec3<f32>(0.0), vec3<f32>(1.5));
    let angle = u.params1.y * 0.01745329252;
    let samples = max(8.0, floor(clamp(u.params1.z, 8.0, 64.0) + 0.5));
    let wet = clamp(u.params1.w, 0.0, 1.0);
    let dir = vec2<f32>(cos(angle), sin(angle));
    var streak = vec3<f32>(0.0);
    var wsum = 0.0;
    for (var i: i32 = -64; i <= 64; i = i + 1) {
      let fi = f32(i);
      if (abs(fi) > samples) {
        continue;
      }
      let t = fi / samples;
      let s = sample_rgb(uv + dir * t * streak_len);
      let gate = smoothstep(threshold, threshold + 0.15, luma(s));
      let weight = exp(-abs(t) * 2.0);
      streak += s * gate * weight;
      wsum += weight;
    }
    streak = (streak / max(0.0001, wsum)) * tint * amount;
    let result = vec3<f32>(1.0) - (vec3<f32>(1.0) - color) * (vec3<f32>(1.0) - streak);
    return vec4<f32>(mix(color, result, wet), src.a);
  }
  if (code == 54u) {
    let scale = max(1.0, u.params0.x);
    let speed = max(0.0, u.params0.y);
    let direction_y = clamp(u.params0.z, -1.0, 1.0);
    let turbulence = clamp(u.params0.w, 0.0, 1.0);
    let mode = u32(round(clamp(u.params1.x, 0.0, 2.0)));
    let focus_y = clamp(u.params1.y, 0.0, 1.0);
    let focus_band = max(0.05, u.params1.z);
    var p = uv * scale + vec2<f32>(0.0, -u.resolution_time.z * speed * 0.5);
    p.y += direction_y * u.resolution_time.z * speed * 0.3;
    let n0 = value_noise2d(p) - 0.5;
    let n1 = value_noise2d(p * mix(1.0, 2.25, turbulence) + vec2<f32>(123.4, 56.7)) - 0.5;
    var nx = mix(n0, n0 + n1 * 0.5, turbulence);
    var ny = mix(n1, n1 + n0 * 0.35, turbulence);
    var strength = amount * 0.055;
    if (mode == 0u) {
      ny *= 0.4;
      let band_mask = exp(-pow((uv.y - focus_y) / focus_band, 2.0));
      strength *= band_mask;
    } else if (mode == 1u) {
      let wave = sin(u.resolution_time.z * speed + uv.y * 8.0) * 0.5;
      nx *= 1.0 + wave * 0.5;
      ny *= 1.0 + wave * 0.5;
    } else {
      nx = nx * 0.65 + sin((uv.y + u.resolution_time.z * speed) * 40.0) * 0.18;
      ny = ny * 0.35;
    }
    let warped = clamp(uv + vec2<f32>(nx, ny) * strength, vec2<f32>(0.0), vec2<f32>(1.0));
    return sample_clamped(warped);
  }
  if (code == 55u) {
    let contrast = clamp(u.params0.x, 0.0, 1.0);
    let toe = clamp(u.params0.y, 0.0, 1.0);
    let shoulder = clamp(u.params0.z, 0.0, 1.0);
    let black_crush = clamp(u.params0.w, 0.0, 1.0);
    var graded = color;
    if (black_crush > 0.001) {
      let threshold = black_crush * 0.15;
      graded = max(graded - vec3<f32>(threshold), vec3<f32>(0.0)) / max(1.0 - threshold, 0.001);
    }
    let t = smoothstep(vec3<f32>(0.0), vec3<f32>(1.0), graded);
    let s_curve = t * t * (vec3<f32>(3.0) - vec3<f32>(2.0) * t);
    graded = mix(graded, s_curve, contrast);
    if (toe > 0.001) {
      graded = pow(max(graded, vec3<f32>(0.0)), vec3<f32>(1.0 - toe * 0.5));
    }
    if (shoulder > 0.001) {
      let sho = vec3<f32>(1.0) - exp(-graded * (1.0 + shoulder * 2.0));
      graded = mix(graded, sho, shoulder);
    }
    return vec4<f32>(mix(color, graded, clamp(amount, 0.0, 1.0)), src.a);
  }
  if (code == 56u) {
    let target_hue = fract1(u.params0.x);
    let hue_range = clamp(u.params0.y, 0.0, 1.0);
    let feather = clamp(u.params0.z, 0.0, 1.0);
    let mode = u32(round(clamp(u.params0.w, 0.0, 1.0)));
    let replace_hue = fract1(u.params1.x);
    let sat_boost = clamp(u.params1.y, 0.0, 1.0);
    var hsv = rgb_to_hsv(color);
    var hue_dist = abs(hsv.x - target_hue);
    hue_dist = min(hue_dist, 1.0 - hue_dist);
    let band = 1.0 - smoothstep(hue_range, hue_range + feather, hue_dist);
    if (mode == 0u) {
      hsv.y *= mix(0.0, 1.0, band);
      hsv.y = clamp(hsv.y + band * sat_boost * 0.5, 0.0, 1.0);
    } else {
      var hue_delta = replace_hue - target_hue;
      if (hue_delta > 0.5) {
        hue_delta -= 1.0;
      }
      if (hue_delta < -0.5) {
        hue_delta += 1.0;
      }
      hsv.x = fract1(hsv.x + hue_delta * band);
      hsv.y = clamp(hsv.y + band * sat_boost * 0.5, 0.0, 1.0);
    }
    let graded = hsv_to_rgb(hsv);
    return vec4<f32>(mix(color, graded, clamp(amount, 0.0, 1.0)), src.a);
  }
