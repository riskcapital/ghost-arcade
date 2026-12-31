/*{
  "ISFVSN": "2.0",
  "CATEGORIES": [
    "Audio Reactive"
  ],
  "DESCRIPTION": "A cathedral of articulated nacre plates slowly molts around a burning inner nerve.",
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
      "LABEL": "Respiration",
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
        0.3804,
        0.8078,
        0.9176,
        1
      ]
    },
    {
      "NAME": "lamp",
      "TYPE": "color",
      "LABEL": "Light",
      "DEFAULT": [
        1.0,
        0.4118,
        0.1647,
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
    float shape=clamp(form+reach*0.5*driftAt(driftTime,997.0),0.0,1.0);
    showTime+=reach*1.7*driftAt(driftTime,997.0+7.7);
    // Scene
    vec2 p=(2.0*gl_FragCoord.xy-RENDERSIZE)/max(1.0,RENDERSIZE.y);
    float t=showTime*speed;
    float breath=0.17*sin(t*0.8)+response*bodyMotion*0.22;
    vec3 light=lamp.rgb*(1.0+response*gleam);
    vec3 c=vec3(0.0);
    // Intersect the camera ray with successive tilted cross sections, back to front.
    float roll=0.36*sin(t*0.38)-0.27;
    p=mat2(cos(roll),sin(roll),-sin(roll),cos(roll))*p;
    float px=2.0/max(RENDERSIZE.y,1.0);
    for(int j=0;j<32;j++){
        float k=31.0-float(j);
        float z=k/31.0;
        float ang=0.23*k-t*0.87;
        float depth=1.0+z*1.6;
        vec2 q=vec2(p.x*depth+0.34*sin(ang*0.63),p.y*depth+0.39*cos(ang*0.68));
        float spin=0.54*sin(ang*0.56)+0.13*t;
        q=mat2(cos(spin),sin(spin),-sin(spin),cos(spin))*q;
        q.x=abs(q.x);
        float r=max(0.0001,length(q));
        float u=atan(q.y,q.x+0.00001);
        float wing=cos(2.0*u+0.8*sin(ang));
        float flutes=cos(9.0*u+ang*0.46);
        float radius=1.02+breath+0.22*wing+0.17*sin(ang)+shape*0.20*flutes;
        float width=0.043+0.047*(1.0+wing);
        float v=(r-radius)/width;
        float d=abs(r-radius)-width;
        float aa=px*depth*(1.1+shape);
        float mask=1.0-smoothstep(-aa,aa,d);
        float edge=0.005/(0.005+abs(d));
        float fres=pow(clamp(abs(v),0.0,1.0),4.0);
        float ridge=0.5+0.5*cos(95.0*u+5.0*v+ang);
        float spec=0.5+0.5*cos(u*4.0+ang+0.8*v);
        float veins=0.55+0.45*ridge;
        float strut=pow(0.5+0.5*cos(19.0*u+ang),12.0);
        vec3 shell=bodyTint.rgb*(0.035+0.49*spec*spec*veins+0.3*fres);
        shell+=vec3(1.0,0.96,0.78)*pow(spec,16.0)*veins*(0.36+fres);
        shell+=light*strut*(0.1+fres);
        shell*=0.32+0.68*smoothstep(-1.0,0.3,v);
        c=mix(c,shell*(1.0-z*0.87),mask*0.97);
        c+=(bodyTint.rgb*0.21+light*strut)*edge*edge*(1.0-z);
        c+=light*0.0017/(0.025+abs(r-radius+width))*(0.1+0.9*z*z);
    }
    c+=light*0.006/(0.013+dot(p,p));
    c*=exposure;
    gl_FragColor=vec4(1.0-exp(-1.46*c),1.0);
}
