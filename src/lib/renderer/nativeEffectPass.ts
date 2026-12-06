import { cubeLutForHandle } from '../color/cubeLutAssets';
import { buildNativeCubeLutGraph, buildNativeCubeLutPrecompileCommand } from './nativeCubeLut';
import { NATIVE_EFFECT_PASS_WGSL } from './nativeEffects/wgsl';
export type NativeEffectPassId =
  | 'cube-lut'
  | 'invert'
  | 'grayscale'
  | 'brightness'
  | 'contrast'
  | 'gamma'
  | 'saturation'
  | 'hue'
  | 'posterize'
  | 'noise'
  | 'pixelate'
  | 'vignette'
  | 'rgb-shift'
  | 'scanlines'
  | 'fm-scanlines'
  | 'vhs'
  | 'blur'
  | 'chromatic-aberration'
  | 'glitch'
  | 'exposure'
  | 'vibrance'
  | 'temperature-tint'
  | 'sharpen'
  | 'directional-blur'
  | 'zoom-blur'
  | 'radial-blur'
  | 'kaleidoscope'
  | 'mirror'
  | 'chroma-key'
  | 'luma-key'
  | 'difference-key'
  | 'erode'
  | 'dilate'
  | 'wave'
  | 'fisheye'
  | 'lens-distortion'
  | 'twirl'
  | 'pinch-bulge'
  | 'edge-detect'
  | 'film-grain'
  | 'filmic-tonemap'
  | 'bloom'
  | 'colorama'
  | 'edge-feather'
  | 'dither'
  | 'outline'
  | 'emboss'
  | 'crt'
  | 'thermal'
  | 'night-vision'
  | 'blob-track'
  | 'blob-contour'
  | 'blob-heatmap'
  | 'tilt-shift'
  | 'halation'
  | 'anamorphic-streak'
  | 'heat-haze'
  | 'curves'
  | 'selective-color'
  | 'false-color'
  | 'shadow-recovery'
  | 'highlight-rolloff'
  | 'color-balance'
  | 'lift-gamma-gain'
  | 'strobe-flash'
  | 'plasma'
  | 'halftone'
  | 'toon'
  | 'kuwahara'
  | 'defocus-bokeh'
  | 'god-rays'
  | 'displacement'
  | 'polar-transform'
  | 'oil-paint'
  | 'watercolor'
  | 'comic-ink'
  | 'crosshatch'
  | 'linocut'
  | 'dot-matrix'
  | 'ascii'
  | 'matrix-rain'
  | 'binary-code'
  | 'block-mosaic'
  | 'number-grid'
  | 'braille-pattern'
  | 'circuit-board'
  | 'stained-glass'
  | 'woven-fabric'
  | 'mosaic-tile'
  | 'neon-outline'
  | 'topo-map'
  | 'led-wall'
  | 'hex-grid'
  | 'geometric-tile'
  | 'spiral-tile'
  | 'voronoi-shatter'
  | 'thermal-contour'
  | 'phase-lab'
  | 'lens-dirt'
  | 'diffusion-promist'
  | 'compression-artifacts'
  | 'datamosh-lite'
  | 'scanline-drift'
  | 'tape-dropout'
  | 'ripple-caustics'
  | 'shockwave'
  | 'droste-recursive'
  | 'slit-scan'
  | 'fractal-warp'
  | 'fluid-distort'
  | 'wormhole'
  | 'vhs-full-deck'
  | 'topo-warp'
  | 'strobe-sequencer'
  | 'mirror-shards'
  | 'rorschach-mirror'
  | 'glitch-quilt'
  | 'poster-tear'
  | 'paint-peel'
  | 'liquid-glass'
  | 'crystal-refract'
  | 'infinite-mirror'
  | 'tunnel-flight'
  | 'volumetric-fog-overlay'
  | 'rain-fog-snow-overlay'
  | 'particle-overlay-fx'
  | 'glint-starburst'
  | 'emboss-relight'
  | 'pixel-sort'
  | 'neon-tube-trace'
  | 'hologram-scan'
  | 'laser-slice'
  | 'aura-field'
  | 'smoke-disintegrate'
  | 'shimmer-cloth'
  | 'cellular-automata-burn'
  | 'spectral-prism-tunnel'
  | 'led-volume'
  | 'audio-shock-bloom'
  | 'analog-feedback-rack'
  | 'club-laser-grid'
  | 'ghost-exposure'
  | 'dream-diffusion'
  | 'ghost-double'
  | 'depth-parallax'
  | 'pixel-sand'
  | 'point-cloud-dissolve'
  | 'explode3-d'
  | 'terrain3-d'
  | 'wrapped-terrain'
  | 'string-orb'
  | 'sphere-wireframe'
  | 'voxel-cube-cluster'
  | 'mobius-lattice'
  | 'crystal-shard-field'
  | 'tube-lattice'
  | 'disco-mirror-ball'
  | 'lissajous-knot'
  | 'helix-particle-stream'
  | 'donut-constellation'
  | 'sphere-project'
  | 'cube-project'
  | 'cylinder-wrap'
  | 'torus-tunnel'
  | 'diamond-gem'
  | 'shatter3-d'
  | 'mobius-strip'
  | 'voxel-displace'
  | 'wave-surface'
  | 'prism-split'
  | 'origami-fold'
  | 'mirror-room'
  | 'geometric-tile-pro'
  | 'shingle-stack'
  | 'time-smear'
  | 'chronophoto'
  | 'optical-flow-datamosh'
  | 'flow-field-trails'
  | 'paint-drip'
  | 'ink-flow'
  | 'block-corrupt'
  | 'data-bend'
  | 'reaction-diffusion'
  | 'feedback-zoom'
  | 'motion-trails'
  | 'echo-repeat'
  | 'light-paint'
  | 'recursive-echo';

export interface NativeEffectPassManifestEntry {
  id: NativeEffectPassId;
  code: number;
  defaultAmount: number;
  amountMin: number;
  amountMax: number;
}

export interface NativeEffectPassOptions {
  sourceId: string;
  targetSourceId: string;
  effect: NativeEffectPassId;
  width?: number;
  height?: number;
  time?: number;
  frameDelta?: number;
  frameIndex?: number;
  amount?: number;
  mix?: number;
  params?: Partial<{
    lutHandle: number;
    scale: number;
    seed: number;
    amount: number;
    amount2: number;
    mix: number;
    width: number;
    freq: number;
    fmDepth: number;
    amp: number;
    colorMix: number;
    tracking: number;
    noise: number;
    distortion: number;
    colorBleed: number;
    scanlines: number;
    headSwitch: number;
    tapeWobble: number;
    dropout: number;
    chromaDelay: number;
    trackingJump: number;
    saturation: number;
    param0: number;
    param1: number;
    param2: number;
    param3: number;
    mode: number;
    gridLines: number;
    animSpeed: number;
    animAmount: number;
    param4: number;
    param5: number;
    param6: number;
    param7: number;
    param8: number;
    param9: number;
    param10: number;
    param11: number;
    softness: number;
    roundness: number;
    shape: number;
    aspect: number;
    centerX: number;
    centerY: number;
    focusX: number;
    focusY: number;
    focusBand: number;
    maxBlur: number;
    tintAmount: number;
    breathing: number;
    angle: number;
    rotation: number;
    count: number;
    intensity: number;
    speed: number;
    radius: number;
    edgeProtect: number;
    edgeFalloff: number;
    rollingBar: number;
    phosphor: number;
    curvature: number;
    interlace: number;
    rgbSplit: number;
    jitter: number;
    blockSize: number;
    triggerMode: number;
    blockHold: number;
    verticalSlice: number;
    tearChance: number;
    exposure: number;
    rollOff: number;
    highlightProtect: number;
    vibrance: number;
    skinProtect: number;
    ceiling: number;
    temperature: number;
    tint: number;
    shadowTemp: number;
    highlightTemp: number;
    splitTone: number;
    autoCycle: number;
    prismSpread: number;
    outputMix: number;
    samples: number;
    falloff: number;
    centerBias: number;
    chromatic: number;
    radiusInner: number;
    radiusOuter: number;
    segments: number;
    zoom: number;
    spiral: number;
    position: number;
    offset: number;
    flipSide: number;
    keyR: number;
    keyG: number;
    keyB: number;
    tolerance: number;
    lowCut: number;
    highCut: number;
    gamma: number;
    invert: number;
    matte: number;
    premultiply: number;
    refR: number;
    refG: number;
    refB: number;
    spill: number;
    channel: number;
    frequency: number;
    waveform: number;
    phase: number;
    secondary: number;
    chromaSplit: number;
    strength: number;
    contrast: number;
    edgeFade: number;
    cubic: number;
    anamorphicX: number;
    palette: number;
    height: number;
    glow: number;
    vignette: number;
    bloom: number;
    scopeMask: number;
    threshold: number;
    thickness: number;
    edgeTintR: number;
    edgeTintG: number;
    edgeTintB: number;
    tintEdges: number;
    edgeGlow: number;
    edgeOnlyAlpha: number;
    bloomIntensity: number;
    bloomKnee: number;
    bloomRadius: number;
    bloomAnamorphic: number;
    red: number;
    green: number;
    blue: number;
    grainSize: number;
    grainShadow: number;
    grainMid: number;
    grainHigh: number;
    grainMono: number;
    grainStock: number;
    grainColorJitter: number;
    grainAnimSpeed: number;
    tonemapCurve: number;
    tonemapExposure: number;
    tonemapContrast: number;
    tonemapMix: number;
    coloramaPalette: number;
    coloramaOffset: number;
    coloramaSpeed: number;
    coloramaContrast: number;
    coloramaMix: number;
    coloramaBands: number;
    coloramaAudioReact: number;
    coloramaHueShift: number;
    audio: number;
    featherTop: number;
    featherBottom: number;
    featherLeft: number;
    featherRight: number;
    featherSoftness: number;
    featherGamma: number;
    featherMattePreview: number;
    ditherType: number;
    ditherIntensity: number;
    ditherScale: number;
    ditherColorDepth: number;
    ditherPalette: number;
    ditherPixelLock: number;
    outlineThickness: number;
    outlineR: number;
    outlineG: number;
    outlineB: number;
    outlineOnly: number;
    outlineGlow: number;
    outlinePosition: number;
    outlineCrawl: number;
    outlineAlphaAware: number;
    embossStrength: number;
    embossAngle: number;
    embossHeight: number;
    embossHighlightR: number;
    embossHighlightG: number;
    embossHighlightB: number;
    embossShadowR: number;
    embossShadowG: number;
    embossShadowB: number;
    crtScanlines: number;
    crtScanCount: number;
    crtMask: number;
    crtMaskType: number;
    crtCurvature: number;
    crtVignette: number;
    crtGlow: number;
    crtRollingBar: number;
    crtChromatic: number;
    thermalIntensity: number;
    thermalPalette: number;
    thermalShimmer: number;
    thermalSensorNoise: number;
    nightVisionIntensity: number;
    nightVisionNoise: number;
    nightVisionVignette: number;
    nightVisionPhosphor: number;
    nightVisionBloom: number;
    nightVisionScopeMask: number;
    nightVisionRollingNoise: number;
    blobThreshold: number;
    blobShape: number;
    blobColor: number;
    blobThickness: number;
    blobMinSize: number;
    blobMaxBlobs: number;
    blobShowCoords: number;
    blobShowBBox: number;
    blobShowCenter: number;
    blobTrailLength: number;
    trailLength: number;
    blobGridSize: number;
    blobMix: number;
    blobFlags: number;
    tiltShiftMode: number;
    tiltShiftFocusY: number;
    tiltShiftFocusX: number;
    tiltShiftFocusBand: number;
    tiltShiftFalloff: number;
    tiltShiftMaxBlur: number;
    tiltShiftAngle: number;
    tiltShiftSaturation: number;
    halationAmount: number;
    halationRadius: number;
    halationThreshold: number;
    halationTintR: number;
    halationTintG: number;
    halationTintB: number;
    halationMode: number;
    halationMix: number;
    anaIntensity: number;
    anaLength: number;
    anaThreshold: number;
    anaTintR: number;
    anaTintG: number;
    anaTintB: number;
    anaAngle: number;
    anaSamples: number;
    anaMix: number;
    hazeAmount: number;
    hazeScale: number;
    hazeSpeed: number;
    length: number;
    directionY: number;
    turbulence: number;
    hazeDirectionY: number;
    hazeTurbulence: number;
    hazeMode: number;
    hazeFocusY: number;
    hazeFocusBand: number;
    curvesContrast: number;
    curvesToe: number;
    curvesShoulder: number;
    curvesBlackCrush: number;
    curvesMix: number;
    selColorTargetHue: number;
    selColorRange: number;
    selColorFeather: number;
    selColorMode: number;
    selColorReplaceHue: number;
    selColorSatBoost: number;
    falseColorMode: number;
    falseColorMix: number;
    falseColorShowOriginal: number;
    falseColorMidpoint: number;
    falseColorRange: number;
    shadowAmount: number;
    shadowThreshold: number;
    shadowSoftness: number;
    shadowColorRecovery: number;
    shadowHighlightProtect: number;
    shadowMix: number;
    highRolloffAmount: number;
    highRolloffThreshold: number;
    highRolloffSoftness: number;
    highRolloffPreserveHue: number;
    highRolloffMaxValue: number;
    highRolloffMix: number;
    cbShadowR: number;
    cbShadowG: number;
    cbShadowB: number;
    cbMidR: number;
    cbMidG: number;
    cbMidB: number;
    cbHighR: number;
    cbHighG: number;
    cbHighB: number;
    cbPreserveLuma: number;
    cbMix: number;
    lggLiftR: number;
    lggLiftG: number;
    lggLiftB: number;
    lggGammaR: number;
    lggGammaG: number;
    lggGammaB: number;
    lggGainR: number;
    lggGainG: number;
    lggGainB: number;
    lggLumaOnly: number;
    lggMix: number;
    strobeRate: number;
    strobeDuty: number;
    strobeIntensity: number;
    strobeMode: number;
    strobeTintR: number;
    strobeTintG: number;
    strobeTintB: number;
    plasmaMix: number;
    plasmaScale: number;
    plasmaSpeed: number;
    plasmaPalette: number;
    plasmaSourceMix: number;
    sourceMix: number;
    halftoneMix: number;
    halftoneScale: number;
    halftoneAngle: number;
    halftoneDotGain: number;
    halftoneColorMode: number;
    cellSize: number;
    dotGain: number;
    colorMode: number;
    brightWeight: number;
    chromaFringe: number;
    tintR: number;
    tintG: number;
    tintB: number;
    toonMix: number;
    toonLevels: number;
    toonEdgeStrength: number;
    toonSaturation: number;
    toonEdgeThreshold: number;
    levels: number;
    edgeStrength: number;
    kuwaharaMix: number;
    kuwaharaRadius: number;
    kuwaharaEdgeSharpness: number;
    kuwaharaColorPunch: number;
    bokehRadius: number;
    bokehSamples: number;
    bokehBrightWeight: number;
    bokehThreshold: number;
    bokehChromaFringe: number;
    bokehShape: number;
    bokehRotation: number;
    bokehMix: number;
    bokehFocusMode: number;
    bokehFocusX: number;
    bokehFocusY: number;
    bokehFocusSize: number;
    bokehFocusFalloff: number;
    godRaysIntensity: number;
    godRaysDecay: number;
    godRaysExposure: number;
    godRaysDensity: number;
    godRaysThreshold: number;
    godRaysCenterX: number;
    godRaysCenterY: number;
    godRaysSamples: number;
    godRaysTintR: number;
    godRaysTintG: number;
    godRaysTintB: number;
    godRaysMix: number;
    dispAmount: number;
    dispScale: number;
    dispSpeed: number;
    dispMode: number;
    dispTurbulence: number;
    dispChromatic: number;
    polarMode: number;
    polarRotation: number;
    polarZoom: number;
    polarCenterX: number;
    polarCenterY: number;
    polarMix: number;
    phaseLabMode: number;
    phaseLabIntensity: number;
    phaseLabScale: number;
    phaseLabSpeed: number;
    phaseLabPhase: number;
    phaseLabMix: number;
    phaseLabColorGain: number;
    phaseLabSourceBleed: number;
    phaseLabEdgeBoost: number;
    phaseLabDistortion: number;
    phaseLabLineDensity: number;
    phaseLabPolarizerAngle: number;
    phaseLabSpectralShift: number;
    phaseLabFocus: number;
    dirtAmount: number;
    dirtScale: number;
    dirtThreshold: number;
    dirtTintWarmth: number;
    dirtScratches: number;
    dirtSpots: number;
    dirtMode: number;
    dirtAnimSpeed: number;
    diffAmount: number;
    diffRadius: number;
    diffThreshold: number;
    diffShadowLift: number;
    diffHighlightBloom: number;
    diffHaze: number;
    diffHazeWarmth: number;
    diffMix: number;
    compArtBlockSize: number;
    compArtQuality: number;
    compArtChromaSubsample: number;
    compArtBlockNoise: number;
    compArtMode: number;
    compArtMix: number;
    amount3: number;
    scanDriftIntensity: number;
    scanDriftFrequency: number;
    scanDriftSpeed: number;
    scanDriftWaveform: number;
    scanDriftChromaSplit: number;
    scanDriftChunkiness: number;
    tapeDropoutDensity: number;
    tapeDropoutLength: number;
    tapeDropoutColor: number;
    tapeDropoutSpeed: number;
    tapeDropoutNoise: number;
    tapeDropoutMix: number;
    causticsIntensity: number;
    causticsScale: number;
    causticsSpeed: number;
    causticsRefraction: number;
    causticsTintR: number;
    causticsTintG: number;
    causticsTintB: number;
    causticsMode: number;
    shockTriggerTime: number;
    shockSpeed: number;
    shockAmplitude: number;
    shockRingWidth: number;
    shockCenterX: number;
    shockCenterY: number;
    shockChromatic: number;
    shockMode: number;
    drosteZoom: number;
    drosteRotation: number;
    drosteIterations: number;
    drosteOffsetX: number;
    drosteOffsetY: number;
    drosteFrameSize: number;
    drosteMix: number;
    slitScanIntensity: number;
    slitScanMode: number;
    slitScanPattern: number;
    slitScanSpeed: number;
    slitScanChromaSplit: number;
    fractalWarpAmount: number;
    fractalWarpScale: number;
    fractalWarpOctaves: number;
    fractalWarpSpeed: number;
    fractalWarpChromatic: number;
    fractalWarpMode: number;
    fluidDistAmount: number;
    fluidDistScale: number;
    fluidDistSpeed: number;
    fluidDistTurbulence: number;
    fluidDistMode: number;
    wormholePullStrength: number;
    wormholeRotation: number;
    wormholeCenterX: number;
    wormholeCenterY: number;
    wormholeTwist: number;
    wormholeChromatic: number;
    wormholeAnimSpeed: number;
    vhsFdTracking: number;
    vhsFdHeadSwitch: number;
    vhsFdChromaBleed: number;
    vhsFdDropouts: number;
    vhsFdTapeNoise: number;
    vhsFdScanlines: number;
    vhsFdColorBleed: number;
    vhsFdSaturation: number;
    vhsFdTrackingJump: number;
    vhsFdMode: number;
    twContourCount: number;
    twContourWidth: number;
    twDisplacement: number;
    twChromaticEdge: number;
    twColorR: number;
    twColorG: number;
    twColorB: number;
    twShadowRidges: number;
    twMix: number;
    ssBPM: number;
    ssSteps: number;
    ssPattern: number;
    ssMode: number;
    ssIntensity: number;
    ssTintR: number;
    ssTintG: number;
    ssTintB: number;
    ssSwing: number;
    msShards: number;
    msShardSize: number;
    msRotation: number;
    msDelayAmount: number;
    msChromatic: number;
    msMode: number;
    rmMode: number;
    rmInkAmount: number;
    rmFluidEdges: number;
    rmTintR: number;
    rmTintG: number;
    rmTintB: number;
    rmBgR: number;
    rmBgG: number;
    rmBgB: number;
    rmMixOriginal: number;
    gqTileSize: number;
    gqShuffleAmount: number;
    gqRotateAmount: number;
    gqDelayAmount: number;
    gqChromaSplit: number;
    gqTriggerRate: number;
    gqMode: number;
    ptTearAmount: number;
    ptTearAngle: number;
    ptTearJitter: number;
    ptShiftBelow: number;
    ptOffsetX: number;
    ptOffsetY: number;
    ptTearGlow: number;
    ptMode: number;
    ppAmount: number;
    ppScale: number;
    ppLumaBias: number;
    ppCurl: number;
    ppShadow: number;
    ppBgR: number;
    ppBgG: number;
    ppBgB: number;
    ppMode: number;
    lgBlobs: number;
    lgBlobSize: number;
    lgRefraction: number;
    lgChromatic: number;
    lgSpecular: number;
    lgCausticAmount: number;
    lgSpeed: number;
    lgTintR: number;
    lgTintG: number;
    lgTintB: number;
    crystalScale: number;
    crystalRefraction: number;
    crystalSparkle: number;
    crystalEdgeGlow: number;
    crystalTintR: number;
    crystalTintG: number;
    crystalTintB: number;
    crystalMode: number;
    infMirrorIterations: number;
    infMirrorShrink: number;
    infMirrorRotation: number;
    infMirrorTintFade: number;
    infMirrorHueShift: number;
    infMirrorMode: number;
    infMirrorOffsetX: number;
    infMirrorOffsetY: number;
    tunnelSpeed: number;
    tunnelTwist: number;
    tunnelDepth: number;
    tunnelCenterX: number;
    tunnelCenterY: number;
    tunnelMode: number;
    tunnelChromatic: number;
    fogDensity: number;
    fogScale: number;
    fogSpeed: number;
    fogHeightFalloff: number;
    fogDepthSim: number;
    fogColorR: number;
    fogColorG: number;
    fogColorB: number;
    fogTurbulence: number;
    fogMode: number;
    weatherType: number;
    weatherDensity: number;
    weatherSpeed: number;
    weatherAngle: number;
    weatherSize: number;
    weatherFog: number;
    weatherColorR: number;
    weatherColorG: number;
    weatherColorB: number;
    partMode: number;
    partDensity: number;
    partSize: number;
    partSpeed: number;
    partTwinkle: number;
    partColorR: number;
    partColorG: number;
    partColorB: number;
    partBlend: number;
    glintIntensity: number;
    glintThreshold: number;
    glintLength: number;
    glintPoints: number;
    glintRotation: number;
    glintColorR: number;
    glintColorG: number;
    glintColorB: number;
    embRelStrength: number;
    embRelAngle: number;
    embRelHeight: number;
    embRelDetail: number;
    embRelSpecular: number;
    embRelColorPreserve: number;
    embRelAmbient: number;
    ntEdgeThreshold: number;
    ntTubeWidth: number;
    ntGlow: number;
    ntGlowRadius: number;
    ntTintR: number;
    ntTintG: number;
    ntTintB: number;
    ntChase: number;
    ntChaseSpeed: number;
    ntFlicker: number;
    ntBg: number;
    hsIntensity: number;
    hsScanFreq: number;
    hsScanSpeed: number;
    hsGridSpacing: number;
    hsRGBFlicker: number;
    hsBrokenBands: number;
    hsTintR: number;
    hsTintG: number;
    hsTintB: number;
    hsOpacityFlicker: number;
    hsEdgeGlow: number;
    lsMode: number;
    lsSpeed: number;
    lsBeamWidth: number;
    lsGlow: number;
    lsSparks: number;
    lsEraseAmount: number;
    lsTintR: number;
    lsTintG: number;
    lsTintB: number;
    lsReveal: number;
    lsPersistence: number;
    afIntensity: number;
    afRadius: number;
    afEdgeAmount: number;
    afLumaAmount: number;
    afAudioReact: number;
    afHueShift: number;
    afTintR: number;
    afTintG: number;
    afTintB: number;
    afMode: number;
    smokeAmount: number;
    smokeScale: number;
    smokeSpeed: number;
    smokeDirection: number;
    smokeEdgeFade: number;
    smokeColorR: number;
    smokeColorG: number;
    smokeColorB: number;
    smokeMode: number;
    clothAmplitude: number;
    clothFrequency: number;
    clothSpeed: number;
    clothThreadDensity: number;
    clothThreadDepth: number;
    clothShimmer: number;
    clothMode: number;
    hatchDensity: number;
    hatchAngle: number;
    hatchLineWidth: number;
    hatchContrast: number;
    hatchPaperR: number;
    hatchPaperG: number;
    hatchPaperB: number;
    hatchInkR: number;
    hatchInkG: number;
    hatchInkB: number;
    asciiCellSize: number;
    asciiContrast: number;
    asciiColorMix: number;
    asciiInvert: number;
    asciiMode: number;
    asciiTintR: number;
    asciiTintG: number;
    asciiTintB: number;
    caCellSize: number;
    caSurvivalLow: number;
    caSurvivalHigh: number;
    dcHorizonFade: number;
    lkHorizonFade: number;
    swHorizonFade: number;
    swTileScale: number;
    soHorizonFade: number;
    soTileScale: number;
    soGlowR: number;
    soGlowG: number;
    soGlowB: number;
    wtTileScale: number;
    wtSourceMix: number;
    psPersistence: number;
    recEchoMode: number;
    feedbackZoom: number;
    feedbackRotation: number;
    feedbackDecay: number;
    feedbackHueShift: number;
    feedbackMaskCenter: number;
    rdDiffusionA: number;
    rdDiffusionB: number;
    rdReseed: number;
    phaseLabMirrorRadius: number;
    phaseLabConeLift: number;
    phaseLabAudioReactive: number;
    phaseLabAudioDrive: number;
    audioLevel: number;
    audioBeat: number;
    vignetteColorR: number;
    vignetteColorG: number;
    vignetteColorB: number;
    vignetteBreathSpeed: number;
    halftoneMode: number;
    halftoneDotShape: number;
    halftoneDotSize: number;
    halftoneAngleC: number;
    halftoneAngleM: number;
    halftoneAngleY: number;
    halftoneAngleK: number;
    halftoneDrift: number;
    toonSteps: number;
    toonOutline: number;
    toonColorPop: number;
    toonRampSoftness: number;
    toonShadowBand: number;
    plasmaComplexity: number;
    plasmaMode: number;
    plasmaBlendMode: number;
    plasmaWarpAmount: number;
    plasmaAudioReact: number;
    embossNormalMode: number;
    embossMetallicness: number;
    outlineGlowFalloff: number;
    freezeBurst: number;
    glitchFreezeBurst: number;
    glitchSeed: number;
    gammaShadows: number;
    gammaMids: number;
    gammaHighlights: number;
    gammaMix: number;
    invertMode: number;
    invertThreshold: number;
    invertStrobeRate: number;
    invertAmount: number;
    posterizeDither: number;
    posterizeAnimSpeed: number;
    posterizePalette: number;
    blobColorMode: number;
    blobFixedColorR: number;
    blobFixedColorG: number;
    blobFixedColorB: number;
    blobMarkerSize: number;
    blobBlendMode: number;
    binDensity: number;
    binSpeed: number;
    binCellSize: number;
    binContrast: number;
    binBgMix: number;
    binColorR: number;
    binColorG: number;
    binColorB: number;
    matrixDensity: number;
    matrixSpeed: number;
    matrixCellSize: number;
    matrixTrailLength: number;
    matrixBgMix: number;
    matrixColorR: number;
    matrixColorG: number;
    matrixColorB: number;
    dmDotShape: number;
    dmDotSize: number;
    dmGap: number;
    dmPosterize: number;
    dmGlow: number;
    dmBgR: number;
    dmBgG: number;
    dmBgB: number;
    mosaicMode: number;
    mosaicTileSize: number;
    mosaicGrout: number;
    mosaicColorJitter: number;
    mosaicGroutR: number;
    mosaicGroutG: number;
    mosaicGroutB: number;
    geomMode: number;
    geomTiles: number;
    geomRotation: number;
    geomOffsetX: number;
    geomMix: number;
    comicInkStrength: number;
    comicInkThreshold: number;
    comicInkPosterize: number;
    comicInkHalftone: number;
    comicInkHalftoneSize: number;
    comicInkColorMix: number;
    comicInkR: number;
    comicInkG: number;
    comicInkB: number;
    watercolorBleed: number;
    watercolorEdgeDarken: number;
    watercolorWetness: number;
    watercolorGranulation: number;
    watercolorPaperTexture: number;
    watercolorPaperScale: number;
    watercolorPaperHue: number;
    oilPaintMode: number;
    oilPaintRadius: number;
    oilPaintIntensity: number;
    oilPaintBrushLength: number;
    oilPaintBristle: number;
    oilPaintColorPunch: number;
    oilPaintHighlight: number;
    noiseType: number;
    noiseMode: number;
    noiseAmount: number;
    noiseScale: number;
    noiseMono: number;
    noiseShadow: number;
    noiseMid: number;
    noiseHigh: number;
    noiseAnimSpeed: number;
    tcPalette: number;
    tcContourCount: number;
    tcContourWidth: number;
    tcContourGlow: number;
    tcTrackBlobs: number;
    tcIntensity: number;
    tcMix: number;
    param12: number;
    param13: number;
    param14: number;
    param15: number;
    caBirthThreshold: number;
    caColorR: number;
    caColorG: number;
    caColorB: number;
    caMode: number;
    caMix: number;
    sptTunnelDepth: number;
    sptPrismSpread: number;
    sptRotation: number;
    sptSpeed: number;
    sptSlices: number;
    sptFade: number;
    ledVoxelSize: number;
    ledDepthPulse: number;
    ledDepthSpeed: number;
    ledPosterize: number;
    ledGlow: number;
    ledPerspective: number;
    ledMode: number;
    ledBgR: number;
    ledBgG: number;
    ledBgB: number;
    asbIntensity: number;
    asbBloomThreshold: number;
    asbBloomRadius: number;
    asbShockSpeed: number;
    asbShockAmplitude: number;
    asbChromaSplit: number;
    asbStrobeAmount: number;
    asbTintR: number;
    asbTintG: number;
    asbTintB: number;
    asbAudioGate: number;
    afrMix: number;
    afrZoom: number;
    afrRotation: number;
    afrDecay: number;
    afrHueShift: number;
    afrMaskCenter: number;
    afrChromaSplit: number;
    afrOffsetX: number;
    afrOffsetY: number;
    afrMode: number;
    clgIntensity: number;
    clgGridDensity: number;
    clgPerspective: number;
    clgSpeed: number;
    clgIntersectionGlow: number;
    clgLineWidth: number;
    clgTintR: number;
    clgTintG: number;
    clgTintB: number;
    clgAudioReact: number;
    clgMode: number;
    geExposure: number;
    geDecay: number;
    geHueShiftPerFrame: number;
    geIntensity: number;
    geMode: number;
    geClamp: number;
    ddBloomAmount: number;
    ddBloomRadius: number;
    ddHalation: number;
    ddChromaticBlur: number;
    ddPastelRolloff: number;
    ddShadowLift: number;
    ddSoftness: number;
    ddTintR: number;
    ddTintG: number;
    ddTintB: number;
    ghostOpacity: number;
    ghostOffsetX: number;
    ghostOffsetY: number;
    ghostMirror: number;
    ghostTintR: number;
    ghostTintG: number;
    ghostTintB: number;
    ghostBlend: number;
    dpDepthStrength: number;
    dpPushIn: number;
    dpLayers: number;
    dpChromatic: number;
    dpDepthBoost: number;
    dpMode: number;
    dpPanX: number;
    dpPanY: number;
    psGravity: number;
    psTurbulence: number;
    psThreshold: number;
    psMode: number;
    psReplenish: number;
    psChromaSplit: number;
    psGrainSize: number;
    pcdDissolve: number;
    pcdDotSize: number;
    pcdScatterRadius: number;
    pcdAttract: number;
    pcdTurbulence: number;
    pcdMode: number;
    pcdBgR: number;
    pcdBgG: number;
    pcdBgB: number;
    pcdHueShift: number;
    spinSpeed: number;
    terrainMode: number;
    terrainHeight: number;
    terrainCamHeight: number;
    terrainSpeed: number;
    terrainFog: number;
    terrainYaw: number;
    terrainPitch: number;
    terrainRoll: number;
    terrainFogR: number;
    terrainFogG: number;
    terrainFogB: number;
    terrainHorizonFade: number;
    terrainSourceMix: number;
    wtShape: number;
    wtHeight: number;
    wtRotateX: number;
    wtRotateY: number;
    wtAutoRotate: number;
    wtCamDistance: number;
    wtSpecular: number;
    wtAmbient: number;
    wtFogDistance: number;
    wtFogR: number;
    wtFogG: number;
    wtFogB: number;
    wtHorizonFade: number;
    soRadius: number;
    soHeight: number;
    soLatCount: number;
    soLonCount: number;
    soDiagCount: number;
    soSlope: number;
    soWidth: number;
    soSpin: number;
    soTilt: number;
    soFlow: number;
    soIntensity: number;
    soGlow: number;
    swRadius: number;
    swHeight: number;
    swMeridians: number;
    swParallels: number;
    swWidth: number;
    swSpin: number;
    swTilt: number;
    swIntensity: number;
    swHaloGlow: number;
    swColorR: number;
    swColorG: number;
    swColorB: number;
    swFillSource: number;
    vccGridSize: number;
    vccCubeSize: number;
    vccSpacing: number;
    vccHeight: number;
    vccSpin: number;
    vccTilt: number;
    vccCamDistance: number;
    vccSpecular: number;
    vccAmbient: number;
    vccHorizonFade: number;
    vccBgR: number;
    vccBgG: number;
    vccBgB: number;
    mlMajorR: number;
    mlRibbonW: number;
    mlTwists: number;
    mlSpin: number;
    mlTilt: number;
    mlLineDensity: number;
    mlLineWidth: number;
    mlIntensity: number;
    mlLineR: number;
    mlLineG: number;
    mlLineB: number;
    mlHorizonFade: number;
    csfShardCount: number;
    csfShardSize: number;
    csfSpread: number;
    csfChromaEdge: number;
    csfRefraction: number;
    csfSpin: number;
    csfIntensity: number;
    csfTintR: number;
    csfTintG: number;
    csfTintB: number;
    csfHorizonFade: number;
    tlTubeCount: number;
    tlTubeRadius: number;
    tlSpread: number;
    tlSpin: number;
    tlTilt: number;
    tlTwist: number;
    tlIntensity: number;
    tlRimR: number;
    tlRimG: number;
    tlRimB: number;
    tlHorizonFade: number;
    dmbRadius: number;
    dmbFacetCount: number;
    dmbSpin: number;
    dmbTilt: number;
    dmbChaseSpeed: number;
    dmbChaseHueWidth: number;
    dmbSparkle: number;
    dmbIntensity: number;
    dmbHighlightR: number;
    dmbHighlightG: number;
    dmbHighlightB: number;
    dmbHorizonFade: number;
    lkRatioX: number;
    lkRatioY: number;
    lkRatioZ: number;
    lkPhaseX: number;
    lkPhaseY: number;
    lkTubeRadius: number;
    lkScale: number;
    lkSpin: number;
    lkTilt: number;
    lkIntensity: number;
    lkTubeR: number;
    lkTubeG: number;
    lkTubeB: number;
    hpsHelices: number;
    hpsHelixRadius: number;
    hpsTurns: number;
    hpsHeight: number;
    hpsTubeRadius: number;
    hpsRiseSpeed: number;
    hpsSpin: number;
    hpsTilt: number;
    hpsIntensity: number;
    hpsTintR: number;
    hpsTintG: number;
    hpsTintB: number;
    hpsHorizonFade: number;
    dcMajorR: number;
    dcMinorR: number;
    dcStarCount: number;
    dcStarSize: number;
    dcSpin: number;
    dcTilt: number;
    dcTintIntensity: number;
    dcTorusR: number;
    dcTorusG: number;
    dcTorusB: number;
    dcStarR: number;
    dcStarG: number;
    dcStarB: number;
    geomProTileCount: number;
    geomProFlipRange: number;
    geomProSpeed: number;
    geomProGap: number;
    motionTrailsLength: number;
    motionTrailsAngle: number;
    motionTrailsSamples: number;
    motionTrailsFalloff: number;
    motionTrailsChromaSplit: number;
    motionTrailsMode: number;
    echoCount: number;
    echoOffsetX: number;
    echoOffsetY: number;
    echoDecay: number;
    echoHueShift: number;
    echoMode: number;
    lightPaintIntensity: number;
    lightPaintThreshold: number;
    lightPaintTrailLength: number;
    lightPaintFlowAngle: number;
    lightPaintFlowScale: number;
    lightPaintChromaShift: number;
    lightPaintTintR: number;
    lightPaintTintG: number;
    lightPaintTintB: number;
    recEchoDepth: number;
    recEchoZoom: number;
    recEchoRotation: number;
    recEchoOpacity: number;
    recEchoHueShift: number;
    recEchoOffsetX: number;
    recEchoOffsetY: number;
    ofdmIntensity: number;
    ofdmMotionScale: number;
    ofdmPersistence: number;
    ofdmChromaSplit: number;
    ofdmBlockSize: number;
    ofdmFreeze: number;
    ofdmMode: number;
    dripLength: number;
    dripColumns: number;
    dripSpeed: number;
    dripWobble: number;
    dripGloss: number;
    dripStreak: number;
    inkAmount: number;
    inkScale: number;
    inkSpeed: number;
    inkAngle: number;
    inkStream: number;
    inkBleed: number;
    inkPigment: number;
    inkMix: number;
    bcIntensity: number;
    bcSpeed: number;
    bcBlockSize: number;
    bcSmear: number;
    bcRun: number;
    bcColorFault: number;
    bcMotion: number;
    bcAudioReact: number;
    bcMix: number;
    bcSeed: number;
    dbIntensity: number;
    dbSpeed: number;
    dbStride: number;
    dbBandSize: number;
    dbChannelSlip: number;
    dbBitCrush: number;
    dbAudioReact: number;
    dbMix: number;
    dbSeed: number;
    fftFlowScale: number;
    fftTrailLength: number;
    fftSamples: number;
    fftSpeed: number;
    fftChromaSplit: number;
    fftContrast: number;
    fftMode: number;
    fftColorCycle: number;
    rdFeedRate: number;
    rdKillRate: number;
    rdPatternScale: number;
    rdLumaMask: number;
    rdMode: number;
    rdColorR: number;
    rdColorG: number;
    rdColorB: number;
    rdMix: number;
  }>;
  clear?: boolean;
  seq?: number;
}

export interface NativeEffectPassChainPass {
  effect: NativeEffectPassId;
  amount?: number;
  mix?: number;
  params?: NativeEffectPassOptions['params'];
}

export interface NativeEffectPassChainOptions extends Omit<NativeEffectPassOptions, 'effect' | 'amount' | 'mix' | 'params'> {
  effects: NativeEffectPassChainPass[];
  intermediatePrefix?: string;
}

export interface NativeEffectPassGraph {
  effect: NativeEffectPassId;
  effects?: NativeEffectPassId[];
  config: {
    buffers: Array<Record<string, unknown>>;
    passes: unknown[];
    readbacks: string[];
    render_passes: Array<Record<string, unknown>>;
  };
}

export type NativeEffectPassPrecompileCommand = {
  type: 'precompile_shader';
  shader_id: string;
  stage: string;
  entry: string;
  source: string;
};

export const NATIVE_EFFECT_PASS_SHADER_ID = 'effect-pass/render';

export const NATIVE_EFFECT_PASS_MANIFEST: NativeEffectPassManifestEntry[] = [
  { id: 'invert', code: 1, defaultAmount: 1, amountMin: 0, amountMax: 1 },
  { id: 'grayscale', code: 2, defaultAmount: 1, amountMin: 0, amountMax: 1 },
  { id: 'brightness', code: 3, defaultAmount: 1, amountMin: 0, amountMax: 4 },
  { id: 'contrast', code: 4, defaultAmount: 1, amountMin: 0, amountMax: 4 },
  { id: 'gamma', code: 5, defaultAmount: 1, amountMin: 0.1, amountMax: 4 },
  { id: 'saturation', code: 6, defaultAmount: 1, amountMin: 0, amountMax: 4 },
  { id: 'hue', code: 7, defaultAmount: 0, amountMin: -1, amountMax: 1 },
  { id: 'posterize', code: 8, defaultAmount: 6, amountMin: 2, amountMax: 32 },
  { id: 'noise', code: 9, defaultAmount: 0.25, amountMin: 0, amountMax: 1 },
  { id: 'pixelate', code: 10, defaultAmount: 8, amountMin: 1, amountMax: 128 },
  { id: 'vignette', code: 11, defaultAmount: 0.8, amountMin: 0, amountMax: 2 },
  { id: 'rgb-shift', code: 12, defaultAmount: 5, amountMin: 0, amountMax: 80 },
  { id: 'scanlines', code: 13, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'blur', code: 14, defaultAmount: 5, amountMin: 0, amountMax: 48 },
  { id: 'chromatic-aberration', code: 15, defaultAmount: 0.4, amountMin: 0, amountMax: 3 },
  { id: 'glitch', code: 16, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'exposure', code: 17, defaultAmount: 0, amountMin: -4, amountMax: 4 },
  { id: 'vibrance', code: 18, defaultAmount: 0.3, amountMin: -1, amountMax: 2 },
  { id: 'temperature-tint', code: 19, defaultAmount: 0, amountMin: -1, amountMax: 1 },
  { id: 'sharpen', code: 20, defaultAmount: 0.5, amountMin: 0, amountMax: 3 },
  { id: 'directional-blur', code: 21, defaultAmount: 0.25, amountMin: 0, amountMax: 1 },
  { id: 'zoom-blur', code: 22, defaultAmount: 0.25, amountMin: 0, amountMax: 1 },
  { id: 'radial-blur', code: 23, defaultAmount: 0.25, amountMin: 0, amountMax: 1 },
  { id: 'kaleidoscope', code: 24, defaultAmount: 1, amountMin: 0, amountMax: 1 },
  { id: 'mirror', code: 25, defaultAmount: 1, amountMin: 0, amountMax: 1 },
  { id: 'chroma-key', code: 26, defaultAmount: 0.25, amountMin: 0, amountMax: 1 },
  { id: 'luma-key', code: 27, defaultAmount: 0.4, amountMin: 0, amountMax: 1 },
  { id: 'difference-key', code: 28, defaultAmount: 0.3, amountMin: 0, amountMax: 1 },
  { id: 'erode', code: 29, defaultAmount: 2, amountMin: 1, amountMax: 8 },
  { id: 'dilate', code: 30, defaultAmount: 2, amountMin: 1, amountMax: 8 },
  { id: 'wave', code: 31, defaultAmount: 10, amountMin: 0, amountMax: 50 },
  { id: 'fisheye', code: 32, defaultAmount: 0.5, amountMin: -1, amountMax: 1 },
  { id: 'lens-distortion', code: 33, defaultAmount: 0.4, amountMin: -1, amountMax: 1 },
  { id: 'twirl', code: 34, defaultAmount: 1.5, amountMin: -6.28319, amountMax: 6.28319 },
  { id: 'pinch-bulge', code: 35, defaultAmount: 0.4, amountMin: -1, amountMax: 1 },
  { id: 'edge-detect', code: 36, defaultAmount: 0.1, amountMin: 0, amountMax: 1 },
  { id: 'film-grain', code: 37, defaultAmount: 0.3, amountMin: 0, amountMax: 1 },
  { id: 'filmic-tonemap', code: 38, defaultAmount: 1, amountMin: 0, amountMax: 1 },
  { id: 'bloom', code: 39, defaultAmount: 0.6, amountMin: 0, amountMax: 1 },
  { id: 'colorama', code: 40, defaultAmount: 1, amountMin: 0, amountMax: 1 },
  { id: 'edge-feather', code: 41, defaultAmount: 1, amountMin: 0, amountMax: 1 },
  { id: 'dither', code: 42, defaultAmount: 1, amountMin: 0, amountMax: 1 },
  { id: 'outline', code: 43, defaultAmount: 2, amountMin: 0, amountMax: 12 },
  { id: 'emboss', code: 44, defaultAmount: 1, amountMin: 0, amountMax: 2 },
  { id: 'crt', code: 45, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'thermal', code: 46, defaultAmount: 1, amountMin: 0.05, amountMax: 2 },
  { id: 'night-vision', code: 47, defaultAmount: 1.5, amountMin: 0, amountMax: 2 },
  { id: 'blob-track', code: 48, defaultAmount: 0.8, amountMin: 0, amountMax: 1 },
  { id: 'blob-contour', code: 49, defaultAmount: 0.7, amountMin: 0, amountMax: 1 },
  { id: 'blob-heatmap', code: 50, defaultAmount: 0.85, amountMin: 0, amountMax: 1 },
  { id: 'tilt-shift', code: 51, defaultAmount: 1, amountMin: 0, amountMax: 1 },
  { id: 'halation', code: 52, defaultAmount: 0.6, amountMin: 0, amountMax: 2 },
  { id: 'anamorphic-streak', code: 53, defaultAmount: 0.6, amountMin: 0, amountMax: 2 },
  { id: 'heat-haze', code: 54, defaultAmount: 0.4, amountMin: 0, amountMax: 1 },
  { id: 'curves', code: 55, defaultAmount: 1, amountMin: 0, amountMax: 1 },
  { id: 'selective-color', code: 56, defaultAmount: 1, amountMin: 0, amountMax: 1 },
  { id: 'false-color', code: 57, defaultAmount: 1, amountMin: 0, amountMax: 1 },
  { id: 'shadow-recovery', code: 58, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'highlight-rolloff', code: 59, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'color-balance', code: 60, defaultAmount: 1, amountMin: 0, amountMax: 1 },
  { id: 'lift-gamma-gain', code: 61, defaultAmount: 1, amountMin: 0, amountMax: 1 },
  { id: 'strobe-flash', code: 62, defaultAmount: 1, amountMin: 0, amountMax: 2 },
  { id: 'fm-scanlines', code: 63, defaultAmount: 1, amountMin: 0, amountMax: 1 },
  { id: 'vhs', code: 64, defaultAmount: 1, amountMin: 0, amountMax: 1 },
  { id: 'plasma', code: 65, defaultAmount: 0.85, amountMin: 0, amountMax: 1 },
  { id: 'halftone', code: 66, defaultAmount: 0.9, amountMin: 0, amountMax: 1 },
  { id: 'toon', code: 67, defaultAmount: 0.85, amountMin: 0, amountMax: 1 },
  { id: 'kuwahara', code: 68, defaultAmount: 1, amountMin: 0, amountMax: 1 },
  { id: 'defocus-bokeh', code: 69, defaultAmount: 12, amountMin: 0, amountMax: 30 },
  { id: 'god-rays', code: 70, defaultAmount: 0.7, amountMin: 0, amountMax: 2 },
  { id: 'displacement', code: 71, defaultAmount: 0.4, amountMin: 0, amountMax: 1 },
  { id: 'polar-transform', code: 72, defaultAmount: 1, amountMin: 0, amountMax: 1 },
  { id: 'oil-paint', code: 73, defaultAmount: 4, amountMin: 1, amountMax: 8 },
  { id: 'watercolor', code: 74, defaultAmount: 0.6, amountMin: 0, amountMax: 1.5 },
  { id: 'comic-ink', code: 75, defaultAmount: 1, amountMin: 0.2, amountMax: 3 },
  { id: 'crosshatch', code: 76, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'linocut', code: 77, defaultAmount: 1, amountMin: 0.2, amountMax: 1.6 },
  { id: 'dot-matrix', code: 78, defaultAmount: 8, amountMin: 0, amountMax: 16 },
  { id: 'ascii', code: 79, defaultAmount: 8, amountMin: 0, amountMax: 15 },
  { id: 'matrix-rain', code: 80, defaultAmount: 0.6, amountMin: 0, amountMax: 1.5 },
  { id: 'binary-code', code: 81, defaultAmount: 8, amountMin: 0, amountMax: 16 },
  { id: 'block-mosaic', code: 82, defaultAmount: 10, amountMin: 0, amountMax: 17 },
  { id: 'number-grid', code: 83, defaultAmount: 8, amountMin: 0, amountMax: 14 },
  { id: 'braille-pattern', code: 84, defaultAmount: 8, amountMin: 0, amountMax: 15 },
  { id: 'circuit-board', code: 85, defaultAmount: 6, amountMin: 0, amountMax: 11 },
  { id: 'stained-glass', code: 86, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'woven-fabric', code: 87, defaultAmount: 8, amountMin: 0, amountMax: 15 },
  { id: 'mosaic-tile', code: 88, defaultAmount: 15, amountMin: 0, amountMax: 17 },
  { id: 'neon-outline', code: 89, defaultAmount: 1, amountMin: 0, amountMax: 3 },
  { id: 'topo-map', code: 90, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'led-wall', code: 91, defaultAmount: 5, amountMin: 0, amountMax: 20 },
  { id: 'hex-grid', code: 92, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'geometric-tile', code: 93, defaultAmount: 0.4, amountMin: 0, amountMax: 1 },
  { id: 'spiral-tile', code: 94, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'voronoi-shatter', code: 95, defaultAmount: 0.6, amountMin: 0, amountMax: 1 },
  { id: 'thermal-contour', code: 96, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'phase-lab', code: 97, defaultAmount: 1.35, amountMin: 0, amountMax: 4 },
  { id: 'lens-dirt', code: 98, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'diffusion-promist', code: 99, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'compression-artifacts', code: 100, defaultAmount: 1, amountMin: 0, amountMax: 1 },
  { id: 'datamosh-lite', code: 101, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'scanline-drift', code: 102, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'tape-dropout', code: 103, defaultAmount: 0.4, amountMin: 0, amountMax: 1 },
  { id: 'ripple-caustics', code: 104, defaultAmount: 0.6, amountMin: 0, amountMax: 2 },
  { id: 'shockwave', code: 105, defaultAmount: 0.06, amountMin: 0, amountMax: 0.2 },
  { id: 'droste-recursive', code: 106, defaultAmount: 1.5, amountMin: 1.05, amountMax: 3 },
  { id: 'slit-scan', code: 107, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'fractal-warp', code: 108, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'fluid-distort', code: 109, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'wormhole', code: 110, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'vhs-full-deck', code: 111, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'topo-warp', code: 112, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'strobe-sequencer', code: 113, defaultAmount: 1, amountMin: 0, amountMax: 2 },
  { id: 'mirror-shards', code: 114, defaultAmount: 0.2, amountMin: 0.05, amountMax: 0.5 },
  { id: 'rorschach-mirror', code: 115, defaultAmount: 0.4, amountMin: 0, amountMax: 1 },
  { id: 'glitch-quilt', code: 116, defaultAmount: 0.4, amountMin: 0, amountMax: 1 },
  { id: 'poster-tear', code: 117, defaultAmount: 0.3, amountMin: 0, amountMax: 1 },
  { id: 'paint-peel', code: 118, defaultAmount: 0.3, amountMin: 0, amountMax: 1 },
  { id: 'liquid-glass', code: 119, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'crystal-refract', code: 120, defaultAmount: 0.4, amountMin: 0, amountMax: 1 },
  { id: 'infinite-mirror', code: 121, defaultAmount: 0.8, amountMin: 0.5, amountMax: 0.95 },
  { id: 'tunnel-flight', code: 122, defaultAmount: 1, amountMin: 0, amountMax: 3 },
  { id: 'volumetric-fog-overlay', code: 123, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'rain-fog-snow-overlay', code: 124, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'particle-overlay-fx', code: 125, defaultAmount: 0.4, amountMin: 0, amountMax: 1 },
  { id: 'glint-starburst', code: 126, defaultAmount: 0.7, amountMin: 0, amountMax: 2 },
  { id: 'emboss-relight', code: 127, defaultAmount: 1, amountMin: 0, amountMax: 3 },
  { id: 'pixel-sort', code: 128, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'neon-tube-trace', code: 129, defaultAmount: 1, amountMin: 0, amountMax: 2 },
  { id: 'hologram-scan', code: 130, defaultAmount: 0.7, amountMin: 0, amountMax: 1 },
  { id: 'laser-slice', code: 131, defaultAmount: 1.2, amountMin: 0, amountMax: 2 },
  { id: 'aura-field', code: 132, defaultAmount: 1, amountMin: 0, amountMax: 2 },
  { id: 'smoke-disintegrate', code: 133, defaultAmount: 0.4, amountMin: 0, amountMax: 1 },
  { id: 'shimmer-cloth', code: 134, defaultAmount: 0.3, amountMin: 0, amountMax: 1 },
  { id: 'cellular-automata-burn', code: 135, defaultAmount: 0.7, amountMin: 0, amountMax: 1 },
  { id: 'spectral-prism-tunnel', code: 136, defaultAmount: 1, amountMin: 0, amountMax: 2 },
  { id: 'led-volume', code: 137, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'audio-shock-bloom', code: 138, defaultAmount: 1, amountMin: 0, amountMax: 2 },
  { id: 'analog-feedback-rack', code: 139, defaultAmount: 0.7, amountMin: 0, amountMax: 1 },
  { id: 'club-laser-grid', code: 140, defaultAmount: 1, amountMin: 0, amountMax: 2 },
  { id: 'ghost-exposure', code: 141, defaultAmount: 0.3, amountMin: 0, amountMax: 1 },
  { id: 'dream-diffusion', code: 142, defaultAmount: 1.2, amountMin: 0, amountMax: 2 },
  { id: 'ghost-double', code: 143, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'depth-parallax', code: 144, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'pixel-sand', code: 145, defaultAmount: 1, amountMin: 0, amountMax: 2 },
  { id: 'point-cloud-dissolve', code: 146, defaultAmount: 0, amountMin: 0, amountMax: 1 },
  { id: 'explode3-d', code: 147, defaultAmount: 0.3, amountMin: 0, amountMax: 2 },
  { id: 'terrain3-d', code: 148, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'wrapped-terrain', code: 149, defaultAmount: 0.4, amountMin: 0, amountMax: 1 },
  { id: 'string-orb', code: 150, defaultAmount: 1, amountMin: 0, amountMax: 2 },
  { id: 'sphere-wireframe', code: 151, defaultAmount: 1.2, amountMin: 0, amountMax: 2 },
  { id: 'voxel-cube-cluster', code: 152, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'mobius-lattice', code: 153, defaultAmount: 1, amountMin: 0, amountMax: 2 },
  { id: 'crystal-shard-field', code: 154, defaultAmount: 1, amountMin: 0, amountMax: 2 },
  { id: 'tube-lattice', code: 155, defaultAmount: 1, amountMin: 0, amountMax: 2 },
  { id: 'disco-mirror-ball', code: 156, defaultAmount: 1.2, amountMin: 0, amountMax: 2 },
  { id: 'lissajous-knot', code: 157, defaultAmount: 1, amountMin: 0, amountMax: 2 },
  { id: 'helix-particle-stream', code: 158, defaultAmount: 1, amountMin: 0, amountMax: 2 },
  { id: 'donut-constellation', code: 159, defaultAmount: 1, amountMin: 0, amountMax: 2 },
  { id: 'sphere-project', code: 160, defaultAmount: 0.8, amountMin: 0, amountMax: 1 },
  { id: 'cube-project', code: 161, defaultAmount: 0.6, amountMin: 0, amountMax: 1 },
  { id: 'cylinder-wrap', code: 162, defaultAmount: 0.8, amountMin: 0, amountMax: 1 },
  { id: 'torus-tunnel', code: 163, defaultAmount: 0.8, amountMin: 0, amountMax: 1 },
  { id: 'diamond-gem', code: 164, defaultAmount: 0.8, amountMin: 0, amountMax: 1 },
  { id: 'shatter3-d', code: 165, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'mobius-strip', code: 166, defaultAmount: 0.8, amountMin: 0, amountMax: 1 },
  { id: 'voxel-displace', code: 167, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'wave-surface', code: 168, defaultAmount: 0.4, amountMin: 0, amountMax: 1 },
  { id: 'prism-split', code: 169, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'origami-fold', code: 170, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'mirror-room', code: 171, defaultAmount: 0.8, amountMin: 0, amountMax: 1 },
  { id: 'geometric-tile-pro', code: 172, defaultAmount: 0.4, amountMin: 0, amountMax: 1 },
  { id: 'shingle-stack', code: 173, defaultAmount: 0.8, amountMin: 0, amountMax: 1 },
  { id: 'time-smear', code: 174, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'chronophoto', code: 175, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'optical-flow-datamosh', code: 176, defaultAmount: 0.7, amountMin: 0, amountMax: 1 },
  { id: 'flow-field-trails', code: 177, defaultAmount: 0.4, amountMin: 0, amountMax: 1 },
  { id: 'reaction-diffusion', code: 178, defaultAmount: 0.6, amountMin: 0, amountMax: 1 },
  { id: 'feedback-zoom', code: 179, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'motion-trails', code: 180, defaultAmount: 0.4, amountMin: 0, amountMax: 1 },
  { id: 'echo-repeat', code: 181, defaultAmount: 0.7, amountMin: 0.05, amountMax: 0.95 },
  { id: 'light-paint', code: 182, defaultAmount: 0.7, amountMin: 0, amountMax: 2 },
  { id: 'recursive-echo', code: 183, defaultAmount: 0.6, amountMin: 0.05, amountMax: 0.95 },
  { id: 'cube-lut', code: 184, defaultAmount: 1, amountMin: 0, amountMax: 1 },
  { id: 'paint-drip', code: 185, defaultAmount: 0.35, amountMin: 0, amountMax: 1 },
  { id: 'ink-flow', code: 186, defaultAmount: 0.5, amountMin: 0, amountMax: 1 },
  { id: 'block-corrupt', code: 187, defaultAmount: 0.55, amountMin: 0, amountMax: 1 },
  { id: 'data-bend', code: 188, defaultAmount: 0.6, amountMin: 0, amountMax: 1 },
];

const NATIVE_EFFECT_PASS_BY_ID = new Map(
  NATIVE_EFFECT_PASS_MANIFEST.map((entry) => [entry.id, entry]),
);

export function getNativeEffectPassShaderSource() {
  return {
    shaderId: NATIVE_EFFECT_PASS_SHADER_ID,
    stage: 'render',
    entry: 'fs_effect',
    source: NATIVE_EFFECT_PASS_WGSL,
  };
}

export function buildNativeEffectPassPrecompileCommands(): NativeEffectPassPrecompileCommand[] {
  const source = getNativeEffectPassShaderSource();
  return [{
    type: 'precompile_shader',
    shader_id: source.shaderId,
    stage: source.stage,
    entry: source.entry,
    source: source.source,
  }, buildNativeCubeLutPrecompileCommand()];
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

/** A per-instance effect seed as the shader reads it: a whole number
 *  0..2^24-1 (exact in f32); missing or invalid is 0. */
export function nativeEffectSeed(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(16777215, Math.round(n));
}

function safeGraphId(value: string): string {
  return String(value || 'effect').replace(/[^a-zA-Z0-9:_-]+/g, '_').slice(0, 180);
}

function blobFlagBits(params: NativeEffectPassOptions['params'], defaults: {
  showCoords: number;
  showBBox: number;
  showCenter: number;
}): number {
  if (!params) return defaults.showCoords + defaults.showBBox * 2 + defaults.showCenter * 4;
  const explicit = Number(params.blobFlags);
  if (Number.isFinite(explicit)) return Math.max(0, Math.min(7, Math.round(explicit)));
  const showCoords = clampNumber(params.blobShowCoords, 0, 1, defaults.showCoords) >= 0.5 ? 1 : 0;
  const showBBox = clampNumber(params.blobShowBBox, 0, 1, defaults.showBBox) >= 0.5 ? 1 : 0;
  const showCenter = clampNumber(params.blobShowCenter, 0, 1, defaults.showCenter) >= 0.5 ? 1 : 0;
  return showCoords + showBBox * 2 + showCenter * 4;
}

export function nativeEffectPassManifestEntry(effect: NativeEffectPassId): NativeEffectPassManifestEntry {
  const entry = NATIVE_EFFECT_PASS_BY_ID.get(effect);
  if (!entry) throw new Error(`Unsupported native effect pass: ${effect}`);
  return entry;
}

export function packNativeEffectPassUniforms(options: NativeEffectPassOptions): number[] {
  const manifest = nativeEffectPassManifestEntry(options.effect);
  const width = Math.max(1, Math.round(options.width ?? 1920));
  const height = Math.max(1, Math.round(options.height ?? 1080));
  const time = Number.isFinite(options.time) ? Number(options.time) : 0;
  const frameDelta = Number.isFinite(options.frameDelta) ? Number(options.frameDelta) : 1 / 60;
  let amount = clampNumber(
    options.amount ?? manifest.defaultAmount,
    manifest.amountMin,
    manifest.amountMax,
    manifest.defaultAmount,
  );
  let mix = clampNumber(options.mix ?? 1, 0, 1, 1);
  const frameIndex = Math.max(0, Math.round(options.frameIndex ?? 0));
  const params = options.params ?? {};
  let param0 = clampNumber(params.scale ?? params.param0 ?? params.mode ?? 0.42, 0, 64, 0.42);
  let param1 = clampNumber(params.seed ?? params.param1 ?? params.gridLines ?? 0, -100000, 100000, 0);
  let param2 = clampNumber(params.param2 ?? params.animSpeed ?? 0, -100000, 100000, 0);
  let param3 = clampNumber(params.param3 ?? params.animAmount ?? 0, -100000, 100000, 0);
  let param4 = clampNumber(params.param4 ?? params.centerX ?? 0, -100000, 100000, 0);
  let param5 = clampNumber(params.param5 ?? params.centerY ?? 0, -100000, 100000, 0);
  let param6 = clampNumber(params.param6 ?? params.tintAmount ?? 0, -100000, 100000, 0);
  let param7 = clampNumber(params.param7 ?? params.breathing ?? 0, -100000, 100000, 0);
  let param8 = clampNumber(params.param8 ?? 0, -100000, 100000, 0);
  let param9 = clampNumber(params.param9 ?? 0, -100000, 100000, 0);
  let param10 = clampNumber(params.param10 ?? 0, -100000, 100000, 0);
  let param11 = clampNumber(params.param11 ?? 0, -100000, 100000, 0);
  let param12 = clampNumber(params.param12 ?? 0, -100000, 100000, 0);
  let param13 = clampNumber(params.param13 ?? 0, -100000, 100000, 0);
  let param14 = clampNumber(params.param14 ?? 0, -100000, 100000, 0);
  let param15 = clampNumber(params.param15 ?? 0, -100000, 100000, 0);

  if (options.effect === 'crosshatch') {
    // effectUX vocabulary (hatch*). Params previously died in the generic
    // slot guesses below while the shader ignored slots entirely.
    param0 = clampNumber(params.hatchDensity ?? params.param0, 0.1, 2, 1);
    param1 = clampNumber(params.hatchAngle ?? params.param1, 0, 180, 30);
    param2 = clampNumber(params.hatchLineWidth ?? params.param2, 0.5, 4, 1);
    param3 = clampNumber(params.hatchContrast ?? params.param3, 0, 2, 1);
    param4 = clampNumber(params.hatchPaperR ?? params.param4, 0, 1, 0.95);
    param5 = clampNumber(params.hatchPaperG ?? params.param5, 0, 1, 0.93);
    param6 = clampNumber(params.hatchPaperB ?? params.param6, 0, 1, 0.88);
    param7 = clampNumber(params.hatchInkR ?? params.param7, 0, 1, 0.1);
    param8 = clampNumber(params.hatchInkG ?? params.param8, 0, 1, 0.1);
    param9 = clampNumber(params.hatchInkB ?? params.param9, 0, 1, 0.1);
  } else if (
    options.effect === 'linocut' ||
    options.effect === 'topo-map' ||
    options.effect === 'led-wall' ||
    options.effect === 'hex-grid' ||
    options.effect === 'number-grid' ||
    options.effect === 'spiral-tile' ||
    options.effect === 'voronoi-shatter' ||
    options.effect === 'stained-glass'
  ) {
    // Generic-family stylize effects share one UI vocabulary
    // (amount2/amount3/threshold/angle/center/color — same slots the WebGL
    // uniforms used). One mapping here means each shader upgrade
    // immediately sees its params. The family's main `amount` slider rides
    // the passthru params rather than the descriptor amount, so fold it
    // into the amount slot here.
    amount = clampNumber(
      params.amount ?? amount,
      manifest.amountMin,
      manifest.amountMax,
      manifest.defaultAmount,
    );
    param0 = clampNumber(params.amount2 ?? params.param0, 0, 1, 0.5);
    param1 = clampNumber(params.amount3 ?? params.param1, 0, 1, 0.5);
    param2 = clampNumber(params.threshold ?? params.param2, 0, 1, 0.5);
    param3 = clampNumber(params.angle ?? params.param3, -360, 360, 0);
    param4 = clampNumber(params.centerX ?? params.param4, 0, 1, 0.5);
    param5 = clampNumber(params.centerY ?? params.param5, 0, 1, 0.5);
    param6 = clampNumber(params.red ?? params.param6, 0, 1, 0.5);
    param7 = clampNumber(params.green ?? params.param7, 0, 1, 0.5);
    param8 = clampNumber(params.blue ?? params.param8, 0, 1, 0.5);
  } else if (options.effect === 'ascii') {
    // The native pass was written amount-only: cell size came from `amount`
    // and the glyph ramp, tint and contrast were hardcoded, so none of the
    // eight exposed controls did anything. Map them onto the param slots the
    // shader now reads. Ranges mirror effectUX so the UI sliders line up.
    param0 = clampNumber(params.asciiCellSize ?? params.cellSize ?? params.param0, 4, 32, 12);
    param1 = clampNumber(params.asciiContrast ?? params.contrast ?? params.param1, 0, 2, 1.2);
    param2 = clampNumber(params.asciiColorMix ?? params.colorMix ?? params.param2, 0, 1, 0.3);
    param3 = clampNumber(params.asciiInvert ?? params.invert ?? params.param3, 0, 1, 0);
    param4 = clampNumber(params.asciiMode ?? params.mode ?? params.param4, 0, 3, 0);
    param5 = clampNumber(params.asciiTintR ?? params.param5, 0, 1, 0);
    param6 = clampNumber(params.asciiTintG ?? params.param6, 0, 1, 1);
    param7 = clampNumber(params.asciiTintB ?? params.param7, 0, 1, 0.4);
  } else if (options.effect === 'vignette') {
    param0 = clampNumber(params.softness ?? params.param0, 0, 2, 0.4);
    param1 = clampNumber(params.roundness ?? params.param1, 0, 1, 0.5);
    param2 = clampNumber(params.shape ?? params.param2, 0, 3, 0);
    param3 = clampNumber(params.aspect ?? params.param3, 0.1, 4, 1);
    param4 = clampNumber(params.centerX ?? params.param4, -2, 3, 0.5);
    param5 = clampNumber(params.centerY ?? params.param5, -2, 3, 0.5);
    param6 = clampNumber(params.tintAmount ?? params.param6, 0, 1, 0);
    param7 = clampNumber(params.breathing ?? params.param7, 0, 1, 0);
    param8 = clampNumber(params.vignetteColorR ?? params.param8, 0, 1, 0);
    param9 = clampNumber(params.vignetteColorG ?? params.param9, 0, 1, 0);
    param10 = clampNumber(params.vignetteColorB ?? params.param10, 0, 1, 0);
    param11 = clampNumber(params.vignetteBreathSpeed ?? params.param11, 0, 2, 0.5);
  } else if (options.effect === 'rgb-shift') {
    param0 = clampNumber(params.angle ?? params.param0, 0, 360, 0);
    param1 = clampNumber(params.mode ?? params.param1, 0, 4, 0);
    param2 = clampNumber(params.centerX ?? params.param2, 0, 1, 0.5);
    param3 = clampNumber(params.centerY ?? params.param3, 0, 1, 0.5);
    param4 = clampNumber(params.prismSpread ?? params.param4, 0, 3, 1);
    param5 = 0;
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'scanlines') {
    param0 = clampNumber(params.count ?? params.param0, 1, 1200, 200);
    param1 = clampNumber(params.speed ?? params.param1, -4, 4, 0);
    param2 = clampNumber(params.phosphor ?? params.param2, 0, 1, 0);
    param3 = clampNumber(params.rollingBar ?? params.param3, 0, 1, 0);
    param4 = clampNumber(params.curvature ?? params.param4, 0, 1, 0);
    param5 = clampNumber(params.interlace ?? params.param5, 0, 1, 0);
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'fm-scanlines') {
    param0 = clampNumber(params.mode ?? params.param0, 0, 2, 0);
    param1 = clampNumber(params.count ?? params.param1, 4, 800, 140);
    param2 = clampNumber(params.width ?? params.param2, 0, 1, 0.32);
    param3 = clampNumber(params.freq ?? params.frequency ?? params.param3, 0, 1, 0.25);
    param4 = clampNumber(params.fmDepth ?? params.param4, 0, 1, 0.55);
    param5 = clampNumber(params.amp ?? params.param5, 0, 1, 0.5);
    param6 = clampNumber(params.speed ?? params.param6, 0, 2, 0.6);
    param7 = clampNumber(params.colorMix ?? params.param7, 0, 1, 0);
    param8 = clampNumber(params.invert ?? params.param8, 0, 1, 0);
  } else if (options.effect === 'vhs') {
    param0 = clampNumber(params.tracking ?? params.param0, 0, 1, 0.5);
    param1 = clampNumber(params.noise ?? params.param1, 0, 1, 0.3);
    param2 = clampNumber(params.distortion ?? params.param2, 0, 1, 0.3);
    param3 = clampNumber(params.colorBleed ?? params.param3, 0, 1, 0.5);
    param4 = clampNumber(params.scanlines ?? params.param4, 0, 1, 0.3);
    param5 = clampNumber(params.headSwitch ?? params.param5, 0, 1, 0);
    param6 = clampNumber(params.tapeWobble ?? params.param6, 0, 1, 0);
    param7 = clampNumber(params.dropout ?? params.param7, 0, 1, 0);
    param8 = clampNumber(params.chromaDelay ?? params.param8, 0, 1, 0);
    param9 = clampNumber(params.trackingJump ?? params.param9, 0, 1, 0);
    param10 = clampNumber(params.saturation ?? params.param10, 0, 1.5, 1);
    param11 = 0;
  } else if (options.effect === 'plasma') {
    amount = clampNumber(options.amount ?? params.plasmaMix ?? params.outputMix ?? params.amount, 0, 1, 0.85);
    param0 = clampNumber(params.plasmaScale ?? params.scale ?? params.param0, 0.1, 24, 5.5);
    param1 = clampNumber(params.plasmaSpeed ?? params.speed ?? params.param1, 0, 3, 0.7);
    param2 = clampNumber(params.plasmaPalette ?? params.palette ?? params.param2, 0, 11, 0);
    param3 = clampNumber(params.plasmaSourceMix ?? params.sourceMix ?? params.param3, 0, 1, 0.35);
    param4 = clampNumber(params.plasmaComplexity ?? params.param4, 1, 5, 3);
    param5 = clampNumber(params.plasmaMode ?? params.param5, 0, 2, 0);
    param6 = clampNumber(params.plasmaBlendMode ?? params.param6, 0, 4, 0);
    param7 = clampNumber(params.plasmaWarpAmount ?? params.param7, 0, 1, 0.4);
    // Live audio (params.audioLevel is injected by the per-frame rebuild).
    param8 = clampNumber(params.plasmaAudioReact ?? params.param8, 0, 1, 0) *
      clampNumber(params.audioLevel, 0, 1.5, 0);
  } else if (options.effect === 'halftone') {
    amount = clampNumber(options.amount ?? params.halftoneMix ?? params.outputMix ?? params.amount, 0, 1, 0.9);
    param0 = clampNumber(params.halftoneDotSize ?? params.halftoneScale ?? params.scale ?? params.cellSize ?? params.param0, 2, 96, 6);
    param1 = clampNumber(params.halftoneAngle ?? params.angle ?? params.param1, 0, 360, 45);
    param2 = clampNumber(params.halftoneDotGain ?? params.dotGain ?? params.param2, 0.25, 2, 1);
    param3 = clampNumber(params.halftoneColorMode ?? params.colorMode ?? params.param3, 0, 1, 0);
    param4 = clampNumber(params.halftoneMode ?? params.param4, 0, 2, 0);
    param5 = clampNumber(params.halftoneDotShape ?? params.param5, 0, 3, 0);
    param6 = clampNumber(params.halftoneAngleC ?? params.param6, 0, 180, 15);
    param7 = clampNumber(params.halftoneAngleM ?? params.param7, 0, 180, 75);
    param8 = clampNumber(params.halftoneAngleY ?? params.param8, 0, 180, 0);
    param9 = clampNumber(params.halftoneAngleK ?? params.param9, 0, 180, 45);
    param10 = clampNumber(params.halftoneDrift ?? params.param10, 0, 2, 0);
  } else if (options.effect === 'toon') {
    amount = clampNumber(options.amount ?? params.toonMix ?? params.outputMix ?? params.amount, 0, 1, 0.85);
    param0 = clampNumber(params.toonSteps ?? params.toonLevels ?? params.levels ?? params.param0, 2, 12, 4);
    param1 = clampNumber(params.toonOutline ?? params.toonEdgeStrength ?? params.edgeStrength ?? params.param1, 0, 2, 0.8);
    param2 = clampNumber(params.toonColorPop ?? params.toonSaturation ?? params.saturation ?? params.param2, 0, 2, 1.15);
    param3 = clampNumber(params.toonEdgeThreshold ?? params.threshold ?? params.param3, 0, 1, 0.05);
    param4 = clampNumber(params.toonRampSoftness ?? params.param4, 0, 1, 0);
    param5 = clampNumber(params.toonShadowBand ?? params.param5, 0, 1, 0);
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'kuwahara') {
    amount = clampNumber(options.amount ?? params.kuwaharaMix ?? params.outputMix ?? params.amount, 0, 1, 1);
    param0 = clampNumber(params.kuwaharaRadius ?? params.radius ?? params.param0, 1, 8, 3);
    param1 = clampNumber(params.kuwaharaEdgeSharpness ?? params.edgeStrength ?? params.param1, 0, 1, 0.3);
    param2 = clampNumber(params.kuwaharaColorPunch ?? params.colorMix ?? params.param2, 0, 1, 0.2);
    param3 = 0;
    param4 = 0;
    param5 = 0;
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'defocus-bokeh') {
    amount = clampNumber(options.amount ?? params.bokehRadius ?? params.radius ?? params.param0, 0, 30, 12);
    param0 = clampNumber(params.bokehSamples ?? params.samples ?? params.param1, 8, 48, 24);
    param1 = clampNumber(params.bokehBrightWeight ?? params.brightWeight ?? params.param2, 0, 2, 0.8);
    param2 = clampNumber(params.bokehThreshold ?? params.threshold ?? params.param3, 0, 1, 0.7);
    param3 = clampNumber(params.bokehChromaFringe ?? params.chromaFringe ?? params.param4, 0, 1, 0);
    param4 = clampNumber(params.bokehShape ?? params.shape ?? params.param5, 0, 2, 0);
    param5 = clampNumber(params.bokehRotation ?? params.rotation ?? params.param6, 0, 360, 0);
    param6 = clampNumber(params.bokehMix ?? params.outputMix ?? params.mix ?? params.param7, 0, 1, 1);
    param7 = Math.round(clampNumber(params.bokehFocusMode, 0, 2, 0));
    param8 = clampNumber(params.bokehFocusX, 0, 1, 0.5);
    param9 = clampNumber(params.bokehFocusY, 0, 1, 0.5);
    param10 = clampNumber(params.bokehFocusSize, 0, 1, 0.3);
    param11 = clampNumber(params.bokehFocusFalloff, 0, 1, 0.4);
  } else if (options.effect === 'god-rays') {
    amount = clampNumber(options.amount ?? params.godRaysIntensity ?? params.amount, 0, 2, 0.7);
    param0 = clampNumber(params.godRaysDecay ?? params.param0, 0.85, 1, 0.95);
    param1 = clampNumber(params.godRaysExposure ?? params.param1, 0.1, 1, 0.4);
    param2 = clampNumber(params.godRaysDensity ?? params.param2, 0, 1, 0.95);
    param3 = clampNumber(params.godRaysThreshold ?? params.threshold ?? params.param3, 0, 1, 0.7);
    param4 = clampNumber(params.godRaysCenterX ?? params.centerX ?? params.param4, 0, 1, 0.5);
    param5 = clampNumber(params.godRaysCenterY ?? params.centerY ?? params.param5, 0, 1, 0.2);
    param6 = clampNumber(params.godRaysSamples ?? params.samples ?? params.param6, 8, 128, 64);
    param7 = clampNumber(params.godRaysTintR ?? params.tintR ?? params.param7, 0, 1.5, 1);
    param8 = clampNumber(params.godRaysTintG ?? params.tintG ?? params.param8, 0, 1.5, 0.95);
    param9 = clampNumber(params.godRaysTintB ?? params.tintB ?? params.param9, 0, 1.5, 0.85);
    param10 = clampNumber(params.godRaysMix ?? params.outputMix ?? params.mix ?? params.param10, 0, 1, 1);
    param11 = 0;
  } else if (options.effect === 'displacement') {
    amount = clampNumber(options.amount ?? params.dispAmount ?? params.amount, 0, 1, 0.4);
    param0 = clampNumber(params.dispScale ?? params.scale ?? params.param0, 1, 32, 6);
    param1 = clampNumber(params.dispSpeed ?? params.speed ?? params.param1, 0, 3, 1);
    param2 = clampNumber(params.dispMode ?? params.mode ?? params.param2, 0, 3, 0);
    param3 = clampNumber(params.dispTurbulence ?? params.turbulence ?? params.param3, 0, 1, 0.5);
    param4 = clampNumber(params.dispChromatic ?? params.chromatic ?? params.param4, 0, 1, 0);
    param5 = 0;
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'polar-transform') {
    amount = clampNumber(options.amount ?? params.polarMix ?? params.outputMix ?? params.mix ?? params.amount, 0, 1, 1);
    param0 = clampNumber(params.polarMode ?? params.mode ?? params.param0, 0, 2, 0);
    param1 = clampNumber(params.polarRotation ?? params.rotation ?? params.param1, 0, 360, 0);
    param2 = clampNumber(params.polarZoom ?? params.zoom ?? params.param2, 0.25, 4, 1);
    param3 = clampNumber(params.polarCenterX ?? params.centerX ?? params.param3, 0, 1, 0.5);
    param4 = clampNumber(params.polarCenterY ?? params.centerY ?? params.param4, 0, 1, 0.5);
    param5 = 0;
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'blur') {
    param0 = clampNumber(params.mode ?? params.param0, 0, 3, 1);
    param1 = clampNumber(params.angle ?? params.param1, 0, 360, 0);
    param2 = clampNumber(params.param2, 0, 2, 1);
    param3 = clampNumber(params.edgeProtect ?? params.param3, 0, 1, 0.3);
    param4 = clampNumber(params.outputMix ?? params.param4, 0, 1, 1);
    param5 = 0;
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'chromatic-aberration') {
    param0 = clampNumber(params.mode ?? params.param0, 0, 3, 1);
    param1 = clampNumber(params.angle ?? params.param1, 0, 360, 0);
    param2 = clampNumber(params.centerX ?? params.param2, 0, 1, 0.5);
    param3 = clampNumber(params.centerY ?? params.param3, 0, 1, 0.5);
    param4 = clampNumber(params.edgeFalloff ?? params.param4, 0, 1, 0.5);
    param5 = clampNumber(params.outputMix ?? params.param5, 0, 1, 1);
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'glitch') {
    param0 = clampNumber(params.speed ?? params.param0, 0, 4, 1);
    param1 = clampNumber(params.blockSize ?? params.param1, 0, 1, 0.3);
    param2 = clampNumber(params.rgbSplit ?? params.param2, 0, 1, 0.5);
    param3 = clampNumber(params.jitter ?? params.param3, 0, 1, 0.3);
    param4 = clampNumber(params.verticalSlice ?? params.param4, 0, 1, 0);
    param5 = clampNumber(params.blockHold ?? params.param5, 0, 1, 0.3);
    param6 = clampNumber(params.tearChance ?? params.param6, 0, 1, 0);
    param7 = clampNumber(params.triggerMode ?? params.param7, 0, 3, 0);
    param8 = clampNumber(params.freezeBurst ?? params.glitchFreezeBurst ?? params.param8, 0, 1, 0);
    // Live audio for the Audio reactive and Beat snap triggers (injected by
    // the per-frame graph rebuild; silence packs 0).
    param9 = clampNumber(params.audioLevel, 0, 1.5, 0);
    param10 = clampNumber(params.audioBeat, 0, 1, 0);
    // Per-instance seed; 0 (instances saved before seeds) keeps the old pattern.
    param11 = nativeEffectSeed(params.glitchSeed ?? params.seed);
  } else if (options.effect === 'exposure') {
    param0 = clampNumber(params.rollOff ?? params.param0, 0, 1, 0);
    param1 = clampNumber(params.highlightProtect ?? params.param1, 0, 1, 0);
    param2 = 0;
    param3 = 0;
    param4 = 0;
    param5 = 0;
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'vibrance') {
    param0 = clampNumber(params.skinProtect ?? params.param0, 0, 1, 0.5);
    param1 = clampNumber(params.highlightProtect ?? params.param1, 0, 1, 0.3);
    param2 = clampNumber(params.ceiling ?? params.param2, 0.1, 2, 1);
    param3 = 0;
    param4 = 0;
    param5 = 0;
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'temperature-tint') {
    param0 = clampNumber(params.tint ?? params.param0, -1, 1, 0);
    param1 = clampNumber(params.shadowTemp ?? params.param1, -1, 1, 0);
    param2 = clampNumber(params.highlightTemp ?? params.param2, -1, 1, 0);
    param3 = clampNumber(params.splitTone ?? params.param3, 0, 1, 0);
    param4 = clampNumber(params.autoCycle ?? params.param4, 0, 1, 0);
    param5 = 0;
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'sharpen') {
    param0 = clampNumber(params.mode ?? params.param0, 0, 1, 0);
    param1 = clampNumber(params.radius ?? params.param1, 1, 8, 2);
    param2 = clampNumber(params.edgeProtect ?? params.param2, 0, 1, 0.2);
    param3 = clampNumber(params.param3 ?? params.intensity ?? 0, 0, 1, 0);
    param4 = 0;
    param5 = 0;
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'directional-blur') {
    param0 = clampNumber(params.angle ?? params.param0, 0, 360, 0);
    param1 = clampNumber(params.samples ?? params.count ?? params.param1, 4, 32, 16);
    param2 = clampNumber(params.falloff ?? params.param2, 0, 1, 0.3);
    param3 = clampNumber(params.centerBias ?? params.param3, 0, 1, 0);
    param4 = clampNumber(params.outputMix ?? params.param4, 0, 1, 1);
    param5 = 0;
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'zoom-blur') {
    param0 = clampNumber(params.centerX ?? params.param0, 0, 1, 0.5);
    param1 = clampNumber(params.centerY ?? params.param1, 0, 1, 0.5);
    param2 = clampNumber(params.samples ?? params.count ?? params.param2, 4, 32, 16);
    param3 = clampNumber(params.falloff ?? params.param3, 0, 1, 0.3);
    param4 = clampNumber(params.chromatic ?? params.param4, 0, 1, 0);
    param5 = clampNumber(params.outputMix ?? params.param5, 0, 1, 1);
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'radial-blur') {
    param0 = clampNumber(params.centerX ?? params.param0, 0, 1, 0.5);
    param1 = clampNumber(params.centerY ?? params.param1, 0, 1, 0.5);
    param2 = clampNumber(params.samples ?? params.count ?? params.param2, 4, 32, 16);
    param3 = clampNumber(params.falloff ?? params.param3, 0, 1, 0.3);
    param4 = clampNumber(params.radiusInner ?? params.param4, 0, 1, 0);
    param5 = clampNumber(params.radiusOuter ?? params.param5, 0, 1.5, 0.7);
    param6 = clampNumber(params.outputMix ?? params.param6, 0, 1, 1);
    param7 = 0;
  } else if (options.effect === 'kaleidoscope') {
    param0 = clampNumber(params.segments ?? params.count ?? params.param0, 2, 32, 6);
    param1 = clampNumber(params.angle ?? params.param1, 0, 360, 0);
    param2 = clampNumber(params.centerX ?? params.param2, 0, 1, 0.5);
    param3 = clampNumber(params.centerY ?? params.param3, 0, 1, 0.5);
    param4 = clampNumber(params.zoom ?? params.param4, 0.25, 4, 1);
    param5 = clampNumber(params.mode ?? params.param5, 0, 2, 0);
    param6 = clampNumber(params.spiral ?? params.param6, 0, 2, 0);
    param7 = clampNumber(params.animSpeed ?? params.speed ?? params.param7, 0, 2, 0);
  } else if (options.effect === 'mirror') {
    param0 = clampNumber(params.mode ?? params.param0, 0, 3, 0);
    param1 = clampNumber(params.position ?? params.param1, 0, 1, 0.5);
    param2 = clampNumber(params.offset ?? params.param2, 0, 1, 0.5);
    param3 = clampNumber(params.flipSide ?? params.param3, 0, 1, 0);
    param4 = 0;
    param5 = 0;
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'chroma-key') {
    param0 = clampNumber(params.keyR ?? params.param0, 0, 1, 0);
    param1 = clampNumber(params.keyG ?? params.param1, 0, 1, 1);
    param2 = clampNumber(params.keyB ?? params.param2, 0, 1, 0);
    param3 = clampNumber(params.softness ?? params.param3, 0, 1, 0.15);
    param4 = clampNumber(params.spill ?? params.param4, 0, 1, 0.6);
    param5 = clampNumber(params.matte ?? params.param5, 0, 1, 0);
    param6 = clampNumber(params.mode ?? params.param6, 0, 2, 1);
    param7 = 0;
  } else if (options.effect === 'luma-key') {
    param0 = clampNumber(params.highCut ?? params.param0, 0, 1, 0.6);
    param1 = clampNumber(params.invert ?? params.param1, 0, 1, 0);
    param2 = clampNumber(params.param2 ?? params.gamma ?? 1, 0.2, 3, 1);
    param3 = clampNumber(params.matte ?? params.param3, 0, 1, 0);
    param4 = clampNumber(params.premultiply ?? params.param4, 0, 1, 0);
    param5 = 0;
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'difference-key') {
    param0 = clampNumber(params.refR ?? params.param0, 0, 1, 0);
    param1 = clampNumber(params.refG ?? params.param1, 0, 1, 0);
    param2 = clampNumber(params.refB ?? params.param2, 0, 1, 0);
    param3 = clampNumber(params.softness ?? params.param3, 0, 1, 0.15);
    param4 = clampNumber(params.invert ?? params.param4, 0, 1, 0);
    param5 = clampNumber(params.matte ?? params.param5, 0, 1, 0);
    param6 = clampNumber(params.mode ?? params.param6, 0, 2, 0);
    param7 = 0;
  } else if (options.effect === 'erode' || options.effect === 'dilate') {
    param0 = clampNumber(params.shape ?? params.param0, 0, 2, 1);
    param1 = clampNumber(params.channel ?? params.param1, 0, 4, 0);
    param2 = clampNumber(params.outputMix ?? params.param2, 0, 1, 1);
    param3 = 0;
    param4 = 0;
    param5 = 0;
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'wave') {
    param0 = clampNumber(params.mode ?? params.param0, 0, 3, 0);
    param1 = clampNumber(params.waveform ?? params.param1, 0, 3, 0);
    param2 = clampNumber(params.frequency ?? params.param2, 0.5, 30, 5);
    param3 = clampNumber(params.speed ?? params.param3, 0, 3, 1);
    param4 = clampNumber(params.phase ?? params.param4, 0, 360, 0);
    param5 = clampNumber(params.secondary ?? params.param5, 0, 1, 0);
    param6 = clampNumber(params.chromaSplit ?? params.param6, 0, 1, 0);
    param7 = 0;
  } else if (options.effect === 'fisheye') {
    param0 = clampNumber(params.radius ?? params.param0, 0.1, 1, 1);
    param1 = clampNumber(params.centerX ?? params.param1, 0, 1, 0.5);
    param2 = clampNumber(params.centerY ?? params.param2, 0, 1, 0.5);
    param3 = clampNumber(params.zoom ?? params.param3, 0.5, 2, 1);
    param4 = clampNumber(params.mode ?? params.param4, 0, 2, 0);
    param5 = clampNumber(params.edgeFalloff ?? params.chromatic ?? params.chromaSplit ?? params.param5, 0, 1, 0);
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'lens-distortion') {
    param0 = clampNumber(params.mode ?? params.param0, 0, 3, 0);
    param1 = clampNumber(params.centerX ?? params.param1, 0, 1, 0.5);
    param2 = clampNumber(params.centerY ?? params.param2, 0, 1, 0.5);
    param3 = clampNumber(params.cubic ?? params.param3, -0.5, 0.5, 0);
    param4 = clampNumber(params.anamorphicX ?? params.param4, 0.5, 2, 1.3);
    param5 = clampNumber(params.edgeFade ?? params.param5, 0, 1, 1);
    param6 = clampNumber(params.chromatic ?? params.chromaSplit ?? params.param6, 0, 1, 0);
    param7 = 0;
  } else if (options.effect === 'twirl') {
    param0 = clampNumber(params.radius ?? params.param0, 0.05, 1, 0.5);
    param1 = clampNumber(params.centerX ?? params.param1, 0, 1, 0.5);
    param2 = clampNumber(params.centerY ?? params.param2, 0, 1, 0.5);
    param3 = clampNumber(params.falloff ?? params.param3, 0.5, 4, 1.5);
    param4 = clampNumber(params.animSpeed ?? params.speed ?? params.param4, 0, 2, 0);
    param5 = clampNumber(params.outputMix ?? params.param5, 0, 1, 1);
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'pinch-bulge') {
    param0 = clampNumber(params.radius ?? params.param0, 0.1, 1, 0.5);
    param1 = clampNumber(params.centerX ?? params.param1, 0, 1, 0.5);
    param2 = clampNumber(params.centerY ?? params.param2, 0, 1, 0.5);
    param3 = clampNumber(params.falloff ?? params.param3, 0.5, 4, 1.5);
    param4 = clampNumber(params.chromatic ?? params.chromaSplit ?? params.param4, 0, 1, 0);
    param5 = clampNumber(params.outputMix ?? params.param5, 0, 1, 1);
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'edge-detect') {
    const invert = clampNumber(params.invert ?? params.param2, 0, 1, 0) >= 0.5 ? 1 : 0;
    const edgeOnly = clampNumber(params.edgeOnlyAlpha ?? params.param7, 0, 1, 0) >= 0.5 ? 2 : 0;
    param0 = clampNumber(params.thickness ?? params.param0, 0.25, 12, 1);
    param1 = clampNumber(params.mode ?? params.param1, 0, 3, 0);
    param2 = invert + edgeOnly;
    param3 = clampNumber(params.edgeTintR ?? params.param3, 0, 1.5, 1);
    param4 = clampNumber(params.edgeTintG ?? params.param4, 0, 1.5, 1);
    param5 = clampNumber(params.edgeTintB ?? params.param5, 0, 1.5, 1);
    param6 = clampNumber(params.tintEdges ?? params.param6, 0, 1, 0);
    param7 = clampNumber(params.edgeGlow ?? params.param7, 0, 2, 0);
  } else if (options.effect === 'film-grain') {
    param0 = clampNumber(params.grainSize ?? params.param0, 0.25, 8, 1);
    param1 = clampNumber(params.grainShadow ?? params.param1, 0, 2, 0.7);
    param2 = clampNumber(params.grainMid ?? params.param2, 0, 2, 1);
    param3 = clampNumber(params.grainHigh ?? params.param3, 0, 2, 0.5);
    param4 = clampNumber(params.grainMono ?? params.param4, 0, 1, 0);
    param5 = clampNumber(params.grainStock ?? params.param5, 0, 3, 1);
    param6 = clampNumber(params.grainColorJitter ?? params.param6, 0, 1, 0);
    param7 = clampNumber(params.grainAnimSpeed ?? params.param7, 0, 4, 1);
  } else if (options.effect === 'filmic-tonemap') {
    amount = clampNumber(options.amount ?? params.tonemapMix ?? params.outputMix ?? params.param3, 0, 1, 1);
    param0 = clampNumber(params.tonemapCurve ?? params.param0, 0, 5, 0);
    param1 = clampNumber(params.tonemapExposure ?? params.exposure ?? params.param1, 0.25, 4, 1);
    param2 = clampNumber(params.tonemapContrast ?? params.contrast ?? params.param2, 0, 1, 0);
    param3 = 0;
    param4 = 0;
    param5 = 0;
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'bloom') {
    amount = clampNumber(options.amount ?? params.amount ?? params.outputMix ?? params.param7, 0, 1, 0.6);
    param0 = clampNumber(params.bloomIntensity ?? params.intensity ?? params.param0, 0, 2, 1);
    param1 = clampNumber(params.threshold ?? params.param1, 0, 1, 0.6);
    param2 = clampNumber(params.bloomKnee ?? params.softness ?? params.param2, 0, 1, 0.4);
    param3 = clampNumber(params.bloomRadius ?? params.radius ?? params.param3, 0, 1, 0.5);
    param4 = clampNumber(params.bloomAnamorphic ?? params.anamorphicX ?? params.param4, 0, 1, 0);
    param5 = clampNumber(params.red ?? params.param5, 0, 1.5, 1);
    param6 = clampNumber(params.green ?? params.param6, 0, 1.5, 1);
    param7 = clampNumber(params.blue ?? params.param7, 0, 1.5, 1);
  } else if (options.effect === 'colorama') {
    amount = clampNumber(options.amount ?? params.coloramaMix ?? params.outputMix ?? params.amount, 0, 1, 1);
    param0 = clampNumber(params.coloramaPalette ?? params.param0, 0, 11, 0);
    param1 = clampNumber(params.coloramaOffset ?? params.offset ?? params.param1, 0, 1, 0);
    param2 = clampNumber(params.coloramaSpeed ?? params.speed ?? params.param2, 0, 2, 0.2);
    param3 = clampNumber(params.coloramaContrast ?? params.contrast ?? params.param3, 0.5, 2, 1);
    param4 = clampNumber(params.coloramaBands ?? params.param4, 0, 32, 0);
    param5 = clampNumber(params.coloramaAudioReact ?? params.param5, 0, 1, 0);
    param6 = clampNumber(params.coloramaHueShift ?? params.param6, 0, 1, 0);
    param7 = clampNumber(params.audio ?? params.param7, 0, 1.5, 0);
  } else if (options.effect === 'edge-feather') {
    amount = clampNumber(options.amount ?? params.outputMix ?? params.amount, 0, 1, 1);
    param0 = clampNumber(params.featherTop ?? params.param0, 0, 1, 0);
    param1 = clampNumber(params.featherBottom ?? params.param1, 0, 1, 0);
    param2 = clampNumber(params.featherLeft ?? params.param2, 0, 1, 0);
    param3 = clampNumber(params.featherRight ?? params.param3, 0, 1, 0);
    param4 = clampNumber(params.featherSoftness ?? params.softness ?? params.param4, 0, 2, 0.5);
    param5 = clampNumber(params.featherGamma ?? params.gamma ?? params.param5, 0.1, 4, 1);
    param6 = clampNumber(params.featherMattePreview ?? params.matte ?? params.param6, 0, 1, 0);
    param7 = 0;
  } else if (options.effect === 'dither') {
    amount = clampNumber(options.amount ?? params.ditherIntensity ?? params.intensity ?? params.amount, 0, 1, 1);
    param0 = clampNumber(params.ditherType ?? params.mode ?? params.param0, 0, 4, 0);
    param1 = clampNumber(params.ditherScale ?? params.scale ?? params.param1, 0.5, 64, 1);
    param2 = clampNumber(params.ditherColorDepth ?? params.param2, 1, 8, 2);
    param3 = clampNumber(params.ditherPalette ?? params.palette ?? params.param3, 0, 5, 0);
    param4 = clampNumber(params.ditherPixelLock ?? params.param4, 0, 1, 0);
    param5 = 0;
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'outline') {
    amount = clampNumber(options.amount ?? params.outlineThickness ?? params.thickness ?? params.amount, 0, 12, 2);
    param0 = clampNumber(params.outlineR ?? params.red ?? params.param0, 0, 1.5, 1);
    param1 = clampNumber(params.outlineG ?? params.green ?? params.param1, 0, 1.5, 1);
    param2 = clampNumber(params.outlineB ?? params.blue ?? params.param2, 0, 1.5, 1);
    param3 = clampNumber(params.outlineOnly ?? params.param3, 0, 1, 0);
    param4 = clampNumber(params.outlineGlow ?? params.param4, 0, 1, 0);
    param5 = clampNumber(params.outlinePosition ?? params.position ?? params.param5, 0, 2, 1);
    param6 = clampNumber(params.outlineCrawl ?? params.speed ?? params.param6, 0, 1, 0);
    param7 = clampNumber(params.outlineAlphaAware ?? params.param7, 0, 1, 0);
    param8 = clampNumber(params.outlineGlowFalloff ?? params.param8, 0.1, 4, 1);
  } else if (options.effect === 'emboss') {
    amount = clampNumber(options.amount ?? params.embossStrength ?? params.strength ?? params.amount, 0, 2, 1);
    param0 = clampNumber(params.embossAngle ?? params.angle ?? params.param0, 0, 360, 135);
    param1 = clampNumber(params.embossHeight ?? params.height ?? params.param1, 0, 4, 1);
    param2 = clampNumber(params.embossHighlightR ?? params.red ?? params.param2, 0, 1.5, 1);
    param3 = clampNumber(params.embossHighlightG ?? params.green ?? params.param3, 0, 1.5, 1);
    param4 = clampNumber(params.embossHighlightB ?? params.blue ?? params.param4, 0, 1.5, 1);
    param5 = clampNumber(params.embossShadowR ?? params.param5, 0, 1.5, 0);
    param6 = clampNumber(params.embossShadowG ?? params.param6, 0, 1.5, 0);
    param7 = clampNumber(params.embossShadowB ?? params.param7, 0, 1.5, 0);
    param8 = clampNumber(params.embossNormalMode ?? params.param8, 0, 1, 0);
    param9 = clampNumber(params.embossMetallicness ?? params.param9, 0, 1, 0);
  } else if (options.effect === 'crt') {
    amount = clampNumber(options.amount ?? params.crtScanlines ?? params.intensity ?? params.amount, 0, 1, 0.5);
    param0 = clampNumber(params.crtScanCount ?? params.count ?? params.param0, 32, 1200, 480);
    param1 = clampNumber(params.crtMask ?? params.param1, 0, 1, 0.5);
    param2 = clampNumber(params.crtMaskType ?? params.mode ?? params.param2, 0, 2, 0);
    param3 = clampNumber(params.crtCurvature ?? params.curvature ?? params.param3, 0, 1, 0.3);
    param4 = clampNumber(params.crtVignette ?? params.param4, 0, 1, 0.4);
    param5 = clampNumber(params.crtGlow ?? params.glow ?? params.param5, 0, 1, 0.5);
    param6 = clampNumber(params.crtRollingBar ?? params.rollingBar ?? params.param6, 0, 1, 0);
    param7 = clampNumber(params.crtChromatic ?? params.chromatic ?? params.param7, 0, 1, 0.3);
  } else if (options.effect === 'thermal') {
    amount = clampNumber(options.amount ?? params.thermalIntensity ?? params.intensity ?? params.amount, 0.05, 2, 1);
    param0 = clampNumber(params.thermalPalette ?? params.palette ?? params.param0, 0, 4, 0);
    param1 = clampNumber(params.thermalShimmer ?? params.param1, 0, 1, 0);
    param2 = clampNumber(params.thermalSensorNoise ?? params.noise ?? params.param2, 0, 1, 0);
    param3 = 0;
    param4 = 0;
    param5 = 0;
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'night-vision') {
    amount = clampNumber(options.amount ?? params.nightVisionIntensity ?? params.intensity ?? params.amount, 0, 2, 1.5);
    param0 = clampNumber(params.nightVisionNoise ?? params.noise ?? params.param0, 0, 1, 0.3);
    param1 = clampNumber(params.nightVisionVignette ?? params.vignette ?? params.param1, 0, 1, 0.5);
    param2 = clampNumber(params.nightVisionPhosphor ?? params.phosphor ?? params.param2, 0, 2, 0);
    param3 = clampNumber(params.nightVisionBloom ?? params.bloom ?? params.param3, 0, 2, 0.6);
    param4 = clampNumber(params.nightVisionScopeMask ?? params.scopeMask ?? params.param4, 0, 2, 1);
    param5 = clampNumber(params.nightVisionRollingNoise ?? params.rollingBar ?? params.param5, 0, 1, 0);
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'blob-track') {
    amount = clampNumber(options.amount ?? params.blobMix ?? params.outputMix ?? params.amount, 0, 1, 0.8);
    param0 = clampNumber(params.blobThreshold ?? params.threshold ?? params.param0, 0, 1, 0.3);
    param1 = clampNumber(params.blobShape ?? params.shape ?? params.param1, 0, 4, 0);
    param2 = clampNumber(params.blobColor ?? params.palette ?? params.param2, 0, 7, 0);
    param3 = clampNumber(params.blobThickness ?? params.thickness ?? params.param3, 0.25, 8, 2);
    param4 = clampNumber(params.blobGridSize ?? params.gridLines ?? params.param4, 4, 128, 16);
    param5 = blobFlagBits(params, { showCoords: 1, showBBox: 1, showCenter: 1 });
    param6 = clampNumber(params.blobTrailLength ?? params.trailLength ?? params.param6, 0, 1, 0.3);
    param7 = clampNumber(params.blobMinSize ?? params.param7, 0, 1, 0.02);
    param8 = clampNumber(params.blobColorMode ?? params.param8, 0, 2, 0);
    param9 = clampNumber(params.blobFixedColorR ?? params.param9, 0, 1, 0);
    param10 = clampNumber(params.blobFixedColorG ?? params.param10, 0, 1, 1);
    param11 = clampNumber(params.blobFixedColorB ?? params.param11, 0, 1, 0.5);
    param12 = clampNumber(params.blobMarkerSize ?? params.param12, 0.2, 3, 1);
    param13 = clampNumber(params.blobBlendMode ?? params.param13, 0, 4, 0);
  } else if (options.effect === 'blob-contour') {
    amount = clampNumber(options.amount ?? params.blobMix ?? params.outputMix ?? params.amount, 0, 1, 0.7);
    param0 = clampNumber(params.blobThreshold ?? params.threshold ?? params.param0, 0, 1, 0.4);
    param1 = clampNumber(params.blobShape ?? params.shape ?? params.param1, 0, 2, 0);
    param2 = clampNumber(params.blobColor ?? params.palette ?? params.param2, 0, 7, 1);
    param3 = clampNumber(params.blobThickness ?? params.thickness ?? params.param3, 0.25, 8, 1.5);
    param4 = clampNumber(params.blobGridSize ?? params.gridLines ?? params.param4, 4, 128, 16);
    param5 = blobFlagBits(params, { showCoords: 0, showBBox: 0, showCenter: 0 });
    param6 = clampNumber(params.blobTrailLength ?? params.trailLength ?? params.param6, 0, 1, 0.4);
    param7 = clampNumber(params.blobMinSize ?? params.param7, 0, 1, 0.5);
  } else if (options.effect === 'blob-heatmap') {
    amount = clampNumber(options.amount ?? params.blobMix ?? params.outputMix ?? params.amount, 0, 1, 0.85);
    param0 = clampNumber(params.blobThreshold ?? params.threshold ?? params.param0, 0, 1, 0.2);
    param1 = clampNumber(params.blobShape ?? params.shape ?? params.param1, 0, 2, 0);
    param2 = clampNumber(params.blobColor ?? params.palette ?? params.param2, 0, 3, 0);
    param3 = clampNumber(params.blobThickness ?? params.thickness ?? params.param3, 0.25, 8, 1);
    param4 = clampNumber(params.blobGridSize ?? params.gridLines ?? params.param4, 4, 128, 16);
    param5 = blobFlagBits(params, { showCoords: 1, showBBox: 1, showCenter: 1 });
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'tilt-shift') {
    amount = clampNumber(options.amount ?? params.outputMix ?? params.mix ?? params.amount, 0, 1, 1);
    param0 = clampNumber(params.tiltShiftMode ?? params.mode ?? params.param0, 0, 3, 0);
    param1 = clampNumber(params.tiltShiftFocusY ?? params.focusY ?? params.centerY ?? params.param1, 0, 1, 0.5);
    param2 = clampNumber(params.tiltShiftFocusX ?? params.focusX ?? params.centerX ?? params.param2, 0, 1, 0.5);
    param3 = clampNumber(params.tiltShiftFocusBand ?? params.focusBand ?? params.param3, 0.001, 1, 0.2);
    param4 = clampNumber(params.tiltShiftFalloff ?? params.falloff ?? params.param4, 0.001, 1, 0.3);
    param5 = clampNumber(params.tiltShiftMaxBlur ?? params.maxBlur ?? params.amount2 ?? params.param5, 0, 1, 0.5);
    param6 = clampNumber(params.tiltShiftAngle ?? params.angle ?? params.param6, 0, 360, 0);
    param7 = clampNumber(params.tiltShiftSaturation ?? params.saturation ?? params.param7, 0, 2, 1.2);
  } else if (options.effect === 'halation') {
    amount = clampNumber(options.amount ?? params.halationAmount ?? params.amount, 0, 2, 0.6);
    param0 = clampNumber(params.halationRadius ?? params.radius ?? params.amount2 ?? params.param0, 0, 48, 12);
    param1 = clampNumber(params.halationThreshold ?? params.threshold ?? params.param1, 0, 1, 0.65);
    param2 = clampNumber(params.halationTintR ?? params.red ?? params.param2, 0, 1.5, 0.9);
    param3 = clampNumber(params.halationTintG ?? params.green ?? params.param3, 0, 1.5, 0.45);
    param4 = clampNumber(params.halationTintB ?? params.blue ?? params.param4, 0, 1.5, 0.2);
    param5 = clampNumber(params.halationMode ?? params.mode ?? params.param5, 0, 2, 0);
    param6 = clampNumber(params.halationMix ?? params.outputMix ?? params.mix ?? params.param6, 0, 1, 1);
    param7 = 0;
  } else if (options.effect === 'anamorphic-streak') {
    amount = clampNumber(options.amount ?? params.anaIntensity ?? params.intensity ?? params.amount, 0, 2, 0.6);
    param0 = clampNumber(params.anaLength ?? params.length ?? params.amount2 ?? params.param0, 0, 1, 0.5);
    param1 = clampNumber(params.anaThreshold ?? params.threshold ?? params.param1, 0, 1, 0.7);
    param2 = clampNumber(params.anaTintR ?? params.red ?? params.param2, 0, 1.5, 0.6);
    param3 = clampNumber(params.anaTintG ?? params.green ?? params.param3, 0, 1.5, 0.75);
    param4 = clampNumber(params.anaTintB ?? params.blue ?? params.param4, 0, 1.5, 1);
    param5 = clampNumber(params.anaAngle ?? params.angle ?? params.param5, 0, 180, 0);
    param6 = clampNumber(params.anaSamples ?? params.samples ?? params.param6, 8, 64, 32);
    param7 = clampNumber(params.anaMix ?? params.outputMix ?? params.mix ?? params.param7, 0, 1, 1);
  } else if (options.effect === 'heat-haze') {
    amount = clampNumber(options.amount ?? params.hazeAmount ?? params.amount, 0, 1, 0.4);
    param0 = clampNumber(params.hazeScale ?? params.scale ?? params.amount2 ?? params.param0, 1, 32, 8);
    param1 = clampNumber(params.hazeSpeed ?? params.speed ?? params.param1, 0, 3, 1);
    param2 = clampNumber(params.hazeDirectionY ?? params.directionY ?? params.param2, -1, 1, 0.5);
    param3 = clampNumber(params.hazeTurbulence ?? params.turbulence ?? params.param3, 0, 1, 0.5);
    param4 = clampNumber(params.hazeMode ?? params.mode ?? params.param4, 0, 2, 0);
    param5 = clampNumber(params.hazeFocusY ?? params.focusY ?? params.centerY ?? params.param5, 0, 1, 0.5);
    param6 = clampNumber(params.hazeFocusBand ?? params.focusBand ?? params.param6, 0.05, 1, 0.4);
    param7 = 0;
  } else if (options.effect === 'curves') {
    amount = clampNumber(options.amount ?? params.curvesMix ?? params.outputMix ?? params.amount, 0, 1, 1);
    param0 = clampNumber(params.curvesContrast ?? params.contrast ?? params.param0, 0, 1, 0.4);
    param1 = clampNumber(params.curvesToe ?? params.param1, 0, 1, 0);
    param2 = clampNumber(params.curvesShoulder ?? params.param2, 0, 1, 0);
    param3 = clampNumber(params.curvesBlackCrush ?? params.param3, 0, 1, 0);
    param4 = 0;
    param5 = 0;
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'selective-color') {
    amount = clampNumber(options.amount ?? params.outputMix ?? params.amount, 0, 1, 1);
    param0 = clampNumber(params.selColorTargetHue ?? params.param0, 0, 1, 0);
    param1 = clampNumber(params.selColorRange ?? params.param1, 0, 1, 0.12);
    param2 = clampNumber(params.selColorFeather ?? params.param2, 0, 1, 0.08);
    param3 = clampNumber(params.selColorMode ?? params.mode ?? params.param3, 0, 1, 0);
    param4 = clampNumber(params.selColorReplaceHue ?? params.param4, 0, 1, 0.55);
    param5 = clampNumber(params.selColorSatBoost ?? params.saturation ?? params.param5, 0, 1, 0.35);
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'false-color') {
    amount = clampNumber(options.amount ?? params.falseColorMix ?? params.outputMix ?? params.amount, 0, 1, 1);
    param0 = clampNumber(params.falseColorMode ?? params.mode ?? params.param0, 0, 3, 0);
    param1 = clampNumber(params.falseColorShowOriginal ?? params.param1, 0, 1, 1);
    param2 = clampNumber(params.falseColorMidpoint ?? params.param2, 0, 1, 0.5);
    param3 = clampNumber(params.falseColorRange ?? params.param3, 0, 0.5, 0);
    param4 = 0;
    param5 = 0;
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'shadow-recovery') {
    amount = clampNumber(options.amount ?? params.shadowAmount ?? params.amount, 0, 1, 0.5);
    param0 = clampNumber(params.shadowThreshold ?? params.threshold ?? params.param0, 0, 1, 0.4);
    param1 = clampNumber(params.shadowSoftness ?? params.softness ?? params.param1, 0, 1, 0.3);
    param2 = clampNumber(params.shadowColorRecovery ?? params.param2, 0, 1, 0.2);
    param3 = clampNumber(params.shadowHighlightProtect ?? params.highlightProtect ?? params.param3, 0, 1, 0.5);
    param4 = clampNumber(params.shadowMix ?? params.outputMix ?? params.mix ?? params.param4, 0, 1, 1);
    param5 = 0;
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'highlight-rolloff') {
    amount = clampNumber(options.amount ?? params.highRolloffAmount ?? params.amount, 0, 1, 0.5);
    param0 = clampNumber(params.highRolloffThreshold ?? params.threshold ?? params.param0, 0, 1, 0.7);
    param1 = clampNumber(params.highRolloffSoftness ?? params.softness ?? params.param1, 0, 1, 0.2);
    param2 = clampNumber(params.highRolloffPreserveHue ?? params.param2, 0, 1, 0.5);
    param3 = clampNumber(params.highRolloffMaxValue ?? params.param3, 0.7, 1.5, 1);
    param4 = clampNumber(params.highRolloffMix ?? params.outputMix ?? params.mix ?? params.param4, 0, 1, 1);
    param5 = 0;
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'color-balance') {
    amount = clampNumber(options.amount ?? params.cbMix ?? params.outputMix ?? params.amount, 0, 1, 1);
    param0 = clampNumber(params.cbShadowR ?? params.param0, -1, 1, 0);
    param1 = clampNumber(params.cbShadowG ?? params.param1, -1, 1, 0);
    param2 = clampNumber(params.cbShadowB ?? params.param2, -1, 1, 0);
    param3 = clampNumber(params.cbPreserveLuma ?? params.param3, 0, 1, 0);
    param4 = clampNumber(params.cbMidR ?? params.param4, -1, 1, 0);
    param5 = clampNumber(params.cbMidG ?? params.param5, -1, 1, 0);
    param6 = clampNumber(params.cbMidB ?? params.param6, -1, 1, 0);
    param7 = 0;
    param8 = clampNumber(params.cbHighR ?? params.param8, -1, 1, 0);
    param9 = clampNumber(params.cbHighG ?? params.param9, -1, 1, 0);
    param10 = clampNumber(params.cbHighB ?? params.param10, -1, 1, 0);
    param11 = 0;
  } else if (options.effect === 'lift-gamma-gain') {
    amount = clampNumber(options.amount ?? params.lggMix ?? params.outputMix ?? params.amount, 0, 1, 1);
    param0 = clampNumber(params.lggLiftR ?? params.param0, -0.5, 0.5, 0);
    param1 = clampNumber(params.lggLiftG ?? params.param1, -0.5, 0.5, 0);
    param2 = clampNumber(params.lggLiftB ?? params.param2, -0.5, 0.5, 0);
    param3 = clampNumber(params.lggLumaOnly ?? params.param3, 0, 1, 0);
    param4 = clampNumber(params.lggGammaR ?? params.param4, 0.05, 4, 1);
    param5 = clampNumber(params.lggGammaG ?? params.param5, 0.05, 4, 1);
    param6 = clampNumber(params.lggGammaB ?? params.param6, 0.05, 4, 1);
    param7 = 0;
    param8 = clampNumber(params.lggGainR ?? params.param8, 0.05, 4, 1);
    param9 = clampNumber(params.lggGainG ?? params.param9, 0.05, 4, 1);
    param10 = clampNumber(params.lggGainB ?? params.param10, 0.05, 4, 1);
    param11 = 0;
  } else if (options.effect === 'strobe-flash') {
    amount = clampNumber(options.amount ?? params.strobeIntensity ?? params.intensity ?? params.amount, 0, 2, 1);
    param0 = clampNumber(params.strobeRate ?? params.speed ?? params.param0, 0.5, 30, 4);
    param1 = clampNumber(params.strobeDuty ?? params.param1, 0, 1, 0.5);
    param2 = clampNumber(params.strobeMode ?? params.mode ?? params.param2, 0, 2, 0);
    param3 = clampNumber(params.strobeTintR ?? params.red ?? params.param3, 0, 1, 1);
    param4 = clampNumber(params.strobeTintG ?? params.green ?? params.param4, 0, 1, 1);
    param5 = clampNumber(params.strobeTintB ?? params.blue ?? params.param5, 0, 1, 1);
    param6 = 0;
    param7 = 0;
    param8 = 0;
    param9 = 0;
    param10 = 0;
    param11 = 0;
  } else if (options.effect === 'phase-lab') {
    amount = clampNumber(options.amount ?? params.phaseLabIntensity ?? params.amount, 0, 4, 1.35);
    mix = params.phaseLabMix == null
      ? clampNumber(options.mix, 0, 1, 0.92)
      : clampNumber(params.phaseLabMix, 0, 1, 0.92) * mix;
    param0 = clampNumber(params.phaseLabMode ?? params.mode ?? params.param0, 0, 7, 0);
    param1 = clampNumber(params.phaseLabScale ?? params.scale ?? params.param1, 0.1, 32, 6);
    param2 = clampNumber(params.phaseLabSpeed ?? params.speed ?? params.param2, 0, 4, 0.35);
    param3 = clampNumber(params.phaseLabPhase ?? params.param3, -100, 100, 0);
    param4 = clampNumber(params.phaseLabColorGain ?? params.param4, 0, 4, 1.25);
    param5 = clampNumber(params.phaseLabSourceBleed ?? params.param5, 0, 1, 0.22);
    param6 = clampNumber(params.phaseLabEdgeBoost ?? params.param6, 0, 8, 2.4);
    param7 = clampNumber(params.phaseLabDistortion ?? params.param7, 0, 1, 0.04);
    param8 = clampNumber(params.phaseLabLineDensity ?? params.param8, 0.1, 64, 18);
    param9 = clampNumber(params.phaseLabPolarizerAngle ?? params.param9, -360, 360, 35);
    param10 = clampNumber(params.phaseLabSpectralShift ?? params.param10, -4, 4, 0.35);
    param11 = clampNumber(params.phaseLabFocus ?? params.param11, 0.08, 4, 1.45);
    param12 = clampNumber(params.phaseLabMirrorRadius ?? params.param12, 0.03, 0.45, 0.16);
    param13 = clampNumber(params.phaseLabConeLift ?? params.param13, 0.2, 3, 1.2);
    // Audio fold: the per-frame graph rebuild injects the live audio level as
    // params.audioLevel; reactive off (or silence) packs 0.
    param14 = clampNumber(params.phaseLabAudioReactive ?? 1, 0, 1, 1) >= 0.5
      ? clampNumber(params.phaseLabAudioDrive ?? params.param14, 0, 3, 0.65) *
        clampNumber(params.audioLevel, 0, 1.5, 0)
      : 0;
  } else if (options.effect === 'lens-dirt') {
    amount = clampNumber(options.amount ?? params.dirtAmount ?? params.amount, 0, 1, 0.5);
    param0 = clampNumber(params.dirtScale ?? params.scale ?? params.param0, 0.5, 32, 8);
    param1 = clampNumber(params.dirtThreshold ?? params.param1, 0, 1, 0.6);
    param2 = clampNumber(params.dirtTintWarmth ?? params.param2, 0, 1, 0.4);
    param3 = clampNumber(params.dirtScratches ?? params.param3, 0, 1, 0.2);
    param4 = clampNumber(params.dirtSpots ?? params.param4, 0, 1, 0.6);
    param5 = clampNumber(params.dirtMode ?? params.param5, 0, 2, 0);
    param6 = clampNumber(params.dirtAnimSpeed ?? params.param6, 0, 1, 0);
    param7 = 0;
    param8 = 0;
    param9 = 0;
    param10 = 0;
    param11 = 0;
  } else if (options.effect === 'diffusion-promist') {
    amount = clampNumber(options.amount ?? params.diffAmount ?? params.amount, 0, 1, 0.5);
    mix = params.diffMix == null
      ? clampNumber(options.mix, 0, 1, 1)
      : clampNumber(params.diffMix, 0, 1, 1) * mix;
    param0 = clampNumber(params.diffRadius ?? params.param0, 1, 30, 12);
    param1 = clampNumber(params.diffThreshold ?? params.param1, 0, 1, 0.6);
    param2 = clampNumber(params.diffShadowLift ?? params.param2, 0, 1, 0.3);
    param3 = clampNumber(params.diffHighlightBloom ?? params.param3, 0, 1, 0.5);
    param4 = clampNumber(params.diffHaze ?? params.param4, 0, 1, 0.3);
    param5 = clampNumber(params.diffHazeWarmth ?? params.param5, 0, 1, 0.5);
    param6 = 0;
    param7 = 0;
    param8 = 0;
    param9 = 0;
    param10 = 0;
    param11 = 0;
  } else if (options.effect === 'compression-artifacts') {
    amount = clampNumber(options.amount ?? params.compArtMix ?? params.amount, 0, 1, 1);
    param0 = clampNumber(params.compArtBlockSize ?? params.param0, 2, 64, 8);
    param1 = clampNumber(params.compArtQuality ?? params.param1, 0, 1, 0.4);
    param2 = clampNumber(params.compArtChromaSubsample ?? params.param2, 0, 1, 0.6);
    param3 = clampNumber(params.compArtBlockNoise ?? params.param3, 0, 1, 0.2);
    param4 = clampNumber(params.compArtMode ?? params.param4, 0, 2, 0);
    param5 = 0;
    param6 = 0;
    param7 = 0;
    param8 = 0;
    param9 = 0;
    param10 = 0;
    param11 = 0;
  } else if (options.effect === 'datamosh-lite') {
    amount = clampNumber(options.amount ?? params.amount, 0, 1, 0.5);
    param0 = clampNumber(params.amount2 ?? params.param0, 0, 1, 0.3);
    param1 = clampNumber(params.amount3 ?? params.param1, 0, 1, 0.4);
    param2 = 0;
    param3 = 0;
    param4 = 0;
    param5 = 0;
    param6 = 0;
    param7 = 0;
    param8 = 0;
    param9 = 0;
    param10 = 0;
    param11 = 0;
  } else if (options.effect === 'scanline-drift') {
    amount = clampNumber(options.amount ?? params.scanDriftIntensity ?? params.amount, 0, 1, 0.5);
    param0 = clampNumber(params.scanDriftFrequency ?? params.param0, 1, 200, 80);
    param1 = clampNumber(params.scanDriftSpeed ?? params.param1, 0, 3, 1);
    param2 = clampNumber(params.scanDriftWaveform ?? params.param2, 0, 2, 0);
    param3 = clampNumber(params.scanDriftChromaSplit ?? params.param3, 0, 1, 0.3);
    param4 = clampNumber(params.scanDriftChunkiness ?? params.param4, 0, 1, 0);
    param5 = 0;
    param6 = 0;
    param7 = 0;
    param8 = 0;
    param9 = 0;
    param10 = 0;
    param11 = 0;
  } else if (options.effect === 'tape-dropout') {
    amount = clampNumber(options.amount ?? params.tapeDropoutDensity ?? params.amount, 0, 1, 0.4);
    mix = params.tapeDropoutMix == null
      ? clampNumber(options.mix, 0, 1, 1)
      : clampNumber(params.tapeDropoutMix, 0, 1, 1) * mix;
    param0 = clampNumber(params.tapeDropoutLength ?? params.param0, 0, 1, 0.5);
    param1 = clampNumber(params.tapeDropoutColor ?? params.param1, 0, 2, 0);
    param2 = clampNumber(params.tapeDropoutSpeed ?? params.param2, 0, 3, 1);
    param3 = clampNumber(params.tapeDropoutNoise ?? params.param3, 0, 1, 0.7);
    param4 = 0;
    param5 = 0;
    param6 = 0;
    param7 = 0;
    param8 = 0;
    param9 = 0;
    param10 = 0;
    param11 = 0;
  } else if (options.effect === 'ripple-caustics') {
    amount = clampNumber(options.amount ?? params.causticsIntensity ?? params.amount, 0, 2, 0.6);
    param0 = clampNumber(params.causticsScale ?? params.param0, 0.5, 32, 8);
    param1 = clampNumber(params.causticsSpeed ?? params.param1, 0, 3, 0.6);
    param2 = clampNumber(params.causticsRefraction ?? params.param2, 0, 1, 0.4);
    param3 = clampNumber(params.causticsTintR ?? params.param3, 0, 1, 0.6);
    param4 = clampNumber(params.causticsTintG ?? params.param4, 0, 1, 0.85);
    param5 = clampNumber(params.causticsTintB ?? params.param5, 0, 1, 1);
    param6 = clampNumber(params.causticsMode ?? params.param6, 0, 2, 0);
    param7 = 0;
    param8 = 0;
    param9 = 0;
    param10 = 0;
    param11 = 0;
  } else if (options.effect === 'shockwave') {
    amount = clampNumber(options.amount ?? params.shockAmplitude ?? params.amount, 0, 0.2, 0.06);
    param0 = clampNumber(params.shockTriggerTime ?? params.param0, 0, 1e9, 0);
    param1 = clampNumber(params.shockSpeed ?? params.param1, 0.1, 3, 0.6);
    param2 = clampNumber(params.shockRingWidth ?? params.param2, 0.01, 0.5, 0.15);
    param3 = clampNumber(params.shockCenterX ?? params.param3, 0, 1, 0.5);
    param4 = clampNumber(params.shockCenterY ?? params.param4, 0, 1, 0.5);
    param5 = clampNumber(params.shockChromatic ?? params.param5, 0, 1, 0.3);
    param6 = clampNumber(params.shockMode ?? params.param6, 0, 1, 0);
    param7 = 0;
    param8 = 0;
    param9 = 0;
    param10 = 0;
    param11 = 0;
  } else if (options.effect === 'droste-recursive') {
    amount = clampNumber(options.amount ?? params.drosteZoom ?? params.amount, 1.05, 3, 1.5);
    mix = params.drosteMix == null
      ? clampNumber(options.mix, 0, 1, 1)
      : clampNumber(params.drosteMix, 0, 1, 1) * mix;
    param0 = clampNumber(params.drosteRotation ?? params.param0, -360, 360, 5);
    param1 = clampNumber(params.drosteIterations ?? params.param1, 1, 12, 6);
    param2 = clampNumber(params.drosteOffsetX ?? params.param2, 0, 1, 0.5);
    param3 = clampNumber(params.drosteOffsetY ?? params.param3, 0, 1, 0.5);
    param4 = clampNumber(params.drosteFrameSize ?? params.param4, 0, 0.5, 0.4);
    param5 = 0;
    param6 = 0;
    param7 = 0;
    param8 = 0;
    param9 = 0;
    param10 = 0;
    param11 = 0;
  } else if (options.effect === 'slit-scan') {
    amount = clampNumber(options.amount ?? params.slitScanIntensity ?? params.amount, 0, 1, 0.5);
    param0 = clampNumber(params.slitScanMode ?? params.param0, 0, 3, 0);
    param1 = clampNumber(params.slitScanPattern ?? params.param1, 0, 2, 0);
    param2 = clampNumber(params.slitScanSpeed ?? params.param2, 0, 3, 1);
    param3 = clampNumber(params.slitScanChromaSplit ?? params.param3, 0, 1, 0);
    param4 = 0;
    param5 = 0;
    param6 = 0;
    param7 = 0;
    param8 = 0;
    param9 = 0;
    param10 = 0;
    param11 = 0;
  } else if (options.effect === 'fractal-warp') {
    amount = clampNumber(options.amount ?? params.fractalWarpAmount ?? params.amount, 0, 1, 0.5);
    param0 = clampNumber(params.fractalWarpScale ?? params.param0, 0.5, 16, 4);
    param1 = clampNumber(params.fractalWarpOctaves ?? params.param1, 1, 6, 4);
    param2 = clampNumber(params.fractalWarpSpeed ?? params.param2, 0, 3, 0.7);
    param3 = clampNumber(params.fractalWarpChromatic ?? params.param3, 0, 1, 0.2);
    param4 = clampNumber(params.fractalWarpMode ?? params.param4, 0, 2, 0);
    param5 = 0;
    param6 = 0;
    param7 = 0;
    param8 = 0;
    param9 = 0;
    param10 = 0;
    param11 = 0;
  } else if (options.effect === 'fluid-distort') {
    amount = clampNumber(options.amount ?? params.fluidDistAmount ?? params.amount, 0, 1, 0.5);
    param0 = clampNumber(params.fluidDistScale ?? params.param0, 0.5, 16, 4);
    param1 = clampNumber(params.fluidDistSpeed ?? params.param1, 0, 3, 0.8);
    param2 = clampNumber(params.fluidDistTurbulence ?? params.param2, 0, 1, 0.5);
    param3 = clampNumber(params.fluidDistMode ?? params.param3, 0, 2, 0);
    param4 = 0;
    param5 = 0;
    param6 = 0;
    param7 = 0;
    param8 = 0;
    param9 = 0;
    param10 = 0;
    param11 = 0;
  } else if (options.effect === 'wormhole') {
    amount = clampNumber(options.amount ?? params.wormholePullStrength ?? params.amount, 0, 1, 0.5);
    param0 = clampNumber(params.wormholeRotation ?? params.param0, 0, 3, 1);
    param1 = clampNumber(params.wormholeCenterX ?? params.param1, 0, 1, 0.5);
    param2 = clampNumber(params.wormholeCenterY ?? params.param2, 0, 1, 0.5);
    param3 = clampNumber(params.wormholeTwist ?? params.param3, 0, 3, 0.5);
    param4 = clampNumber(params.wormholeChromatic ?? params.param4, 0, 1, 0.3);
    param5 = clampNumber(params.wormholeAnimSpeed ?? params.param5, 0, 2, 0.5);
    param6 = 0;
    param7 = 0;
    param8 = 0;
    param9 = 0;
    param10 = 0;
    param11 = 0;
  } else if (options.effect === 'vhs-full-deck') {
    amount = clampNumber(options.amount ?? params.vhsFdTracking ?? params.amount, 0, 1, 0.5);
    param0 = clampNumber(params.vhsFdHeadSwitch ?? params.param0, 0, 1, 0.4);
    param1 = clampNumber(params.vhsFdChromaBleed ?? params.param1, 0, 1, 0.5);
    param2 = clampNumber(params.vhsFdDropouts ?? params.param2, 0, 1, 0.3);
    param3 = clampNumber(params.vhsFdTapeNoise ?? params.param3, 0, 1, 0.4);
    param4 = clampNumber(params.vhsFdScanlines ?? params.param4, 0, 1, 0.4);
    param5 = clampNumber(params.vhsFdColorBleed ?? params.param5, 0, 1, 0.3);
    param6 = clampNumber(params.vhsFdSaturation ?? params.param6, 0, 1.5, 0.85);
    param7 = clampNumber(params.vhsFdTrackingJump ?? params.param7, 0, 1, 0.1);
    param8 = clampNumber(params.vhsFdMode ?? params.param8, 0, 2, 1);
    param9 = 0;
    param10 = 0;
    param11 = 0;
  } else if (options.effect === 'topo-warp') {
    amount = clampNumber(options.amount ?? params.twDisplacement ?? params.amount, 0, 1, 0.5);
    mix = params.twMix == null
      ? clampNumber(options.mix, 0, 1, 0.85)
      : clampNumber(params.twMix, 0, 1, 0.85) * mix;
    param0 = clampNumber(params.twContourCount ?? params.param0, 1, 32, 12);
    param1 = clampNumber(params.twContourWidth ?? params.param1, 0.001, 0.05, 0.008);
    param2 = clampNumber(params.twChromaticEdge ?? params.param2, 0, 1, 0.3);
    param3 = clampNumber(params.twColorR ?? params.param3, 0, 1, 0);
    param4 = clampNumber(params.twColorG ?? params.param4, 0, 1, 0.85);
    param5 = clampNumber(params.twColorB ?? params.param5, 0, 1, 1);
    param6 = clampNumber(params.twShadowRidges ?? params.param6, 0, 1, 0.5);
    param7 = 0;
    param8 = 0;
    param9 = 0;
    param10 = 0;
    param11 = 0;
  } else if (options.effect === 'strobe-sequencer') {
    amount = clampNumber(options.amount ?? params.ssIntensity ?? params.amount, 0, 2, 1);
    param0 = clampNumber(params.ssBPM ?? params.param0, 30, 240, 120);
    param1 = clampNumber(params.ssSteps ?? params.param1, 1, 16, 16);
    param2 = clampNumber(params.ssPattern ?? params.param2, 0, 65535, 21845);
    param3 = clampNumber(params.ssMode ?? params.param3, 0, 3, 0);
    param4 = clampNumber(params.ssTintR ?? params.param4, 0, 1, 1);
    param5 = clampNumber(params.ssTintG ?? params.param5, 0, 1, 1);
    param6 = clampNumber(params.ssTintB ?? params.param6, 0, 1, 1);
    param7 = clampNumber(params.ssSwing ?? params.param7, 0, 0.5, 0);
    param8 = 0;
    param9 = 0;
    param10 = 0;
    param11 = 0;
  } else if (options.effect === 'mirror-shards') {
    amount = clampNumber(options.amount ?? params.msShardSize ?? params.amount, 0.05, 0.5, 0.2);
    param0 = clampNumber(params.msShards ?? params.param0, 2, 32, 8);
    param1 = clampNumber(params.msRotation ?? params.param1, 0, 360, 60);
    param2 = clampNumber(params.msChromatic ?? params.param2, 0, 1, 0.3);
    param3 = clampNumber(params.msMode ?? params.param3, 0, 2, 0);
    param4 = clampNumber(params.msDelayAmount ?? params.param4, 0, 1, 0.3);
    param5 = 0;
    param6 = 0;
    param7 = 0;
    param8 = 0;
    param9 = 0;
    param10 = 0;
    param11 = 0;
  } else if (options.effect === 'rorschach-mirror') {
    amount = clampNumber(options.amount ?? params.rmInkAmount ?? params.amount, 0, 1, 0.4);
    param0 = clampNumber(params.rmMode ?? params.param0, 0, 3, 0);
    param1 = clampNumber(params.rmFluidEdges ?? params.param1, 0, 1, 0.3);
    param2 = clampNumber(params.rmTintR ?? params.param2, 0, 1, 0.05);
    param3 = clampNumber(params.rmTintG ?? params.param3, 0, 1, 0.05);
    param4 = clampNumber(params.rmTintB ?? params.param4, 0, 1, 0.05);
    param5 = clampNumber(params.rmBgR ?? params.param5, 0, 1, 0.95);
    param6 = clampNumber(params.rmBgG ?? params.param6, 0, 1, 0.95);
    param7 = clampNumber(params.rmBgB ?? params.param7, 0, 1, 0.92);
    param8 = clampNumber(params.rmMixOriginal ?? params.param8, 0, 1, 0);
    param9 = 0;
    param10 = 0;
    param11 = 0;
  } else if (options.effect === 'glitch-quilt') {
    amount = clampNumber(options.amount ?? params.gqShuffleAmount ?? params.amount, 0, 1, 0.4);
    param0 = clampNumber(params.gqTileSize ?? params.param0, 4, 128, 32);
    param1 = clampNumber(params.gqRotateAmount ?? params.param1, 0, 1, 0.3);
    param2 = clampNumber(params.gqChromaSplit ?? params.param2, 0, 1, 0.3);
    param3 = clampNumber(params.gqTriggerRate ?? params.param3, 0, 3, 1);
    param4 = clampNumber(params.gqMode ?? params.param4, 0, 2, 0);
    param5 = clampNumber(params.gqDelayAmount ?? params.param5, 0, 1, 0.3);
    param6 = 0;
    param7 = 0;
    param8 = 0;
    param9 = 0;
    param10 = 0;
    param11 = 0;
  } else if (options.effect === 'poster-tear') {
    amount = clampNumber(options.amount ?? params.ptTearAmount ?? params.amount, 0, 1, 0.3);
    param0 = clampNumber(params.ptTearAngle ?? params.param0, 0, 360, 35);
    param1 = clampNumber(params.ptTearJitter ?? params.param1, 0, 1, 0.5);
    param2 = clampNumber(params.ptShiftBelow ?? params.param2, 0, 1, 0.5);
    param3 = clampNumber(params.ptOffsetX ?? params.param3, -0.3, 0.3, 0.05);
    param4 = clampNumber(params.ptOffsetY ?? params.param4, -0.3, 0.3, 0.02);
    param5 = clampNumber(params.ptTearGlow ?? params.param5, 0, 1, 0.3);
    param6 = clampNumber(params.ptMode ?? params.param6, 0, 2, 0);
    param7 = 0;
    param8 = 0;
    param9 = 0;
    param10 = 0;
    param11 = 0;
  } else if (options.effect === 'paint-peel') {
    amount = clampNumber(options.amount ?? params.ppAmount ?? params.amount, 0, 1, 0.3);
    param0 = clampNumber(params.ppScale ?? params.param0, 0.5, 16, 4);
    param1 = clampNumber(params.ppLumaBias ?? params.param1, 0, 1, 0.5);
    param2 = clampNumber(params.ppCurl ?? params.param2, 0, 1, 0.5);
    param3 = clampNumber(params.ppShadow ?? params.param3, 0, 1, 0.5);
    param4 = clampNumber(params.ppBgR ?? params.param4, 0, 1, 0.15);
    param5 = clampNumber(params.ppBgG ?? params.param5, 0, 1, 0.13);
    param6 = clampNumber(params.ppBgB ?? params.param6, 0, 1, 0.1);
    param7 = clampNumber(params.ppMode ?? params.param7, 0, 2, 0);
    param8 = 0;
    param9 = 0;
    param10 = 0;
    param11 = 0;
  } else if (options.effect === 'liquid-glass') {
    amount = clampNumber(options.amount ?? params.lgRefraction ?? params.amount, 0, 1, 0.5);
    param0 = clampNumber(params.lgBlobs ?? params.param0, 1, 8, 3);
    param1 = clampNumber(params.lgBlobSize ?? params.param1, 0.02, 0.4, 0.18);
    param2 = clampNumber(params.lgChromatic ?? params.param2, 0, 1, 0.4);
    param3 = clampNumber(params.lgSpecular ?? params.param3, 0, 1, 0.5);
    param4 = clampNumber(params.lgCausticAmount ?? params.param4, 0, 1, 0.3);
    param5 = clampNumber(params.lgSpeed ?? params.param5, 0, 3, 0.5);
    param6 = clampNumber(params.lgTintR ?? params.param6, 0, 1, 0.85);
    param7 = clampNumber(params.lgTintG ?? params.param7, 0, 1, 0.95);
    param8 = clampNumber(params.lgTintB ?? params.param8, 0, 1, 1);
    param9 = 0;
    param10 = 0;
    param11 = 0;
  } else if (options.effect === 'crystal-refract') {
    amount = clampNumber(options.amount ?? params.crystalRefraction ?? params.amount, 0, 1, 0.4);
    param0 = clampNumber(params.crystalScale ?? params.param0, 0.5, 16, 6);
    param1 = clampNumber(params.crystalSparkle ?? params.param1, 0, 1, 0.4);
    param2 = clampNumber(params.crystalEdgeGlow ?? params.param2, 0, 1, 0.5);
    param3 = clampNumber(params.crystalTintR ?? params.param3, 0, 1, 0.85);
    param4 = clampNumber(params.crystalTintG ?? params.param4, 0, 1, 0.95);
    param5 = clampNumber(params.crystalTintB ?? params.param5, 0, 1, 1);
    param6 = clampNumber(params.crystalMode ?? params.param6, 0, 1, 0);
    param7 = 0;
    param8 = 0;
    param9 = 0;
    param10 = 0;
    param11 = 0;
  } else if (options.effect === 'infinite-mirror') {
    amount = clampNumber(options.amount ?? params.infMirrorShrink ?? params.amount, 0.5, 0.95, 0.8);
    param0 = clampNumber(params.infMirrorIterations ?? params.param0, 1, 12, 5);
    param1 = clampNumber(params.infMirrorRotation ?? params.param1, -360, 360, 5);
    param2 = clampNumber(params.infMirrorTintFade ?? params.param2, 0, 1, 0.4);
    param3 = clampNumber(params.infMirrorHueShift ?? params.param3, 0, 1, 0.05);
    param4 = clampNumber(params.infMirrorMode ?? params.param4, 0, 1, 0);
    param5 = clampNumber(params.infMirrorOffsetX ?? params.param5, 0, 1, 0.5);
    param6 = clampNumber(params.infMirrorOffsetY ?? params.param6, 0, 1, 0.5);
    param7 = 0;
    param8 = 0;
    param9 = 0;
    param10 = 0;
    param11 = 0;
  } else if (options.effect === 'tunnel-flight') {
    amount = clampNumber(options.amount ?? params.tunnelSpeed ?? params.amount, 0, 3, 1);
    param0 = clampNumber(params.tunnelTwist ?? params.param0, 0, 3, 0.5);
    param1 = clampNumber(params.tunnelDepth ?? params.param1, 0.5, 3, 1.5);
    param2 = clampNumber(params.tunnelCenterX ?? params.param2, 0, 1, 0.5);
    param3 = clampNumber(params.tunnelCenterY ?? params.param3, 0, 1, 0.5);
    param4 = clampNumber(params.tunnelMode ?? params.param4, 0, 2, 0);
    param5 = clampNumber(params.tunnelChromatic ?? params.param5, 0, 1, 0.2);
    param6 = 0;
    param7 = 0;
    param8 = 0;
    param9 = 0;
    param10 = 0;
    param11 = 0;
  } else if (options.effect === 'volumetric-fog-overlay') {
    amount = clampNumber(options.amount ?? params.fogDensity ?? params.amount, 0, 1, 0.5);
    param0 = clampNumber(params.fogScale ?? params.param0, 0.5, 32, 6);
    param1 = clampNumber(params.fogSpeed ?? params.param1, 0, 2, 0.5);
    param2 = clampNumber(params.fogHeightFalloff ?? params.param2, -1, 1, -0.3);
    param3 = clampNumber(params.fogDepthSim ?? params.param3, 0, 1, 0.5);
    param4 = clampNumber(params.fogColorR ?? params.param4, 0, 1, 0.85);
    param5 = clampNumber(params.fogColorG ?? params.param5, 0, 1, 0.9);
    param6 = clampNumber(params.fogColorB ?? params.param6, 0, 1, 0.95);
    param7 = clampNumber(params.fogTurbulence ?? params.param7, 0, 1, 1);
    param8 = clampNumber(params.fogMode ?? params.param8, 0, 2, 1);
    param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'rain-fog-snow-overlay') {
    amount = clampNumber(options.amount ?? params.weatherDensity ?? params.amount, 0, 1, 0.5);
    param0 = clampNumber(params.weatherType ?? params.param0, 0, 3, 0);
    param1 = clampNumber(params.weatherSpeed ?? params.param1, 0, 3, 1);
    param2 = clampNumber(params.weatherAngle ?? params.param2, -45, 45, 10);
    param3 = clampNumber(params.weatherSize ?? params.param3, 0.5, 3, 1);
    param4 = clampNumber(params.weatherFog ?? params.param4, 0, 1, 0.2);
    param5 = clampNumber(params.weatherColorR ?? params.param5, 0, 1, 0.85);
    param6 = clampNumber(params.weatherColorG ?? params.param6, 0, 1, 0.9);
    param7 = clampNumber(params.weatherColorB ?? params.param7, 0, 1, 1);
    param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'particle-overlay-fx') {
    amount = clampNumber(options.amount ?? params.partDensity ?? params.amount, 0, 1, 0.4);
    param0 = clampNumber(params.partMode ?? params.param0, 0, 4, 0);
    param1 = clampNumber(params.partSize ?? params.param1, 0.5, 4, 1);
    param2 = clampNumber(params.partSpeed ?? params.param2, 0, 3, 1);
    param3 = clampNumber(params.partTwinkle ?? params.param3, 0, 1, 0.5);
    param4 = clampNumber(params.partColorR ?? params.param4, 0, 1, 1);
    param5 = clampNumber(params.partColorG ?? params.param5, 0, 1, 1);
    param6 = clampNumber(params.partColorB ?? params.param6, 0, 1, 0.9);
    param7 = clampNumber(params.partBlend ?? params.param7, 0, 1, 0);
    param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'glint-starburst') {
    amount = clampNumber(options.amount ?? params.glintIntensity ?? params.amount, 0, 2, 0.7);
    param0 = clampNumber(params.glintThreshold ?? params.param0, 0, 1, 0.75);
    param1 = clampNumber(params.glintLength ?? params.param1, 0, 1, 0.4);
    param2 = clampNumber(params.glintPoints ?? params.param2, 2, 12, 4);
    param3 = clampNumber(params.glintRotation ?? params.param3, 0, 360, 0);
    param4 = clampNumber(params.glintColorR ?? params.param4, 0, 1, 1);
    param5 = clampNumber(params.glintColorG ?? params.param5, 0, 1, 0.95);
    param6 = clampNumber(params.glintColorB ?? params.param6, 0, 1, 0.85);
    param7 = 0; param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'emboss-relight') {
    amount = clampNumber(options.amount ?? params.embRelStrength ?? params.amount, 0, 3, 1);
    param0 = clampNumber(params.embRelAngle ?? params.param0, 0, 360, 135);
    param1 = clampNumber(params.embRelHeight ?? params.param1, 0, 4, 1);
    param2 = clampNumber(params.embRelDetail ?? params.param2, 1, 4, 1);
    param3 = clampNumber(params.embRelSpecular ?? params.param3, 0, 1, 0.3);
    param4 = clampNumber(params.embRelColorPreserve ?? params.param4, 0, 1, 0.5);
    param5 = clampNumber(params.embRelAmbient ?? params.param5, 0, 1, 0.3);
    param6 = 0; param7 = 0; param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'pixel-sort') {
    amount = clampNumber(options.amount ?? params.amount, 0, 1, 0.5);
    param0 = clampNumber(params.amount2 ?? params.param0, 0, 1, 0.4);
    param1 = clampNumber(params.amount3 ?? params.param1, 0, 1, 0.3);
    param2 = 0; param3 = 0; param4 = 0; param5 = 0;
    param6 = 0; param7 = 0; param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'neon-tube-trace') {
    amount = clampNumber(options.amount ?? params.ntGlow ?? params.amount, 0, 2, 1);
    param0 = clampNumber(params.ntEdgeThreshold ?? params.param0, 0, 1, 0.15);
    param1 = clampNumber(params.ntTubeWidth ?? params.param1, 0.5, 4, 1.5);
    param2 = clampNumber(params.ntGlowRadius ?? params.param2, 1, 12, 6);
    param3 = clampNumber(params.ntTintR ?? params.param3, 0, 1, 1);
    param4 = clampNumber(params.ntTintG ?? params.param4, 0, 1, 0.2);
    param5 = clampNumber(params.ntTintB ?? params.param5, 0, 1, 0.7);
    param6 = clampNumber(params.ntChase ?? params.param6, 0, 1, 0);
    param7 = clampNumber(params.ntChaseSpeed ?? params.param7, 0, 3, 1);
    param8 = clampNumber(params.ntFlicker ?? params.param8, 0, 1, 0);
    param9 = clampNumber(params.ntBg ?? params.param9, 0, 2, 2);
    param10 = 0; param11 = 0;
  } else if (options.effect === 'hologram-scan') {
    amount = clampNumber(options.amount ?? params.hsIntensity ?? params.amount, 0, 1, 0.7);
    param0 = clampNumber(params.hsScanFreq ?? params.param0, 50, 500, 200);
    param1 = clampNumber(params.hsScanSpeed ?? params.param1, 0, 3, 1);
    param2 = clampNumber(params.hsGridSpacing ?? params.param2, 0, 32, 12);
    param3 = clampNumber(params.hsRGBFlicker ?? params.param3, 0, 1, 0.4);
    param4 = clampNumber(params.hsBrokenBands ?? params.param4, 0, 1, 0.3);
    param5 = clampNumber(params.hsTintR ?? params.param5, 0, 1, 0.4);
    param6 = clampNumber(params.hsTintG ?? params.param6, 0, 1, 0.95);
    param7 = clampNumber(params.hsTintB ?? params.param7, 0, 1, 1);
    param8 = clampNumber(params.hsOpacityFlicker ?? params.param8, 0, 1, 0.3);
    param9 = clampNumber(params.hsEdgeGlow ?? params.param9, 0, 1, 0.6);
    param10 = 0; param11 = 0;
  } else if (options.effect === 'laser-slice') {
    amount = clampNumber(options.amount ?? params.lsGlow ?? params.amount, 0, 2, 1.2);
    param0 = clampNumber(params.lsMode ?? params.param0, 0, 3, 0);
    param1 = clampNumber(params.lsSpeed ?? params.param1, 0, 3, 1);
    param2 = clampNumber(params.lsBeamWidth ?? params.param2, 0.005, 0.1, 0.02);
    param3 = clampNumber(params.lsSparks ?? params.param3, 0, 1, 0.4);
    param4 = clampNumber(params.lsEraseAmount ?? params.param4, 0, 1, 0.5);
    param5 = clampNumber(params.lsTintR ?? params.param5, 0, 1, 1);
    param6 = clampNumber(params.lsTintG ?? params.param6, 0, 1, 0.1);
    param7 = clampNumber(params.lsTintB ?? params.param7, 0, 1, 0.1);
    param8 = clampNumber(params.lsReveal ?? params.param8, 0, 1, 1);
    param9 = clampNumber(params.lsPersistence ?? params.param9, 0, 1, 0.92);
    param10 = 0; param11 = 0;
  } else if (options.effect === 'aura-field') {
    amount = clampNumber(options.amount ?? params.afIntensity ?? params.amount, 0, 2, 1);
    param0 = clampNumber(params.afRadius ?? params.param0, 4, 32, 12);
    param1 = clampNumber(params.afEdgeAmount ?? params.param1, 0, 1, 0.6);
    param2 = clampNumber(params.afLumaAmount ?? params.param2, 0, 1, 0.4);
    param3 = clampNumber(params.afAudioReact ?? params.param3, 0, 2, 0.5);
    param4 = clampNumber(params.afHueShift ?? params.param4, 0, 1, 0);
    param5 = clampNumber(params.afTintR ?? params.param5, 0, 1, 0.6);
    param6 = clampNumber(params.afTintG ?? params.param6, 0, 1, 0.85);
    param7 = clampNumber(params.afTintB ?? params.param7, 0, 1, 1);
    param8 = clampNumber(params.afMode ?? params.param8, 0, 2, 1);
    param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'smoke-disintegrate') {
    amount = clampNumber(options.amount ?? params.smokeAmount ?? params.amount, 0, 1, 0.4);
    param0 = clampNumber(params.smokeScale ?? params.param0, 0.5, 16, 4);
    param1 = clampNumber(params.smokeSpeed ?? params.param1, 0, 3, 1);
    param2 = clampNumber(params.smokeDirection ?? params.param2, 0, 360, 90);
    param3 = clampNumber(params.smokeEdgeFade ?? params.param3, 0, 1, 0.5);
    param4 = clampNumber(params.smokeColorR ?? params.param4, 0, 1, 0.85);
    param5 = clampNumber(params.smokeColorG ?? params.param5, 0, 1, 0.85);
    param6 = clampNumber(params.smokeColorB ?? params.param6, 0, 1, 0.9);
    param7 = clampNumber(params.smokeMode ?? params.param7, 0, 2, 0);
    param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'shimmer-cloth') {
    amount = clampNumber(options.amount ?? params.clothAmplitude ?? params.amount, 0, 1, 0.3);
    param0 = clampNumber(params.clothFrequency ?? params.param0, 1, 30, 8);
    param1 = clampNumber(params.clothSpeed ?? params.param1, 0, 3, 0.7);
    param2 = clampNumber(params.clothThreadDensity ?? params.param2, 1, 200, 60);
    param3 = clampNumber(params.clothThreadDepth ?? params.param3, 0, 1, 0.5);
    param4 = clampNumber(params.clothShimmer ?? params.param4, 0, 2, 0.5);
    param5 = clampNumber(params.clothMode ?? params.param5, 0, 2, 0);
    param6 = 0; param7 = 0; param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'cellular-automata-burn') {
    amount = clampNumber(options.amount ?? params.caMix ?? params.amount, 0, 1, 0.7);
    param0 = clampNumber(params.caCellSize ?? params.param0, 1, 8, 2);
    param1 = clampNumber(params.caBirthThreshold ?? params.param1, 0, 1, 0.5);
    param2 = clampNumber(params.caColorR ?? params.param2, 0, 1, 1);
    param3 = clampNumber(params.caColorG ?? params.param3, 0, 1, 0.5);
    param4 = clampNumber(params.caColorB ?? params.param4, 0, 1, 0.1);
    param5 = clampNumber(params.caMode ?? params.param5, 0, 2, 0);
    param6 = clampNumber(params.caSurvivalLow ?? params.param6, 0, 8, 1.5);
    param7 = clampNumber(params.caSurvivalHigh ?? params.param7, 0, 8, 3.5);
    param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'spectral-prism-tunnel') {
    amount = clampNumber(options.amount ?? params.sptPrismSpread ?? params.amount, 0, 2, 1);
    param0 = clampNumber(params.sptTunnelDepth ?? params.param0, 0.5, 3, 1.5);
    param1 = clampNumber(params.sptRotation ?? params.param1, 0, 3, 1);
    param2 = clampNumber(params.sptSpeed ?? params.param2, 0, 3, 1);
    param3 = clampNumber(params.sptSlices ?? params.param3, 4, 32, 12);
    param4 = clampNumber(params.sptFade ?? params.param4, 0, 1, 0.5);
    param5 = 0; param6 = 0; param7 = 0; param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'led-volume') {
    amount = clampNumber(options.amount ?? params.ledGlow ?? params.amount, 0, 1, 0.5);
    param0 = clampNumber(params.ledVoxelSize ?? params.param0, 8, 32, 16);
    param1 = clampNumber(params.ledDepthPulse ?? params.param1, 0, 1, 0.4);
    param2 = clampNumber(params.ledDepthSpeed ?? params.param2, 0, 3, 1);
    param3 = clampNumber(params.ledPosterize ?? params.param3, 1, 8, 4);
    param4 = clampNumber(params.ledPerspective ?? params.param4, 0, 1, 0.4);
    param5 = clampNumber(params.ledMode ?? params.param5, 0, 2, 1);
    param6 = clampNumber(params.ledBgR ?? params.param6, 0, 1, 0);
    param7 = clampNumber(params.ledBgG ?? params.param7, 0, 1, 0);
    param8 = clampNumber(params.ledBgB ?? params.param8, 0, 1, 0);
    param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'audio-shock-bloom') {
    amount = clampNumber(options.amount ?? params.asbIntensity ?? params.amount, 0, 2, 1);
    param0 = clampNumber(params.asbBloomThreshold ?? params.param0, 0, 1, 0.6);
    param1 = clampNumber(params.asbBloomRadius ?? params.param1, 1, 30, 12);
    param2 = clampNumber(params.asbShockSpeed ?? params.param2, 0.1, 3, 0.8);
    param3 = clampNumber(params.asbShockAmplitude ?? params.param3, 0, 0.2, 0.05);
    param4 = clampNumber(params.asbChromaSplit ?? params.param4, 0, 1, 0.4);
    param5 = clampNumber(params.asbStrobeAmount ?? params.param5, 0, 1, 0.4);
    param6 = clampNumber(params.asbTintR ?? params.param6, 0, 1, 1);
    param7 = clampNumber(params.asbTintG ?? params.param7, 0, 1, 0.95);
    param8 = clampNumber(params.asbTintB ?? params.param8, 0, 1, 0.85);
    param9 = clampNumber(params.asbAudioGate ?? params.param9, 0, 1, 0.3);
    param10 = 0; param11 = 0;
  } else if (options.effect === 'analog-feedback-rack') {
    amount = clampNumber(options.amount ?? params.afrMix ?? params.amount, 0, 1, 0.7);
    param0 = clampNumber(params.afrZoom ?? params.param0, 0.85, 1.15, 1.02);
    param1 = clampNumber(params.afrRotation ?? params.param1, -0.2, 0.2, 0.005);
    param2 = clampNumber(params.afrDecay ?? params.param2, 0, 1, 0.04);
    param3 = clampNumber(params.afrHueShift ?? params.param3, 0, 1, 0.01);
    param4 = clampNumber(params.afrMaskCenter ?? params.param4, 0, 1, 0);
    param5 = clampNumber(params.afrChromaSplit ?? params.param5, 0, 1, 0.2);
    param6 = clampNumber(params.afrOffsetX ?? params.param6, -0.1, 0.1, 0);
    param7 = clampNumber(params.afrOffsetY ?? params.param7, -0.1, 0.1, 0);
    param8 = clampNumber(params.afrMode ?? params.param8, 0, 2, 0);
    param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'club-laser-grid') {
    amount = clampNumber(options.amount ?? params.clgIntensity ?? params.amount, 0, 2, 1);
    param0 = clampNumber(params.clgGridDensity ?? params.param0, 4, 32, 12);
    param1 = clampNumber(params.clgPerspective ?? params.param1, 0, 1, 0.7);
    param2 = clampNumber(params.clgSpeed ?? params.param2, 0, 3, 1);
    param3 = clampNumber(params.clgIntersectionGlow ?? params.param3, 0, 1, 0.7);
    param4 = clampNumber(params.clgLineWidth ?? params.param4, 0.5, 4, 1.5);
    param5 = clampNumber(params.clgTintR ?? params.param5, 0, 1, 0.2);
    param6 = clampNumber(params.clgTintG ?? params.param6, 0, 1, 1);
    param7 = clampNumber(params.clgTintB ?? params.param7, 0, 1, 0.5);
    param8 = clampNumber(params.clgAudioReact ?? params.param8, 0, 2, 0.7);
    param9 = clampNumber(params.clgMode ?? params.param9, 0, 2, 0);
    param10 = 0; param11 = 0;
  } else if (options.effect === 'ghost-exposure') {
    amount = clampNumber(options.amount ?? params.geExposure ?? params.amount, 0, 1, 0.3);
    param0 = clampNumber(params.geDecay ?? params.param0, 0, 1, 0.04);
    param1 = clampNumber(params.geHueShiftPerFrame ?? params.param1, 0, 0.05, 0.005);
    param2 = clampNumber(params.geIntensity ?? params.param2, 0, 2, 1);
    param3 = clampNumber(params.geMode ?? params.param3, 0, 2, 0);
    param4 = clampNumber(params.geClamp ?? params.param4, 0, 1, 0.85);
    param5 = 0; param6 = 0; param7 = 0; param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'dream-diffusion') {
    amount = clampNumber(options.amount ?? params.ddBloomAmount ?? params.amount, 0, 2, 1.2);
    param0 = clampNumber(params.ddBloomRadius ?? params.param0, 1, 30, 14);
    param1 = clampNumber(params.ddHalation ?? params.param1, 0, 1, 0.5);
    param2 = clampNumber(params.ddChromaticBlur ?? params.param2, 0, 1, 0.4);
    param3 = clampNumber(params.ddPastelRolloff ?? params.param3, 0, 1, 0.6);
    param4 = clampNumber(params.ddShadowLift ?? params.param4, 0, 0.5, 0.15);
    param5 = clampNumber(params.ddSoftness ?? params.param5, 0, 1, 0.4);
    param6 = clampNumber(params.ddTintR ?? params.param6, 0, 2, 1.05);
    param7 = clampNumber(params.ddTintG ?? params.param7, 0, 2, 1);
    param8 = clampNumber(params.ddTintB ?? params.param8, 0, 2, 0.95);
    param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'ghost-double') {
    amount = clampNumber(options.amount ?? params.ghostOpacity ?? params.amount, 0, 1, 0.5);
    param0 = clampNumber(params.ghostOffsetX ?? params.param0, -0.3, 0.3, 0.05);
    param1 = clampNumber(params.ghostOffsetY ?? params.param1, -0.3, 0.3, 0);
    param2 = clampNumber(params.ghostMirror ?? params.param2, 0, 1, 0);
    param3 = clampNumber(params.ghostTintR ?? params.param3, 0, 1, 1);
    param4 = clampNumber(params.ghostTintG ?? params.param4, 0, 1, 1);
    param5 = clampNumber(params.ghostTintB ?? params.param5, 0, 1, 1);
    param6 = clampNumber(params.ghostBlend ?? params.param6, 0, 2, 0);
    param7 = 0; param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'depth-parallax') {
    amount = clampNumber(options.amount ?? params.dpDepthStrength ?? params.amount, 0, 1, 0.5);
    param0 = clampNumber(params.dpPushIn ?? params.param0, 0, 1, 0.3);
    param1 = clampNumber(params.dpLayers ?? params.param1, 1, 8, 4);
    param2 = clampNumber(params.dpChromatic ?? params.param2, 0, 1, 0.3);
    param3 = clampNumber(params.dpDepthBoost ?? params.param3, 0.1, 2, 1);
    param4 = clampNumber(params.dpMode ?? params.param4, 0, 2, 0);
    param5 = clampNumber(params.dpPanX ?? params.param5, -1, 1, 0);
    param6 = clampNumber(params.dpPanY ?? params.param6, -1, 1, 0);
    param7 = 0; param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'pixel-sand') {
    amount = clampNumber(options.amount ?? params.psGravity ?? params.amount, 0, 2, 1);
    param0 = clampNumber(params.psTurbulence ?? params.param0, 0, 1, 0.3);
    param1 = clampNumber(params.psThreshold ?? params.param1, 0, 1, 0.6);
    param2 = clampNumber(params.psMode ?? params.param2, 0, 2, 0);
    param3 = clampNumber(params.psReplenish ?? params.param3, 0, 1, 0.6);
    param4 = clampNumber(params.psChromaSplit ?? params.param4, 0, 1, 0);
    param5 = clampNumber(params.psGrainSize ?? params.param5, 1, 6, 3);
    param6 = clampNumber(params.psPersistence ?? params.param6, 0, 1, 0.92);
    param7 = 0; param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'point-cloud-dissolve') {
    amount = clampNumber(options.amount ?? params.pcdDissolve ?? params.amount, 0, 1, 0);
    param0 = clampNumber(params.pcdDotSize ?? params.param0, 1, 12, 4);
    param1 = clampNumber(params.pcdScatterRadius ?? params.param1, 0, 1, 0.4);
    param2 = clampNumber(params.pcdAttract ?? params.param2, 0, 1, 0);
    param3 = clampNumber(params.pcdTurbulence ?? params.param3, 0, 1, 0.3);
    param4 = clampNumber(params.pcdMode ?? params.param4, 0, 2, 1);
    param5 = clampNumber(params.pcdBgR ?? params.param5, 0, 1, 0);
    param6 = clampNumber(params.pcdBgG ?? params.param6, 0, 1, 0);
    param7 = clampNumber(params.pcdBgB ?? params.param7, 0, 1, 0);
    param8 = clampNumber(params.pcdHueShift ?? params.param8, 0, 1, 0);
    param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'explode3-d') {
    amount = clampNumber(options.amount ?? params.amount, 0, 2, 0.3);
    param0 = clampNumber(params.amount2 ?? params.param0, 0, 1, 0);
    param1 = clampNumber(params.amount3 ?? params.param1, 0, 1, 0.3);
    param2 = clampNumber(params.threshold ?? params.param2, 0, 1, 0.7);
    param3 = clampNumber(params.angle ?? params.param3, -100, 100, 0);
    param4 = clampNumber(params.red ?? params.param4, 0, 1, 1);
    param5 = clampNumber(params.green ?? params.param5, 0, 1, 0.95);
    param6 = clampNumber(params.blue ?? params.param6, 0, 1, 0.9);
    param7 = 0; param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'terrain3-d') {
    amount = clampNumber(options.amount ?? params.terrainHeight ?? params.amount, 0, 1, 0.5);
    param0 = clampNumber(params.terrainMode ?? params.param0, 0, 2, 1);
    param1 = clampNumber(params.terrainCamHeight ?? params.param1, 0, 1, 0.5);
    param2 = clampNumber(params.terrainSpeed ?? params.param2, 0, 3, 0.3);
    param3 = clampNumber(params.terrainFog ?? params.param3, 0, 1, 0.4);
    param4 = clampNumber(params.terrainYaw ?? params.param4, -10, 10, 0);
    param5 = clampNumber(params.terrainPitch ?? params.param5, 0, 1, 0.5);
    param6 = clampNumber(params.terrainRoll ?? params.param6, 0, 1, 0);
    param7 = clampNumber(params.terrainFogR ?? params.param7, 0, 1, 0.05);
    param8 = clampNumber(params.terrainFogG ?? params.param8, 0, 1, 0.07);
    param9 = clampNumber(params.terrainFogB ?? params.param9, 0, 1, 0.12);
    param10 = clampNumber(params.terrainHorizonFade ?? params.param10, 0, 1, 0.7);
    param11 = clampNumber(params.terrainSourceMix ?? params.param11, 0, 1, 0);
  } else if (options.effect === 'wrapped-terrain') {
    amount = clampNumber(options.amount ?? params.wtHeight ?? params.amount, 0, 1, 0.4);
    param0 = clampNumber(params.wtShape ?? params.param0, 0, 2, 0);
    param1 = clampNumber(params.wtRotateX ?? params.param1, 0, 1, 0.5);
    param2 = clampNumber(params.wtRotateY ?? params.param2, 0, 1, 0.5);
    param3 = clampNumber(params.wtAutoRotate ?? params.param3, 0, 3, 0.4);
    param4 = clampNumber(params.wtCamDistance ?? params.param4, 1.5, 6, 2.5);
    param5 = clampNumber(params.wtSpecular ?? params.param5, 0, 1, 0.4);
    param6 = clampNumber(params.wtAmbient ?? params.param6, 0, 1, 0.3);
    param7 = clampNumber(params.wtFogDistance ?? params.param7, 0, 2, 0.2);
    param8 = clampNumber(params.wtFogR ?? params.param8, 0, 1, 0.05);
    param9 = clampNumber(params.wtFogG ?? params.param9, 0, 1, 0.07);
    param10 = clampNumber(params.wtFogB ?? params.param10, 0, 1, 0.12);
    param11 = clampNumber(params.wtHorizonFade ?? params.param11, 0, 1, 0.6);
    param12 = clampNumber(params.wtTileScale ?? params.param12, 0.5, 4, 1);
    param13 = clampNumber(params.wtSourceMix ?? params.param13, 0, 1, 0);
  } else if (options.effect === 'string-orb') {
    amount = clampNumber(options.amount ?? params.soIntensity ?? params.amount, 0, 2, 1);
    param0 = clampNumber(params.soRadius ?? params.param0, 0.6, 1.4, 0.85);
    param1 = clampNumber(params.soHeight ?? params.param1, 0, 1, 0.4);
    param2 = clampNumber(params.soLatCount ?? params.param2, 4, 64, 16);
    param3 = clampNumber(params.soLonCount ?? params.param3, 4, 64, 24);
    param4 = clampNumber(params.soDiagCount ?? params.param4, 0, 32, 8);
    param5 = clampNumber(params.soSlope ?? params.param5, -2, 2, 1.5);
    param6 = clampNumber(params.soWidth ?? params.param6, 0.005, 0.05, 0.012);
    param7 = clampNumber(params.soSpin ?? params.param7, -3, 3, 0.4);
    param8 = clampNumber(params.soTilt ?? params.param8, 0, 1, 0.15);
    param9 = clampNumber(params.soFlow ?? params.param9, 0, 3, 0.5);
    param10 = clampNumber(params.soGlow ?? params.param10, 0, 2, 0.7);
    param11 = clampNumber(params.soTileScale ?? params.param11, 0.5, 4, 1);
    param12 = clampNumber(params.soHorizonFade ?? params.param12, 0, 1, 0.7);
    param13 = clampNumber(params.soGlowR ?? params.param13, 0, 1, 0.4);
    param14 = clampNumber(params.soGlowG ?? params.param14, 0, 1, 0.85);
    param15 = clampNumber(params.soGlowB ?? params.param15, 0, 1, 1);
  } else if (options.effect === 'sphere-wireframe') {
    amount = clampNumber(options.amount ?? params.swIntensity ?? params.amount, 0, 2, 1.2);
    param0 = clampNumber(params.swRadius ?? params.param0, 0.6, 1.4, 0.85);
    param1 = clampNumber(params.swHeight ?? params.param1, 0, 1, 0.4);
    param2 = clampNumber(params.swMeridians ?? params.param2, 4, 32, 16);
    param3 = clampNumber(params.swParallels ?? params.param3, 4, 32, 12);
    param4 = clampNumber(params.swWidth ?? params.param4, 0.005, 0.04, 0.012);
    param5 = clampNumber(params.swSpin ?? params.param5, -3, 3, 0.4);
    param6 = clampNumber(params.swTilt ?? params.param6, 0, 1, 0.2);
    param7 = clampNumber(params.swHaloGlow ?? params.param7, 0, 2, 0.7);
    param8 = clampNumber(params.swColorR ?? params.param8, 0, 1, 0.5);
    param9 = clampNumber(params.swColorG ?? params.param9, 0, 1, 0.9);
    param10 = clampNumber(params.swColorB ?? params.param10, 0, 1, 1);
    param11 = clampNumber(params.swFillSource ?? params.param11, 0, 1, 0.4);
    param12 = clampNumber(params.swHorizonFade ?? params.param12, 0, 1, 0.7);
    param13 = clampNumber(params.swTileScale ?? params.param13, 0.5, 4, 1);
  } else if (options.effect === 'voxel-cube-cluster') {
    amount = clampNumber(options.amount ?? params.vccHeight ?? params.amount, 0, 1, 0.5);
    param0 = clampNumber(params.vccGridSize ?? params.param0, 2, 6, 4);
    param1 = clampNumber(params.vccCubeSize ?? params.param1, 0.1, 0.45, 0.22);
    param2 = clampNumber(params.vccSpacing ?? params.param2, 0.4, 1.2, 0.7);
    param3 = clampNumber(params.vccSpin ?? params.param3, 0, 3, 0.5);
    param4 = clampNumber(params.vccTilt ?? params.param4, 0, 1, 0.5);
    param5 = clampNumber(params.vccCamDistance ?? params.param5, 2, 6, 4);
    param6 = clampNumber(params.vccSpecular ?? params.param6, 0, 1, 0.4);
    param7 = clampNumber(params.vccAmbient ?? params.param7, 0, 1, 0.3);
    param8 = clampNumber(params.vccBgR ?? params.param8, 0, 1, 0.04);
    param9 = clampNumber(params.vccBgG ?? params.param9, 0, 1, 0.05);
    param10 = clampNumber(params.vccBgB ?? params.param10, 0, 1, 0.08);
    param11 = clampNumber(params.vccHorizonFade ?? params.param11, 0, 1, 0.6);
  } else if (options.effect === 'mobius-lattice') {
    amount = clampNumber(options.amount ?? params.mlIntensity ?? params.amount, 0, 2, 1);
    param0 = clampNumber(params.mlMajorR ?? params.param0, 0.5, 1.2, 0.85);
    param1 = clampNumber(params.mlRibbonW ?? params.param1, 0.1, 0.5, 0.3);
    param2 = clampNumber(params.mlTwists ?? params.param2, 0.5, 4, 1);
    param3 = clampNumber(params.mlSpin ?? params.param3, -3, 3, 0.5);
    param4 = clampNumber(params.mlTilt ?? params.param4, 0, 1, 0.25);
    param5 = clampNumber(params.mlLineDensity ?? params.param5, 4, 32, 16);
    param6 = clampNumber(params.mlLineWidth ?? params.param6, 0.005, 0.04, 0.015);
    param7 = clampNumber(params.mlLineR ?? params.param7, 0, 1, 1);
    param8 = clampNumber(params.mlLineG ?? params.param8, 0, 1, 0.85);
    param9 = clampNumber(params.mlLineB ?? params.param9, 0, 1, 0.4);
    param10 = clampNumber(params.mlHorizonFade ?? params.param10, 0, 1, 0.6);
    param11 = 0;
  } else if (options.effect === 'crystal-shard-field') {
    amount = clampNumber(options.amount ?? params.csfIntensity ?? params.amount, 0, 2, 1);
    param0 = clampNumber(params.csfShardCount ?? params.param0, 6, 32, 16);
    param1 = clampNumber(params.csfShardSize ?? params.param1, 0.1, 0.6, 0.28);
    param2 = clampNumber(params.csfSpread ?? params.param2, 0.5, 2, 1.2);
    param3 = clampNumber(params.csfChromaEdge ?? params.param3, 0, 1, 0.4);
    param4 = clampNumber(params.csfRefraction ?? params.param4, 0, 1, 0.5);
    param5 = clampNumber(params.csfSpin ?? params.param5, -3, 3, 0.4);
    param6 = clampNumber(params.csfTintR ?? params.param6, 0, 1, 0.85);
    param7 = clampNumber(params.csfTintG ?? params.param7, 0, 1, 0.95);
    param8 = clampNumber(params.csfTintB ?? params.param8, 0, 1, 1);
    param9 = clampNumber(params.csfHorizonFade ?? params.param9, 0, 1, 0.6);
    param10 = 0; param11 = 0;
  } else if (options.effect === 'tube-lattice') {
    amount = clampNumber(options.amount ?? params.tlIntensity ?? params.amount, 0, 2, 1);
    param0 = clampNumber(params.tlTubeCount ?? params.param0, 3, 12, 6);
    param1 = clampNumber(params.tlTubeRadius ?? params.param1, 0.05, 0.3, 0.15);
    param2 = clampNumber(params.tlSpread ?? params.param2, 0.4, 2, 0.9);
    param3 = clampNumber(params.tlSpin ?? params.param3, -3, 3, 0.4);
    param4 = clampNumber(params.tlTilt ?? params.param4, 0, 1, 0.3);
    param5 = clampNumber(params.tlTwist ?? params.param5, 0, 3, 0.5);
    param6 = clampNumber(params.tlRimR ?? params.param6, 0, 1, 0);
    param7 = clampNumber(params.tlRimG ?? params.param7, 0, 1, 0.95);
    param8 = clampNumber(params.tlRimB ?? params.param8, 0, 1, 1);
    param9 = clampNumber(params.tlHorizonFade ?? params.param9, 0, 1, 0.6);
    param10 = 0; param11 = 0;
  } else if (options.effect === 'disco-mirror-ball') {
    amount = clampNumber(options.amount ?? params.dmbIntensity ?? params.amount, 0, 2, 1.2);
    param0 = clampNumber(params.dmbRadius ?? params.param0, 0.6, 1.4, 1);
    param1 = clampNumber(params.dmbFacetCount ?? params.param1, 6, 32, 16);
    param2 = clampNumber(params.dmbSpin ?? params.param2, -3, 3, 0.6);
    param3 = clampNumber(params.dmbTilt ?? params.param3, 0, 1, 0.2);
    param4 = clampNumber(params.dmbChaseSpeed ?? params.param4, 0, 3, 1.2);
    param5 = clampNumber(params.dmbChaseHueWidth ?? params.param5, 0, 1, 0.3);
    param6 = clampNumber(params.dmbSparkle ?? params.param6, 0, 1, 0.5);
    param7 = clampNumber(params.dmbHighlightR ?? params.param7, 0, 1, 1);
    param8 = clampNumber(params.dmbHighlightG ?? params.param8, 0, 1, 1);
    param9 = clampNumber(params.dmbHighlightB ?? params.param9, 0, 1, 0.85);
    param10 = clampNumber(params.dmbHorizonFade ?? params.param10, 0, 1, 0.5);
    param11 = 0;
  } else if (options.effect === 'lissajous-knot') {
    amount = clampNumber(options.amount ?? params.lkIntensity ?? params.amount, 0, 2, 1);
    param0 = clampNumber(params.lkRatioX ?? params.param0, 1, 7, 3);
    param1 = clampNumber(params.lkRatioY ?? params.param1, 1, 7, 4);
    param2 = clampNumber(params.lkRatioZ ?? params.param2, 1, 7, 5);
    param3 = clampNumber(params.lkPhaseX ?? params.param3, 0, 1, 0.25);
    param4 = clampNumber(params.lkPhaseY ?? params.param4, 0, 1, 0);
    param5 = clampNumber(params.lkTubeRadius ?? params.param5, 0.04, 0.2, 0.08);
    param6 = clampNumber(params.lkScale ?? params.param6, 0.5, 1.5, 1);
    param7 = clampNumber(params.lkSpin ?? params.param7, -3, 3, 0.4);
    param8 = clampNumber(params.lkTilt ?? params.param8, 0, 1, 0.25);
    param9 = clampNumber(params.lkTubeR ?? params.param9, 0, 1, 1);
    param10 = clampNumber(params.lkTubeG ?? params.param10, 0, 1, 0.5);
    param11 = clampNumber(params.lkTubeB ?? params.param11, 0, 1, 0.85);
    param12 = clampNumber(params.lkHorizonFade ?? params.param12, 0, 1, 0.6);
  } else if (options.effect === 'helix-particle-stream') {
    amount = clampNumber(options.amount ?? params.hpsIntensity ?? params.amount, 0, 2, 1);
    param0 = clampNumber(params.hpsHelices ?? params.param0, 1, 6, 2);
    param1 = clampNumber(params.hpsHelixRadius ?? params.param1, 0.2, 1, 0.5);
    param2 = clampNumber(params.hpsTurns ?? params.param2, 1, 6, 3);
    param3 = clampNumber(params.hpsHeight ?? params.param3, 1, 3, 2);
    param4 = clampNumber(params.hpsTubeRadius ?? params.param4, 0.02, 0.15, 0.06);
    param5 = clampNumber(params.hpsRiseSpeed ?? params.param5, 0, 3, 1);
    param6 = clampNumber(params.hpsSpin ?? params.param6, -3, 3, 0.3);
    param7 = clampNumber(params.hpsTilt ?? params.param7, 0, 1, 0.2);
    param8 = clampNumber(params.hpsTintR ?? params.param8, 0, 1, 0.4);
    param9 = clampNumber(params.hpsTintG ?? params.param9, 0, 1, 1);
    param10 = clampNumber(params.hpsTintB ?? params.param10, 0, 1, 0.7);
    param11 = clampNumber(params.hpsHorizonFade ?? params.param11, 0, 1, 0.6);
  } else if (options.effect === 'donut-constellation') {
    amount = clampNumber(options.amount ?? params.dcTintIntensity ?? params.amount, 0, 2, 1);
    param0 = clampNumber(params.dcMajorR ?? params.param0, 0.5, 1.4, 1);
    param1 = clampNumber(params.dcMinorR ?? params.param1, 0.05, 0.4, 0.18);
    param2 = clampNumber(params.dcStarCount ?? params.param2, 4, 32, 12);
    param3 = clampNumber(params.dcStarSize ?? params.param3, 0.005, 0.04, 0.025);
    param4 = clampNumber(params.dcSpin ?? params.param4, -3, 3, 0.4);
    param5 = clampNumber(params.dcTilt ?? params.param5, 0, 1, 0.4);
    param6 = clampNumber(params.dcTorusR ?? params.param6, 0, 1, 0.8);
    param7 = clampNumber(params.dcTorusG ?? params.param7, 0, 1, 0.4);
    param8 = clampNumber(params.dcTorusB ?? params.param8, 0, 1, 1);
    param9 = clampNumber(params.dcStarR ?? params.param9, 0, 1, 1);
    param10 = clampNumber(params.dcStarG ?? params.param10, 0, 1, 1);
    param11 = clampNumber(params.dcStarB ?? params.param11, 0, 1, 0.85);
    param12 = clampNumber(params.dcHorizonFade ?? params.param12, 0, 1, 0.6);
  } else if (options.effect === 'sphere-project') {
    amount = clampNumber(options.amount ?? params.amount, 0, 1, 0.8);
    param0 = clampNumber(params.amount2 ?? params.param0, 0, 1, 0.4);
    param1 = clampNumber(params.amount3 ?? params.param1, 0, 1, 0.2);
    param2 = clampNumber(params.threshold ?? params.param2, 0, 1, 0.5);
    param3 = clampNumber(params.red ?? params.param3, 0, 1, 1);
    param4 = clampNumber(params.green ?? params.param4, 0, 1, 0.95);
    param5 = clampNumber(params.blue ?? params.param5, 0, 1, 0.9);
    param6 = 0; param7 = 0; param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'cube-project') {
    amount = clampNumber(options.amount ?? params.amount, 0, 1, 0.6);
    param0 = clampNumber(params.amount2 ?? params.param0, 0, 1, 0.3);
    param1 = clampNumber(params.amount3 ?? params.param1, 0, 1, 0.2);
    param2 = clampNumber(params.angle ?? params.param2, -10, 10, 0.5);
    param3 = clampNumber(params.red ?? params.param3, 0, 1, 1);
    param4 = clampNumber(params.green ?? params.param4, 0, 1, 0.95);
    param5 = clampNumber(params.blue ?? params.param5, 0, 1, 0.9);
    param6 = 0; param7 = 0; param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'cylinder-wrap' || options.effect === 'torus-tunnel' || options.effect === 'shatter3-d'
    || options.effect === 'mobius-strip' || options.effect === 'voxel-displace' || options.effect === 'wave-surface'
    || options.effect === 'origami-fold' || options.effect === 'mirror-room' || options.effect === 'diamond-gem'
    || options.effect === 'shingle-stack') {
    amount = clampNumber(options.amount ?? params.amount, 0, 1, manifest.defaultAmount);
    param0 = clampNumber(params.amount2 ?? params.param0, 0, 1, 0.4);
    param1 = clampNumber(params.amount3 ?? params.param1, 0, 1, 0.2);
    param2 = clampNumber(params.threshold ?? params.param2, 0, 1, 0.5);
    param3 = clampNumber(params.red ?? params.param3, 0, 1, 1);
    param4 = clampNumber(params.green ?? params.param4, 0, 1, 1);
    param5 = clampNumber(params.blue ?? params.param5, 0, 1, 1);
    param6 = 0; param7 = 0; param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'prism-split') {
    amount = clampNumber(options.amount ?? params.amount, 0, 1, 0.5);
    param0 = clampNumber(params.amount2 ?? params.param0, 0, 1, 0.5);
    param1 = clampNumber(params.amount3 ?? params.param1, 0, 1, 0);
    param2 = clampNumber(params.threshold ?? params.param2, 0, 1, 0.3);
    param3 = clampNumber(params.red ?? params.param3, 0, 1, 1);
    param4 = clampNumber(params.green ?? params.param4, 0, 1, 1);
    param5 = clampNumber(params.blue ?? params.param5, 0, 1, 1);
    param6 = 0; param7 = 0; param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'geometric-tile-pro') {
    amount = clampNumber(options.amount ?? params.geomProTileCount ?? params.amount, 0, 1, 0.4);
    param0 = clampNumber(params.geomProFlipRange ?? params.param0, 0, 1, 0.5);
    param1 = clampNumber(params.geomProSpeed ?? params.param1, 0, 1, 0.3);
    param2 = clampNumber(params.geomProGap ?? params.param2, 0, 1, 0.1);
    param3 = 0; param4 = 0; param5 = 0;
    param6 = 0; param7 = 0; param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'time-smear') {
    amount = clampNumber(options.amount ?? params.amount, 0, 1, 0.5);
    param0 = clampNumber(params.amount2 ?? params.param0, 0, 1, 0.5);
    param1 = clampNumber(params.amount3 ?? params.param1, 0, 1, 0.7);
    param2 = clampNumber(params.mode ?? params.param2, 0, 1, 0);
    param3 = clampNumber(params.speed ?? params.param3, 0, 3, 1);
    param4 = 0; param5 = 0;
    param6 = 0; param7 = 0; param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'chronophoto') {
    amount = clampNumber(options.amount ?? params.amount, 0, 1, 0.5);
    param0 = clampNumber(params.amount2 ?? params.param0, 0, 1, 0.3);
    param1 = clampNumber(params.amount3 ?? params.param1, 0, 1, 0.5);
    param2 = clampNumber(params.mode ?? params.param2, 0, 1, 0);
    param3 = clampNumber(params.speed ?? params.param3, 0, 3, 1);
    param4 = 0; param5 = 0;
    param6 = 0; param7 = 0; param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'optical-flow-datamosh') {
    amount = clampNumber(options.amount ?? params.ofdmIntensity ?? params.amount, 0, 1, 0.7);
    param0 = clampNumber(params.ofdmMotionScale ?? params.param0, 0, 3, 1);
    param1 = clampNumber(params.ofdmPersistence ?? params.param1, 0, 1, 0.7);
    param2 = clampNumber(params.ofdmChromaSplit ?? params.param2, 0, 1, 0.3);
    param3 = clampNumber(params.ofdmBlockSize ?? params.param3, 2, 48, 12);
    param4 = clampNumber(params.ofdmFreeze ?? params.param4, 0, 1, 0);
    param5 = clampNumber(params.ofdmMode ?? params.param5, 0, 2, 0);
    param6 = 0; param7 = 0; param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'paint-drip') {
    amount = clampNumber(options.amount ?? params.dripLength ?? params.amount, 0, 1, 0.35);
    param0 = clampNumber(params.dripColumns ?? params.param0, 4, 80, 22);
    param1 = clampNumber(params.dripSpeed ?? params.param1, 0, 3, 0.6);
    param2 = clampNumber(params.dripWobble ?? params.param2, 0, 1, 0.4);
    param3 = clampNumber(params.dripGloss ?? params.param3, 0, 1, 0.35);
    param4 = clampNumber(params.dripStreak ?? params.param4, 0, 1, 0.6);
    param5 = 0; param6 = 0; param7 = 0; param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'ink-flow') {
    amount = clampNumber(options.amount ?? params.inkAmount ?? params.amount, 0, 1, 0.5);
    param0 = clampNumber(params.inkScale ?? params.param0, 0.5, 12, 3);
    param1 = clampNumber(params.inkSpeed ?? params.param1, 0, 3, 0.5);
    param2 = clampNumber(params.inkAngle ?? params.param2, 0, 360, 90);
    param3 = clampNumber(params.inkStream ?? params.param3, 0, 1, 0.35);
    param4 = clampNumber(params.inkBleed ?? params.param4, 0, 1, 0.6);
    param5 = clampNumber(params.inkPigment ?? params.param5, 0, 1, 0.5);
    param6 = clampNumber(params.inkMix ?? params.param6, 0, 1, 1);
    param7 = 0; param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'block-corrupt') {
    amount = clampNumber(options.amount ?? params.bcIntensity ?? params.amount, 0, 1, 0.55);
    param0 = clampNumber(params.bcSpeed ?? params.param0, 0, 3, 0.8);
    param1 = clampNumber(params.bcBlockSize ?? params.param1, 8, 96, 32);
    param2 = clampNumber(params.bcSmear ?? params.param2, 0, 1, 0.6);
    param3 = clampNumber(params.bcRun ?? params.param3, 0, 1, 0.5);
    param4 = clampNumber(params.bcColorFault ?? params.param4, 0, 1, 0.45);
    param5 = clampNumber(params.bcMotion ?? params.param5, 0, 1, 0.5);
    // Audio react folds the live level (params.audioLevel, injected by the
    // per-frame rebuild) into one number; silence or react 0 packs 0.
    param6 = clampNumber(params.bcAudioReact ?? 0, 0, 1, 0) * clampNumber(params.audioLevel, 0, 1.5, 0);
    param7 = clampNumber(params.bcMix ?? params.param7, 0, 1, 1);
    param8 = nativeEffectSeed(params.bcSeed);
    param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'data-bend') {
    amount = clampNumber(options.amount ?? params.dbIntensity ?? params.amount, 0, 1, 0.6);
    param0 = clampNumber(params.dbSpeed ?? params.param0, 0, 3, 0.6);
    param1 = clampNumber(params.dbStride ?? params.param1, 0, 1, 0.4);
    param2 = clampNumber(params.dbBandSize ?? params.param2, 0, 1, 0.45);
    param3 = clampNumber(params.dbChannelSlip ?? params.param3, 0, 1, 0.5);
    param4 = clampNumber(params.dbBitCrush ?? params.param4, 0, 1, 0.35);
    param5 = clampNumber(params.dbAudioReact ?? 0, 0, 1, 0) * clampNumber(params.audioLevel, 0, 1.5, 0);
    param6 = clampNumber(params.dbMix ?? params.param6, 0, 1, 1);
    param7 = nativeEffectSeed(params.dbSeed);
    param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'flow-field-trails') {
    amount = clampNumber(options.amount ?? params.fftTrailLength ?? params.amount, 0, 1, 0.4);
    param0 = clampNumber(params.fftFlowScale ?? params.param0, 0.5, 16, 4);
    param1 = clampNumber(params.fftSamples ?? params.param1, 4, 32, 24);
    param2 = clampNumber(params.fftSpeed ?? params.param2, 0, 3, 0.8);
    param3 = clampNumber(params.fftChromaSplit ?? params.param3, 0, 1, 0.3);
    param4 = clampNumber(params.fftContrast ?? params.param4, 0.1, 4, 1);
    param5 = clampNumber(params.fftMode ?? params.param5, 0, 2, 0);
    param6 = clampNumber(params.fftColorCycle ?? params.param6, 0, 1, 0);
    param7 = 0; param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'reaction-diffusion') {
    amount = clampNumber(options.amount ?? params.rdMix ?? params.amount, 0, 1, 0.6);
    param0 = clampNumber(params.rdPatternScale ?? params.param0, 0.1, 4, 1);
    param1 = clampNumber(params.rdLumaMask ?? params.param1, 0, 1, 0.5);
    param2 = clampNumber(params.rdMode ?? params.param2, 0, 2, 0);
    param3 = clampNumber(params.rdColorR ?? params.param3, 0, 1, 0.4);
    param4 = clampNumber(params.rdColorG ?? params.param4, 0, 1, 0.85);
    param5 = clampNumber(params.rdColorB ?? params.param5, 0, 1, 1);
    param6 = clampNumber(params.rdFeedRate ?? params.param6, 0, 0.2, 0.055);
    param7 = clampNumber(params.rdKillRate ?? params.param7, 0, 0.2, 0.062);
    param8 = clampNumber(params.rdDiffusionA ?? params.param8, 0.5, 1.5, 1);
    param9 = clampNumber(params.rdDiffusionB ?? params.param9, 0.2, 1, 0.5);
    param10 = clampNumber(params.rdReseed ?? params.param10, 0, 1, 0.3);
    param11 = 0;
  } else if (options.effect === 'feedback-zoom') {
    amount = clampNumber(options.amount ?? params.amount, 0, 1, 0.7);
    param0 = clampNumber(params.feedbackZoom ?? params.param0, 0.85, 1.15, 1.02);
    param1 = clampNumber(params.feedbackRotation ?? params.param1, -0.2, 0.2, 0.005);
    param2 = clampNumber(params.feedbackDecay ?? params.param2, 0, 1, 0.05);
    param3 = clampNumber(params.centerX ?? params.param3, 0, 1, 0.5);
    param4 = clampNumber(params.centerY ?? params.param4, 0, 1, 0.5);
    param5 = clampNumber(params.feedbackHueShift ?? params.param5, 0, 1, 0);
    param6 = clampNumber(params.feedbackMaskCenter ?? params.param6, 0, 1, 0);
    param7 = 0; param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'motion-trails') {
    amount = clampNumber(options.amount ?? params.motionTrailsLength ?? params.amount, 0, 1, 0.4);
    param0 = clampNumber(params.motionTrailsAngle ?? params.param0, 0, 360, 0);
    param1 = clampNumber(params.motionTrailsSamples ?? params.param1, 4, 32, 16);
    param2 = clampNumber(params.motionTrailsFalloff ?? params.param2, 0, 1, 0.5);
    param3 = clampNumber(params.motionTrailsChromaSplit ?? params.param3, 0, 1, 0.2);
    param4 = clampNumber(params.motionTrailsMode ?? params.param4, 0, 2, 0);
    param5 = 0;
    param6 = 0; param7 = 0; param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'echo-repeat') {
    amount = clampNumber(options.amount ?? params.echoDecay ?? params.amount, 0.05, 0.95, 0.7);
    param0 = clampNumber(params.echoCount ?? params.param0, 2, 12, 5);
    param1 = clampNumber(params.echoOffsetX ?? params.param1, -0.3, 0.3, 0.05);
    param2 = clampNumber(params.echoOffsetY ?? params.param2, -0.3, 0.3, 0.05);
    param3 = clampNumber(params.echoHueShift ?? params.param3, 0, 1, 0.02);
    param4 = clampNumber(params.echoMode ?? params.param4, 0, 2, 0);
    param5 = 0;
    param6 = 0; param7 = 0; param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'light-paint') {
    amount = clampNumber(options.amount ?? params.lightPaintIntensity ?? params.amount, 0, 2, 0.7);
    param0 = clampNumber(params.lightPaintThreshold ?? params.param0, 0, 1, 0.5);
    param1 = clampNumber(params.lightPaintTrailLength ?? params.param1, 0, 1, 0.4);
    param2 = clampNumber(params.lightPaintFlowAngle ?? params.param2, 0, 360, 0);
    param3 = clampNumber(params.lightPaintFlowScale ?? params.param3, 0.5, 16, 6);
    param4 = clampNumber(params.lightPaintChromaShift ?? params.param4, 0, 1, 0.3);
    param5 = clampNumber(params.lightPaintTintR ?? params.param5, 0, 1, 1);
    param6 = clampNumber(params.lightPaintTintG ?? params.param6, 0, 1, 0.8);
    param7 = clampNumber(params.lightPaintTintB ?? params.param7, 0, 1, 0.3);
    param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  } else if (options.effect === 'binary-code') {
    // effectUX vocabulary (bin*): density/speed/cell/contrast/bgMix/colorRGB.
    param0 = clampNumber(params.binDensity ?? params.param0, 0, 1, 0.7);
    param1 = clampNumber(params.binSpeed ?? params.param1, 0, 3, 0.5);
    param2 = clampNumber(params.binCellSize ?? params.param2, 6, 32, 12);
    param3 = clampNumber(params.binContrast ?? params.param3, 0, 2, 1);
    param4 = clampNumber(params.binBgMix ?? params.param4, 0, 1, 0.5);
    param5 = clampNumber(params.binColorR ?? params.param5, 0, 1, 0);
    param6 = clampNumber(params.binColorG ?? params.param6, 0, 1, 1);
    param7 = clampNumber(params.binColorB ?? params.param7, 0, 1, 0.3);
  } else if (options.effect === 'matrix-rain') {
    // effectUX vocabulary (matrix*).
    param0 = clampNumber(params.matrixDensity ?? params.param0, 0, 1, 0.6);
    param1 = clampNumber(params.matrixSpeed ?? params.param1, 0, 3, 1);
    param2 = clampNumber(params.matrixCellSize ?? params.param2, 6, 32, 14);
    param3 = clampNumber(params.matrixTrailLength ?? params.param3, 0, 1, 0.5);
    param4 = clampNumber(params.matrixBgMix ?? params.param4, 0, 1, 0.5);
    param5 = clampNumber(params.matrixColorR ?? params.param5, 0, 1, 0);
    param6 = clampNumber(params.matrixColorG ?? params.param6, 0, 1, 1);
    param7 = clampNumber(params.matrixColorB ?? params.param7, 0, 1, 0.4);
  } else if (options.effect === 'dot-matrix') {
    // effectUX vocabulary (dm*).
    param0 = clampNumber(params.dmDotShape ?? params.param0, 0, 2, 0);
    param1 = clampNumber(params.dmDotSize ?? params.param1, 4, 32, 12);
    param2 = clampNumber(params.dmGap ?? params.param2, 0, 1, 0.2);
    param3 = clampNumber(params.dmPosterize ?? params.param3, 1, 8, 4);
    param4 = clampNumber(params.dmGlow ?? params.param4, 0, 1, 0.4);
    param5 = clampNumber(params.dmBgR ?? params.param5, 0, 1, 0);
    param6 = clampNumber(params.dmBgG ?? params.param6, 0, 1, 0);
    param7 = clampNumber(params.dmBgB ?? params.param7, 0, 1, 0);
  } else if (options.effect === 'block-mosaic') {
    // effectUX vocabulary (mosaic*).
    param0 = clampNumber(params.mosaicMode ?? params.param0, 0, 3, 0);
    param1 = clampNumber(params.mosaicTileSize ?? params.param1, 8, 64, 24);
    param2 = clampNumber(params.mosaicGrout ?? params.param2, 0, 1, 0.15);
    param3 = clampNumber(params.mosaicColorJitter ?? params.param3, 0, 1, 0.1);
    param4 = clampNumber(params.mosaicGroutR ?? params.param4, 0, 1, 0.1);
    param5 = clampNumber(params.mosaicGroutG ?? params.param5, 0, 1, 0.1);
    param6 = clampNumber(params.mosaicGroutB ?? params.param6, 0, 1, 0.1);
  } else if (options.effect === 'geometric-tile') {
    // effectUX vocabulary (geom*).
    param0 = clampNumber(params.geomMode ?? params.param0, 0, 3, 0);
    param1 = clampNumber(params.geomTiles ?? params.param1, 1, 16, 4);
    param2 = clampNumber(params.geomRotation ?? params.param2, 0, 360, 90);
    param3 = clampNumber(params.geomOffsetX ?? params.param3, 0, 1, 0);
    param4 = clampNumber(params.geomMix ?? params.param4, 0, 1, 1);
  } else if (options.effect === 'comic-ink') {
    // effectUX vocabulary (comicInk*); ink strength folds into amount.
    amount = clampNumber(options.amount ?? params.comicInkStrength ?? params.amount, 0, 3, 1.2);
    param0 = clampNumber(params.comicInkThreshold ?? params.threshold ?? params.param0, 0, 1, 0.3);
    param1 = clampNumber(params.comicInkPosterize ?? params.param1, 2, 12, 5);
    param2 = clampNumber(params.comicInkHalftone ?? params.param2, 0, 1, 0.4);
    param3 = clampNumber(params.comicInkHalftoneSize ?? params.param3, 2, 16, 6);
    param4 = clampNumber(params.comicInkColorMix ?? params.colorMix ?? params.param4, 0, 1, 0.3);
    param5 = clampNumber(params.comicInkR ?? params.param5, 0, 1, 0);
    param6 = clampNumber(params.comicInkG ?? params.param6, 0, 1, 0);
    param7 = clampNumber(params.comicInkB ?? params.param7, 0, 1, 0);
  } else if (options.effect === 'watercolor') {
    // effectUX vocabulary (watercolor*); pigment bleed folds into amount.
    amount = clampNumber(options.amount ?? params.watercolorBleed ?? params.amount, 0, 1.5, 0.5);
    param0 = clampNumber(params.watercolorEdgeDarken ?? params.param0, 0, 1, 0.5);
    param1 = clampNumber(params.watercolorWetness ?? params.param1, 0, 1, 0.3);
    param2 = clampNumber(params.watercolorGranulation ?? params.param2, 0, 1, 0.2);
    param3 = clampNumber(params.watercolorPaperTexture ?? params.param3, 0, 1, 0.4);
    param4 = clampNumber(params.watercolorPaperScale ?? params.param4, 1, 32, 8);
    param5 = clampNumber(params.watercolorPaperHue ?? params.param5, 0, 2, 0);
  } else if (options.effect === 'oil-paint') {
    // effectUX vocabulary (oilPaint*); brush radius folds into amount.
    amount = clampNumber(options.amount ?? params.oilPaintRadius ?? params.radius ?? params.amount, 1, 8, 4);
    param0 = clampNumber(params.oilPaintIntensity ?? params.param0, 4, 24, 12);
    param1 = clampNumber(params.oilPaintBrushLength ?? params.param1, 0, 2, 0.6);
    param2 = clampNumber(params.oilPaintBristle ?? params.param2, 0, 1, 0.4);
    param3 = clampNumber(params.oilPaintColorPunch ?? params.param3, 0, 1, 0.3);
    param4 = clampNumber(params.oilPaintHighlight ?? params.param4, 0, 1, 0.2);
    param5 = clampNumber(params.oilPaintMode ?? params.mode ?? params.param5, 0, 1, 0);
  } else if (options.effect === 'noise') {
    // effectUX vocabulary (noise*).
    amount = clampNumber(options.amount ?? params.noiseAmount ?? params.amount, 0, 1, 0.2);
    param0 = clampNumber(params.noiseType ?? params.param0, 0, 4, 0);
    param1 = clampNumber(params.noiseMode ?? params.param1, 0, 4, 0);
    param2 = clampNumber(params.noiseScale ?? params.scale ?? params.param2, 0.5, 32, 1);
    param3 = clampNumber(params.noiseMono ?? params.param3, 0, 1, 0);
    param4 = clampNumber(params.noiseShadow ?? params.param4, 0, 1, 1);
    param5 = clampNumber(params.noiseMid ?? params.param5, 0, 1, 1);
    param6 = clampNumber(params.noiseHigh ?? params.param6, 0, 1, 1);
    param7 = clampNumber(params.noiseAnimSpeed ?? params.param7, 0, 2, 1);
    param8 = clampNumber(params.seed ?? params.param8, -100000, 100000, 0);
  } else if (options.effect === 'thermal-contour') {
    // effectUX vocabulary (tc*); tcIntensity folds into amount, tcMix into mix.
    amount = clampNumber(options.amount ?? params.tcIntensity ?? params.amount, 0, 2, 1);
    mix = params.tcMix == null
      ? clampNumber(options.mix, 0, 1, 0.85)
      : clampNumber(params.tcMix, 0, 1, 0.85) * mix;
    param0 = clampNumber(params.tcPalette ?? params.param0, 0, 3, 0);
    param1 = clampNumber(params.tcContourCount ?? params.param1, 1, 12, 8);
    param2 = clampNumber(params.tcContourWidth ?? params.param2, 0.001, 0.02, 0.005);
    param3 = clampNumber(params.tcContourGlow ?? params.param3, 0, 1, 0.5);
    param4 = clampNumber(params.tcTrackBlobs ?? params.param4, 0, 1, 0.4);
    param5 = 0;
    param6 = 0;
    param7 = 0;
  } else if (options.effect === 'gamma') {
    param0 = clampNumber(params.gammaShadows ?? params.param0, 0.2, 3, 1);
    param1 = clampNumber(params.gammaMids ?? params.param1, 0.2, 3, 1);
    param2 = clampNumber(params.gammaHighlights ?? params.param2, 0.2, 3, 1);
    param3 = clampNumber(params.gammaMix ?? params.param3, 0, 1, 1);
    param4 = 0; param5 = 0; param6 = 0; param7 = 0;
  } else if (options.effect === 'invert') {
    param0 = clampNumber(params.invertMode ?? params.param0, 0, 4, 0);
    param1 = clampNumber(params.invertThreshold ?? params.param1, 0, 1, 0.5);
    param2 = clampNumber(params.invertStrobeRate ?? params.param2, 0, 10, 4);
    param3 = 0; param4 = 0; param5 = 0; param6 = 0; param7 = 0;
  } else if (options.effect === 'posterize') {
    param0 = clampNumber(params.posterizeDither ?? params.param0, 0, 1, 0);
    param1 = clampNumber(params.posterizeAnimSpeed ?? params.param1, 0, 2, 0);
    param2 = clampNumber(params.posterizePalette ?? params.param2, 0, 3, 0);
    param3 = 0; param4 = 0; param5 = 0; param6 = 0; param7 = 0;
  } else if (options.effect === 'recursive-echo') {
    amount = clampNumber(options.amount ?? params.recEchoOpacity ?? params.amount, 0.05, 0.95, 0.6);
    param0 = clampNumber(params.recEchoDepth ?? params.param0, 2, 16, 5);
    param1 = clampNumber(params.recEchoZoom ?? params.param1, 0.7, 1.1, 0.95);
    param2 = clampNumber(params.recEchoRotation ?? params.param2, -180, 180, 5);
    param3 = clampNumber(params.recEchoHueShift ?? params.param3, 0, 1, 0.05);
    param4 = clampNumber(params.recEchoOffsetX ?? params.param4, -0.3, 0.3, 0.02);
    param5 = clampNumber(params.recEchoOffsetY ?? params.param5, -0.3, 0.3, 0.02);
    param6 = clampNumber(params.recEchoMode ?? params.param6, 0, 2, 0);
    param7 = 0; param8 = 0; param9 = 0; param10 = 0; param11 = 0;
  }
  return [
    width,
    height,
    time,
    frameDelta,
    manifest.code,
    amount,
    mix,
    frameIndex,
    param0,
    param1,
    param2,
    param3,
    param4,
    param5,
    param6,
    param7,
    param8,
    param9,
    param10,
    param11,
    param12,
    param13,
    param14,
    param15,
    0, 0, 1, 1, // Filled from live source-frame content bounds by the core.
  ];
}

function buildNativeEffectPassRenderPass(
  options: NativeEffectPassOptions,
  manifest: NativeEffectPassManifestEntry,
  uniformId: string,
  nameSuffix = '',
): Record<string, unknown> {
  return {
    name: `effect-pass-${manifest.id}${nameSuffix}`,
    shader_id: NATIVE_EFFECT_PASS_SHADER_ID,
    target: 'source_frame',
    source_id: options.targetSourceId,
    seq: Math.max(0, Math.round(options.seq ?? options.frameIndex ?? 0)),
    vertex_entry: 'vs_full',
    fragment_entry: 'fs_effect',
    vertex_count: 3,
    instance_count: 1,
    clear: options.clear ?? true,
    clear_color: [0, 0, 0, 0],
    blend: 'replace',
    bindings: [
      { binding: 0, kind: 'source-frame-texture', source_id: options.sourceId },
      { binding: 1, kind: 'source-frame-sampler' },
      { binding: 2, resource: uniformId, kind: 'uniform' },
    ],
  };
}


function withCubeLuts(graph: NativeEffectPassGraph, options: NativeEffectPassChainOptions): NativeEffectPassGraph {
  options.effects.forEach((effect, index) => {
    if (effect.effect !== 'cube-lut') return;
    const pass = graph.config.render_passes[index];
    const bindings = pass.bindings as Array<Record<string, unknown>>;
    const uniformId = String(bindings[2].resource);
    const handle = effect.params?.lutHandle ?? 0;
    const lut = cubeLutForHandle(handle);
    const replacement = buildNativeCubeLutGraph({ lut, sourceId: '__input', targetSourceId: '__output', strength: handle === 0 ? 0 : (effect.params?.amount ?? effect.amount ?? 1) * (effect.mix ?? 1) });
    // The `:table` suffix ends the id, so a buffer prune by prefix removes
    // only this table (handle 1 must not also match handle 12).
    const tableId = `${uniformId}:lut:${handle}:table`;
    graph.config.buffers = graph.config.buffers.filter(buffer => buffer.id !== uniformId);
    graph.config.buffers.push({ ...replacement.buffers[0], id: uniformId }, { ...replacement.buffers[1], id: tableId, persistent: true, immutable_lut: true });
    pass.shader_id = replacement.render_passes[0].shader_id;
    bindings.push({ binding: 3, kind: 'read-only-storage', resource: tableId });
  });
  return graph;
}

export function buildNativeEffectPassGraph(options: NativeEffectPassOptions): NativeEffectPassGraph {
  const manifest = nativeEffectPassManifestEntry(options.effect);
  const targetSourceId = options.targetSourceId || `${options.sourceId}:effect:${options.effect}`;
  const safeTarget = safeGraphId(targetSourceId);
  const uniformId = `effect-pass:${safeTarget}:uniform`;
  const renderOptions = { ...options, targetSourceId };
  return withCubeLuts({
    effect: manifest.id,
    config: {
      buffers: [{
        id: uniformId,
        kind: 'uniform',
        byte_length: 112,
        initial_f32: packNativeEffectPassUniforms(options),
      }],
      passes: [],
      readbacks: [],
      render_passes: [buildNativeEffectPassRenderPass(renderOptions, manifest, uniformId)],
    },
  }, { ...options, effects: [options] });
}

/** Ping-pong layers in the core's full-resolution composite texture. */
const COMPOSITE_FRAME_SLOTS = 2;

/**
 * Effect-pass chain over the finished composite, for composition FX.
 *
 * Same shaders and same uniforms as the per-layer chain — the only
 * difference is where the pixels live. Per-layer effects read and write the
 * square, quality-tier-sized source-frame array; the composite must stay at
 * output resolution, so the core keeps a separate pair of full-size layers
 * and these passes ping-pong between them.
 *
 * The core seeds layer 0 with the composited frame, so pass i reads layer
 * i % 2 and writes the other. The last pass therefore lands on
 * effects.length % 2, which is the layer the core blits back to the mirror.
 */
export function buildCompositeEffectPassChainGraph(
  options: NativeEffectPassChainOptions,
): NativeEffectPassGraph {
  const effects = options.effects.filter(
    (effect) => effect && NATIVE_EFFECT_PASS_BY_ID.has(effect.effect),
  );
  if (!effects.length) {
    throw new Error('Composite effect-pass chain requires at least one supported effect');
  }

  const buffers: Array<Record<string, unknown>> = [];
  const renderPasses: Array<Record<string, unknown>> = [];

  effects.forEach((effect, index) => {
    const manifest = nativeEffectPassManifestEntry(effect.effect);
    const readIndex = index % COMPOSITE_FRAME_SLOTS;
    const writeIndex = (index + 1) % COMPOSITE_FRAME_SLOTS;
    const uniformId = `composite-fx:pass:${index}:uniform`;
    const passOptions: NativeEffectPassOptions = {
      ...options,
      sourceId: `composite-frame:${readIndex}`,
      targetSourceId: `composite-frame:${writeIndex}`,
      effect: effect.effect,
      amount: effect.amount,
      mix: effect.mix,
      params: effect.params,
    };
    buffers.push({
      id: uniformId,
      kind: 'uniform',
      byte_length: 112,
      initial_f32: packNativeEffectPassUniforms(passOptions),
    });
    renderPasses.push({
      name: `composite-fx-${manifest.id}-${index}`,
      shader_id: NATIVE_EFFECT_PASS_SHADER_ID,
      target: 'composite_frame',
      slot: writeIndex,
      seq: Math.max(0, Math.round(options.seq ?? options.frameIndex ?? 0)) + index,
      vertex_entry: 'vs_full',
      fragment_entry: 'fs_effect',
      vertex_count: 3,
      instance_count: 1,
      // Replace, not blend: each pass owns its target layer outright.
      clear: true,
      clear_color: [0, 0, 0, 0],
      blend: 'replace',
      bindings: [
        { binding: 0, kind: 'composite-frame-texture', slot: readIndex },
        { binding: 1, kind: 'source-frame-sampler' },
        { binding: 2, resource: uniformId, kind: 'uniform' },
      ],
    });
  });

  return withCubeLuts({
    effect: effects[0].effect,
    effects: effects.map((effect) => effect.effect),
    config: { buffers, passes: [], readbacks: [], render_passes: renderPasses },
  }, { ...options, effects });
}

export function buildNativeEffectPassChainGraph(options: NativeEffectPassChainOptions): NativeEffectPassGraph {
  const effects = options.effects.filter((effect) => effect && NATIVE_EFFECT_PASS_BY_ID.has(effect.effect));
  if (!effects.length) {
    throw new Error('Native effect-pass chain requires at least one supported effect');
  }
  if (effects.length === 1) {
    return buildNativeEffectPassGraph({
      ...options,
      effect: effects[0].effect,
      amount: effects[0].amount,
      mix: effects[0].mix,
      params: effects[0].params,
    });
  }

  const buffers: Array<Record<string, unknown>> = [];
  const renderPasses: Array<Record<string, unknown>> = [];
  const finalTargetSourceId = options.targetSourceId || `${options.sourceId}:effect:${effects[effects.length - 1].effect}`;
  const safeFinalTarget = safeGraphId(finalTargetSourceId);
  const intermediatePrefix = safeGraphId(options.intermediatePrefix || `${finalTargetSourceId}:chain`);
  let currentSourceId = options.sourceId;

  effects.forEach((effect, index) => {
    const manifest = nativeEffectPassManifestEntry(effect.effect);
    const targetSourceId = index === effects.length - 1
      ? finalTargetSourceId
      : `${intermediatePrefix}:step:${index % 2}`;
    const uniformId = `effect-pass:${safeFinalTarget}:pass:${index}:uniform`;
    const passOptions: NativeEffectPassOptions = {
      ...options,
      sourceId: currentSourceId,
      targetSourceId,
      effect: effect.effect,
      amount: effect.amount,
      mix: effect.mix,
      params: effect.params,
      seq: Math.max(0, Math.round(options.seq ?? options.frameIndex ?? 0)) + index,
    };
    buffers.push({
      id: uniformId,
      kind: 'uniform',
      byte_length: 112,
      initial_f32: packNativeEffectPassUniforms(passOptions),
    });
    const renderPass = buildNativeEffectPassRenderPass(passOptions, manifest, uniformId, `-${index + 1}`);
    // An intermediate step is read only by the next pass of this chain, and
    // the effect and cube-LUT shaders read their source at mip 0 only
    // (textureSampleLevel(..., 0.0)): its mip chain was built and never read,
    // four extra GPU passes per step. The chain's output keeps its mips (the
    // compositor samples it at any size).
    if (index < effects.length - 1) renderPass.generate_mips = false;
    renderPasses.push(renderPass);
    currentSourceId = targetSourceId;
  });

  return withCubeLuts({
    effect: effects[0].effect,
    effects: effects.map((effect) => effect.effect),
    config: {
      buffers,
      passes: [],
      readbacks: [],
      render_passes: renderPasses,
    },
  }, { ...options, effects });
}
