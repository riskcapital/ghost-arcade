/*{
    "ISFVSN": "2.0",
    "DESCRIPTION": "An articulated necklace dives in and out of a dark glass current.",
    "CATEGORIES": [
        "Audio Reactive"
    ],
    "INPUTS": [
        {
            "NAME": "speed",
            "LABEL": "Speed",
            "TYPE": "float",
            "MIN": 0,
            "MAX": 3,
            "DEFAULT": 1
        },
        {
            "NAME": "form",
            "LABEL": "Coil",
            "TYPE": "float",
            "MIN": 0,
            "MAX": 1,
            "DEFAULT": 0.5
        },
        {
            "NAME": "react",
            "LABEL": "Audio response",
            "TYPE": "float",
            "MIN": 0,
            "MAX": 1,
            "DEFAULT": 0.65
        },
        {
            "NAME": "gain",
            "LABEL": "Exposure",
            "TYPE": "float",
            "MIN": 0,
            "MAX": 2,
            "DEFAULT": 1
        },
        {
            "NAME": "ink",
            "LABEL": "Body",
            "TYPE": "color",
            "DEFAULT": [
                0.0,
                0.475,
                0.592,
                1
            ]
        },
        {
            "NAME": "fire",
            "LABEL": "Edge",
            "TYPE": "color",
            "DEFAULT": [
                1.0,
                0.812,
                0.741,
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
    float amount=react;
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
    float shape=clamp(form+reach*0.5*driftAt(driftTime,1288.0),0.0,1.0);
    showTime+=reach*1.7*driftAt(driftTime,1288.0+7.7);
    // Scene
    vec2 p = (2.0*gl_FragCoord.xy-RENDERSIZE)/max(RENDERSIZE.y,1.0);
    float t = showTime*speed;
    float drive = react*clamp(bodyMotion,0.0,1.0);
    float glint = 1.0 + react*clamp(gleam,0.0,1.0);
    vec3 a = ink.rgb;
    vec3 b = fire.rgb*glint;
    vec3 c = vec3(0.0);

    for(int i=0;i<32;i++){
        float s=float(i)*0.34;
        if(abs(p.x-(s-5.2)*0.32)>0.56) continue;
        float phi=s*1.42+t;
        float z=0.5+0.5*cos(phi);
        vec2 q=p-vec2((s-5.2)*0.32+0.32*cos(phi),0.36*sin(s+t*0.6)+(0.18+shape*0.31)*sin(phi));
        q/=0.054+0.123*z+0.05*drive;
        float r=dot(q,q);
        float nz=sqrt(max(0.0,1.0-r));
        float l=max(0.0,dot(vec3(q,nz),vec3(-0.48,0.6,0.64)));
        float h=length(q-vec2(0.28,-0.29));
        vec3 pearl=a*(0.05+0.68*l)+b*(pow(l,28.0)+0.6*pow(1.0-nz,3.0)+0.44*exp(-14.0*abs(h-0.47)));
        c=mix(c,pearl*(0.43+0.57*z),1.0-smoothstep(0.93,1.0,r));
    }
    gl_FragColor = vec4(clamp(c*gain,0.0,1.0),1.0);
}
