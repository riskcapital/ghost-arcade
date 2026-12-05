// hydra-synth ships as CJS with no .d.ts. Runtime use is the contract; we
// patch synth.a directly after construction so most surface is untyped on
// purpose.
declare module 'hydra-synth' {
  const HydraSynth: any;
  export default HydraSynth;
}
