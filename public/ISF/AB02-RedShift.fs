/*{
  "ISFVSN": "2.0",
  "CATEGORIES": [
    "Audio Reactive"
  ],
  "DESCRIPTION": "Black concrete towers rise on a traveling fault, exposing a luminous furnace under each floor.",
  "INPUTS": [
    {
      "NAME": "speed",
      "TYPE": "float",
      "LABEL": "Speed",
      "MIN": 0,
      "MAX": 2,
      "DEFAULT": 1
    },
    {
      "NAME": "form",
      "TYPE": "float",
      "LABEL": "Excavation",
      "MIN": 0,
      "MAX": 1,
      "DEFAULT": 0.5
    },
    {
      "NAME": "response",
      "TYPE": "float",
      "LABEL": "Audio response",
      "MIN": 0,
      "MAX": 1,
      "DEFAULT": 0.55
    },
    {
      "NAME": "exposure",
      "TYPE": "float",
      "LABEL": "Exposure",
      "MIN": 0,
      "MAX": 2,
      "DEFAULT": 1
    },
    {
      "NAME": "bodyTint",
      "TYPE": "color",
      "LABEL": "Material",
      "DEFAULT": [
        0.6157,
        0.6588,
        0.7137,
        1
      ]
    },
    {
      "NAME": "lamp",
      "TYPE": "color",
      "LABEL": "Light",
      "DEFAULT": [
        1.0,
        0.149,
        0.0157,
        1
      ]
    }
  ]
}*/

#ifdef GL_ES
precision highp float;
#endif

float lot(vec2 p){
    vec3 q=fract(vec3(p.xyx)*vec3(0.1031,0.1030,0.0973));
    q+=dot(q,q.yzx+33.33);
    return fract((q.x+q.y)*q.z);
}
void main(){
    float t=TIME*speed;
    vec2 p=(gl_FragCoord.xy*2.0-RENDERSIZE)/max(RENDERSIZE.y,1.0);
    float a=0.73+0.31*sin(t*0.17);
    vec3 right=vec3(cos(a),0.0,-sin(a));
    vec3 dir=normalize(vec3(sin(a),-0.77-0.20*cos(t*0.21),cos(a)));
    vec3 up=cross(dir,right);
    vec3 ro=vec3(t*0.72,1.9,t*0.45)-dir*14.0+(p.x*right+p.y*up)*4.25;
    vec2 cell=floor(ro.xz);
    vec2 inv=1.0/dir.xz;
    vec2 next=(cell+1.0-ro.xz)*inv;
    vec3 hot=lamp.rgb*(1.0+audioHigh*response);
    vec3 c=vec3(0.0);
    for(int i=0;i<38;i++){
        float id=lot(cell);
        float wave=sin(0.59*cell.x+0.35*cell.y-t*1.4);
        float h=0.22+id*2.45+(form+0.18)*wave+pow(id,8.0)*3.0;
        vec2 gap=vec2(0.025+0.18*id*id);
        vec2 entry=(cell+gap-ro.xz)*inv;
        float top=(h-ro.y)/dir.y;
        float hit=max(top,max(entry.x,entry.y));
        if(hit<min(next.x-gap.x*inv.x,next.y-gap.y*inv.y)){
            vec3 pos=ro+dir*hit;
            vec2 uv=pos.xz-cell;
            vec2 edges=min(uv-gap,1.0-gap-uv);
            float f=min(edges.x,edges.y);
            float side=entry.x>entry.y?1.0:0.0;
            float x=mix(uv.x,uv.y,side);
            float y=max(0.0,h-pos.y);
            float band=abs(y-0.17-0.12*wave-0.12*response*audioBass);
            float lit=smoothstep(0.13,0.89,wave+0.54*id);
            float grit=lot(floor(pos.xz*165.0)+floor(pos.y*165.0));
            float seam=abs(fract(x*6.0)-0.5);
            vec3 stone=bodyTint.rgb*(0.38+0.44*id)*(0.84+grit*0.12);
            if(hit==top){
                float trench=abs(f-0.066);
                float panel=step(0.32,id)*smoothstep(0.07,0.08,f);
                c=stone*(0.7+0.3*wave)*(1.0-0.43*panel);
                c+=0.26*exp(-135.0*f);
                c*=1.0-0.71*exp(-140.0*trench);
                c+=hot*lit*0.017/(0.027+f);
                c+=hot*step(0.78,id)*(1.0-smoothstep(0.008,0.022,abs(uv.x-0.34)))*panel;
            }else{
                float louver=0.6+0.4*smoothstep(0.05,0.14,seam);
                c=stone*(0.028+0.21*side)*louver*exp(-0.68*y);
                float socket=1.0-smoothstep(0.016,0.032,band);
                c+=hot*(0.01+lit)*(socket*2.2+0.035/(0.047+band))*louver;
                c+=hot*pow(max(0.0,1.0-abs(x-0.42)*20.0),2.0)*step(0.86,id);
                c+=vec3(0.07)*exp(-80.0*y);
            }
            c*=smoothstep(-1.1,1.9,pos.y);
            c+=hot*0.024*max(0.0,2.0-pos.y);
            c=mix(c,bodyTint.rgb*0.28,smoothstep(12.0,22.0,hit));
            break;
        }
        if(next.x<next.y){cell.x+=1.0;next.x+=inv.x;}
        else{cell.y+=1.0;next.y+=inv.y;}
    }
    c*=exposure*(1.1-0.12*dot(p,p));
    gl_FragColor=vec4(1.0-exp(-max(c,vec3(0.0))*1.6),1.0);
}
