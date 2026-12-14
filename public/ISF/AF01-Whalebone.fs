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

    for(int i=0;i<24;i++){
        float k=float(i)-11.5;
        if(abs(p.x-k*0.145)>0.58) continue;
        float s=0.32*k+t*0.8;
        float y=p.y-0.26*sin(s);
        float h=0.61+0.22*cos(s*1.3)+0.14*drive;
        float v=y/h;
        float x=p.x-k*0.145-(0.12+0.38*form)*cos(v*2.4+s);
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
