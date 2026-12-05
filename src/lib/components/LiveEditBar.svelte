<script lang="ts">
  /**
   * Live key, made obvious: while it is on (or changes are held), a red
   * bar over the editor says where edits are going, with Update, Discard
   * and Stop, and a red frame runs round the canvas. See timeline/liveEdit.ts.
   */
  import { liveEdit, discardHeldEdits, projectEditNote, setLiveEdit, updateHeldEdits } from '../timeline/liveEdit';
  import { PROJECT_EDIT_HEAD, PROJECT_EDIT_TAIL } from '../timeline/projectEdits';
  import { planGroupArrangement } from '../timeline/groupArrangement';
  import { project as projectStore } from '../stores/layers';
  import type { Layer } from '../types';
  import { showSlice } from './show/timeline/timelineSlices';
  import { liveEditBarPlace } from './liveEditBarPlace';

  interface Props {
    canvasX: number;
    canvasY: number;
    canvasWidth: number;
    canvasHeight: number;
  }
  let { canvasX, canvasY, canvasWidth, canvasHeight }: Props = $props();

  const playing = showSlice('isPlaying');
  let state = $derived($liveEdit);
  let held = $derived(state.held);
  let shown = $derived(state.on);
  // A project edit (adding or deleting pieces, Auto map) is named for a while: it cannot be keyed.
  let project = $derived(state.notice ? null : $projectEditNote);
  let place = $derived(liveEditBarPlace({ x: canvasX, y: canvasY, width: canvasWidth, height: canvasHeight }));

  function clock(t: number): string {
    const m = Math.floor(t / 60);
    const s = t - m * 60;
    return `${m}:${s.toFixed(1).padStart(4, '0')}`;
  }

  let heldAt = $derived.by(() => {
    if (!held.length) return '';
    const times = [...new Set(held.map((e) => clock(e.t)))];
    return times.length === 1 ? times[0] : `${times.length} places`;
  });

  const REGROUP_TEXT = {
    newOne: 'New group “{0}”',
    newMany: '{0} new groups',
    apartOne: '“{0}” apart',
    apartMany: '{0} groups apart',
  };
  // A held regroup (groupArrangement.ts): what Update puts on the Timeline, said in the bar.
  let regroup = $derived.by(() => {
    const e = held.find((x) => x.kind === 'groups');
    if (!e || e.kind !== 'groups') return null;
    const layers = (($projectStore as { layers?: Layer[] } | null)?.layers ?? []) as Layer[];
    const plan = planGroupArrangement(e.before as Layer[], layers);
    const names = new Map((e.before as Layer[]).map((l) => [l.id, l.name]));
    const parts: string[] = [];
    const fill = (text: string, value: string | number) => text.replace('{0}', String(value));
    if (plan.formed.length) parts.push(plan.formed.length === 1 ? fill(REGROUP_TEXT.newOne, plan.formed[0].name) : fill(REGROUP_TEXT.newMany, plan.formed.length));
    if (plan.apart.length) parts.push(plan.apart.length === 1 ? fill(REGROUP_TEXT.apartOne, names.get(plan.apart[0]) ?? 'Group') : fill(REGROUP_TEXT.apartMany, plan.apart.length));
    return { at: clock(e.t), parts };
  });

  let message = $derived.by(() => {
    const n = `${held.length} ${held.length === 1 ? 'change' : 'changes'}`;
    if (state.notice) return state.notice;
    if ($playing) return 'Keying your changes live as it plays';
    if (held.length) return `${n} held at ${heldAt}`;
    return 'Changes are held for Update';
  });
</script>

{#if shown}
  <div class="live-frame" style="left: {canvasX}px; top: {canvasY}px; width: {canvasWidth}px; height: {canvasHeight}px;" aria-hidden="true"></div>
  <div class="live-bar" class:centered={place.centered} class:above={place.above} style="left: {place.left}px; top: {place.top}px;" style:max-width={place.maxWidth ? `${place.maxWidth}px` : null} role="status" aria-live="polite" data-live-edit-bar>
    <span class="live-mark" class:recording={state.on && $playing}>Live key</span>
    {#if project}
      <span class="live-msg project" data-live-project-edit><span class="project-head">{PROJECT_EDIT_HEAD}</span>{#if project.what} <span>{project.what}</span><span>:</span>{/if}{#each project.parts as part, i} <span>{part}</span>{#if i < project.parts.length - 1}<span>,</span>{/if}{/each}<span>.</span> <span>{PROJECT_EDIT_TAIL}</span></span>
    {:else if regroup && !state.notice}
      <span class="live-msg project" data-live-regroup><b>{`Groups changed at ${regroup.at}:`}</b>{#each regroup.parts as part, i} <span>{part}</span>{#if i < regroup.parts.length - 1}<span>,</span>{/if}{/each}<span>.</span> <span>The project's groups stay as they are.</span></span>
    {:else}
    <span class="live-msg" class:notice={!!state.notice} title={state.notice ?? 'Stopped, what you change is held: it shows on the stage now, and Update keys it on the Timeline where you made it. Playing, it is keyed as it happens.'}>{message}</span>
    {/if}
    {#if held.length}
      <button type="button" class="primary" onclick={() => updateHeldEdits()} title="Key every held change on the Timeline where it was made" data-live-update>Update</button>
      <button type="button" onclick={() => discardHeldEdits()} title="Put back what the held changes changed. Other edits stay" data-live-discard>Discard</button>
    {/if}
    {#if state.on}
      <button type="button" onclick={() => setLiveEdit(false)} title="Stop Live key: changes no longer go onto the Timeline. Held changes stay in the editor, not on the Timeline" data-live-stop>Stop</button>
    {/if}
  </div>
{/if}

<style>
  .live-frame {
    position: absolute;
    z-index: 55;
    pointer-events: none;
    box-shadow: inset 0 0 0 2px var(--ga-rec, #ff4757);
  }
  .live-bar {
    position: absolute;
    z-index: 70;
    display: flex;
    align-items: center;
    gap: 8px;
    max-width: calc(100% - 24px);
    padding: 4px 4px 4px 10px;
    background: rgba(14, 6, 7, 0.92);
    border: 1px solid var(--ga-rec, #ff4757);
    border-radius: var(--ga-r-hard, 4px);
    color: var(--ga-ink-0, #f2ede4);
    font-size: var(--ga-text-control, 12px);
  }
  .live-bar.centered { transform: translateX(-50%); }
  .live-bar.centered.above { transform: translate(-50%, -100%); }
  .live-mark {
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--ga-rec, #ff4757);
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    font-size: var(--ga-text-meta, 11px);
  }
  .live-mark::before {
    content: '';
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--ga-rec, #ff4757);
  }
  .live-mark.recording::before { animation: live-pulse 1s ease-in-out infinite; }
  @keyframes live-pulse { 50% { opacity: 0.25; } }
  /* A notice says why something did not happen: shown whole, on two lines if it needs them. */
  .live-msg.notice { color: var(--ga-ink-0, #f2ede4); white-space: normal; line-height: 1.3; }
  .live-msg.project { white-space: normal; line-height: 1.3; color: var(--ga-ink-0, #f2ede4); }
  .project-head { color: var(--ga-warn, #ffc46b); font-weight: 600; }
  .live-msg {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--ga-ink-1, #d6d0dc);
  }
  .live-bar button {
    flex-shrink: 0;
    height: var(--ga-control-h-sm, 22px);
    padding: 0 10px;
    background: transparent;
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.16));
    border-radius: var(--ga-r-hard, 3px);
    color: var(--ga-ink-0, #f2ede4);
    font-family: inherit;
    font-size: var(--ga-text-control, 12px);
    font-weight: var(--ga-weight-control, 600);
    cursor: pointer;
  }
  .live-bar button:hover { border-color: var(--ga-line-3, rgba(255, 255, 255, 0.3)); }
  .live-bar button.primary {
    background: var(--ga-rec, #ff4757);
    border-color: var(--ga-rec, #ff4757);
    color: #fff;
  }
</style>
