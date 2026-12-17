<!--
  A Specter voice's second sounds (specterVoices.ts): where its swell and its
  hits come from, when not from the sound it follows.
-->
<script lang="ts">
  import { normalizeSpecterBindings, type SpecterBindings } from '../../music/specterVoices';
  import { voiceSourcesFor } from '../../music/visualVoices';
  import type { StudioSet } from '../../music/studioSets';
  import type { StudioVoice } from '../../music/studioPlugin';

  interface Props {
    index: number;
    voice: Pick<StudioVoice, 'bind'>;
    set: StudioSet;
    onchange: (bind: SpecterBindings | undefined) => void;
  }

  let { index, voice, set, onchange }: Props = $props();

  function pick(key: keyof SpecterBindings, value: string) {
    onchange(normalizeSpecterBindings({ ...voice.bind, [key]: value || undefined }));
  }
</script>

<div class="bindings" role="group" aria-label="Voice {index + 1} second sounds">
  <label>
    <span class="ga-eyebrow">Swell from</span>
    <select value={voice.bind?.swell ?? ''} onchange={(e) => pick('swell', (e.target as HTMLSelectElement).value)} title="The sound whose swell shapes it: string tension, petals opening, the pressure on the glass">
      <option value="">Its own sound</option>
      {#each voiceSourcesFor(set, voice.bind?.swell) as src (src.id)}<option value={src.id}>{src.label}</option>{/each}
    </select>
  </label>
  <label>
    <span class="ga-eyebrow">Hits from</span>
    <select value={voice.bind?.hits ?? ''} onchange={(e) => pick('hits', (e.target as HTMLSelectElement).value)} title="The sound whose hits move it: the pendulum, the escapement, the cleave">
      <option value="">Its own sound</option>
      {#each voiceSourcesFor(set, voice.bind?.hits) as src (src.id)}<option value={src.id}>{src.label}</option>{/each}
    </select>
  </label>
</div>

<style>
  .bindings { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; padding-top: 6px; }
  .bindings label { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
  .bindings select { min-width: 0; height: 22px; font-size: var(--ga-text-meta, 11px); }
</style>
