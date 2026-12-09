<script lang="ts">
  /**
   * Open a desktop show: three steps (File, Check, Open). The file is checked and copied first and
   * the report says what this iPad does differently; nothing in the set changes until Open show.
   */
  import Section from '../ui/Section.svelte';
  import Icon from '../StudioIcon.svelte';
  import { IPAD_REPORT_CATEGORIES, formatShowTime, ipadReportText, type IpadReportItem } from '../../../ipadShow/ipadShowSchema';
  import { formatBytes } from '../../../mobile/studio/assets';
  import { showMediaUrl } from '../../../mobile/studio/pro/show/showFiles';
  import { showSession as ss } from '../../../mobile/studio/pro/show/showSession.svelte';
  import type { DeviceTier } from '../../../mobile/studio/qualityGovernor';

  let { tier, chip, onopened }: { tier: DeviceTier; chip: string; onopened: () => void } = $props();

  const o = $derived(ss.opening);
  const ready = $derived(o?.step === 'ready' ? o : null);
  const step = $derived(!o ? 0 : o.step === 'file' ? 1 : o.step === 'check' ? 2 : o.step === 'ready' ? 3 : 0);
  const tierName = $derived(tier === 'high' ? 'High' : tier === 'economy' ? 'Economy' : 'Balanced');

  /** Items grouped by category, in the screen's order, with repeats folded into one line. */
  const groups = $derived.by(() => {
    if (!ready) return [];
    return IPAD_REPORT_CATEGORIES.map((c) => ({ ...c, items: ready.imported.report.filter((i) => i.category === c.id) })).filter((g) => g.items.length);
  });
  const changed = $derived(groups.filter((g) => g.id !== 'wont-show' && g.id !== 'missing').reduce((n, g) => n + g.items.length, 0));
  const wont = $derived(groups.filter((g) => g.id === 'wont-show' || g.id === 'missing').reduce((n, g) => n + g.items.length, 0));
  const summary = $derived(ready?.summary);
  const fine = $derived(summary ? summary.surfaces + summary.presets + summary.cues : 0);
  const media = $derived.by(() => {
    const m = ready?.loaded.show.media ?? [];
    return { videos: m.filter((x) => x.kind === 'video').length, images: m.filter((x) => x.kind === 'image').length, shaders: m.filter((x) => x.kind === 'shader' || x.kind === 'voice').length };
  });
  const cover = $derived(ready?.loaded.manifest.files.find((f) => f.path === 'thumbs/cover.jpg') ? showMediaUrl(ready.loaded.folder, 'thumbs/cover.jpg') : '');
  const created = $derived(ready?.loaded.manifest.created ? new Date(ready.loaded.manifest.created) : null);
  const tone = (c: IpadReportItem['category']) => (c === 'wont-show' || c === 'missing' ? 'bad' : c === 'limit' || c === 'looks-different' ? 'warn' : 'info');
  const glyph = (c: IpadReportItem['category']) => (tone(c) === 'bad' ? 'blackout' : tone(c) === 'warn' ? 'warning' : 'info');

  async function open() { if (await ss.confirmOpening()) onopened(); }
  function keydown(e: KeyboardEvent) {
    if (e.key === 'Escape') { e.preventDefault(); void ss.cancelOpening(); }
    else if (e.key === 'Enter' && ready && !(e.target as HTMLElement)?.closest('button')) { e.preventDefault(); void open(); }
  }
</script>

<svelte:window onkeydown={keydown} />

<div class="show-open" role="dialog" aria-modal="true" aria-label="Open a desktop show">
  <header class="show-open-top">
    <strong class="title">Open a desktop show</strong>
    <ol class="steps" aria-label="Steps">
      {#each ['File', 'Check', 'Open'] as label, i (label)}
        <li class:done={step > i + 1 || (step === 3 && i < 2)} class:current={step === i + 1}><i>{#if step > i + 1}<Icon name="check" size={13} />{:else}{i + 1}{/if}</i>{label}</li>
      {/each}
    </ol>
    <span class="grow"></span>
    <button onclick={() => ss.cancelOpening()}>Cancel</button>
    {#if o?.step === 'file'}<button class="ga-act primary" onclick={() => ss.check()} data-check><Icon name="check" size={16} />Check the show</button>
    {:else}<button class="ga-act primary" disabled={!ready} onclick={open} data-open-show><Icon name="check" size={16} />Open show</button>{/if}
  </header>

  <div class="show-open-body">
    <div class="col">
      <Section class="pro-box" title="Desktop show" icon="output" tone="output">
        {#if cover}<img class="cover" src={cover} alt="" crossorigin="anonymous" />{:else}<div class="cover none"><Icon name="projector" size={40} /></div>{/if}
        <h2>{ready?.loaded.manifest.name ?? o?.file?.name ?? 'Desktop show'}</h2>
        {#if ready}<p class="quiet">From {ready.loaded.manifest.producer.app} {ready.loaded.manifest.producer.version}{created ? ` · ${created.toLocaleDateString()} ${created.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}</p>{/if}
        {#if o?.file}<p class="file mono"><Icon name="library" size={14} />{o.file.file}<small>{formatBytes(o.file.bytes)}</small></p>{/if}
      </Section>
      {#if ready && summary}
        <Section class="pro-box" title="Inside the file" icon="layers" tone="map">
          <dl class="inside">
            <div><dt><Icon name="map" size={15} />Map</dt><dd>{ready.loaded.manifest.target.output.name} · {summary.surfaces} surface{summary.surfaces === 1 ? '' : 's'}</dd></div>
            <div><dt><Icon name="camera" size={15} />Media</dt><dd>{media.videos} video{media.videos === 1 ? '' : 's'} · {media.images} image{media.images === 1 ? '' : 's'}</dd></div>
            <div><dt><Icon name="fx" size={15} />Visuals</dt><dd>{media.shaders} shader{media.shaders === 1 ? '' : 's'}</dd></div>
            <div><dt><Icon name="controls" size={15} />Show</dt><dd>{summary.cues} cue{summary.cues === 1 ? '' : 's'} · {summary.presets} preset{summary.presets === 1 ? '' : 's'}{summary.seconds ? ` · timeline ${formatShowTime(summary.seconds)}` : ''}{ready.loaded.show.programs[0]?.audio.length ? ' with music' : ''}</dd></div>
          </dl>
        </Section>
      {/if}
      <Section class="pro-box" title="This iPad" icon="phone" tone="neutral">
        <p class="ipad">{chip ? `${chip} · ` : ''}<span class="tier">{tierName}</span></p>
        {#if o?.file}<p class="quiet">The show needs {formatBytes(o.file.bytes)} on this iPad.</p>{/if}
      </Section>
    </div>

    <div class="col wide">
      {#if o?.step === 'file'}
        <Section class="pro-box" title="Check the show" icon="check" tone="output">
          <p>The file is checked and copied to this iPad first. Then you see what runs here as on the desktop and what changes. Nothing in your current set changes until you open the show.</p>
        </Section>
      {:else if o?.step === 'check'}
        <Section class="pro-box" title="Checking" icon="check" tone="output" subtitle={`${formatBytes(o.done)} of ${formatBytes(o.total)}`}>
          <div class="bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((o.done / Math.max(1, o.total)) * 100)}><i style:width={`${(o.done / Math.max(1, o.total)) * 100}%`}></i></div>
        </Section>
      {:else if o?.step === 'error'}
        <Section class="pro-box" title="This show can’t be opened" icon="warning" tone="output">
          <p class="error" role="alert">{o.message}</p>
        </Section>
      {:else if ready && summary}
        <Section class="pro-box" title="This iPad runs" icon="projector" tone="output">
          <p class="output-pick"><Icon name="check" size={16} /><strong>{ready.loaded.manifest.target.output.name}</strong><small>{summary.surfaces} surfaces · {ready.loaded.manifest.target.output.width} × {ready.loaded.manifest.target.output.height}</small></p>
        </Section>
        <Section class="pro-box report" title="Compatibility report" icon="check" tone="output">
          <div class="report-head">
            <div><h3>{wont ? `Ready to run, with ${changed + wont} change${changed + wont === 1 ? '' : 's'}` : changed ? `Ready to run, with ${changed} change${changed === 1 ? '' : 's'}` : 'Ready to run as on the desktop'}</h3><small>Checked against this iPad’s limits</small></div>
            <div class="meter" aria-hidden="true"><i class="ok" style:flex={fine}></i><i class="warn" style:flex={changed}></i><i class="bad" style:flex={wont}></i></div>
            <p class="counts"><span class="ok">{fine} as on the desktop</span><span class="warn">{changed} changed</span><span class="bad">{wont} won’t run</span></p>
          </div>
          {#each groups as g (g.id)}
            <h4 class={tone(g.id)}><i></i>{g.title}<small>{g.items.length}</small></h4>
            <ul class="items">
              {#each g.items as item, n (n)}<li class={tone(item.category)}><Icon name={glyph(item.category)} size={16} /><strong>{item.subject}</strong><span>{ipadReportText(item)}</span></li>{/each}
            </ul>
          {/each}
          <h4 class="ok"><i></i>Runs as on the desktop</h4>
          <div class="chips"><span>{summary.surfaces} surfaces</span><span>{summary.presets} presets</span>{#if summary.cues}<span>{summary.cues} cues</span>{/if}{#if summary.sections}<span>{summary.sections} sections</span>{/if}{#each summary.programs as p (p)}<span>{p}</span>{/each}</div>
        </Section>
      {/if}
    </div>
  </div>
</div>
