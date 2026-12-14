/*{
    "ISFVSN": "2.0",
    "DESCRIPTION": "Two luminous filaments stitch a twisting translucent membrane.",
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
            "LABEL": "Twist",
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
                0.541,
                0.286,
                1.0,
                1
            ]
        },
        {
            "NAME": "fire",
            "LABEL": "Edge",
            "TYPE": "color",
            "DEFAULT": [
                0.329,
                1.0,
                0.941,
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

    float x=p.x;
    float r=(2.2+4.0*form)*x-t;
    float y=p.y-0.31*sin(2.1*x+t*0.7);
    float h=(0.42+drive*0.15)*cos(r);
    float d=abs(abs(y)-abs(h));
    float v=y/max(abs(h),0.003);
    float u=fract(36.0*x+0.9*v*sin(r)+t);
    float f=1.0-smoothstep(0.95,1.0,abs(v));
    c=a*f*(0.09+0.65*pow(abs(2.0*u-1.0),8.0))*(1.0-abs(sin(r))*0.8);
    c+=mix(a,b,0.5+0.5*sin(r)*sign(y))/(1.0+25000.0*d*d)+a*0.003/(0.01+d);
    gl_FragColor = vec4(clamp(c*gain,0.0,1.0),1.0);
}
