/*{
  "ISFVSN": "2.0",
  "CATEGORIES": [
    "Audio Reactive"
  ],
  "DESCRIPTION": "Blackout edition with backlit wire, hot orange seams and a dark projection field.",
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
      "LABEL": "Unfurl",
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
      "LABEL": "Paper",
      "DEFAULT": [
        0.6863,
        0.9451,
        1.0,
        1
      ]
    },
    {
      "NAME": "lamp",
      "TYPE": "color",
      "LABEL": "Ink",
      "DEFAULT": [
        1.0,
        0.2118,
        0.0745,
        1
      ]
    },
    {
      "NAME": "scrub",
      "TYPE": "float",
      "LABEL": "Cycle offset",
      "MIN": 0,
      "MAX": 1,
      "DEFAULT": 0
    },
    {
      "NAME": "chop",
      "TYPE": "float",
      "LABEL": "Surface chop",
      "MIN": 0,
      "MAX": 2,
      "DEFAULT": 1
    },
    {
      "NAME": "oil",
      "TYPE": "float",
      "LABEL": "Oil slick",
      "MIN": 0,
      "MAX": 1,
      "DEFAULT": 0.85
    },
    {
      "NAME": "gauge",
      "TYPE": "float",
      "LABEL": "Steel gauge",
      "MIN": 0.2,
      "MAX": 1.8,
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

float grit(vec2 p){
    vec3 v=fract(vec3(p.xyx)*vec3(0.1031,0.1030,0.0973));
    v+=dot(v,v.yzx+33.33);
    return fract((v.x+v.y)*v.z);
}
float surf(vec2 p){
    vec2 u=p-floor(p);
    u=u*u*(3.0-2.0*u);
    vec2 n=floor(p);
    return mix(mix(grit(n),grit(n+vec2(1.0,0.0)),u.x),mix(grit(n+vec2(0.0,1.0)),grit(n+1.0),u.x),u.y);
}
vec2 sin2(vec2 v){return vec2(sin(v.x),sin(v.y));}
vec3 clamp3(vec3 v){return vec3(clamp(v.x,0.0,1.0),clamp(v.y,0.0,1.0),clamp(v.z,0.0,1.0));}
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
    float shape=clamp(form+reach*0.5*driftAt(driftTime,1134.0),0.0,1.0);
    showTime+=reach*1.7*driftAt(driftTime,1134.0+7.7);
    // Scene
    float t=6.2831853*fract(showTime*speed/12.0+scrub);
    float burst=0.5-0.5*cos(t);
    float bloom=0.1+0.89*smoothstep(0.02,0.95,burst)+0.27*(shape-0.5)+bodyMotion*response*0.18;
    vec2 p=(gl_FragCoord.xy*2.0-RENDERSIZE)/max(1.0,RENDERSIZE.y);
    float px=2.0/max(1.0,RENDERSIZE.y);
    float grain=grit(floor(gl_FragCoord.xy));
    float cut=-0.49+0.03*sin(t);
    float depth=showWater?max(cut-p.y,0.0):0.0;
    vec2 flow=vec2(sin(t),cos(t));
    float rip=0.0;
    if(depth>0.0){
        vec2 uv=vec2(p.x,1.0)/(0.26+depth);
        float sea=surf(uv*vec2(3.0,24.0)+flow*3.0);
        rip=sea-0.5+0.46*(surf(uv*vec2(13.0,115.0)+flow*4.0+sea)-0.5);
        rip*=chop;
        p.y=cut+depth*1.73+rip*(0.025+depth*0.4);
        p.x+=rip*(0.027+depth*0.21);
    }
    vec3 paper=bodyTint.rgb;
    vec3 dye=lamp.rgb;
    vec3 c=vec3(0.0);
    float mist=showWater?exp(-max(0.0,p.y-cut)*6.0):0.0;
    c=mix(c,dye,mist*mist*0.42);

    vec2 anchor=vec2(-0.21+0.28*sin(t),showWater?cut-0.03+0.49*bloom:-0.17+0.15*bloom);
    vec2 q=p-anchor;
    // Offset press registration and large scale deformation are coherent across the colony.
    q.x+=0.07*sin(3.0*q.y+2.0*t)+0.034*sin(7.0*q.y-t);
    q.y+=0.075*sin(q.x*3.5-t)+0.019*sin(12.0*q.x+t*2.0);
    q*=0.87+0.105*cos(2.0*t);
    float rad=length(q);
    // High-tension filaments crossing the open air between the upper branches.
    vec2 z=q;
    for(int f=0;f<4;f++){
        float j=float(f);
        z+=vec2(0.21,0.13)/(j+1.0)*sin2(z.yx*(3.0+j*3.0)+vec2(t,-t)+j);
    }
    float net=abs(fract(6.0*z.y+2.0*z.x+0.29*sin(t+z.x*7.0))-0.5);
    float tendril=(1.0-smoothstep(0.0,px*5.0,net))*smoothstep(0.0,0.6,0.75+0.31*sin(z.x*6.0+t)-abs(z.y));
    c=mix(c,paper,tendril*0.32);
    float inkRain=grit(floor(vec2(z.x*48.0,z.y*134.0)));
    c=mix(c,dye,step(0.97,inkRain)*smoothstep(0.0,0.55,0.95-rad));
    for(int i=0;i<50;i++){
        float k=float(i);
        float seed=fract(k*0.61803399);
        float alt=fract(k*0.41421356);

        float len=(0.38+1.42*alt)*(0.58+0.51*bloom)*(1.0-0.008*k);
        if(rad>len*1.32+0.31) continue;
        float angle=1.31+(6.2831853*fract(k*0.381966)-3.14)*(0.26+0.63*bloom)+0.48*sin(t+alt*5.0)+0.37*sin(2.0*t);
        vec2 axis=vec2(cos(angle),sin(angle));
        vec2 crossAxis=vec2(-axis.y,axis.x);
        float x=dot(axis,q)+0.09;
        float u=x/max(len,0.01);
        if(u<0.0||u>1.0) continue;
        float wave=t*2.0+seed*6.28;
        float arc=sin(u*3.14159265);
        float y=dot(crossAxis,q)-len*arc*(0.19*sin(wave+u*3.4)+0.095*sin(8.0*u+t));
        float wide=(0.008+0.11*alt*alt)*gauge;
        float twist=cos(wave+u*5.4+1.6*sin(t+u*3.0));
        float blade=wide*arc*(0.22+abs(twist))*(1.1-0.81*u);
        if(abs(y)>blade*1.85+0.042) continue;
        float teeth=fract(17.0*u+alt);
        float saw=pow(teeth,5.0);
        float v=y/max(0.001,blade);
        float d=abs(y)-blade*(1.0+1.25*saw*step(0.0,y)*step(0.48,alt));
        float wire=abs(abs(y)-blade*1.42-0.019*arc);
        float rib=0.5+0.5*sin(u*96.0-4.2*v);
        float l=0.51+0.49*sin(6.0*v+7.3*u+wave+0.45*rib+1.7*twist);
        float chrome=0.007+0.59*l*l*l+1.25*pow(l,18.0);
        chrome*=0.16+0.84*smoothstep(0.04,0.115,abs(v-0.17));
        vec3 foil=mix(vec3(0.018,0.018,0.022),paper,chrome);
        foil+=vec3(0.1,0.12,0.13)*pow(1.0-l,8.0);
        foil=mix(foil,dye*(1.12+gleam*response),smoothstep(0.69,0.7,seed)*smoothstep(-0.5,-0.45,v));
        vec3 film=0.52+0.48*cos(vec3(1.8,3.6,5.9)+2.7*v+2.0*wave+7.0*twist+rib*0.55);
        float stain=0.5+0.5*sin(3.0*t+5.0*u+wave);
        foil=mix(foil,film*(0.36+chrome),smoothstep(0.46,0.96,stain)*oil);
        foil*=0.68+0.32*smoothstep(0.08,0.83,u);
        foil*=1.0-0.79*step(0.91,rib)*step(0.46,v);
        foil+=vec3(0.63)*exp(-abs(d)*390.0);
        // Etched tooling grooves and a second edge that fractures into discrete teeth.
        float stamp=fract(u*20.0+0.28*v);
        float slash=step(0.76,stamp)*step(0.34,abs(v))*step(0.65,alt);
        foil*=1.0-0.96*slash;
        foil+=vec3(0.8)*exp(-90.0*abs(v+0.65));
        float ink=1.0-smoothstep(0.0,px*1.25,wire);
        c=mix(c,paper,ink*0.85);
        c*=1.0-0.85*exp(-74.0*abs(d));
        c=mix(c,foil,1.0-smoothstep(-px,px,d));
    }
    if(depth>0.0){
        c=c*(0.55+0.34*rip)*exp(-depth*1.6)+vec3(0.0);
        c+=dye*max(0.0,rip-0.32)*0.35;
    }
    // Crush the mids, retain ragged toner and a broken relief print in the highlights.
    float lum=dot(c,vec3(0.28,0.56,0.16));
    float dotScreen=sin(440.0*p.x+160.0*p.y)*sin(440.0*p.y-160.0*p.x);
    float toner=smoothstep(0.17,0.36,lum+0.14*dotScreen+0.16*(grain-0.5));
    c=mix(c,c*toner,0.52);
    c+=vec3((grain-0.5)*0.08*smoothstep(0.0,0.09,lum));
    gl_FragColor=vec4(clamp3(c*exposure),1.0);
}
