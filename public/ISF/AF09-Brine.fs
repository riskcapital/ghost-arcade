/*{
    "ISFVSN": "2.0",
    "DESCRIPTION": "Four vortices shear thin iridescent films around liquid cores.",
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
            "LABEL": "Viscosity",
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
                0.094,
                0.839,
                0.675,
                1
            ]
        },
        {
            "NAME": "fire",
            "LABEL": "Edge",
            "TYPE": "color",
            "DEFAULT": [
                0.984,
                0.337,
                0.729,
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
    for(int i=0;i<4;i++){
        float k=float(i);
        vec2 ctr=vec2(0.79*cos(k*2.5+0.24*t),0.53*sin(k*3.7-0.37*t));
        vec2 v=q-ctr;
        float s=(0.32+form+0.18*drive)*cos(k*3.14)/(0.24+dot(v,v));
        q=ctr+mat2(cos(s),sin(s),-sin(s),cos(s))*v;
    }
    float z=q.y+0.35*sin(q.x*4.0+t*0.51);
    float e=sin(z*7.0+t*0.34);
    float sheen=0.5+0.5*cos(z*56.0-t);
    float aa=1.0-smoothstep(0.01,0.09,fwidth(z));
    c=mix(a,b,sheen*aa)*(0.035+0.92*pow(0.5+0.5*e,4.0));
    c+=vec3(0.85)*exp(-34.0*abs(e-0.4))*aa;
    gl_FragColor = vec4(clamp(c*gain,0.0,1.0),1.0);
}
