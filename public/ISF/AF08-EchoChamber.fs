/*{
    "ISFVSN": "2.0",
    "DESCRIPTION": "Nested tilted portals fold through a moving vanishing point.",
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
            "LABEL": "Torque",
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
                0.4,
                0.298,
                1.0,
                1
            ]
        },
        {
            "NAME": "fire",
            "LABEL": "Edge",
            "TYPE": "color",
            "DEFAULT": [
                0.784,
                1.0,
                0.31,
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

    for(int i=0;i<16;i++){
        float z=(float(i)+fract(t*0.64))/16.0;
        float r=0.045+2.5*z*z*z;
        float phi=(0.2+form)*sin(z*5.0+t*0.74)+drive*z;
        vec2 q=p-0.42*(1.0-z)*vec2(sin(z*4.0+t),cos(t*0.6+z*5.0));
        q=abs(mat2(cos(phi),sin(phi),-sin(phi),cos(phi))*q);
        vec2 d=q-vec2(r*1.38,r);
        float e=abs(max(d.x,d.y));
        float h=0.002+r*0.009;
        float k=h/(h+e);
        c+=mix(a,b,smoothstep(-0.02,0.02,d.x-d.y))*k*k*(1.0+drive)*smoothstep(0.0,0.14,z)*(1.0-smoothstep(0.92,1.0,z));
    }
    gl_FragColor = vec4(clamp(c*gain,0.0,1.0),1.0);
}
