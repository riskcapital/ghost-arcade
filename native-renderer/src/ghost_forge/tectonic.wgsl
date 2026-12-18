// Ten rings in depth. Duplicate rings keep polished chamfers sharply separated.
struct Controls { motion:vec4f, shape:vec4f, passInfo:vec4f, layoutInfo:vec4f, dimensions:vec4f, shell:vec4f }
struct Vertex { position:vec3f, uv:u32, normal:vec3f, color:u32 }
@group(0) @binding(0) var<uniform> m:Controls;
@group(0) @binding(1) var<storage,read_write> vertices:array<Vertex>;
fn turn(a:f32)->mat2x2f{
    return mat2x2f(cos(a),sin(a),-sin(a),cos(a));
}
fn rand(v:f32)->f32{return fract(sin(v*37.81+4.3)*438.419);}
fn twist(v:vec3f,a:vec2f)->vec3f{
    let u=turn(a.x)*v.xz;
    return vec3f(u.x,turn(a.y)*vec2f(v.y,u.y));
}
// Evaluate every shared cut from its integer boundary, independent of its neighbor.
fn boundary(i:u32,count:u32,vertical:bool,stagger:bool)->f32{
    let extent=select(0.64,0.96,vertical);
    if(i==0u){return -extent;}
    if(i==count){return extent;}
    var f=f32(i);
    if(m.layoutInfo.x==0.){
        if(vertical && count==6u){
            let cuts=array<f32,7>(-0.96,-0.74,-0.36,-0.19,0.27,0.56,0.96);
            return cuts[i];
        }
        if(!vertical && count==4u){
            let cuts=array<f32,5>(-0.64,-0.42,0.05,0.24,0.64);
            return cuts[i];
        }
        f+=0.63*(rand(f+select(0.,13.,vertical))-0.5);
    }
    if(stagger){f+=0.5;}
    return extent*(2.*f/f32(count)-1.);
}
fn fault(i:u32,rows:u32)->f32{
    if(m.layoutInfo.x==0. && rows==6u){
        let shifts=array<f32,7>(0.,0.09,-0.06,0.04,-0.08,0.055,0.);
        return shifts[i];
    }
    if(m.layoutInfo.x==3.){return select(-0.09,0.09,i%2u==1u);}
    if(m.layoutInfo.x==0.){return 0.15*(rand(f32(i)+32.)-0.5);}
    return 0.;
}
fn profile(y:f32)->f32{
    let u=y/0.96;
    switch u32(m.layoutInfo.y){
        case 1u:{return 1.42-1.19*abs(u);}
        case 2u:{return 0.86-0.55*u;}
        case 3u:{return 1.34-0.64*u*u;}
        case 4u:{return 0.41+0.96*abs(u);}
        default:{return 1.;}
    }
    // Unreachable (the switch returns on every path), for D3D12's FXC,
    // which wants a return after it (X3507).
    return 1.0;
}
// Right handed frames. Both shapes use the same cube-face coordinates.
fn orient(v:vec3f,side:u32)->vec3f{
    switch side {
        case 0u:{return v;}
        case 1u:{return vec3f(-v.x,v.y,-v.z);}
        case 2u:{return vec3f(v.z,v.y,-v.x);}
        case 3u:{return vec3f(-v.z,v.y,v.x);}
        case 4u:{return vec3f(v.x,v.z,-v.y);}
        default:{return vec3f(v.x,-v.z,v.y);}
    }
    // Unreachable (the switch returns on every path), for D3D12's FXC,
    // which wants a return after it (X3507).
    return v;
}
fn shellPoint(q:vec3f,sphere:bool)->vec3f{
    return select(q,normalize(q),sphere);
}
@compute @workgroup_size(10)
fn weave(@builtin(workgroup_id) group:vec3u,@builtin(local_invocation_index) row:u32){
    let pin=m.passInfo.x>0.;
    let k=select(group.x,group.x/u32(m.dimensions.w),pin);
    let seed=f32(k);
    let lp=m.shell.z;
    let t=lt(m.motion.x,lp);
    let w1=lf(1.,lp);
    let w16=lf(1.6,lp);
    let w3=lf(3.,lp);
    let cols=u32(m.passInfo.y);
    let rows=u32(m.passInfo.z);
    let col=k%cols;
    let level=(k/cols)%rows;
    let brick=m.layoutInfo.x==2. && level%2u==1u;
    let lo=vec2f(boundary(col,cols,false,brick),boundary(level,rows,true,false));
    let hi=vec2f(boundary(col+1u,cols,false,brick),boundary(level+1u,rows,true,false));
    let size=hi-lo;
    let mid=0.5*(lo+hi);
    let z=select(-1.,1.,k>=cols*rows || m.passInfo.w==1.);
    let base=fault(level,rows);
    let slope=(fault(level+1u,rows)-base)/size.y;
    let taper=(profile(hi.y)-profile(lo.y))/size.y;
    let tilt=select(0.,-0.13,m.layoutInfo.x==0.);
    let pivot=vec3f(mid*m.dimensions.xy,z*(0.27+0.146*m.dimensions.z));
    let x=(f32(col)+0.5)/f32(cols)*4.-2.;
    let y=(f32(level)+0.5)/f32(rows)*6.-3.;
    let r=rand(seed);
    let lift=m.motion.y*m.shape.x;
    let split=lift*(0.72+0.38*r);
    let axis=normalize(vec3f(x,y*0.6,z*0.91));
    let drift=vec3f(sin(w1*t+seed),cos(w16*t+seed),sin(seed-w1*t))*0.085;
    let shift=split*(axis*vec3f(0.88,0.51,0.64)+drift);
    let angles=split*m.shape.y*vec2f((r-0.5)*1.49,0.45*sin(seed*9.+w1*t));
    let wrapped=m.shell.x>0.;
    let sphere=m.shell.x==2.;
    let tiles=u32(m.shell.y);
    let side=k/(tiles*tiles);
    let ij=vec2f(f32(k%tiles),f32((k/tiles)%tiles));
    let uv=(2.*ij+1.)/m.shell.y-1.;
    let direction=orient(vec3f(uv,1.),side);
    let hub=shellPoint(direction,sphere)*0.83;
    // Fan the front and rear tiles apart as well as outwards so the center clears.
    let fan=orient(vec3f(uv,0.),side);
    let escape=normalize(direction+2.4*fan+vec3f(0.34*cos(seed*2.4),0.34*sin(seed*2.4),0.));
    let launch=split*(1.15*escape+drift);
    let lanes=select(16u,7u,pin);
    for(var j=0u;j<lanes;j++){
        var p:vec3f;
        var n:vec3f;
        var glow=0.;
        if(!pin){
            let corner=1.-m.layoutInfo.w;
            let corners=array<vec2f,8>(vec2f(-1,corner),vec2f(-corner,1),vec2f(corner,1),vec2f(1,corner),
                vec2f(1,-corner),vec2f(corner,-1),vec2f(-corner,-1),vec2f(-1,-corner));
            let a=corners[j/2u];
            let b=corners[(j/2u+1u)%8u];
            let edge=b-a;
            let face=normalize(vec2f(-edge.y,edge.x));
            let band=row/2u;
            let ring=(row+1u)/2u;
            let depth=array<f32,6>(-0.146,-0.146,-0.136,0.136,0.146,0.146);
            let width=array<f32,6>(0.,0.148,0.158,0.158,0.148,0.);
            p=vec3f(select(a,b,j%2u==1u)*width[ring],depth[ring]);
            if(wrapped && (ring==2u || ring==3u)){
                // Full square shoulders meet at rest, including each three-face corner.
                let sealed=sign(p.xy)*0.16;
                p=vec3f(mix(sealed,p.xy,min(lift,1.)),p.z);
            }
            let slope=array<f32,5>(-1.,-0.7071,0.,0.7071,1.);
            n=vec3f(face*sqrt(max(0.,1.-slope[band]*slope[band])),slope[band]);
            if(band==1u||band==3u){
                let heat=0.35+0.65*pow(0.5+0.5*sin(w3*t+seed+f32(j/2u)),3.);
                glow=heat*(0.22+0.78*m.motion.z);
            }
        }else{
            let i=f32(group.x%u32(m.dimensions.w));
            let u=f32(row)/9.;
            let q=rand(seed*16.+i);
            let a=6.2831853*f32(j)/6.;
            let wave=sin(i*0.5+seed+t*w3);
            let h=m.shape.z*min(1.,lift*2.)*(0.05+0.14*q)*(1.+0.32*wave+0.5*m.shape.w+0.22*m.motion.w);
            let radius=min(0.010,h*0.19)*pow(1.-u,1.65);
            let lean=wave*0.42*u;
            // Follow the cut corner as the artist morphs rectangles into lozenges.
            let root=((i+0.5)/m.dimensions.w-0.5)*0.296;
            let lip=0.156-max(0.,abs(root)-0.158*(1.-m.layoutInfo.w));
            p=vec3f(root+lean*u*h,lip+u*h,z*0.11)+radius*vec3f(cos(a),0,sin(a));
            n=normalize(vec3f(cos(a),0.13-2.*lean*cos(a),sin(a)));
        }
        if(wrapped){
            let pitch=1./m.shell.y;
            let cell=uv+p.xy*(pitch/0.16)*(1.-m.layoutInfo.z*min(lift,1.));
            let ray=vec3f(cell,1.);
            let radius=0.83+p.z*0.52;
            let point=shellPoint(ray,sphere)*radius;
            // Dual basis of the radial extrusion, including the cube-to-sphere projection.
            let tangent=vec3f(n.xy*(0.16/pitch),-dot(n.xy,cell)*(0.16/pitch));
            let radial=select(vec3f(0,0,1),normalize(ray),sphere);
            let normal=normalize(tangent*select(1.,length(ray),sphere)/radius+radial*(n.z/0.52));
            let world=vec3f(0,0.94,0)+hub+launch+twist(orient(point,side)-hub,angles);
            vertices[(group.x*10u+row)*lanes+j]=Vertex(world,0u,twist(orient(normal,side),angles),pack4x8unorm(vec4f(vec3f(glow),1.)));
            continue;
        }
        let scaleXY=size/0.32*(1.-m.layoutInfo.z);
        let local=mid+p.xy*scaleXY;
        // Extrapolate the top edge along the needles without reversing the taper.
        let dy=min(local.y,hi.y)-lo.y;
        let width=profile(lo.y)+taper*dy;
        let shear=base+slope*dy;
        let xy=vec2f(width*local.x+shear,local.y+tilt*local.x);
        p=vec3f((xy-mid)*m.dimensions.xy,p.z*m.dimensions.z);
        // Inverse transpose of the per-cell scale and sloping fault planes.
        let dx=select(slope+taper*local.x,0.,local.y>hi.y);
        let normalXY=n.xy/scaleXY;
        n=normalize(vec3f(normalXY.x-tilt*normalXY.y,width*normalXY.y-dx*normalXY.x,
            (width-tilt*dx)*n.z)/m.dimensions.xyz);
        let world=vec3f(0,0.94,0)+pivot+shift+twist(p,angles);
        vertices[(group.x*10u+row)*lanes+j]=Vertex(world,0u,twist(n,angles),pack4x8unorm(vec4f(vec3f(glow),1.)));
    }
}
