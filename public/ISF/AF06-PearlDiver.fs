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
        }
    ]
}*/

#ifdef GL_ES
precision highp float;
#endif

void main() {
    vec2 p = (2.0*gl_FragCoord.xy-RENDERSIZE)/max(RENDERSIZE.y,1.0);
    float t = TIME*speed;
    float drive = react*clamp(audioBass,0.0,1.0);
    float glint = 1.0 + react*clamp(audioHigh,0.0,1.0);
    vec3 a = ink.rgb;
    vec3 b = fire.rgb*glint;
    vec3 c = vec3(0.0);

    for(int i=0;i<32;i++){
        float s=float(i)*0.34;
        if(abs(p.x-(s-5.2)*0.32)>0.56) continue;
        float phi=s*1.42+t;
        float z=0.5+0.5*cos(phi);
        vec2 q=p-vec2((s-5.2)*0.32+0.32*cos(phi),0.36*sin(s+t*0.6)+(0.18+form*0.31)*sin(phi));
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
