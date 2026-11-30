<script lang="ts">
  /**
   * Desktop Link, opened from the link button in the top bar: pair with Ghost Arcade on a computer on
   * the same Wi-Fi (its QR code, a pasted link, or the desktop this iPad used before), pick the
   * desktop's light-painting layer, and Paint's stage lines draw there too, with Pencil pressure.
   * A link is never used by itself: the host is shown and confirmed first.
   */
  import Icon from '../StudioIcon.svelte';
  import { desktopLink as link } from '../../../mobile/studio/pro/desktopLink.svelte';
  import { socketFromLink, type LinkTarget } from '../../../mobile/studio/pro/desktopLink';
  let { onclose }: { onclose: () => void } = $props();

  let pending = $state<LinkTarget | null>(null);
  let pasted = $state('');
  let problem = $state('');
  let scanning = $state(false);
  const remembered = $derived(link.state === 'off' ? link.remembered() : null);
  const cap = (globalThis as { Capacitor?: { getPlatform?: () => string; nativePromise?: (p: string, m: string, o: object) => Promise<{ url?: string }> } }).Capacitor;
  const canScan = cap?.getPlatform?.() === 'ios';

  function review(raw: string) {
    problem = '';
    try { pending = socketFromLink(raw); } catch (e) { pending = null; problem = e instanceof Error ? e.message : 'That is not a pairing link.'; }
  }
  async function scan() {
    scanning = true; problem = '';
    try { const r = await cap!.nativePromise!('StudioCapture', 'scanPairingCode', {}); if (r.url) review(r.url); }
    catch (e) { problem = e instanceof Error ? e.message : 'The camera could not open.'; }
    finally { scanning = false; }
  }
  function confirm() { if (pending) { link.connect(pending); pending = null; pasted = ''; } }
</script>

<div class="pro-link-panel">
  <header><strong>Desktop Link</strong>
    <span class="state" data-state={link.state}><i aria-hidden="true"></i>{link.state === 'linked' ? `Linked to ${link.host}` : link.state === 'connecting' ? `Linking to ${link.host}…` : link.state === 'lost' ? `Lost ${link.host}, trying again` : 'Not linked'}</span>
    <button class="pro-icon" aria-label="Close Desktop Link" onclick={onclose}><Icon name="close" size={16} /></button></header>

  {#if link.state === 'linked' || link.state === 'lost'}
    <label class="row"><span>Stage lines go to</span>
      <select value={link.target ?? ''} aria-label="Desktop light-painting layer" disabled={!link.layers.length} onchange={(e) => link.setTarget(e.currentTarget.value || null)}>
        {#each link.layers as l (l.id)}<option value={l.id}>{l.name}</option>{:else}<option value="">No light-painting layer</option>{/each}
      </select></label>
    {#if !link.layers.length}<p class="hint">Add a Light Painting layer on the desktop, then the stage lines you draw here draw there too.</p>{/if}
    <label class="pro-switch small row"><span>Draw on the desktop too</span><input type="checkbox" role="switch" checked={link.stream} onchange={(e) => (link.stream = e.currentTarget.checked)} aria-label="Draw stage lines on the desktop too" /></label>
    <p class="hint">Open Lines in Map and paint: each stroke goes to the desktop with the Pencil's pressure, and the hovering Pencil shows a crosshair on its projection. Blend and eraser brushes stay on this iPad.</p>
    <button class="wide" onclick={() => link.close()}><Icon name="close" size={16} /><span>Unlink</span></button>
  {:else if pending}
    <p class="ask">Link to <strong>{pending.host}</strong>?</p>
    <p class="hint">Only link to a computer you know, on your own Wi-Fi.</p>
    <div class="two"><button class="primary" onclick={confirm}>Link</button><button onclick={() => (pending = null)}>Cancel</button></div>
  {:else}
    {#if link.error}<p class="hint error" role="alert">{link.error}</p>{/if}
    {#if problem}<p class="hint error" role="alert">{problem}</p>{/if}
    {#if remembered}<button class="wide primary" onclick={() => link.connectRemembered()} disabled={link.state === 'connecting'}><Icon name="link" size={16} /><span>Link to {remembered.host}</span></button>{/if}
    {#if canScan}<button class="wide" disabled={scanning} onclick={scan}><Icon name="camera" size={16} /><span>{scanning ? 'Opening the camera…' : 'Scan the desktop’s QR code'}</span></button>{/if}
    <label class="paste"><span>Or paste its pairing link</span>
      <span class="two"><input type="url" placeholder="http://192.168.1.20:5173/?pair=…" bind:value={pasted} aria-label="Pairing link" /><button disabled={!pasted.trim()} onclick={() => review(pasted)}>Next</button></span></label>
    <p class="hint">On the desktop: Connect Mobile shows the QR code and link. Both must be on the same Wi-Fi.</p>
  {/if}
</div>

<style>
  .pro-link-panel { width: 100%; display: flex; flex-direction: column; gap: 10px; }
  header { display: flex; align-items: center; gap: 8px; }
  header strong { font-size: 15px; }
  .state { flex: 1; display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--ga-ink-2); }
  .state i { width: 8px; height: 8px; border-radius: 50%; background: var(--ga-ink-3, #5b5751); }
  .state[data-state='linked'] i { background: #46d18a; box-shadow: 0 0 8px rgba(70, 209, 138, 0.7); }
  .state[data-state='connecting'] i, .state[data-state='lost'] i { background: #f2b84b; }
  .row { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 13px; min-height: 44px; }
  .row select { flex: 1; min-width: 0; height: 44px; border-radius: 9px; border: 1px solid var(--ga-line-2); background: var(--ga-slot); color: inherit; font: inherit; padding: 0 8px; }
  .hint { margin: 0; font-size: 12px; color: var(--ga-ink-2); line-height: 1.4; }
  .hint.error { color: #ff9d84; }
  .ask { margin: 0; font-size: 15px; }
  .wide { width: 100%; min-height: 44px; display: inline-flex; align-items: center; justify-content: center; gap: 8px; }
  .two { display: flex; gap: 8px; }
  .two > button { flex: 1; min-height: 44px; }
  .paste { display: flex; flex-direction: column; gap: 6px; font-size: 12px; color: var(--ga-ink-2); }
  .paste input { flex: 1; min-width: 0; height: 44px; border-radius: 9px; border: 1px solid var(--ga-line-2); background: var(--ga-slot); color: var(--ga-ink-0); font: inherit; font-size: 13px; padding: 0 10px; }
  .paste .two > button { flex: 0 0 auto; padding: 0 16px; }
</style>
