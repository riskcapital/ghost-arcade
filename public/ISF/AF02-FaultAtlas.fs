/*{
    "ISFVSN": "2.0",
    "DESCRIPTION": "Molten strata slide beneath a torn mineral cross section.",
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
            "LABEL": "Shear",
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
                0.824,
                0.22,
                0.098,
                1
            ]
        },
        {
            "NAME": "fire",
            "LABEL": "Edge",
            "TYPE": "color",
            "DEFAULT": [
                1.0,
                0.875,
                0.541,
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

    vec2 q=p;
    for(int i=1;i<=5;i++){
        float f=float(i);
        q+= (0.17+0.26*form)/f*sin(q.yx*(f*2.2)+vec2(t*0.23,-t*0.32)+f);
    }
    float z=6.0*q.y+2.0*q.x+0.25*t+drive;
    float v=fract(z);
    float aa=min(0.49,fwidth(z));
    float edge=1.0-smoothstep(0.0,0.04+aa,abs(v-0.5));
    float ore=0.5+0.5*sin(floor(z)*47.0);
    c=a*ore*v*v*(0.55+drive)+b*edge*ore*(1.0-aa*2.0);
    c+=a*0.15/(0.1+abs(q.x+0.4*q.y));
    gl_FragColor = vec4(clamp(c*gain,0.0,1.0),1.0);
}
