/*{
    "ISFVSN": "2.0",
    "DESCRIPTION": "Moving eclipse discs leave fine diffracted bands on a copper sun.",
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
            "LABEL": "Orbit",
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
                0.98,
                0.275,
                0.094,
                1
            ]
        },
        {
            "NAME": "fire",
            "LABEL": "Edge",
            "TYPE": "color",
            "DEFAULT": [
                1.0,
                0.906,
                0.733,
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

    float d=length(p)-0.78-0.08*drive;
    c=a*(0.5-0.45*p.y)*(1.0-smoothstep(-0.003,0.003,d))+b*0.009/(0.01+abs(d));
    for(int i=0;i<6;i++){
        float k=float(i);
        float s=t*(0.22+0.04*k)+k*2.4;
        vec2 ctr=vec2(cos(s),sin(s*1.4))*(0.38+0.66*form);
        float e=length(p-ctr)-0.17-0.052*k;
        float m=smoothstep(-0.003,0.003,e);
        c*=0.045+0.955*m;
        c+=b*(0.004+0.003*cos(e*186.0-t*3.0))/(0.006+abs(e))*(0.52+0.45*sin(s));
    }
    gl_FragColor = vec4(clamp(c*gain,0.0,1.0),1.0);
}
