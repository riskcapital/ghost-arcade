import type { Design } from './textiles';

// A continuous valley, evaluated both by the cut fabric and by the stamens
// and stalks sewn to it. Depth is measured from the eye in both flights.
const valley = `
    let world = depth+1.43*clock;
    let bend = .58*sin(.72*world)+.18*sin(1.64*world);
    let side = lateral-bend;
    let rise = smoothstep(.33,4.2,abs(side));
    let swell = sin(.98*world+side*.81)+.46*sin(1.94*side-1.42*world+.51*clock);
    let hill = -.54+.096*swell+.052*sin(2.74*side+world)
        +rise*(.84+detail+.59*low)*(.61+.52*swell+.23*sin(side*2.1+world*.39));
    let drift = .58*sin(1.03*clock+1.26);
`;

const radio: Design = {
  id: 'marigold-radio',
  label: 'Marigold Radio',
  description: 'Fly between giant embroidered flowers and candy-striped hills under a pleated, blinking sun.',
  shape: 'Hill height',
  wind: 'Petal swing',
  distance: 3.3,
  dyes: [
    [19, 23, 104],
    [249, 24, 107],
    [255, 175, 19],
  ],
  stage: {
    fly: true,
    speed: 0.92,
    key: 156,
    rim: 82,
    rimColor: [255, 153, 83],
    exposure: 0.83,
    bloom: 0.025,
    lens: 29,
    haze: 0.002,
    macros: ['Flower size', 'Cloud drift', 'Solar flare'],
  },
  cuts: [
    {
      name: 'Patchwork hills',
      fabric: 'felt',
      hand: { fuzz: 1.3, sheen: 0.54 },
      glow: 0.097,
      count: 84,
      steps: 156,
      lanes: 11,
      pattern:
        `
    let depth = .02+17.6*t;
    let road = depth+clock*1.43;
    // Evaluate both sides of every seam at the exact same coordinate.
    // Compress the central rows, easing out to wide hills on the horizon.
    let lane = id+v-42.;
    let lateral = lane*(.174+.000045*lane*lane)+.21*sin(road*1.3+lane*.18)+.14*sin(.44*lane+road*.87);
    ` +
        valley +
        `
    let fold = sin(PI*v);
    s.p = vec3f(lateral-drift,hill+.049*fold+.009*sin(2.*PI*v),3.3-depth);
    let ink = vec3f(.012,.008,.053);
    let aqua = vec3f(.023,.76,.58);
    var dye = mix(cold,aqua,.16+.8*rand);
    if strip%13u<5u { dye=mix(hot,trim,.08+.81*rand); }
    if strip%13u==5u || strip%13u==11u { dye=mix(trim,vec3f(1.,.85,.49),.74); }
    if strip%13u==8u || strip%13u==12u { dye=cold; }
    s.glow=mix(ink,dye,.44+.56*fold)*(.68+.28*fold);
    clothUV=vec2f(world,.29*v);`,
    },
    {
      name: 'Sunburst',
      fabric: 'silk',
      hand: { sheen: 0.32 },
      glow: 1.16,
      shadow: false,
      count: 69,
      steps: 144,
      lanes: 19,
      pattern: `
    let center=vec3f(1.5*sin(clock*.34),1.97,-14.8);
    if strip<48u {
      let r = .03+20.*t;
      let a = (id+v*1.012)*TAU/48.+.14*sin(.76*r-.71*clock)+.13*clock+.006*sin(3.2*r+id);
      let base=select(mix(hot,trim,.43),mix(cold,hot,.28),strip%2u==0u);
      s.p=center+vec3f(r*cos(a),r*sin(a),.23*sin(PI*v)+.062*sin(2.2*r+id));
      s.glow=mix(base,trim,.15+.13*sin(r-.6*clock))*(.14+.59*sin(v*PI));
      clothUV=vec2f(8.*t,.7*v);
    } else {
      // Scalloped concentric cut-outs and the iris in the middle.
      let k = id-48.;
      let a = TAU*t;
      let lobe=sin(14.*a-.84*clock)+.4*cos(28.*a+.6*clock);
      let r = .177*(k+1.13*v)*(1.+.06*lobe*smoothstep(8.,19.,k))*(.78+.33*macroC+.1*low);
      s.p=center+vec3f(r*cos(a),r*sin(a)*(1.-.86*pow(max(0.,sin(clock*.9)),32.)*(1.-smoothstep(6.,13.,k))),1.54-.047*k+.081*sin(PI*v));
      var dye=mix(trim,vec3f(1.,.92,.46),.29+.29*cos(k*2.));
      if k<3. || k==10. || k==18. { dye=cold*.44; }
      if k==4. || k==5. { dye=vec3f(.02,.81,.76); }
      if k==9. || k==15. || k==19. { dye=hot; }
      s.glow=dye*(.54+.44*sin(v*PI));
      clothUV=vec2f(5.*t,v*.16);
    }`,
    },
    {
      name: 'Cloud embroidery',
      fabric: 'wool',
      glow: 0.68,
      shadow: false,
      count: 70,
      steps: 128,
      lanes: 13,
      pattern: `
    // Seven combed wool plumes. All ten yarns ride one curling spine.
    let k=floor(id/10.);
    let j=id-10.*k;
    let side=select(-1.,1.,u32(k)%2u==0u);
    let drift=.28+1.28*macroB;
    let phi=k*3.77+clock*(.74+.05*k)*drift;
    let sweep=t*7.8-phi+1.3*k;
    let wave=t*14.6-phi*1.63;
    let twist=5.41+3.13*macroB+1.72*sin(phi)+.72*low;
    let a=twist*t*t*t+.48*sin(sweep);
    let da=3.*twist*t*t+3.744*cos(sweep);
    let curl=1.31+.32*sin(k*3.13+.5*phi);
    let curlR=curl*t*(1.36-.72*t);
    let dr=curl*(1.36-1.44*t);
    let reach=6.7+1.16*sin(phi*.84)+.33*k+.82*cos(k*4.27);
    let px=reach*t*(1.92-.92*t)+curlR*sin(a);
    let py=.61*sin(sweep)+.23*sin(wave)-curlR*cos(a);
    let dx=reach*(1.92-1.84*t)+dr*sin(a)+curlR*da*cos(a);
    let dy=4.758*cos(sweep)+3.358*cos(wave)-dr*cos(a)+curlR*da*sin(a);
    let normal=normalize(vec2f(-dy,dx)+vec2f(.00001));
    let across=(j+v-5.)*.2;
    let roll=8.2*t-1.67*phi+.72*sin(wave);
    let loft=(.76+.29*sin(sweep*1.58)+.16*cos(wave))*(1.-.97*t*t);
    let offset=normal*loft*across*(.65+.35*cos(roll))+normal*.08*sin(PI*v)*(1.-t);
    let cx=9.92+.33*k-px-offset.x;
    let cy=1.46+.385*k+.53*cos(k*3.8+phi*.57)+py+offset.y;
    s.p=vec3f(side*cx,cy,-8.4-k*.63+loft*across*sin(roll)+.51*cos(sweep)+.09*sin(PI*v));
    let pearl=vec3f(1.,.84,.59);
    let floss=mix(mix(cold,hot,.41),pearl,.51+.34*sin(j*.71+k+.56*t)+.14*high);
    s.glow=floss*(.58+.42*sin(v*PI)+.13*cos(roll));
    if j==8. { s.glow=cold*.72; }
    if j==1. { s.glow=mix(trim,pearl,.57); }
    clothUV=vec2f(8.*t,.14*v);`,
    },
    {
      name: 'Poppies',
      fabric: 'velvet',
      hand: { sheen: 0.53, fuzz: 0.91 },
      glow: 0.32,
      count: 480,
      steps: 25,
      lanes: 11,
      pattern:
        `
    let plant = strip/16u;
    let j=f32(strip%16u);
    let offset=f32(plant)*.56+1.88-1.43*clock;
    let depth=offset-16.8*floor(offset/16.8);
    let seed=hashU(plant+77u);
    let dir=select(-1.,1.,plant%2u==0u);
    let lateral=dir*(1.18+1.95*seed)+.58*sin(.72*(depth+clock*1.43));
    ` +
        valley +
        `
    let size=(.34+.64*seed)*(.38+1.06*macroA)*smoothstep(0.,1.,depth)*(1.-smoothstep(14.7,16.8,depth));
    let h=(.83+.34*sin(9.*seed)+.31*low);
    let sway = .19*sin(.93*clock+seed*17.)*wind-.32*dir;
    let base=vec3f(lateral-drift,hill,3.3-depth);
    if j<1. {
      s.p=base+size*vec3f(sway*t*t+.03*cos(TAU*v),h*t,.026*sin(TAU*v));
      s.glow=vec3f(.036,.44,.207);
    } else {
      let a=j*TAU/14.+clock*.38+seed*TAU;
      let curl=sin(clock*1.53+a*3.)*.19*wind;
      let r=(.044+.47*t)*(.95+.19*high);
      let w=(.024+.126*sin(2.53*t))*x*sqrt(max(.0001,1.-t*t*t*t));
      let pos=vec2f(cos(a)*r-sin(a)*w,sin(a)*r+cos(a)*w);
      let bulge=.042*x*x+.09*cos(t*TAU)+curl*t;
      s.p=base+size*vec3f(sway+pos.x,h+pos.y,bulge+dir*.36*pos.x);
      s.glow=mix(hot,trim,.3+.27*sin(j*3.+seed*9.)+.33*t)*(.35+.65*sin(PI*v));
      if j==15. {
        s.p=base+size*vec3f(sway+.18*cos(TAU*t)*sin(PI*v),h+.18*sin(TAU*t)*sin(PI*v),.1+.15*cos(PI*v));
        s.glow=mix(cold,trim,smoothstep(.15,.51,v));
      }
    }
    clothUV=vec2f(.6*t,.29*v);`,
    },
  ],
};

// A moving velvet knot or a curtain rising from below. Roots and cups
// share the same spine, including the analytic tangent through the coil.
const tide = `
    let rising=macroC>.5;
    let pulse=sin(clock*1.38);
    let surge=.108*pulse+.075*low;
    let center=select(vec3f(.108*sin(.82*clock),.048*cos(1.2*clock),.19*pulse),vec3f(0.,-1.86,0.),rising);
`;
const armFrame =
  tide +
  `
    let fine=arm>=8.;
    let salt=hashU(u32(arm)+84u);
    let side=select(-1.,1.,u32(arm)%2u==0u);
    let phi=clock*(1.07+.54*salt)+arm*2.41;
    let yaw=.28*sin(.56*clock)+clock*.133;
    let fan=select(arm*.7853982,(arm-8.)*2.3999632,fine);
    let theta=fan+yaw+.14*sin(phi)*wind;
    let slotX=select((arm-3.5)*.574,(arm-19.5)*.201,fine);
    let angle=select(theta,PI*.5+.135*sin(phi)+.075*slotX,rising);
    let axisX=vec2f(cos(angle),sin(angle));
    let axisY=vec2f(-axisX.y,axisX.x);
    let gust=.49+.79*wind+.34*low;
    let lengthScale=select(1.,.81+.47*salt,fine);
    let reach=select(1.33+.26*salt,1.84+.59*salt,rising)*lengthScale*(1.+.067*sin(phi)+surge*.49);
    let reachQ=min(1.,q/.56);
    let wave=reachQ*PI;
    let envelope=sin(wave)*sin(wave);
    let freq=select(5.2,10.7,fine);
    let flex=reachQ*freq-phi;
    let sway=gust*select(.282,.167,fine);
    var along=.055+reach*reachQ;
    var across=sway*envelope*sin(flex);
    var du=reach/.56;
    var dv=sway*(PI*sin(2.*wave)*sin(flex)+freq*envelope*cos(flex))/.56;
    if q>.56 {
      // A shrinking spiral with the same initial heading as the stem.
      let u=(q-.56)/.44;
      let turns=2.47+5.81*detail+1.36*sin(phi*.87)+1.02*low+1.54*salt;
      let a=turns*u;
      let r=(.226+.131*salt+.053*cos(phi))*select(1.,.58,fine);
      let spiral=r*(1.-.92*u);
      along=.055+reach+spiral*sin(a);
      across=side*(r-spiral*cos(a)-.92*r*u*(1.-u)*(1.-u));
      du=(turns*spiral*cos(a)-.92*r*sin(a))/.44;
      dv=side*(turns*spiral*sin(a)+.92*r*(cos(a)-(1.-u)*(1.-3.*u)))/.44;
    }
    let aspect=select(vec2f(1.045,.635),vec2f(1.,1.),rising);
    let xy=(axisX*along+axisY*across)*aspect;
    let dxy=(axisX*du+axisY*dv)*aspect;
    let depthWave=5.2*q-phi;
    let depth=select(.03,-.31,fine)+q*(.29*sin(depthWave)+.17*side);
    let dz=.29*sin(depthWave)+.17*side+q*1.508*cos(depthWave);
    let axis=vec3f(xy+vec2f(select(0.,slotX,rising),0.),depth);
    let tangent=normalize(vec3f(dxy,dz)+vec3f(.00001));
    let flank=normalize(cross(vec3f(0.,0.,1.),tangent)+vec3f(.00001));
    let face=cross(tangent,flank);
    let roll=1.02*sin(phi-6.1*q)+.57*cos(8.*q+clock)+q*wind;
    let thickness=select(.159+.045*macroA+surge*.16,.022+.044*salt,fine);
    let girth=thickness*pow(max(.0001,1.-q),.84)*(.967+.041*cos(q*74.-phi)+.11*sin(13.*q-phi));
`;
const leviathan: Design = {
  id: 'velvet-leviathan',
  label: 'Velvet Leviathan',
  description: 'A knot of velvet arms, silk tendrils and golden suckers unfurls in space or rises from below.',
  shape: 'Arm curl',
  wind: 'Undertow',
  distance: 4.76,
  dyes: [
    [6, 8, 66],
    [109, 27, 124],
    [255, 173, 48],
  ],
  stage: {
    speed: 0.94,
    key: 236,
    rim: 886,
    rimColor: [41, 207, 255],
    haze: 0.014,
    exposure: 0.77,
    bloom: 0.056,
    macros: ['Mantle swell', 'Sucker size', { label: 'Rise from below', toggle: true, initial: 0 }],
  },
  cuts: [
    {
      name: 'Mantle',
      fabric: 'velvet',
      weave: 'corduroy',
      hand: { sheen: 0.75, wrap: 0.53, weave: 2.84 },
      count: 1,
      steps: 172,
      lanes: 57,
      pattern:
        tide +
        `
    // Gathered lobes fold through the roots. There is no dome above the arms.
    let a=TAU*t;
    let lat=PI*(v-.5);
    let az=a+1.13*sin(lat*2.+clock*.75)+.43*clock;
    let flute=cos(8.*az+1.4*sin(3.*a+clock));
    let ridge=sin(5.*az-4.*lat+clock);
    let r=(.316+.146*macroA+.43*surge)*(.92+cos(lat)*(.14*flute+.18*ridge+.046*sin(19.*az+lat*4.)));
    let dir=vec3f(cos(lat)*cos(a),cos(lat)*sin(a),sin(lat));
    let core=center+dir*r*vec3f(1.07,.89,1.);
    s.p=select(core,center,rising);
    s.glow=mix(cold,hot,.47+.26*flute+.17*ridge)+trim*.29*pow(.5+.5*ridge,8.)*(.58+high);
    clothUV=vec2f(t*3.4,v*1.12);`,
    },
    {
      name: 'Eight arms',
      fabric: 'velvet',
      weave: 'felt',
      hand: { fuzz: 0.9, weave: 1.22, sheen: 0.75 },
      count: 8,
      steps: 174,
      lanes: 33,
      pattern:
        `
    let arm=id;
    let q=t;` +
        armFrame +
        `
    let a=TAU*v;
    let n=face*cos(a+roll)+flank*sin(a+roll);
    let seam=pow(abs(sin(4.*a)),6.);
    s.p=center+axis+n*girth*(.966+.048*seam);
    let belly=smoothstep(.42,.78,cos(a));
    s.glow=mix(mix(cold,hot,.28+.19*sin(phi+9.*q)+.15*seam),mix(hot,trim,.115+.18*high),belly);
    clothUV=vec2f(t*2.72,v*.81);`,
    },
    {
      name: 'Rosette cups',
      fabric: 'wool',
      hand: { sheen: 0.48, weave: 0.65 },
      glow: 0.24,
      count: 320,
      steps: 16,
      lanes: 11,
      pattern:
        `
    let arm=floor(id/40.);
    let row=select(-1.,1.,strip%2u==0u);
    let q=.138+.04*floor(f32(strip%40u)*.5)+.009*row;` +
        armFrame +
        `
    let n=face*cos(roll+row*.47)+flank*sin(roll+row*.47);
    let r=(.147+.195*macroB)*girth;
    let b=TAU*t;
    let hoop=tangent*cos(b)+cross(n,tangent)*sin(b);
    let a=TAU*v;
    s.p=center+axis+n*(.937*girth+r*(.21+.26*sin(a)))+r*(.73+.26*cos(a))*hoop;
    s.glow=mix(hot,trim,.56+.39*cos(a))*(.52+.43*sin(a)+.2*high);
    clothUV=vec2f(.25*t,.067*v);`,
    },
    {
      name: 'Silk whiskers',
      fabric: 'silk',
      glow: 0.28,
      count: 24,
      steps: 128,
      lanes: 11,
      pattern:
        `
    let arm=id+8.;
    let q=t;` +
        armFrame +
        `
    let a=TAU*v+roll;
    let n=face*cos(a)+flank*sin(a);
    let pearl=exp(-1350.*(t-.955)*(t-.955));
    s.p=center+axis+n*(girth+.009*pearl);
    let glint=pow(.5+.5*cos(17.*t-2.81*clock+phi),7.);
    let silk=mix(hot,vec3f(.4,.89,1.),.71*salt);
    s.glow=mix(silk,trim,glint*.65+.32*pearl)*(.42+.32*cos(a)+.28*high+pearl);
    clothUV=vec2f(t*3.3,.18*v);`,
    },
  ],
};

// A rolling, staggered set of tower lots. Recycle each lot behind the
// lens, assign the next block an absolute address and grow it in at dusk.
// Facade and luminous stitching both use the same padded footprint.
const street = `
    let travel=clock*2.06;
    let bank=.61*sin(.63*travel);
    let height=.92+1.08*sin(.72*clock)+.36*cos(1.31*clock)+4.2*(macroA-.68);
    let alt=.5*(height+sqrt(height*height+.4))-.14;
`;
const tower =
  street +
  `
    let offset=f32(lot%18u)*1.34+f32(lot/18u)*.29-1.36-travel;
    let page=-floor((offset+1.36)/24.12);
    let depth=offset+page*24.12;
    let addr=u32(i32(page)*180+i32(lot));
    let lane=floor(f32(lot)/36.);
    let side=select(-1.,1.,(lot/18u)%2u==0u);
    let seed=hashU(addr+317u);
    let px=(1.84+1.53*lane+.31*seed)*side+.61*sin(.63*(depth+travel))-bank;
    let floors=3.+floor(seed*6.+lane*1.06);
    let h=floors*(.257+.196*detail+.068*low)*(1.-smoothstep(18.6,22.76,depth));
    let shaft=vec3f(px,-1.37-alt,3.3-depth);
    let angle=TAU*t;
    let a=vec2f(sin(angle),cos(angle));
    let plan=a/max(.05,max(abs(a.x),abs(a.y)));
    let face=mix(plan,a,.127)*vec2f(.526+.17*hashU(addr+170u),.547);
`;
const city: Design = {
  id: 'hemline-city',
  label: 'Hemline City',
  description:
    'Ride the zip down a boulevard of quilted high-rises. A silk eclipse pulls the sky into folds above the glowing windows.',
  shape: 'Tower height',
  wind: 'Sky vortex',
  distance: 3.3,
  dyes: [
    [10, 24, 68],
    [104, 22, 77],
    [255, 131, 27],
  ],
  stage: {
    fly: true,
    speed: 0.96,
    key: 181,
    rim: 138,
    rimColor: [32, 146, 255],
    haze: 0.006,
    exposure: 0.76,
    bloom: 0.074,
    lens: 25,
    macros: ['Flight height', 'Window lights', 'Zip width'],
  },
  cuts: [
    {
      name: 'Padded skyline',
      fabric: 'denim',
      hand: { sheen: 0.39, fuzz: 0.82, weave: 2.2 },
      glow: 0.17,
      count: 180,
      steps: 48,
      lanes: 33,
      pattern:
        `
    let lot=strip;` +
        tower +
        `
    let wall=min(1.,v*32./28.);
    let stitch=sin(PI*wall*floors);
    let lip=.945+.047*stitch*stitch+.048*cos(16.*angle)+.035*low*sin(4.*wall+clock+seed);
    let cuff=1.-smoothstep(.889,1.,v);
    let footprint=face*lip*cuff;
    s.p=shaft+vec3f(footprint.x,h*wall+.133*(1.-cuff),footprint.y);
    let dye=mix(cold,hot,smoothstep(.16,.93,hashU(addr+122u)));
    s.glow=dye*(.41+.47*wall+.16*cos(16.*angle))+.013*vec3f(.23,.77,1.)*lane;
    if v>.87 {s.glow=mix(cold,trim,.21+.49*seed)*(.56+.33*cos(32.*angle));}
    clothUV=vec2f(t*5.4,wall);`,
    },
    {
      name: 'Lantern windows',
      fabric: 'silk',
      glow: 4.42,
      shadow: false,
      count: 2160,
      steps: 48,
      lanes: 3,
      pattern:
        `
    let lot=strip/12u;` +
        tower +
        `
    let story=f32(strip%12u);
    let visible=story<floors;
    let floorY=(story+.54+.125*x)/floors;
    let footprint=face*(1.071+.023*cos(16.*angle));
    s.p=shaft+vec3f(footprint.x,select(-.38,h*floorY,visible),footprint.y);
    let tile=u32(t*24.);
    let seed2=hashU(addr*402u+tile+u32(story)*32u);
    let flicker=.5+.5*sin(clock*2.2+seed2*54.+story*.45);
    let lit=smoothstep(.53,.84,seed2*.7+.48*flicker+.26*high+.16*low);
    let neon=select(trim,mix(vec3f(.067,.69,1.),cold,.25),hashU(addr+529u)>.65);
    s.glow=neon*(.047+.89*lit)*pow(abs(sin(t*24.*PI)),2.)*macroB;
    clothUV=vec2f(t*5.,v*.083);`,
    },
    {
      name: 'Zipper avenue',
      fabric: 'velvet',
      weave: 'corduroy',
      glow: 0.16,
      count: 21,
      steps: 192,
      lanes: 9,
      pattern:
        street +
        `
    let depth=.01+24.*t;
    let world=depth+travel;
    let a=.61*sin(.63*world)-bank;
    let w=(id-10.+.53*x)*.172;
    s.p=vec3f(a+w,-1.19-alt+.078*sin(v*PI)+.051*sin(world*1.3+id),3.3-depth);
    s.glow=select(cold,hot,abs(w)<.78)*(.45+.55*sin(PI*v));
    if strip==3u || strip==17u {s.glow=trim;}
    clothUV=vec2f(world,.18*v);`,
    },
    {
      name: 'Zip teeth',
      fabric: 'satin',
      glow: 1.16,
      count: 216,
      steps: 20,
      lanes: 7,
      pattern:
        street +
        `
    let side=select(-1.,1.,strip%2u==0u);
    let d=id*.102-travel;
    let depth=d-floor(d/22.032)*22.032;
    let lane=.61*sin(.63*(depth+travel))-bank;
    let a=TAU*t;
    let fork=1.-smoothstep(1.,5.4,depth);
    let q=.055+.49*macroC;
    s.p=vec3f(lane+side*(v*q+fork*.65),-.999-alt+.048*cos(a)+.035*v,3.3-depth+.075*sin(a));
    s.glow=mix(trim,vec3f(1.,.74,.39),v)*(.48+.39*sin(clock*3.-id*.36));
    clothUV=vec2f(.3*t,v*q);`,
    },
    {
      name: 'Needle roofs',
      fabric: 'silk',
      hand: { sheen: 0.49 },
      glow: 0.49,
      count: 180,
      steps: 24,
      lanes: 15,
      pattern:
        `
    let lot=strip;` +
        tower +
        `
    let top=h+.052;
    let spike=(.46+seed*.94)*smoothstep(0.,.6,h);
    let width=(.031+.124*pow(1.-v,4.)+.051*pow(abs(cos(v*11.)),4.))*(1.-.94*v);
    s.p=shaft+vec3f(a.x*width,top+v*spike,a.y*width);
    s.glow=mix(cold,trim,.17+.53*v+.26*cos(23.*v));
    if v>.91 {s.glow=mix(trim,vec3f(1.),.43+.29*high);}
    clothUV=vec2f(t*.41,v);`,
    },

    {
      name: 'Eclipse',
      fabric: 'felt',
      glow: 2.18,
      shadow: false,
      count: 20,
      steps: 128,
      lanes: 11,
      pattern:
        street +
        `
    let r=(id+v*1.15)*.117*(1.+.115*low);
    let a=TAU*t;
    let sun=vec2f(2.64*sin(.44*clock)-.27*bank,3.45+.77*cos(.52*clock)-alt*.15);
    s.p=vec3f(sun+vec2f(cos(a),sin(a))*r,-18.31-.012*id+.036*sin(PI*v));
    let crescent=smoothstep(1.36,1.54,length(vec2f(r*cos(a)+.64*cos(clock*.72),r*sin(a)+.31)));
    let fire=mix(trim,vec3f(1.,.87,.54),.43+.25*sin(id+clock*.91))*(.82+.18*sin(v*PI));
    s.glow=mix(cold*.16,fire,max(crescent,smoothstep(13.5,16.,id)));
    clothUV=vec2f(6.*t,v*.16);`,
    },
    {
      name: 'Aurora silks',
      fabric: 'silk',
      hand: { grain: 1.53, sheen: 0.47 },
      glow: 1.24,
      shadow: false,
      count: 60,
      steps: 110,
      lanes: 15,
      pattern:
        street +
        `
    // Spiral rays sweep forward from the horizon. All strips share a
    // continuous angle field along the edges, including the 0/TAU seam.
    let phi=TAU*(id+v*1.037)/60.;
    let sun=vec2f(2.64*sin(.44*clock)-.27*bank,3.45+.77*cos(.52*clock)-alt*.15);
    let radius=.03+t*23.;
    let curl=.09*radius+wind*(1.7*log(1.+.41*radius)+.27*sin(.72*radius-1.46*clock));
    let a=phi+curl-.33*clock+.13*sin(4.*phi+clock*.76+.32*radius);
    let turbulence=sin(6.*a-.6*radius+clock)+.47*cos(11.*a+radius-.91*clock);
    let width=radius*(1.+.062*turbulence*wind);
    let folds=.52*sin(PI*v)+.31*sin(2.*PI*v);
    let z=-20.23+13.27*t*t+folds+.52*turbulence*wind;
    s.p=vec3f(sun+vec2f(cos(a),.76*sin(a))*width,z);
    let spectral=.5+.5*cos(3.*phi+.63*radius-.83*clock+.75*turbulence);
    let teal=vec3f(.02,.76,.88);
    let plum=vec3f(.28,.021,.59);
    let tint=mix(mix(cold,plum,.58),mix(hot,teal,.52+.46*cos(3.*phi-.39*clock)),spectral);
    let ember=mix(hot,trim,.57+.41*cos(5.*phi+clock));
    var dye=mix(ember,tint,smoothstep(1.7,9.,radius+.89*turbulence));
    if strip%10u==1u {dye=mix(teal,vec3f(1.,.64,.47),spectral);}
    if strip%10u==4u {dye=mix(hot,trim,.37+.28*sin(clock+.31*radius));}
    let rim=pow(abs(cos(PI*v)),9.);
    s.glow=dye*(.17+.69*sin(PI*v)+.19*high)+rim*.063*mix(trim,teal,spectral);
    clothUV=vec2f(8.7*t,.61*v);`,
    },
  ],
};

// A shared moving head and shoulder frame keeps the hood, lining,
// pleats and knotted sashes in register through the transformation.
const ritual = `
    let side=select(-1.,1.,strip%2u==0u);
    let breath=sin(.93*clock);
    let spread=clamp(.16+.87*detail+.37*breath+.35*low,.06,1.34);
    let turn=.42*sin(clock*.72);
    let pivot=vec3f(.27*sin(.81*clock),.06*cos(1.67*clock)-.11,.23*sin(.86*clock)+.32*low);
    let crown=pivot+vec3f(turn*.31,.68+.04*breath,.115);
    let gaze=1.32*sin(clock*1.21);
`;
const shrine: Design = {
  id: 'shrine-of-air',
  label: 'Shrine of Air',
  description: 'Vermilion silk spirals around a faceless robe as the pleats unfold over a moonlit range of black felt.',
  shape: 'Unfurl',
  wind: 'Crosswind',
  distance: 5.76,
  dyes: [
    [7, 9, 29],
    [29, 100, 135],
    [244, 36, 12],
  ],
  stage: {
    speed: 0.99,
    key: 217,
    rim: 946,
    rimColor: [55, 207, 255],
    haze: 0.007,
    exposure: 0.74,
    bloom: 0.037,
    macros: ['Train length', 'Sash length', { label: 'Sash count', max: 96, initial: 18 }],
  },
  cuts: [
    {
      name: 'Hollow hood',
      fabric: 'cotton',
      hand: { sheen: 0.77, grain: 1.28, weave: 1.88 },
      count: 12,
      steps: 104,
      lanes: 29,
      pattern:
        ritual +
        `
    let a=TAU*t;
    let fold=sin(PI*v);
    if strip==0u {
      let r=sqrt(max(.0001,1.-v*v))*(.95+.16*exp(-170.*(v-.14)*(v-.14)));
      let pt=cos(a);
      let crease=.013*sin(a*7.+v*4.)+.012*sin(a*13.+v*9.+clock);
      let y=r*(.35*pt+.051*cos(4.*a)+.037*cos(2.*a)+crease);
      let dx=r*(.311+crease+.035*high)*sin(a);
      s.p=crown+vec3f(dx+gaze*.065*(1.-v),y-.093*v,.316-.83*v+.127*fold+.069*pt-.066*abs(sin(a)));
      s.glow=mix(cold,hot,.18+.22*fold+.49*exp(-370.*(v-.12)*(v-.12)));
    } else if strip==1u {
      s.p=crown+vec3f(.292*sin(a)*v+gaze*.06,.346*cos(a)*v,.013+.127*v*v);
      s.glow=cold*.038;
    } else if strip<6u {
      let j=id-2.;
      let radius=.318+.034*j+.028*fold+.045*v;
      s.p=crown+vec3f(radius*sin(a),-.142-.064*j-.13*v+.098*sin(a-1.9*j+.36*clock),radius*cos(a)-.039);
      s.glow=mix(cold,hot,.047+.24*fold+.087*j);
    } else {
      let j=floor((id-6.)*.5);
      s.p=pivot+vec3f(side*(.331-.55*t+.182*x+.04*j)+.21*turn*(1.-t),.541-.728*t+.079*x-.035*j,.256+.14*sin(PI*t)+.041*fold+.026*side-.023*j+.018*sin(17.*v+7.*t));
      s.glow=mix(cold,hot,.09+.18*fold+.13*j+.26*pow(v,15.));
    }
    clothUV=vec2f(1.8*t,.52*v);`,
    },
    {
      name: 'Storm pleats',
      fabric: 'velvet',
      weave: 'corduroy',
      hand: { sheen: 0.56, softness: 1.48, through: 0.54, wrap: 0.35, weave: 1.57 },
      count: 72,
      steps: 96,
      lanes: 17,
      pattern:
        ritual +
        `
    let j=floor(id*.5)/27.;
    let fold=sin(PI*v);
    let q=j+.058*x;
    let curl=sin(7.5*t-1.82*clock+side+3.6*q);
    let r=(.212+.21*q)+t*(.47+spread*1.32+macroA*.94)*(.74+.29*rand);
    let a=.08-1.48*q+.37*spread+.53*curl*wind*t-.45*t+.13*sin(4.*t+side);
    let pos=vec3f(side*r*cos(a),.391-.56*q+r*sin(a),-.17+.78*q*t+.57*t*sin(q*3.+t*5.-clock)-.49*t);
    let lip=.063*fold+.068*cos(q*12.+t*5.+side*clock);
    s.p=pivot+pos+vec3f(turn*(1.-t)*.19,.06*fold+.023*high*curl,lip);
    s.glow=mix(cold,hot,.09+.36*rand+.19*fold)*(.53+.33*fold+.14*curl);
    if strip%11u==4u { s.glow=mix(cold,hot,.68+.28*fold); }
    if strip>=56u {
      let a=TAU*(id-56.+v*1.39)/16.+t*1.72+.47*sin(clock+3.1*t);
      let hem=.28+t*(.34+.27*spread)+.027*fold+.067*t*sin(6.*a+clock);
      s.p=pivot+vec3f(hem*sin(a)+turn*t,.03-t*(1.62+.35*rand),.73*hem*cos(a)-.17);
      s.glow=mix(cold,hot,.056+.19*fold+.215*rand);
    }
    clothUV=vec2f(t*3.,v*.232);`,
    },
    {
      name: 'Knotted sash',
      fabric: 'silk',
      hand: { sheen: 0.69, grain: 1.58 },
      glow: 0.14,
      count: 102,
      steps: 192,
      lanes: 9,
      pattern:
        ritual +
        `
    let fold=sin(PI*v);
    if strip<6u {
      let a=TAU*t;
      let r=.388+.035*fold+.013*sin(3.*a+id);
      s.p=pivot+vec3f(r*sin(a),-.248+id*.043+.047*x+.038*sin(a+id*.69),r*cos(a));
    } else {
      // Grow each new tie from the knot instead of popping it into the air.
      // Its free end alternates in front of and behind the storm pleats.
      let activeLength=clamp(macroC-(id-6.),0.,1.);
      let end=t*activeLength;
      let length=(.84+macroB*2.58)*(.71+.45*rand);
      let u=end*length;
      let lane=hashU(strip+310u);
      let phase=clock*(1.14+.25*lane)+.86*floor(id*.5)+side;
      let curl=sin(4.73*u-phase);
      let a=3.37*u+.55*sin(u*4.1-.87*clock)+.35*curl;
      let radius=(.46+.97*sqrt(u)+.38*lane+.16*low)*smoothstep(0.,.48,u);
      let turnAngle=phase-4.1*u+wind*curl;
      let bank=select(.029+.022*lane,.106,strip%5u==1u);
      let width=bank*x*activeLength*(1.-.96*t*t)*(.88+.24*high);
      let y=sin(1.97*u-phase)*(.21+.28*lane)+.26*curl+.72*(rand-.42);
      let z=.441+(.67*cos(a)-.37)*radius;
      s.p=pivot+vec3f(.121+side*radius*sin(a),-.178+radius*y+width*cos(turnAngle),
         z+width*sin(turnAngle)+.009*fold*activeLength);
      if activeLength==0. { s.p=pivot; }
    }
    s.glow=trim*(.16+.46*fold+.38*rand);
    if strip%14u==9u {s.glow=mix(trim,vec3f(1.,.38,.026),.51);}
    clothUV=vec2f(t*8.,.29*v);`,
    },
    {
      name: 'Mountain folds',
      fabric: 'felt',
      hand: { sheen: 0.32, through: 0.12, fuzz: 0.56 },
      glow: 0.27,
      shadow: false,
      count: 10,
      steps: 192,
      lanes: 14,
      pattern: `
    let u=2.*t-1.;
    let ridge=3.*abs(u)+.82*cos(9.*u+id*1.54)+.69*sin(16.*u-id*1.62)+.37*cos(34.*u+2.*id)
        +.18*sin(73.*u+id)+.13*sin(183.*u+4.*id)+.28*hashU(u32(t*192.)+strip*91u);
    let peak=-2.7+.324*id+.62*ridge+.16*sin(4.*u+clock*.5);
    let lip=sin(PI*v);
    s.p=vec3f(14.*u+.26*sin(id+clock*.38)+.26*lip,peak-6.*v,-4.9-id*.74+.39*lip+.18*cos(31.*u));
    s.glow=mix(cold,hot,.05+.23*id/9.)*(.37+.34*lip+.63*exp(-45.*v))+.009*id*vec3f(.056,.35,.49);
    clothUV=vec2f(t*15.,v*4.);`,
    },
    {
      name: 'Midnight brocade',
      span: 90,
      fabric: 'satin',
      hand: { sheen: 0.42 },
      glow: 0.86,
      shadow: false,
      count: 52,
      steps: 174,
      lanes: 15,
      pattern: `
    // Woven aurora over the ridgeline. Counter-propagating waves pull a
    // halo of ripples out of a lunar reflection above the empty hood.
    let u=2.*t-1.;
    let row=(id+v*1.15-26.)*.365;
    let ripple=sin(row*.74+6.*u+clock*.6)+.37*cos(16.*u+row*.77-.62*clock);
    let p=vec2f(u*17.,row+1.32*ripple);
    let focus=vec2f(3.6*cos(.57*clock),2.3+.57*sin(.93*clock));
    let delta=p-focus;
    let radius=length(delta);
    let twist=(2.78+.95*wind)*exp(-radius*.26)+.12*sin(radius*2.-clock);
    let warped=focus+vec2f(delta.x*cos(twist)-delta.y*sin(twist),delta.x*sin(twist)+delta.y*cos(twist));
    let fold=sin(PI*v);
    s.p=vec3f(warped,-15.+.37*fold+.19*cos(radius*2.8-clock));
    let moon=exp(-.048*radius*radius);
    let ink=mix(vec3f(.018,.007,.072),hot,.21+.19*ripple);
    let shine=mix(vec3f(.089,.22,.56),vec3f(.16,.87,.87),.56+.43*cos(id*.55+clock));
    s.glow=mix(ink,shine,(.46*moon+.27+.14*high)*(.41+.36*cos(id*.47+clock*.65)+.21*fold))*(.46+.53*fold);
    if strip%9u==0u {s.glow+=vec3f(.32,.28,.21)*(.22+.55*moon)*fold;}
    clothUV=vec2f(t*16.,.32*v);`,
    },
  ],
};

export const textileWorlds: Design[] = [radio, leviathan, city, shrine];
