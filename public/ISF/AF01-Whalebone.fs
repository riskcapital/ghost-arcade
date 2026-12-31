/*{
    "ISFVSN": "2.0",
    "DESCRIPTION": "A vaulted skeleton of porcelain ribs rolls through deep water.",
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
            "LABEL": "Flex",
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
                0.208,
                0.525,
                0.737,
                1
            ]
        },
        {
            "NAME": "fire",
            "LABEL": "Edge",
            "TYPE": "color",
            "DEFAULT": [
                1.0,
                0.949,
                0.773,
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
    float shape=clamp(form+reach*0.5*driftAt(driftTime,1194.0),0.0,1.0);
    showTime+=reach*1.7*driftAt(driftTime,1194.0+7.7);
    // Scene
    vec2 p = (2.0*gl_FragCoord.xy-RENDERSIZE)/max(RENDERSIZE.y,1.0);
    float t = showTime*speed;
    float drive = react*clamp(bodyMotion,0.0,1.0);
    float glint = 1.0 + react*clamp(gleam,0.0,1.0);
    vec3 a = ink.rgb;
    vec3 b = fire.rgb*glint;
    vec3 c = vec3(0.0);

    for(int i=0;i<24;i++){
        float k=float(i)-11.5;
        if(abs(p.x-k*0.145)>0.58) continue;
        float s=0.32*k+t*0.8;
        float y=p.y-0.26*sin(s);
        float h=0.61+0.22*cos(s*1.3)+0.14*drive;
        float v=y/h;
        float x=p.x-k*0.145-(0.12+0.38*shape)*cos(v*2.4+s);
        float w=0.006+0.055*max(0.0,1.0-v*v);
        float d=abs(x)-w;
        float mask=(1.0-smoothstep(-0.003,0.003,d))*(1.0-smoothstep(0.96,1.0,abs(v)));
        float u=x/w;
        float f=0.5+0.5*sin(s+v*3.0);
        vec3 rib=a*(0.08+0.75*f)*(1.0-0.6*u)+b/(1.0+85.0*(u+0.56)*(u+0.56))*f;
        c=mix(c,rib,mask);
    }
    gl_FragColor = vec4(clamp(c*gain,0.0,1.0),1.0);
}
