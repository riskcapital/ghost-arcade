// Each packet uses the standard 24 vertices and six quad indices. A prism
// occupies eight packets, a cage 48 (two rails and a post per edge).
// Unused packets collapse so the live shape never reallocates GPU buffers.
fn apparition_prism(k: u32, profile: vec2f, c: vec3f, half: vec3f, r: vec3f, glow: vec3f) {
    let count = u32(clamp(profile.x, 3., 16.));
    let wire = profile.y > 0.;
    let first = select((k % 8u) * 2u, (k % 48u) / 3u, wire);
    if (first >= count || any(half <= vec3f(0.))) {
        for (var i = 0u; i < 24u; i++) {
            apparition_vertices[k*24u+i] = Vertex(c, 0u, vec3f(0.,1.,0.), 0u);
        }
        return;
    }
    let delta = TAU / f32(count);
    let scale = select(1., 1.41421356, count == 4u);
    let y = vec3f(0.,1.,0.);
    for (var j = 0u; j < 2u; j++) {
        let edge = min(first+j, count-1u);
        let angle = (f32(edge)+0.5)*delta;
        let x0 = vec3f(cos(angle),0.,sin(angle));
        let x1 = vec3f(cos(angle+delta),0.,sin(angle+delta));
        let a = x0*half*scale;
        let b = x1*half*scale;
        if (wire) {
            let post = k % 3u == 2u;
            let d = clamp(profile.y, 0.0001, 0.1);
            let off = select((a+b)*0.5+y*select(-half.y,half.y,k%3u==1u),a,post);
            let along = normalize(b-a);
            let basis = mat3x3f(along, y, cross(along,y));
            let radii = select(vec3f(length(b-a)*0.5+d,d,d),vec3f(d,half.y,d),post);
            apparition_box(k, c+rot3(off,r), radii, r, glow, basis);
            return;
        }
        let face = normalize(cross(y,b-a));
        for (var f = 0u; f < 3u; f++) {
            for (var q = 0u; q < 4u; q++) {
                let end = (q&1u)!=0u;
                let next = (q&2u)!=0u;
                let rim = select(a,b,end);
                var local = rim + y*select(half.y,-half.y,next);
                var normal = face;
                if (count == 16u) { normal = normalize(select(x0,x1,end)/half); }
                if (f > 0u) {
                    normal = select(-y,y,f==1u);
                    local = normal*half.y + select(vec3f(0.),rim,next==(f==1u));
                }
                let at = c+rot3(select(local,vec3f(0.),first+j>=count),r);
                let n = rot3(normal,r);
                let uv = vec2f((f32(edge)+f32(q&1u))/f32(count),f32(q>>1u));
                apparition_vertices[k*24u+j*12u+f*4u+q] = Vertex(at,apparition_uv(uv),n,apparition_shade(at,n,uv,glow));
            }
        }
    }
}
