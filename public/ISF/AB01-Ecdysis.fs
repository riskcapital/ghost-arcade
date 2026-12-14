/*{
  "ISFVSN": "2.0",
  "CATEGORIES": [
    "Audio Reactive"
  ],
  "DESCRIPTION": "A cathedral of articulated nacre plates slowly molts around a burning inner nerve.",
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
      "LABEL": "Respiration",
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
        0.3804,
        0.8078,
        0.9176,
        1
      ]
    },
    {
      "NAME": "lamp",
      "TYPE": "color",
      "LABEL": "Light",
      "DEFAULT": [
        1.0,
        0.4118,
        0.1647,
        1
      ]
    }
  ]
}*/

#ifdef GL_ES
precision highp float;
#endif

void main(){
    vec2 p=(2.0*gl_FragCoord.xy-RENDERSIZE)/max(1.0,RENDERSIZE.y);
    float t=TIME*speed;
    float breath=0.17*sin(t*0.8)+response*audioBass*0.22;
    vec3 light=lamp.rgb*(1.0+response*audioHigh);
    vec3 c=vec3(0.0);
    // Intersect the camera ray with successive tilted cross sections, back to front.
    float roll=0.36*sin(t*0.38)-0.27;
    p=mat2(cos(roll),sin(roll),-sin(roll),cos(roll))*p;
    float px=2.0/max(RENDERSIZE.y,1.0);
    for(int j=0;j<32;j++){
        float k=31.0-float(j);
        float z=k/31.0;
        float ang=0.23*k-t*0.87;
        float depth=1.0+z*1.6;
        vec2 q=vec2(p.x*depth+0.34*sin(ang*0.63),p.y*depth+0.39*cos(ang*0.68));
        float spin=0.54*sin(ang*0.56)+0.13*t;
        q=mat2(cos(spin),sin(spin),-sin(spin),cos(spin))*q;
        q.x=abs(q.x);
        float r=max(0.0001,length(q));
        float u=atan(q.y,q.x+0.00001);
        float wing=cos(2.0*u+0.8*sin(ang));
        float flutes=cos(9.0*u+ang*0.46);
        float radius=1.02+breath+0.22*wing+0.17*sin(ang)+form*0.20*flutes;
        float width=0.043+0.047*(1.0+wing);
        float v=(r-radius)/width;
        float d=abs(r-radius)-width;
        float aa=px*depth*(1.1+form);
        float mask=1.0-smoothstep(-aa,aa,d);
        float edge=0.005/(0.005+abs(d));
        float fres=pow(clamp(abs(v),0.0,1.0),4.0);
        float ridge=0.5+0.5*cos(95.0*u+5.0*v+ang);
        float spec=0.5+0.5*cos(u*4.0+ang+0.8*v);
        float veins=0.55+0.45*ridge;
        float strut=pow(0.5+0.5*cos(19.0*u+ang),12.0);
        vec3 shell=bodyTint.rgb*(0.035+0.49*spec*spec*veins+0.3*fres);
        shell+=vec3(1.0,0.96,0.78)*pow(spec,16.0)*veins*(0.36+fres);
        shell+=light*strut*(0.1+fres);
        shell*=0.32+0.68*smoothstep(-1.0,0.3,v);
        c=mix(c,shell*(1.0-z*0.87),mask*0.97);
        c+=(bodyTint.rgb*0.21+light*strut)*edge*edge*(1.0-z);
        c+=light*0.0017/(0.025+abs(r-radius+width))*(0.1+0.9*z*z);
    }
    c+=light*0.006/(0.013+dot(p,p));
    c*=exposure;
    gl_FragColor=vec4(1.0-exp(-1.46*c),1.0);
}
