    // Open cross-section. March across the bolt with three samples in
    // registers, sharing just the current column for the warp derivative.
    if (hasPanel(u.meshIndex)) {
        let lanes = max(u.lanes, 3u);
        var sample = panelPoint(k, t, 0.);
        var left = sample.p;
        for (var j = 0u; j < lanes; j++) {
            let right = panelPoint(k, t, min(1., f32(j+1u)/f32(lanes-1u)));
            let p = select(vec3f(0.), sample.p, all(abs(sample.p) < vec3f(1000.)));
            apparition_path[row] = vec4f(p, 0.);
            workgroupBarrier();
            let warp = apparition_path[min(row+1u, APPARITION_ROWS-1u)].xyz - apparition_path[max(row,1u)-1u].xyz;
            workgroupBarrier();
            let normal = cross(warp, right.p-left);
            let n = select(vec3f(0.,0.,1.), normalize(normal), length(normal)>1e-9 && all(abs(normal)<vec3f(1e9)));
            let uv = select(vec2f(0.), sample.uv, all(abs(sample.uv)<vec2f(1024.)));
            let dye = select(vec3f(0.), sample.dye, all(abs(sample.dye)<vec3f(1e4)));
            let packed = apparition_half(uv.x) | (apparition_half(uv.y)<<16u);
            // Alpha byte 127 identifies a lit linear pigment. Save dark tones
            // by encoding the square root before UNORM8 quantization.
            let rgb = apparition_shade(p, n, uv, sqrt(max(dye,vec3f(0.))));
            apparition_vertices[(k*APPARITION_ROWS+row)*lanes+j] =
                Vertex(p, packed, n, (rgb & 0x00ffffffu) | 0x7f000000u);
            left = p;
            sample = right;
        }
        return;
    }
