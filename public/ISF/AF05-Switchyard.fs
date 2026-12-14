/*{
    "ISFVSN": "2.0",
    "DESCRIPTION": "A receding city of relay towers passes packets of white light.",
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
            "LABEL": "Height",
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
                0.161,
                0.498,
                1.0,
                1
            ]
        },
        {
            "NAME": "fire",
            "LABEL": "Edge",
            "TYPE": "color",
            "DEFAULT": [
                1.0,
                0.663,
                0.286,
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

    for(int i=0;i<6;i++){
        float k=float(i);
        float x=p.x*(13.0-k*1.7)+t*(1.0+0.22*k);
        float id=floor(x);
        float u=fract(x);
        float seed=fract(sin(id*17.7+k*52.0)*439.1);
        float h=0.65-0.29*k+(seed-0.5)*(0.5+form)+drive*seed;
        float y=h-p.y+0.14*u;
        float m=smoothstep(0.0,0.006,y);
        float w=fract(27.0*y);
        float l=step(0.67,w)*step(0.15,u)*step(u,0.81);
        float pulse=fract(y*0.4-t*0.42+seed);
        c=mix(c,a*(0.046+0.72*seed*(1.0-u)+0.24*l+0.36*exp(-32.0*u))+b*(l*pow(pulse,9.0)+1.4*exp(-120.0*abs(y))),m);
    }
    gl_FragColor = vec4(clamp(c*gain,0.0,1.0),1.0);
}
