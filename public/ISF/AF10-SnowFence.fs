/*{
    "ISFVSN": "2.0",
    "DESCRIPTION": "Wind combs a field of lit fibre tips into traveling waves.",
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
            "LABEL": "Gust",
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
                0.561,
                0.682,
                1
            ]
        },
        {
            "NAME": "fire",
            "LABEL": "Edge",
            "TYPE": "color",
            "DEFAULT": [
                1.0,
                0.965,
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

    for(int i=0;i<14;i++){
        float k=float(i);
        float z=k/14.0;
        float x=p.x*(22.0-14.0*z)+k*4.8;
        float h=0.68-1.67*z+0.23*sin(p.x*3.0+k*0.47-t)+drive*0.24;
        float v=(h-p.y)/(0.24+0.49*z);
        float s=sin(2.0*p.x-t+k*0.42);
        float u=fract(x+(1.0-v)*(1.0-v)*s*(0.6+form))-0.5;
        float d=length(vec2(u,v*4.5));
        float l=1.0-smoothstep(0.0,0.075+0.03*z,abs(u));
        float m=smoothstep(-0.03,0.0,v)*(1.0-smoothstep(0.0,1.0,v));
        c*=1.0-m*0.78;
        c+=a*m*l*(0.38+z)+b*(0.55+0.43*s)/(1.0+54.0*d*d);
    }
    gl_FragColor = vec4(clamp(c*gain,0.0,1.0),1.0);
}
