// One workgroup per filament. Compute the spine once, then borrow adjacent
// samples for tangents. Body roots snap to actual vertices of the 49 x 33 grid.
var<workgroup> spine:array<vec3f,65>;
var<workgroup> anchor:vec3f;
var<workgroup> turns:array<vec4f,130>;
fn compose(a:vec4f,b:vec4f)->vec4f {
    return vec4f(a.w*b.xyz+b.w*a.xyz+cross(a.xyz,b.xyz),a.w*b.w-dot(a.xyz,b.xyz));
}
fn pathDir(i:u32)->vec3f {
    return safe(spine[min(64u,i+1u)]-spine[max(1u,i)-1u]);
}
// Parallel transport avoids flipping the rolled lips at vertical tangents.
// Prefix multiply adjacent shortest-arc rotations in seven parallel steps.
fn transport(row:u32,tangent:vec3f,guide:vec3f)->vec3f {
    let prev=pathDir(max(row,1u)-1u);
    turns[row]=normalize(vec4f(cross(prev,tangent),max(1e-6,1.+dot(prev,tangent))));
    workgroupBarrier();
    var src=0u;
    for(var step=1u;step<=64u;step*=2u) {
        let dst=65u-src;
        var q=turns[src+row];
        if row>=step {q=compose(q,turns[src+row-step]);}
        turns[dst+row]=q;
        workgroupBarrier();
        src=dst;
    }
    let q=normalize(turns[src+row]);
    let axis=safe(cross(pathDir(0u),guide));
    return axis+2.*cross(q.xyz,cross(q.xyz,axis)+q.w*axis);
}
fn rootUV(i:u32)->vec2f {
    let a=round(48.*fract(f32(i)*.618033989))/48.;
    let lat=round(32.*acos(1.-(f32(i)+.5)/12.)/PI_M)/32.;
    return vec2f(TAU*a,lat);
}
fn stream(root:vec3f,dir:vec3f,u:f32,b:Actor,seed:f32)->vec3f {
    let turn=b.phase;
    let h=TAU*seed;
    let t=b.age;
    let flow=m.variety.z;
    let axis=safe(cross(dir,vec3f(0,1,0)));
    let up=cross(axis,dir);
    let lag=u*(2.6+.71*m.shape.z);
    let arch=sin(PI_M*u);
    let wave=lag+turn-timeAt(1.74);
    let curl=lag*1.6+.68*h-2.*t;
    let span=(1.1+1.65*seed+.35*m.sound.y)*m.silk.x;
    // First lift clear of the shell, then wind through a moving current.
    // Near neighbours see the same broad eddy with different tip phases.
    let peel=1.-exp(-3.2*u);
    let wound=axis*sin(lag+turn-t)+up*cos(lag+turn-t);
    let drift=vec3f(.48*sin(wave),.45*cos(wave+dir.x),.37*sin(wave+dir.z));
    let twist=axis*(.32*sin(curl)+.078*sin(2.*curl-h))+
               up*(.33*cos(curl)+.078*cos(2.*curl-h));
    let current=vec3f(.71*sin(timeAt(.53)+turn),.37*cos(turn-t),.69);
    let drag=u*u*current*(.49+.24*m.shape.y+.16*m.sound.x);
    let ripple=(.034+.046*m.sound.w)*sin(19.*u-3.*t+h)*up;
    return root+span*(dir*(.44*peel+.36*u+.11*arch)+
        flow*(arch*.135*wound+drag+u*(twist+drift*(.45+.21*m.reserved.z)+ripple)));
}
fn leaf(u:f32,i:u32,b:Actor,seed:f32)->vec3f {
    let a=f32(i)*2.399963+b.phase;
    let bend=u*u;
    let blade=radial(a+.6*sin(3.*u+b.age));
    let sway=radial(b.phase)*sin(timeAt(1.27)+b.phase-u*2.5);
    let height=(1.08+1.68*seed)*m.garden.x;
    return vec3f(0,height*u,0)+
        blade*(.12*u+.76*bend+.24*m.sound.y*bend)+
        sway*(.28+.28*m.reserved.z)*bend*m.garden.x+
        radial(a+1.57)*.085*u*sin(11.*u-b.age);
}
@compute @workgroup_size(65)
fn weave(@builtin(workgroup_id) group:vec3u,@builtin(local_invocation_index) row:u32) {
    let id=group.x;
    let plant=id>=u32(m.variety.w);
    let strip=select(id,id-u32(m.variety.w),plant);
    let count=select(24u,8u,plant);
    let i=strip%count;
    let tag=mark(strip/count,select(32768u,65536u,plant));
    let b=actor(strip/count,1u,tag);
    let seed=rand(tag.key+77931u+127u*i);
    let u=f32(row)/64.;
    let uv=rootUV(i);
    if row==0u { anchor=head(uv.x,uv.y,b); }
    workgroupBarrier();
    var center=b.center;
    var size=b.size;
    if plant {
        let spread=growth(rand(tag.key+5u));
        let x=select(-1.,1.,rand(tag.key+2u)>.5)*(.67+.74*spread+9.5*rand(tag.key+4u));
        center=vec3f(x,BED-.025,8.-tag.depth);
        size=.89*sqrt(spread)*m.shape.x*tag.fade;
        spine[row]=leaf(u,i,b,seed);
    } else {
        spine[row]=bodyTurn(stream(anchor,direction(uv.x,uv.y),u,b,seed),b);
    }
    workgroupBarrier();
    let tangent=pathDir(row);
    let guide=select(bodyTurn(radial(uv.x+PI_M*.5),b),radial(f32(i)*2.399963),plant);
    let side=transport(row,tangent,guide);
    let twist=TAU*seed+u*(3.6+4.*seed)+1.25*sin(6.*u-b.age+b.phase)+.41*m.sound.y;
    let across=side*cos(twist)+cross(tangent,side)*sin(twist);
    let normal=cross(tangent,across);
    let space=m.palette.w>.5;
    let ribbon=plant || i%3u==0u || (space && i%2u==0u);
    let taper=(.55+.45*sin(PI_M*u))*(1.-smoothstep(.72,1.,u));
    let pulse=pow(.5+.5*cos(13.*u-3.*b.age+seed*TAU),10.);
    let flare=sin(PI_M*smoothstep(.83,1.,u));
    var width=m.silk.y*select(.029+.012*seed,.076+.055*seed,ribbon)*taper;
    if !ribbon { width+=.038*flare*m.silk.y; }
    if space { width*=1.+.52*smoothstep(.21,.71,cos(u*44.+b.age)); }
    if plant { width=.013+.117*pow(max(0.,sin(PI_M*u)),2.)+.086*flare-.013*u; }
    let hue=b.hue+.081*seed+.17*u+select(0.,.14,plant);
    let base=pigment_at(hue);
    let hot=pigment_at(hue+.21);
    for(var j=0u;j<7u;j++){
        let x=f32(j)/3.-1.;
        let rim=abs(x);
        let arch=.24*x*x+.046*cos(TAU*x)+.14*pow(rim,8.);
        let slope=.48*x-.046*TAU*sin(TAU*x)+1.12*pow(rim,7.)*sign(x);
        let radialN=across*cos(PI_M*x)+normal*sin(PI_M*x);
        let n=select(radialN,safe(normal-across*slope),ribbon);
        let p=spine[row]+max(width,0.)*select(radialN,across*x+normal*arch,ribbon);
        let tracer=select(.34,select(.013,.78,j==0u || j==6u),ribbon);
        let energy=select(1.,.24+.76*rim*rim,ribbon);
        var light=(base*(.012+tracer*.56)+hot*(.52*pulse+flare*.56)*energy)*m.garden.z;
        if plant {
            light=(base*(.036+.14*pulse+.36*pow(1.-rim,6.))*u+
                hot*(.14*rim*u+.82*flare))*m.garden.y;
        }
        vertices[(id*65u+row)*7u+j]=Vertex(center+size*p,0u,n,pack4x8unorm(vec4f(light/1.65,1.)));
    }
}
