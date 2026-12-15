<script lang="ts">
  import { onMount } from 'svelte';
  import { invoke } from '$lib/bridge';
  export let scene: string;
  const session = crypto.randomUUID();
  let image = '',
    message = 'Starting preview',
    paused = false;
  let revision = 0,
    sent = -1,
    closed = false;
  $: refresh(scene);
  function refresh(value: string) {
    revision++;
    message = value ? 'Updating…' : 'Incomplete graph · last valid view';
  }
  type Frame = { accepted?: boolean; restart?: boolean; jpeg?: string; revision?: number; error?: string };
  const request = (data: Record<string, unknown>) =>
    invoke<Frame | null>('native_renderer_apparition_validate', { studioPreview: { session, ...data } });
  onMount(() => {
    let timer: ReturnType<typeof setTimeout>;
    let idle = 0;
    async function poll() {
      if (closed) return;
      const current = revision;
      if (!paused && scene) {
        try {
          const reply = await request({ revision: current, ...(sent === current ? {} : { scene: JSON.parse(scene) }) });
          if (!closed && current === revision) {
            if (!reply || reply.restart) {
              sent = -1;
              message = 'Waiting for native renderer';
            } else {
              if (reply.accepted) sent = current;
              if (++idle > 65) {
                sent = -1;
                idle = 0;
              }
              if (reply.revision === current) {
                if (reply.error) message = reply.error;
                if (reply.jpeg) {
                  idle = 0;
                  image = 'data:image/jpeg;base64,' + reply.jpeg;
                  message = 'Live · draft';
                }
              }
            }
          }
        } catch {
          sent = -1;
          message = 'Preview unavailable';
        }
      }
      if (!closed) timer = setTimeout(poll, paused || !scene || sent < 0 ? 180 : 36);
    }
    void poll();
    return () => {
      closed = true;
      clearTimeout(timer);
      void request({ close: true }).catch(() => {});
    };
  });
  function toggle() {
    paused = !paused;
    sent = -1;
  }
</script>

<section>
  <div>
    {#if image}<img src={image} alt="Draft preview" />{:else}<span>APPARITION</span>{/if}
  </div>
  <button onclick={toggle}>{paused ? 'Resume' : 'Pause'}</button>
  <small>{paused ? 'Paused' : message}</small>
</section>

<style>
  section {
    position: sticky;
    top: -8px;
    background: #15171e;
    z-index: 3;
    padding: 8px 0 12px;
    overflow-wrap: anywhere;
  }
  div {
    aspect-ratio: 16/9;
    display: grid;
    place-items: center;
    background: #050608;
    margin-bottom: 8px;
    border-radius: 7px;
    overflow: hidden;
  }
  img {
    width: 100%;
    display: block;
  }
  span {
    letter-spacing: 0.25em;
    color: #657080;
    font-size: 11px;
  }
  small {
    color: #87eed4;
  }
  button {
    float: right;
    background: #292e38;
    border: none;
    border-radius: 5px;
    color: white;
    font-size: 11px;
    padding: 3px 10px;
    cursor: pointer;
  }
</style>
