/*{
  "ISFVSN": "2.0",
  "CATEGORIES": [
    "Audio Reactive"
  ],
  "DESCRIPTION": "An orbital instrument of basalt shutters rises out of a black tidal mirror, revealing a captive sun every sixteen seconds.",
  "INPUTS": [
    {
      "NAME": "speed",
      "TYPE": "float",
      "LABEL": "Speed",
      "MIN": 0,
      "MAX": 2,
      "DEFAULT": 1
    },
    {
      "NAME": "form",
      "TYPE": "float",
      "LABEL": "Aperture",
      "MIN": 0,
      "MAX": 1,
      "DEFAULT": 0.5
    },
    {
      "NAME": "response",
      "TYPE": "float",
      "LABEL": "Audio response",
      "MIN": 0,
      "MAX": 1,
      "DEFAULT": 0.55
    },
    {
      "NAME": "exposure",
      "TYPE": "float",
      "LABEL": "Exposure",
      "MIN": 0,
      "MAX": 2,
      "DEFAULT": 1
    },
    {
      "NAME": "bodyTint",
      "TYPE": "color",
      "LABEL": "Material",
      "DEFAULT": [
        0.4667,
        0.6118,
        0.7686,
        1
      ]
    },
    {
      "NAME": "lamp",
      "TYPE": "color",
      "LABEL": "Light",
      "DEFAULT": [
        1.0,
        0.6078,
        0.3176,
        1
      ]
    },
    {
      "NAME": "cueOffset",
      "TYPE": "float",
      "LABEL": "Cycle offset",
      "MIN": 0,
      "MAX": 1,
      "DEFAULT": 0
    },
    {
      "NAME": "cameraMove",
      "TYPE": "float",
      "LABEL": "Camera travel",
      "MIN": 0,
      "MAX": 1,
      "DEFAULT": 1
    },
    {
      "NAME": "tide",
      "TYPE": "float",
      "LABEL": "Tide",
      "MIN": 0,
      "MAX": 1.5,
      "DEFAULT": 1
    },
    {
      "NAME": "orbits",
      "TYPE": "float",
      "LABEL": "Orbit light",
      "MIN": 0,
      "MAX": 2,
      "DEFAULT": 1
    },
    {
      "NAME": "showWater",
      "TYPE": "bool",
      "LABEL": "Water",
      "DEFAULT": true
    },
    {
      "NAME": "lightBloom",
      "TYPE": "float",
      "LABEL": "Bloom",
      "MIN": 0,
      "MAX": 1,
      "DEFAULT": 0.72
    },
    {
      "NAME": "driftAmount",
      "TYPE": "float",
      "LABEL": "Drift",
      "MIN": 0,
      "MAX": 1,
      "DEFAULT": 0.55
    },
    {
      "NAME": "mmFlow",
      "TYPE": "float",
      "LABEL": "Music flow",
      "MIN": -1,
      "MAX": 3600,
      "DEFAULT": -1
    },
    {
      "NAME": "mmSwell",
      "TYPE": "float",
      "LABEL": "Music swell",
      "MIN": 0,
      "MAX": 1,
      "DEFAULT": 0
    },
    {
      "NAME": "mmPulse",
      "TYPE": "float",
      "LABEL": "Music pulse",
      "MIN": 0,
      "MAX": 1,
      "DEFAULT": 0
    },
    {
      "NAME": "mmMorph",
      "TYPE": "float",
      "LABEL": "Music morph",
      "MIN": 0,
      "MAX": 1000,
      "DEFAULT": 0
    }
  ],
  "PASSES": [
    {
      "TARGET": "mmEase",
      "PERSISTENT": true,
      "FLOAT": true,
      "WIDTH": 2,
      "HEIGHT": 1
    },
    {
      "TARGET": "litScene"
    },
    {}
  ]
}*/

#ifdef GL_ES
precision highp float;
#endif

float dust(vec2 p){
    vec3 v=fract(vec3(p.xyx)*vec3(0.1031,0.1030,0.0973));
    v+=dot(v,v.yzx+33.33);
    return fract((v.x+v.y)*v.z);
}
float seaNoise(vec2 p){
    vec2 u=p-floor(p);
    u=u*u*(3.0-2.0*u);
    vec2 n=floor(p);
    return mix(mix(dust(n),dust(n+vec2(1.0,0.0)),u.x),
               mix(dust(n+vec2(0.0,1.0)),dust(n+1.0),u.x),u.y);
}
// Shared motion pass. Left pixel holds body, highlights, long envelope and
// bloom. Right pixel integrates elapsed motion in half-float parts.
float wander(float x, float seed){
    float i=floor(x);
    float f=fract(x);
    f=f*f*f*(f*(f*6.0-15.0)+10.0);
    vec2 v=fract(sin(vec2(i,i+1.0)+seed)*4375.17);
    return mix(v.x,v.y,f)*2.0-1.0;
}
float driftAt(float x,float seed){
    return 0.72*wander(x,seed)+0.28*wander(x*2.3+17.1,seed+19.2);
}
vec3 brightTap(vec2 uv){
    vec3 c=IMG_NORM_PIXEL(litScene,clamp(uv,vec2(0.0),vec2(1.0))).rgb;
    return c*smoothstep(0.34,0.91,max(c.r,max(c.g,c.b)));
}
void main(){
    vec4 envState=IMG_NORM_PIXEL(mmEase,vec2(0.25,0.5));
    vec4 clockData=IMG_NORM_PIXEL(mmEase,vec2(0.75,0.5));
    bool fresh=clockData.y<0.5;
    float amount=response;
    if(PASSINDEX==0){
        float dt=fresh?0.0:clamp(TIMEDELTA,0.0,0.1);
        if(gl_FragCoord.x>1.0){
            float rate=1.0+amount*(0.64*envState.x+0.52*envState.z);
            float whole=fresh?floor(TIME):clockData.w*1024.0+clockData.x;
            float part=fresh?fract(TIME):clockData.z+dt*rate;
            whole+=floor(part);
            gl_FragColor=vec4(mod(whole,1024.0),1.0,fract(part),floor(whole/1024.0));
            return;
        }
        // A direct mic works without enabling Music motion on the layer.
        float body=mmFlow>=0.0?mmSwell:clamp(0.60*audioBass+0.55*audioLevel+0.35*audioMid,0.0,1.0);
        float sheen=mmFlow>=0.0?mmPulse:clamp(audioHigh+0.42*audioMid,0.0,1.0);
        float phrase=mmFlow>=0.0?0.8+0.2*cos(mmMorph*0.62831853):1.0;
        vec4 target=vec4(body,sheen,envState.x*phrase,0.55*envState.x+0.45*envState.y);
        vec4 tau=mix(vec4(0.78,0.53,2.4,1.12),vec4(0.14,0.09,0.82,0.22),step(envState,target));
        gl_FragColor=mix(envState,target,1.0-exp(-dt/tau));
        return;
    }
    // Single-pass previews bind black targets. Draw geometry there too.
    if(PASSINDEX==2 && !fresh){
        vec2 uv=gl_FragCoord.xy/RENDERSIZE;
        vec3 base=IMG_NORM_PIXEL(litScene,uv).rgb;
        float strength=lightBloom*amount*envState.w;
        if(strength>0.001){
            vec2 r=vec2(0.004+0.012*strength)*RENDERSIZE.y/RENDERSIZE;
            vec3 glow=brightTap(uv+r)+brightTap(uv-r)+brightTap(uv+vec2(r.x,-r.y))+brightTap(uv+vec2(-r.x,r.y));
            r*=0.47;
            glow+=2.0*(brightTap(uv+vec2(r.x,0.0))+brightTap(uv-vec2(r.x,0.0))+brightTap(uv+vec2(0.0,r.y))+brightTap(uv-vec2(0.0,r.y)));
            base+=(1.0-base)*glow*(strength*0.14);
        }
        gl_FragColor=vec4(base,1.0);
        return;
    }
    float flowClock=fresh?TIME:clockData.w*1024.0+clockData.x+clockData.z;
    float showTime=flowClock;
    float bodyMotion=0.60*envState.x+0.40*envState.z;
    float gleam=0.57*envState.y+0.43*envState.w;
    float driftTime=showTime*speed/28.0;
    float reach=driftAmount*amount*(0.42+0.58*envState.z);
    float shape=clamp(form+reach*0.5*driftAt(driftTime,926.0),0.0,1.0);
    showTime+=reach*1.7*driftAt(driftTime,926.0+7.7);
    // Scene
    vec2 p=(gl_FragCoord.xy*2.0-RENDERSIZE)/max(1.0,RENDERSIZE.y);
    float t=6.2831853*fract(showTime*speed/16.0+cueOffset);
    float s=sin(t);
    float cycle=0.5-0.5*cos(t);
    float openAmt=smoothstep(0.02,0.98,cycle)+0.28*(shape-0.5)+response*bodyMotion*0.13;
    vec3 gold=lamp.rgb*(1.0+gleam*response*0.65);
    vec3 sky=bodyTint.rgb;
    // Dolly down toward the water as the iris opens.
    vec3 eye=vec3(2.9*s*cameraMove,2.2+0.94*(1.0-cycle)*cameraMove,-9.85+3.5*(cycle-0.5)*cameraMove);
    vec3 forward=normalize(vec3(0.0,2.1+0.38*cycle,0.0)-eye);
    vec3 right=normalize(cross(vec3(0.0,1.0,0.0),forward));
    vec3 up=cross(forward,right);
    vec3 ray=normalize(forward*1.95+p.x*right+p.y*up);
    vec3 originalEye=eye;
    vec3 originalRay=ray;
    float plane=eye.y/max(0.00001,-ray.y);
    bool sea=showWater && plane<17.0;
    float shimmer=0.0;
    float water=0.0;
    if(sea){
        float l=eye.y/(-ray.y);
        vec2 x=eye.xz+ray.xz*l;
        vec2 flow=vec2(s,cos(t));
        float waves=seaNoise(x*vec2(1.8,17.0)+flow*3.0);
        float ripples=seaNoise(x*vec2(6.0,64.0)+flow*7.0+waves);
        float swell=sin(14.0*length(x)-t*5.0+waves);
        shimmer=(waves-0.5)*0.12+(ripples-0.5)*0.06+0.014*swell;
        shimmer*=tide;
        water=smoothstep(0.0,0.46,-ray.y);
        eye.y=-eye.y;
        ray=normalize(ray+vec3(shimmer*water*0.19,-2.0*ray.y+water*shimmer,0.0));
    }
    vec3 core=vec3(0.0,2.48+0.45*openAmt,0.0);
    vec3 oc=core-eye;
    float along=dot(oc,ray);
    vec3 offset=oc-along*ray;
    float r=sqrt(dot(offset,offset));
    float size=1.29+0.29*openAmt;
    float edge=r-size;
    float a=atan(dot(offset,up),dot(offset,right)+0.00001);
    float grain=dust(floor(gl_FragCoord.xy));
    float corona=0.55+0.22*sin(39.0*a+t*2.0)+0.15*cos(73.0*a-t*3.0)+0.08*cos(117.0*a+t*5.0);
    float veil=0.3+0.7*seaNoise(vec2(p.x*2.5+sin(t),p.y*3.0+cos(t)));
    float horizon=exp(-abs(originalRay.y)*7.5);
    vec3 c=sky*(0.009+0.29*horizon*veil);
    c+=gold*(0.02+0.11*veil)*exp(-0.18*r);
    vec2 starUV=p*64.0+vec2(2.0*s,cos(t));
    float star=dust(floor(starUV));
    c+=sky*step(0.982,star)*exp(-27.0*dot(starUV-floor(starUV)-0.5,starUV-floor(starUV)-0.5))*0.75;
    float nearest=80.0;
    if(r<size && (!sea || along>plane)){
        nearest=along-sqrt(max(0.0,size*size-r*r));
        float arc=smoothstep(-0.05,0.47,openAmt);
        float ember=0.13+0.87*smoothstep(0.15,1.0,openAmt);
        float flux=0.6+0.4*sin(5.0*a+t+4.0*r);
        c=gold*(0.008+arc*ember*(0.12+0.38*flux)*pow(r/size,5.0));
        c+=gold*pow(openAmt*0.68+0.18,6.0)*0.63;
    }
    c+=gold*(0.039/(0.009+abs(edge))+0.41*corona*exp(-3.0*abs(edge)));
    c+=vec3(1.0,0.85,0.63)*1.25*exp(-74.0*abs(edge));
    // Brass gimbals with concentric tracks, etched divisions and orbiting pin lights.
    for(int j=0;j<3;j++){
        float k=float(j);
        float phase=t*(1.0+k)+2.0943951*k;
        vec3 normal=normalize(vec3(0.86*cos(phase),1.0-0.24*k,0.91*sin(phase)+0.14));
        float den=dot(ray,normal);
        if(abs(den)<0.004) continue;
        float dist=dot(oc,normal)/den;
        if(dist<0.0 || dist>nearest || (sea && dist<plane)) continue;
        vec3 at=dist*ray-oc;
        float track=sqrt(dot(at,at))-size-0.35-0.41*k;
        if(abs(track)>0.28) continue;
        vec3 axis=normalize(cross(normal,vec3(0.0,0.0,1.0)));
        float theta=atan(dot(at,axis),dot(at,cross(axis,normal))+0.00001)+phase;
        float marks=smoothstep(0.73,0.96,cos(96.0*theta));
        float flare=pow(0.5+0.5*cos(3.0*theta+t),36.0);
        float band=abs(track);
        float rim=abs(band-0.048);
        float aa=0.003+0.006/max(0.09,abs(den));
        float line=1.0-smoothstep(0.002,aa+0.005,rim);
        float w=0.012+0.045*marks+0.087*flare;
        float tick=1.0-smoothstep(w,w+aa,band);
        vec3 coil=gold*(0.33+flare*1.6)*(line+tick*(0.51+0.77*marks));
        coil+=gold*(0.002+0.034*flare)/(0.017+band);
        c+=coil*orbits;
        if(band<0.048 && orbits>0.0) nearest=dist;
    }
    // Each blade has its own hinge, vertical lift, front face and return.
    for(int i=0;i<32;i++){
        float k=float(i);
        float angle=k*0.19634954+t;
        float sn=sin(angle);
        float cs=cos(angle);
        float wave=0.5+0.5*cos(5.0*angle-3.0*t);
        float wing=smoothstep(-0.98,0.17,cs);
        float radius=3.14+0.78*openAmt+0.26*wave;
        vec2 center=vec2(sn,cs)*radius;
        float yaw=angle+0.22+openAmt*1.48+0.17*wave;
        vec2 n=vec2(sin(yaw),cos(yaw));
        vec2 side=vec2(n.y,-n.x);
        vec2 delta=center-eye.xz;
        float h=0.8+(2.0+3.35*wave+1.3*sn*sn)*(wing+(1.0-wing)*(1.0-openAmt)*0.69);
        float bottom=0.075+openAmt*wing*(0.25+0.59*wave);
        float vanish=smoothstep(0.16,0.92,openAmt)*(1.0-smoothstep(-0.9,-0.21,cs));
        h=mix(h,0.0,smoothstep(0.0,0.78,vanish));
        bottom=min(bottom,h*0.4);
        if(h<0.001) continue;
        // A ray can touch the real pillar before reaching the reflecting plane.
        vec3 trace=ray;
        vec3 origin=eye;
        float footprint=dot(delta,originalRay.xz)/max(0.01,dot(originalRay.xz,originalRay.xz));
        if(sea && footprint<plane){
            trace=originalRay;
            origin=originalEye;
        }
        vec2 d=vec2(dot(side,trace.xz),dot(n,trace.xz));
        vec2 o=vec2(dot(side,delta),dot(n,delta));
        vec2 halfBox=vec2(0.264,0.076);
        vec2 inv=vec2(d.x<0.0?-1.0:1.0,d.y<0.0?-1.0:1.0)/max(abs(d),0.00001);
        vec2 enter=o*inv-halfBox*abs(inv);
        vec2 leave=o*inv+halfBox*abs(inv);
        float wall=max(enter.x,enter.y);
        float farWall=min(leave.x,leave.y);
        if(wall>farWall || wall>nearest) continue;
        float iy=(trace.y<0.0?-1.0:1.0)/max(0.00001,abs(trace.y));
        float baseHit=(bottom-origin.y)*iy;
        float lidHit=(h-origin.y)*iy;
        float hit=max(wall,min(baseHit,lidHit));
        if(hit>min(farWall,max(baseHit,lidHit))||hit<0.0||hit>nearest) continue;
        float y=origin.y+hit*trace.y;
        nearest=hit;
        bool flank=enter.x>enter.y;
        vec2 local=hit*d-o;
        float x=flank?local.y:local.x;
        float w=flank?halfBox.y:halfBox.x;
        float bevel=hit>wall ? min(halfBox.x-abs(local.x),halfBox.y-abs(local.y)) : min(w-abs(x),min(y-bottom,h-y));
        float sideLight=flank?abs(dot(side,center))/radius:abs(dot(n,center))/radius;
        float cut=abs(x-w*0.66);
        float groove=abs(fract(47.0*x+0.5)-0.5);
        float strip=abs(y-(bottom+0.28+wave*0.94));
        float burn=0.5+0.5*cos(3.0*angle-t*5.0);
        float face=0.025+0.28*sideLight*sideLight*(0.06+wing);
        face*=0.82+0.18*groove+0.22*grain;
        c=sky*face*(0.35+0.65*smoothstep(0.0,3.0,y));
        c+=gold*(0.09+0.47*burn)*exp(-130.0*abs(bevel));
        c+=gold*burn*burn*0.003/(0.002+cut);
        c+=gold*exp(-90.0*strip)*(0.4+burn);
        c+=gold*0.24*exp(-4.0*abs(y-bottom));
        c+=sky*0.07*smoothstep(6.0,15.0,hit);
    }
    float streak=abs(dot(offset,up)+0.045);
    c+=gold*0.044*pow(openAmt*0.45+0.48,4.0)*exp(-r*0.31)/(0.068+streak);
    c+=gold*0.047*exp(-abs(edge)*3.0);
    if(sea && nearest>plane){
        c*=vec3(0.77,0.84,0.91)*(1.05-water*0.53+shimmer*3.0);
        c+=gold*water*max(0.0,shimmer)*0.62;
    }
    float fog=1.0-smoothstep(0.0,0.068,abs(originalRay.y+originalEye.y/17.0));
    if(nearest>16.0) c=mix(c,sky*(0.046+0.062*veil),fog);
    float haze=exp(-abs(originalRay.y+0.16)*11.0);
    c+=sky*0.028*haze*veil;
    c*=exposure*(1.06-0.128*dot(p,p));
    c=vec3(1.0)-exp(-max(c,vec3(0.0))*1.6);
    gl_FragColor=vec4(c,1.0);
}
