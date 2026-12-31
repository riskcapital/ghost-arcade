/*{
  "ISFVSN": "2.0",
  "CATEGORIES": [
    "Audio Reactive"
  ],
  "DESCRIPTION": "Three oil-slick metal ribbons turn through each other inside a moving photographic light rig.",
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
      "LABEL": "Torsion",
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
        0.2667,
        0.2235,
        0.5882,
        1
      ]
    },
    {
      "NAME": "lamp",
      "TYPE": "color",
      "LABEL": "Light",
      "DEFAULT": [
        1.0,
        0.5843,
        0.4784,
        1
      ]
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

mat2 turn(float a){
    return mat2(cos(a),sin(a),-sin(a),cos(a));
}
vec3 localPoint(vec3 p,float t,float flex){
    p.yz=turn(0.67+0.42*sin(t*0.37))*p.yz;
    p.xy=turn(t*0.19)*p.xy;
    float a=atan(p.y,p.x+0.000001);
    vec2 q=vec2(length(p.xy)-1.0,p.z);
    q=turn(2.0*a+t*0.61)*q;
    float sector=floor(0.5+atan(q.y,q.x+0.00001)*0.477464829);
    q=turn(-sector*2.0943951)*q;
    q.x-=0.363+flex*0.036;
    q=turn(0.76*sin(a*3.0+t*0.76)+flex*0.44)*q;
    return vec3(q,a);
}
float field(vec3 p,float t,float flex){
    vec2 q=abs(localPoint(p,t,flex).xy)-vec2(0.096,0.172);
    return length(max(q,0.0))+min(max(q.x,q.y),0.0)-0.094;
}
vec3 studio(vec3 r,float t){
    r.xz=turn(0.41*t)*r.xz;
    float bar=abs(r.y+0.33*r.x-0.42);
    float soft=abs(r.z+0.48*r.y+0.27);
    vec3 c=bodyTint.rgb*(0.06+0.64*smoothstep(0.0,0.84,r.y));
    c+=vec3(1.45,1.62,1.74)*(1.0-smoothstep(0.06,0.105,bar));
    c+=lamp.rgb*(1.0-smoothstep(0.08,0.34,soft))*1.55;
    c+=vec3(1.0,0.92,0.87)*(1.0-smoothstep(0.0,0.021,abs(soft-0.28)));
    c+=vec3(0.32,0.72,1.0)*pow(max(0.0,-r.y),12.0)*1.8;
    return c;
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
    float shape=clamp(form+reach*0.5*driftAt(driftTime,871.0),0.0,1.0);
    showTime+=reach*1.7*driftAt(driftTime,871.0+7.7);
    // Scene
    vec2 p=(2.0*gl_FragCoord.xy-RENDERSIZE)/max(1.0,RENDERSIZE.y);
    float t=showTime*speed;
    float flex=2.0*shape-1.0+bodyMotion*response;
    vec3 ro=vec3(0.0,0.0,4.4);
    vec3 rd=normalize(vec3(p,-2.85));
    float travel=2.7;
    float gap=1.0;
    vec3 c=bodyTint.rgb*(0.014+0.065*exp(-2.0*dot(p,p)));
    for(int j=0;j<60;j++){
        gap=field(ro+rd*travel,t,flex);
        if(gap<0.0016 || travel>6.15) break;
        travel+=gap*0.56;
    }
    if(gap<0.0016){
        vec3 pos=ro+rd*travel;
        vec2 e=vec2(0.0017,-0.0017);
        vec3 n=normalize(e.xyy*field(pos+e.xyy,t,flex)+e.yyx*field(pos+e.yyx,t,flex)+e.yxy*field(pos+e.yxy,t,flex)+e.xxx*field(pos+e.xxx,t,flex));
        vec3 uv=localPoint(pos,t,flex);
        float rim=1.0-clamp(dot(n,-rd),0.0,1.0);
        float oc=0.35+0.65*clamp(field(pos+n*0.23,t,flex)/0.23,0.0,1.0);
        vec3 refl=reflect(rd,n);
        vec3 film=0.56+0.44*cos(vec3(0.0,2.1,4.2)+rim*7.0+uv.x*9.0+sin(uv.z*3.0-t));
        c=studio(refl,t)*(0.24+film*0.95)*oc;
        float line=abs(abs(uv.y)-0.198);
        float strip=1.0-smoothstep(0.002,0.007,line);
        float marks=0.5+0.5*cos(uv.z*134.0);
        c+=lamp.rgb*(strip*(0.18+marks)+0.0013/(0.003+line))*(1.0+response*gleam);
        c+=film*rim*rim*0.63;
    }
    gl_FragColor=vec4(1.0-exp(-c*exposure*1.4),1.0);
}
