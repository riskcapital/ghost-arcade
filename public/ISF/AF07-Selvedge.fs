/*{
    "ISFVSN": "2.0",
    "DESCRIPTION": "A Jacquard weave buckles into alternating satin and shadow.",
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
            "LABEL": "Pleat",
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
                0.91,
                0.098,
                0.345,
                1
            ]
        },
        {
            "NAME": "fire",
            "LABEL": "Edge",
            "TYPE": "color",
            "DEFAULT": [
                1.0,
                0.91,
                0.675,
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

    float f=3.0*p.x+2.0*p.y+t;
    vec2 q=p+vec2(0.2*sin(3.0*p.y+t),0.15*cos(f))*(form+0.3+drive*0.5);
    vec2 uv=vec2(q.x+q.y,q.y-q.x)*12.0;
    vec2 id=floor(uv);
    vec2 u=fract(uv);
    float m=step(0.5,fract((id.x+id.y)*0.5));
    float v=mix(u.x,u.y,m);
    float w=mix(u.y,u.x,m);
    float light=0.5+0.5*sin(f+2.0*sin(q.y*4.0-t));
    float fiber=0.77+0.23*cos(v*31.416);
    c=mix(a,b,m)*fiber*sin(3.14159*v)*(0.13+0.87*sin(3.14159*w))*(0.18+1.38*light*light);
    c+=b*pow(light,12.0)*0.33;
    gl_FragColor = vec4(clamp(c*gain,0.0,1.0),1.0);
}
