/*{
  "ISFVSN": "2.0",
  "CATEGORIES": [
    "Audio Reactive"
  ],
  "DESCRIPTION": "A low flight through brass stills, exhaust stacks and elevated furnace rails.",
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
      "LABEL": "Altitude",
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
      "DEFAULT": 0.68
    },
    {
      "NAME": "exposure",
      "TYPE": "float",
      "LABEL": "Exposure",
      "MIN": 0,
      "MAX": 3,
      "DEFAULT": 1.32
    },
    {
      "NAME": "district",
      "TYPE": "float",
      "LABEL": "District seed",
      "MIN": 0,
      "MAX": 100,
      "DEFAULT": 3
    },
    {
      "NAME": "banking",
      "TYPE": "float",
      "LABEL": "Bank",
      "MIN": 0,
      "MAX": 2,
      "DEFAULT": 1
    },
    {
      "NAME": "steam",
      "TYPE": "float",
      "LABEL": "Steam",
      "MIN": 0,
      "MAX": 2,
      "DEFAULT": 0.9
    },
    {
      "NAME": "bodyTint",
      "TYPE": "color",
      "LABEL": "Atmosphere",
      "DEFAULT": [
        1.0,
        0.6745,
        0.4314,
        1
      ]
    },
    {
      "NAME": "lamp",
      "TYPE": "color",
      "LABEL": "Furnace",
      "DEFAULT": [
        1.0,
        0.2706,
        0.0392,
        1
      ]
    },
    {
      "NAME": "lightBloom",
      "TYPE": "float",
      "LABEL": "Bloom",
      "MIN": 0,
      "MAX": 1,
      "DEFAULT": 0.72
    },
    {
      "NAME": "driftAmount",
      "TYPE": "float",
      "LABEL": "Drift",
      "MIN": 0,
      "MAX": 1,
      "DEFAULT": 0.55
    },
    {
      "NAME": "mmFlow",
      "TYPE": "float",
      "LABEL": "Music flow",
      "MIN": -1,
      "MAX": 3600,
      "DEFAULT": -1
    },
    {
      "NAME": "mmSwell",
      "TYPE": "float",
      "LABEL": "Music swell",
      "MIN": 0,
      "MAX": 1,
      "DEFAULT": 0
    },
    {
      "NAME": "mmPulse",
      "TYPE": "float",
      "LABEL": "Music pulse",
      "MIN": 0,
      "MAX": 1,
      "DEFAULT": 0
    },
    {
      "NAME": "mmMorph",
      "TYPE": "float",
      "LABEL": "Music morph",
      "MIN": 0,
      "MAX": 1000,
      "DEFAULT": 0
    },
    {
      "NAME": "lasers",
      "LABEL": "Laser intensity",
      "TYPE": "float",
      "MIN": 0,
      "MAX": 1,
      "DEFAULT": 0.87
    },
    {
      "NAME": "hazeDepth",
      "LABEL": "Night fog",
      "TYPE": "float",
      "MIN": 0,
      "MAX": 1,
      "DEFAULT": 0.86
    }
  ],
  "PASSES": [
    {
      "TARGET": "mmEase",
      "PERSISTENT": true,
      "FLOAT": true,
      "WIDTH": 2,
      "HEIGHT": 1
    },
    {
      "TARGET": "litScene"
    },
    {}
  ]
}*/
#ifdef GL_ES
precision highp float;
#endif

const bool suspended=false;
float foundryHash(vec2 p){
    vec3 v=fract(p.xyx*vec3(0.1031,0.1030,0.0973));
    v+=dot(v,v.yzx+33.33);
    return fract((v.x+v.y)*v.z);
}
float vapour(vec2 p){
    vec2 f=fract(p),i=floor(p);
    f=f*f*(3.0-2.0*f);
    return mix(mix(foundryHash(i),foundryHash(i+vec2(1,0)),f.x),
               mix(foundryHash(i+vec2(0,1)),foundryHash(i+1.0),f.x),f.y);
}
// Intersect a tier of a pressure vessel, including its horizontal cap.
float tank(vec3 o,vec3 d,float radius,float h,float slope){
    float b=dot(o.xz,d.xz);
    float disc=b*b-dot(d.xz,d.xz)*(dot(o.xz,o.xz)-radius*radius);
    if(disc<0.0)return 500.0;
    float root=sqrt(disc);
    vec2 t=(-b+vec2(-root,root))/dot(d.xz,d.xz);
    float lid=(h-o.y)*slope;
    if(d.y<0.0)t.x=max(t.x,lid);
    else t.y=min(t.y,lid);
    return t.x<t.y && t.x>0.0?t.x:500.0;
}
float blockHit(vec3 o,vec3 inv,vec3 size){
    vec3 a=-o*inv;
    vec3 b=size*abs(inv);
    vec3 lo=a-b,hi=a+b;
    float t=max(lo.x,max(lo.y,lo.z));
    return t>0.0 && t<min(hi.x,min(hi.y,hi.z))?t:500.0;
}
// Street silhouettes face approaching traffic at each block.
float limb(vec2 p,vec2 a,vec2 b){
    vec2 v=b-a;
    return length(p-a-v*clamp(dot(p-a,v)/dot(v,v),0.0,1.0));
}
vec3 streetLife(vec2 q,float t,float seed,vec3 light){
    float x=abs(q.x);
    vec3 ink=vec3(-1.0);
    if(x<1.05 || q.y>2.35)return ink;
    float phase=t*4.4+seed*22.0+sign(q.x);
    bool bot=seed+0.3*sign(q.x)>0.48;
    vec2 p=vec2(x-1.46-0.09*sin(phase*0.24),q.y)/(bot?1.12:0.89);
    if(bot){
        float model=floor(fract(seed*13.7+sign(q.x)*0.27)*3.0);
        vec2 a=p-vec2(0.0,0.47);
        vec3 enamel=mix(vec3(0.25,0.31,0.34),vec3(0.92,0.56,0.16),seed);
        float shell=1.0;
        float optic=1.0;
        if(model<0.5){
            // Gyroscopic courier with a floating sensor cap.
            shell=length(a+vec2(0,0.225))-0.217;
            a.x+=0.047*sin(phase);
            float dome=length(a-vec2(0,0.044));
            if(a.y>0.012)shell=min(shell,dome-0.151);
            optic=length(a-vec2(0.028,0.102));
            enamel*=0.36+0.64*step(0.23,fract(4.0*length(a+vec2(0,0.225))+phase*0.13));
        }else if(model<1.5){
            // Long-legged optical surveyor.
            a.y-=0.15+0.025*sin(phase);
            shell=length(a*vec2(0.72,1.0))-0.14;
            optic=length(a);
            for(int i=0;i<2;i++){
                float k=float(i)*2.0-1.0;
                vec2 joint=vec2(k*0.24,-0.28);
                shell=min(shell,limb(a,vec2(k*0.12,0),joint)-0.027);
                shell=min(shell,limb(a,joint,vec2(k*0.16+0.045*sin(phase),-0.62))-0.018);
                shell=min(shell,length(a-joint)-0.056);
            }
        }else{
            // Hovering ring with hanging fibre whiskers.
            a.y-=0.39+0.13*sin(phase);
            shell=min(abs(length(a)-0.212)-0.028,length(a)-0.092);
            optic=length(a);
            if(a.y<0.0 && a.y> -0.57)shell=min(shell,abs(abs(a.x+0.045*sin(phase+a.y*9.0))-0.054)-0.012);
        }
        if(shell<0.0)ink=enamel*(0.32+0.68*exp(shell*29.0)+0.29*cos(22.0*a.x));
        if(optic<0.068)ink=light*3.0*exp(-optic*19.0);
        return ink;
    }
    p.y-=0.018*abs(sin(phase));
    if(abs(p.x)<0.34 && p.y<1.02){
        float gait=sin(phase)*0.12;
        float head=length(p-vec2(0,0.84))-0.084;
        float body=max(abs(p.y-0.564)-0.164,abs(p.x)-(0.097+0.09*abs(p.y-0.48)));
        float d=min(head,body);
        for(int k=0;k<2;k++){
            float s=float(k)*2.0-1.0;
            vec2 knee=vec2(s*0.074+gait*0.55,0.245);
            vec2 hip=vec2(s*0.056,0.43);
            float leg=min(limb(p,hip,knee),limb(p,knee,vec2(s*0.104+gait,0.037)));
            float arm=limb(p,vec2(s*0.13,0.675),vec2(s*0.19-gait*0.51,0.34));
            d=min(d,min(leg,arm)-0.033);
        }
        if(d<0.0){
            ink=vec3(0.044,0.033,0.069)*(0.45+2.0*exp(d*62.0));
            ink+=light*exp(-abs(p.y-0.68)*47.0);
        }
    }
    return ink;
}

// Shared motion pass. Left pixel holds body, highlights, long envelope and
// bloom. Right pixel integrates elapsed motion in half-float parts.
float wander(float x, float seed){
    float i=floor(x);
    float f=fract(x);
    f=f*f*f*(f*(f*6.0-15.0)+10.0);
    vec2 v=fract(sin(vec2(i,i+1.0)+seed)*4375.17);
    return mix(v.x,v.y,f)*2.0-1.0;
}
float driftAt(float x,float seed){
    return 0.72*wander(x,seed)+0.28*wander(x*2.3+17.1,seed+19.2);
}
vec3 brightTap(vec2 uv){
    vec3 c=IMG_NORM_PIXEL(litScene,clamp(uv,vec2(0.0),vec2(1.0))).rgb;
    return c*smoothstep(0.34,0.91,max(c.r,max(c.g,c.b)));
}
void main(){
    vec4 envState=IMG_NORM_PIXEL(mmEase,vec2(0.25,0.5));
    vec4 clockData=IMG_NORM_PIXEL(mmEase,vec2(0.75,0.5));
    bool fresh=clockData.y<0.5;
    float amount=response;
    if(PASSINDEX==0){
        float dt=fresh?0.0:clamp(TIMEDELTA,0.0,0.1);
        if(gl_FragCoord.x>1.0){
            float rate=1.0+amount*(0.64*envState.x+0.52*envState.z);
            float whole=fresh?floor(TIME*speed):clockData.w*1024.0+clockData.x;
            float part=fresh?fract(TIME*speed):clockData.z+dt*rate*speed;
            whole+=floor(part);
            gl_FragColor=vec4(mod(whole,1024.0),1.0,fract(part),floor(whole/1024.0));
            return;
        }
        // A direct mic works without enabling Music motion on the layer.
        float body=mmFlow>=0.0?mmSwell:clamp(0.60*audioBass+0.55*audioLevel+0.35*audioMid,0.0,1.0);
        float sheen=mmFlow>=0.0?mmPulse:clamp(audioHigh+0.42*audioMid,0.0,1.0);
        float phrase=mmFlow>=0.0?0.8+0.2*cos(mmMorph*0.62831853):1.0;
        vec4 target=vec4(body,sheen,envState.x*phrase,0.55*envState.x+0.45*envState.y);
        vec4 tau=mix(vec4(0.78,0.53,2.4,1.12),vec4(0.14,0.09,0.82,0.22),step(envState,target));
        gl_FragColor=mix(envState,target,1.0-exp(-dt/tau));
        return;
    }
    // Single-pass previews bind black targets. Draw geometry there too.
    if(PASSINDEX==2 && !fresh){
        vec2 uv=gl_FragCoord.xy/RENDERSIZE;
        vec3 base=IMG_NORM_PIXEL(litScene,uv).rgb;
        float strength=lightBloom*amount*envState.w;
        if(strength>0.001){
            vec2 r=vec2(0.004+0.012*strength)*RENDERSIZE.y/RENDERSIZE;
            vec3 glow=brightTap(uv+r)+brightTap(uv-r)+brightTap(uv+vec2(r.x,-r.y))+brightTap(uv+vec2(-r.x,r.y));
            r*=0.47;
            glow+=2.0*(brightTap(uv+vec2(r.x,0.0))+brightTap(uv-vec2(r.x,0.0))+brightTap(uv+vec2(0.0,r.y))+brightTap(uv-vec2(0.0,r.y)));
            base+=(1.0-base)*glow*(strength*0.14);
        }
        gl_FragColor=vec4(base,1.0);
        return;
    }
    float flowClock=fresh?TIME*speed:clockData.w*1024.0+clockData.x+clockData.z;
    float showTime=flowClock;
    float bodyMotion=0.60*envState.x+0.40*envState.z;
    float gleam=0.57*envState.y+0.43*envState.w;
    float driftTime=showTime/28.0;
    float reach=driftAmount*amount*(0.42+0.58*envState.z);
    float shape=clamp(form+reach*0.5*driftAt(driftTime,1314.0),0.0,1.0);
    // Scene
    float t=flowClock;
    vec2 screen=(2.0*gl_FragCoord.xy-RENDERSIZE)/RENDERSIZE.y;
    float roll=banking*(0.19*sin(t*0.47)+0.09*sin(t*0.89));
    vec2 lens=mat2(cos(roll),sin(roll),-sin(roll),cos(roll))*screen;
    float altitude=2.48+2.28*shape+1.06*sin(t*0.41)+response*bodyMotion*0.76;
    vec3 eye=vec3(0.23*sin(t*0.65)+0.085*sin(t*1.2),altitude,t*5.4);
    float pitch=0.15*cos(t*0.41)-0.14;
    float yaw=0.19*cos(t*0.65)+0.09*sin(t*0.92);
    vec3 fwd=normalize(vec3(yaw,pitch,1.0));
    vec3 side=normalize(vec3(1.0,0.0,-yaw));
    vec3 rd=normalize(fwd*1.52+side*lens.x+cross(fwd,side)*lens.y);
    vec3 inv=mix(vec3(-1.0),vec3(1.0),step(vec3(0.0),rd))/max(abs(rd),vec3(0.00001));
    vec3 sky=bodyTint.rgb;
    vec3 hot=lamp.rgb*(1.25+response*(1.6*gleam+bodyMotion));
    vec3 sunDir=normalize(vec3(-0.063,0.26,1.0));
    float sun=length(rd-sunDir);
    float grain=foundryHash(floor(gl_FragCoord.xy));
    float haze=vapour(rd.xy*5.0+vec2(0.0,t*0.026));
    vec3 air=sky*(0.11+0.62*exp(-abs(rd.y)*3.1)+0.21*haze);
    air+=hot*(0.028/(0.038+sun*sun));
    float nearest=rd.y<0.0?min(120.0,-eye.y*inv.y):120.0;
    vec3 normal=vec3(0,1,0);
    vec2 uv=(eye+rd*nearest).xz;
    float kind=0.0,id=0.0;
    vec3 detail=vec3(0.0);
    float smoke=0.0;
    // Traverse only the lots crossed by this ray. Column zero is the flight lane.
    vec2 cell=floor((eye.xz+2.0)/4.0);
    vec2 stepDir=sign(rd.xz);
    vec2 edge=(4.0*cell+2.0*stepDir-eye.xz)*inv.xz;
    float entry=0.0;
    for(int i=0;i<30;i++){
        if(entry>=nearest || entry>88.0)break;
        vec2 center=4.0*cell;
        float seed=foundryHash(mod(cell,1024.0)+district*11.0);
        float s=foundryHash(mod(cell,1024.0)+district+41.7);
        vec3 o=eye-vec3(center.x,0.0,center.y);
        if(abs(cell.x)>0.5){
            bool ceiling=suspended && seed>0.48;
            float flip=ceiling?-1.0:1.0;
            vec3 d=vec3(rd.x,rd.y*flip,rd.z);
            o.y=ceiling?16.0-eye.y:eye.y;
            float h=2.0+11.0*s*s+3.6*seed;
            float radius=1.12+0.73*seed;
            bool roundTower=suspended?s>0.65:seed>0.3;
            float hit=500.0;
            vec3 n=vec3(0.0);
            vec2 panel=vec2(0.0);
            if(roundTower){
                float baseHit=tank(o,d,radius,h,flip*inv.y);
                float capHit=tank(o,d,0.62*radius,h+0.74,flip*inv.y);
                float pipeHit=tank(o,d,0.11+0.22*s,h+1.25+2.3*seed,flip*inv.y);
                hit=min(baseHit,min(capHit,pipeHit));
                if(hit<nearest){
                    vec3 point=o+hit*d;
                    float r=hit==baseHit?radius:(hit==capHit?0.62*radius:0.11+0.22*s);
                    n=length(point.xz)<r-0.001?vec3(0,flip,0):vec3(point.x/r,0,point.z/r);
                    panel=vec2(atan(point.z,point.x)*r,point.y-h);
                }
            }else{
                vec3 size=vec3(radius,h*0.5+5.0,1.65);
                vec3 local=o-vec3(0.0,h-size.y,0.0);
                vec3 signInv=vec3(inv.x,flip*inv.y,inv.z);
                hit=blockHit(local,signInv,size);
                vec3 crown=vec3(0.57,1.4+seed,0.74);
                float top=blockHit(o-vec3(0.0,h,0.0),signInv,crown);
                if(top<hit){hit=top;size=crown;local=o-vec3(0.0,h,0.0);}
                if(hit<nearest){
                    vec3 point=local+hit*d;
                    vec3 gap=size-abs(point);
                    n=gap.y<0.001?vec3(0,flip,0):(gap.x<gap.z?vec3(sign(point.x),0,0):vec3(0,0,sign(point.z)));
                    panel=vec2(dot(point.xz,vec2(n.z,-n.x)),point.y-size.y);
                }
            }
            if(hit<nearest){
                nearest=hit;normal=n;uv=panel;id=seed;kind=roundTower?1.0:2.0;
                if(abs(n.y)>0.5)uv=o.xz+hit*d.xz;
            }
            // Backlit exhaust sheets drift above the stacks.
            float vent=-o.z*inv.z;
            if(roundTower && vent>entry && vent<min(nearest,min(edge.x,edge.y)) && vent<48.0){
                vec2 plume=o.xy+d.xy*vent-vec2(0.0,h+1.25+2.3*seed);
                if(plume.y>0.0 && plume.y<5.0){
                    float v=vapour(plume*1.8-vec2(0.0,t*1.3)+seed*18.0);
                    float width=0.24+0.26*plume.y;
                    smoke+=exp(-abs(plume.x-0.19*plume.y+v-0.5)/width)*v*(1.0-plume.y*0.2);
                }
            }
        }else{
            // Bridges clear the full camera envelope. Slung flywheels hang
            // from the upper rail, their open spokes show the skyline beyond.
            float z=-o.z*inv.z;
            if(z>entry && z<min(nearest,min(edge.x,edge.y))){
                vec2 q=o.xy+z*rd.xy;
                if(z<36.0){
                    vec3 life=streetLife(q,t,seed,vec3(0.25,0.96,1.0));
                    if(life.r>=0.0){detail=life;nearest=z;kind=5.0;}
                    // Projecting enamel sign with staggered LED ignition.
                    float signSide=s>0.5?1.0:-1.0;
                    vec2 board=vec2(q.x*signSide-1.62,q.y-3.34-2.1*seed);
                    if(abs(board.x)<0.38 && abs(board.y)<1.18 && seed>0.23){
                        float flash=0.64+0.36*smoothstep(0.2,0.32,fract(t*0.57+seed*7.0));
                        vec3 dye=seed>0.66?vec3(0.23,0.98,1.0):vec3(1.0,0.14,0.052);
                        float rim=min(0.38-abs(board.x),1.18-abs(board.y));
                        vec2 glyph=vec2(board.x,mod(board.y+0.33,0.66)-0.33);
                        float mark=min(abs(abs(glyph.x)+abs(glyph.y)-0.22),abs(glyph.y+glyph.x*0.4));
                        if(seed>0.72)mark=min(abs(length(glyph)-0.19),abs(glyph.x+0.55*glyph.y));
                        else if(seed<0.43)mark=min(abs(abs(glyph.x)-0.14),abs(abs(glyph.y)-0.14+0.4*glyph.x));
                        float scan=0.73+0.27*sin(board.y*165.0-t*4.0);
                        float logo=step(abs(board.y),0.98)*step(abs(board.x),0.255)*exp(-mark*31.0);
                        detail=vec3(0.026,0.032,0.047)+dye*flash*scan*(0.08+4.2*logo+2.4*exp(-abs(rim-0.052)*60.0));
                        nearest=z;kind=5.0;
                    }
                }
                // Ceramic insulators carry bundled, sagging transmission lines.
                float cable=q.y-9.35-0.23*q.x*q.x-0.87*seed;
                bool hanger=abs(q.x)>1.88 && q.y>0.0 && cable<0.52;
                if(seed>0.41 && (hanger || (abs(cable)<0.37 && abs(fract(cable*4.0+0.5)-0.5)<0.047+0.002*z))){
                    nearest=z;uv=vec2(q.x,cable+0.82);kind=3.0;normal=vec3(0,0,-1);
                }
                float rail=suspended?10.2:7.4;
                float y=q.y-rail;
                float brace=abs(abs(fract(q.x*0.76)-0.5)-0.4*(y+0.5));
                if(mod(cell.y,3.0)<0.5 && (abs(y)<0.21 || (abs(y)<0.6 && (abs(y)>0.54 || brace<0.045)))){
                    nearest=z;uv=vec2(q.x,y);kind=3.0;normal=vec3(0,0,-1);
                }
                vec2 hub=q-vec2(0.0,rail+(suspended?2.3:-2.3));
                float r=length(hub);
                if(suspended && mod(cell.y,3.0)<0.5 && r<2.0){
                    float a=atan(hub.y,hub.x)+t*(0.32+seed);
                    if(r<0.4 || abs(r-1.74)<0.12 || abs(r-1.34)<0.04 || sin(12.0*a+r)>0.78 || (r>1.82 && sin(a*48.0)>0.0)){
                        nearest=z;uv=vec2(a,r);kind=4.0;normal=vec3(0,0,-1);
                    }
                }
            }
        }
        entry=min(edge.x,edge.y);
        if(edge.x<edge.y){cell.x+=stepDir.x;edge.x+=4.0*abs(inv.x);}
        else{cell.y+=stepDir.y;edge.y+=4.0*abs(inv.z);}
    }
    // Continuous shopfronts with inset doors, illuminated thresholds and awnings.
    float curb=(2.04*sign(rd.x)-eye.x)*inv.x;
    if(curb>0.0 && curb<nearest){
        vec3 front=eye+rd*curb;
        float u=mod(front.z+2.0,4.0)-2.0;
        float y=front.y;
        vec3 tube=mix(hot,vec3(0.09,0.83,1.0),step(0.5,foundryHash(floor(front.xz/4.0))));
        if(y<2.44){
            float jamb=max(abs(u)-0.58,y-1.64);
            float pane=max(abs(abs(u)-1.22)-0.47,abs(y-1.0)-0.53);
            detail=vec3(0.12,0.14,0.18)*(0.42+0.58*fract(u*13.0));
            if(jamb<0.0){
                detail=sky*0.16+tube*0.31*step(0.34,y)*step(abs(u),0.49);
                detail*=smoothstep(0.015,0.032,abs(u));
                detail+=vec3(0.82)*step(abs(abs(u)-0.078),0.015)*step(abs(y-0.78),0.18);
            }
            if(pane<0.0)detail=tube*(0.38+0.35*sin(u*14.0))*step(0.11,fract(y*8.0));
            detail+=tube*(1.86*exp(-abs(jamb)*57.0)+0.54*exp(-abs(pane)*65.0)+exp(-y*26.0));
            detail+=tube*step(abs(y-1.97),0.092)*step(0.36,fract(u*9.0));
            nearest=curb;kind=5.0;
        }
    }
    for(int j=0;j<2;j++){
        float sideX=float(j)*2.0-1.0;
        float awning=blockHit(eye-vec3(sideX*2.22,2.35,eye.z),inv,vec3(0.51,0.075,100.0));
        if(awning<nearest){
            detail=vec3(0.13)+hot*step(0.91,fract((eye.z+rd.z*awning)*1.5));
            nearest=awning;kind=5.0;
        }
        float terrace=blockHit(eye-vec3(sideX*2.92,2.27,eye.z),inv,vec3(0.89,0.17,100.0));
        if(terrace<nearest){detail=vec3(0.13,0.15,0.18);nearest=terrace;kind=5.0;}
        float wall=(sideX*1.68-eye.x)*inv.x;
        if(wall>0.0 && wall<nearest){
            vec3 pot=eye+wall*rd;
            float span=abs(mod(pot.z+2.0,4.0)-2.0);
            if(span>0.81 && pot.y<0.88){
                float leaf=0.54+0.31*abs(sin(pot.z*24.0+0.18*sin(t)));
                if(pot.y<leaf){
                    detail=pot.y<0.43?vec3(0.14,0.16,0.18)+hot*exp(-abs(pot.y-0.39)*100.0):vec3(0.11,0.48,0.29)*(0.41+0.56*fract(pot.z*17.0));
                    nearest=wall;kind=5.0;
                }
            }
        }
    }
    // Intersect the nearby vehicles in each stream before compositing fog.
    for(int lane=0;lane<2;lane++){
        float s=lane==0?-1.0:1.0;
        float pitchZ=lane==0?7.7:6.8;
        float shift=t*(lane==0?-2.45:3.18)+s*2.4;
        float first=floor((eye.z-shift+0.82)/pitchZ);
        for(int j=0;j<5;j++){
            float index=first+float(j);
            float z=index*pitchZ+shift;
            if(z>eye.z+nearest+1.0)break;
            float seed=foundryHash(vec2(mod(index,511.0),s+district));
            float ht=mix(1.39,4.85,step(0.53,seed))+0.23*sin(t*1.5+seed*33.0);
            vec3 o=eye-vec3(s*0.84,ht,z);
            float hit=blockHit(o,inv,vec3(0.37,0.093,0.72));
            vec3 cabin=vec3(0.0,0.076,-s*0.06);
            vec3 axes=vec3(3.04,4.18,1.91);
            vec3 a=(o-cabin)*axes;
            vec3 b=rd*axes;
            float disc=dot(a,b)*dot(a,b)-dot(b,b)*(dot(a,a)-1.0);
            float glass=disc>0.0?(-dot(a,b)-sqrt(max(0.0,disc)))/dot(b,b):500.0;
            if(glass<=0.0 || o.y+glass*rd.y<0.09)glass=500.0;
            hit=min(hit,glass);
            vec3 pod=vec3(0.36*s,0.0,0.0);
            hit=min(hit,min(blockHit(o-pod,inv,vec3(0.066,0.125,0.54)),blockHit(o+pod,inv,vec3(0.066,0.125,0.54))));
            if(hit<nearest){
                vec3 local=o+rd*hit;
                float x=abs(local.x);
                vec3 beam=lane==0?vec3(0.54,0.87,1.0):vec3(1.0,0.025,0.005);
                vec3 paint=mix(vec3(0.044,0.082,0.105),vec3(0.57,0.29,0.075),seed);
                detail=paint*(0.56+0.48*sin(local.z*15.0));
                if(hit==glass){
                    vec3 n=normalize((local-cabin)*axes*axes);
                    vec3 reflected=reflect(rd,n);
                    // Approximate the reflected district on a pair of distant facades.
                    vec2 facade=reflected.zy/max(abs(reflected.x),0.18)*1.6+vec2(z,ht);
                    float window=step(0.42,fract(facade.x*2.7))*step(0.77,fract(facade.y*3.8));
                    float fresnel=pow(1.0-clamp(-dot(n,rd),0.0,1.0),3.0);
                    detail=vec3(0.024,0.06,0.092)+sky*(0.13+0.61*max(0.0,reflected.y));
                    detail+=hot*window*0.88+vec3(0.38,0.91,1.0)*exp(-abs(reflected.y-0.26)*25.0);
                    detail+=vec3(0.84)*fresnel;
                    detail*=0.22+0.78*smoothstep(0.009,0.021,abs(abs(local.z-cabin.z)-0.21));
                    detail+=paint*exp(-abs(local.y-0.11)*75.0);
                }
                else{
                    float led=length(vec2(max(0.0,abs(x-0.252)-0.068),local.y-0.027));
                    float grille=step(0.44,fract(x*39.0));
                    if(local.z< -0.71)detail+=beam*(0.019/(0.005+led)*exp(-led*13.0))*(0.32+grille);
                    detail+=beam*exp(-abs(local.y+0.048)*130.0)*1.28;
                    if(local.z< -0.71 && x<0.134){
                        detail=vec3(0.014+0.068*grille);
                        detail+=beam*exp(-abs(local.y+0.018)*180.0)*0.54;
                    }
                    float thruster=abs(length(vec2(x-0.36,local.y))-0.052);
                    if(x>0.292 && abs(local.z)>0.53)detail+=vec3(0.23,0.84,1.0)*exp(-thruster*96.0)*2.7;
                    if(x>0.42)detail+=hot*step(0.76,fract(local.z*8.0))*0.84;
                }
                nearest=hit;kind=5.0;
            }
        }
    }
    vec3 c=air+hot*1.35*(1.0-smoothstep(0.121,0.125,sun));
    if(nearest<100.0){
        vec3 pos=eye+nearest*rd;
        float aa=nearest/max(1.0,RENDERSIZE.y);
        float key=max(0.0,dot(normal,sunDir));
        float rim=pow(max(0.0,1.0-abs(dot(normal,rd))),4.0);
        float rust=foundryHash(floor(uv*vec2(12,1)));
        vec3 steel=mix(vec3(0.14,0.22,0.24),vec3(0.61,0.31,0.14),id);
        float band=abs(fract(uv.y*0.94+0.13)-0.5);
        float ducts=fract(uv.x*3.6);
        float ribs=0.55+0.45*sin(ducts*6.283);
        float spec=pow(max(0.0,dot(reflect(rd,normal),sunDir)),15.0);
        c=steel*(0.13+0.91*key+0.42*rim+spec)*(0.59+0.41*rust);
        c+=sky*(0.075+0.32*key)*ribs*ribs;
        c*=0.42+0.58*smoothstep(0.025,0.07,band);
        c+=steel*0.63*exp(-abs(band-0.065)*110.0);
        if(kind==0.0){
            float x=abs(uv.x);
            float crossing=mod(uv.y+2.0,16.0);
            float zebra=step(0.5,fract(x*4.5))*step(crossing,1.12);
            float stripe=step(x,0.029)*step(0.39,fract(uv.y*0.47));
            float shoulder=abs(x-1.21);
            float wet=vapour(uv*vec2(16.0,1.4));
            c=vec3(0.085,0.095,0.115)*(0.64+wet);
            c+=vec3(0.71,0.68,0.52)*max(stripe,zebra);
            c+=hot*(0.035+wet*0.13)/(0.36+abs(x-0.88));
            if(x>1.24)c=vec3(0.21,0.22,0.21)*(0.62+0.31*step(0.07,fract(uv.y*2.5)));
            c+=hot*0.018/(0.009+shoulder);
        }else if(kind<3.0 && abs(normal.y)<0.5){
            vec2 tile=uv*vec2(3.6,1.88);
            float power=foundryHash(floor(tile)+id*44.0);
            float slit=abs(fract(tile.y)-0.5);
            float lampMask=step(0.59,power)*smoothstep(0.09,0.16,ducts)*(1.0-smoothstep(0.78,0.89,ducts));
            c+=hot*lampMask*(1.0-smoothstep(0.09,0.12+aa,slit))*power;
            c+=hot*0.032/(0.034+slit)*lampMask;
            float neon=abs(uv.y+0.15);
            c+=hot*(0.027/(0.014+neon)+0.015/(0.019+abs(neon-0.13)));
            if(kind==2.0 && id>0.48){
                float spine=abs(uv.x-0.82);
                c+=vec3(0.21,0.96,1.0)*0.054/(0.022+spine)*step(0.14,fract(uv.y*2.1));
            }
        }else if(kind==5.0){
            c=detail;
        }else if(kind>=3.0){
            c+=hot*0.028/(0.014+abs(uv.y-(kind==3.0?0.16:1.72)));
        }
        float fog=1.0-exp(-nearest*(0.015+0.014*haze));
        c=mix(c,air,max(fog,smoothstep(62.0,88.0,nearest)));
    }
    c=mix(c,sky*1.6,clamp(smoke*steam,0.0,0.84));
    // Project shafts through drifting mist, clipping each one at the visible surface.
    float mist=vapour(rd.xy*7.0+vec2(t*0.11,-t*0.18));
    vec3 ion=suspended?vec3(0.32,0.69,1.0):vec3(0.05,1.0,0.79);
    c=mix(c,ion*0.52,(1.0-exp(-nearest*0.044))*mist*mist*hazeDepth);
    for(int j=0;j<4;j++){
        float k=float(j);
        float gate=(floor(eye.z/12.0)+1.0+floor(k*0.5))*12.0;
        float dest=(gate-eye.z)*inv.z;
        if(dest>0.0 && dest<nearest){
            vec2 rayPos=eye.xy+dest*rd.xy;
            float s=mod(k,2.0)*2.0-1.0;
            float h=rayPos.y-3.83-(rayPos.x*s-1.94)*(0.72*sin(t*0.65+gate+s)+0.1);
            float beam=exp(-abs(h)*67.0)+0.24*exp(-abs(h)*6.0);
            c+=mix(ion,hot,step(0.0,s))*beam*lasers*(0.42+mist)*smoothstep(0.3,3.0,dest)*exp(-dest*0.048);
        }
    }
    // Film toe keeps the near iron black against the luminous steam.
    c=max(vec3(0.0),c-vec3(0.067));
    c=1.0-exp(-c*exposure);
    c*=0.52+0.48*smoothstep(vec3(0.0),vec3(0.68),c);
    c*=1.0-0.13*dot(screen,screen)/(1.0+dot(screen,screen)*0.4);
    gl_FragColor=vec4(clamp(c+vec3(0.022*(grain-0.5)),0.0,1.0),1.0);
}
