// Shared by the voxel builder and strand anchors. xyz are relative to the hub.
fn millLocal(v: vec3f, a: f32) -> vec3f {
    let c=cos(a);
    let s=sin(a);
    return vec3f(c*v.x+s*v.z,v.y,c*v.z-s*v.x);
}

fn millLf(w: f32, period: f32) -> f32 {
    if (period <= 0.0 || w == 0.0) { return w; }
    let base = 6.28318530718 / period;
    let n = max(1.0, round(abs(w) / base));
    return select(-n, n, w >= 0.0) * base;
}

// The clock folded into one loop (kinetic.rs `lt`): the same GPU sin argument at t = L as at t = 0.
fn millLt(t: f32, period: f32) -> f32 {
    if (period <= 0.0) { return t; }
    // Fast-math division can land t / period a hair under a whole number:
    // fold the remainder back into [0, period).
    let r = t - period * floor(t / period);
    return select(select(r, r - period, r >= period), r + period, r < 0.0);
}

fn millFieldLoop(v: vec3f, core: vec4f, lp: f32) -> f32 {
    let p=millLocal(v,core.y);
    let t=millLt(core.w, lp);
    let e=core.z;
    let t1=millLf(1.0, lp)*t;
    let t07=millLf(0.7, lp)*t;
    let t14=millLf(1.4, lp)*t;
    if(core.x<1.5){
        let wave=sin(6.0*p.x+t1)*cos(5.0*p.y-t1)*sin(6.0*p.z+t07);
        let q=(p+vec3f(0,0.8,0))*13.659098+e*vec3f(wave,0.6*sin(t1),-wave);
        let sheet=abs(dot(sin(q),cos(q.zxy)))*0.04576-0.032;
        return max(length(p)-0.60+0.087*e*wave,sheet);
    }
    if(core.x<2.5){
        var d=length(p)-0.385;
        for(var i=0;i<6;i++){
            let h=f32(i)*2.39996;
            let y=(f32(i)-2.5)*0.31;
            let a=h+0.48*e*sin(t1+h);
            let r=sqrt(1.0-y*y);
            let center=vec3f(r*cos(a),y,r*sin(a))*(0.37+0.12*e*cos(t14+h));
            let l=length(p-center)-0.222;
            let k=max(0.19-abs(l-d),0.0);
            d=min(d,l)-k*k/0.76;
        }
        return d;
    }
    // Two levels of octahedral folding with breathing bevels.
    var q=abs(p);
    var scale=1.0;
    for(var i=0;i<2;i++){
        if(q.x<q.y){ q= q.yxz; }
        if(q.x<q.z){ q= q.zyx; }
        q=abs(q*2.0-vec3f(0.63+0.056*e*sin(t1+f32(i)),0,0));
        scale*=2.0;
    }
    return (dot(q,vec3f(1.0))-0.69)*0.57735/scale-0.009;
}

fn millField(v: vec3f, core: vec4f) -> f32 {
    return millFieldLoop(v, core, 0.0);
}
