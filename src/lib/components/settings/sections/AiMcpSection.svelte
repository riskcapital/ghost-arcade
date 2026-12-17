<script lang="ts">
  /**
   * AI providers (a card each: key, test, model) and the defaults that pick
   * between them, then AI control of the app over MCP, which used to sit in
   * the middle of the OSC page.
   */
  import SettingsCard from '../SettingsCard.svelte';
  import SettingsRow from '../SettingsRow.svelte';
  import SettingsToggle from '../SettingsToggle.svelte';
  import { openExternalUrl } from '$lib/bridge';
  import {
    settings, CLAUDE_MODELS, GEMINI_MODELS, OMNI_MODELS, LUMA_MODELS,
    type ShaderAIProvider, type VideoAIProvider,
  } from '../../../stores/settings';
  import { validateAPIKey, validateLumaKey } from '../../../api/ai-client';
  import { isLumaAgentsModel } from '../../../api/ai-models';
  import { mcpStore } from '../../../mcp/mcpStore';
  import { mcpAudit } from '../../../mcp/mcpAudit';
  import { mcpPolicy, setMcpGroup, setMcpLockWhileLive } from '../../../mcp/mcpPolicy';
  import type { McpGroup } from '../../../mcp/toolGroups';
  import { presenterFeatureEnabled } from '../../../features';

  // Observe (reading state and frames) is always on.
  const GROUP_ROWS: Array<{ id: McpGroup; title: string; hint: string }> = [
    { id: 'operate', title: 'Operate', hint: 'Faders, clips, layer values and undo.' },
    { id: 'author', title: 'Author', hint: 'Build layers, mapping, effects, Apparition worlds and custom shaders.' },
    { id: 'hardware', title: 'Hardware', hint: 'LED strips and data feeds.' },
    { id: 'presenter', title: 'Stage Presenter', hint: 'Design and build presentation decks.' },
  ];
  const groupRows = $derived(GROUP_ROWS.filter((g) => g.id !== 'presenter' || presenterFeatureEnabled()));

  type KeyState = { checking: boolean; valid: boolean | null };
  let claude = $state<KeyState>({ checking: false, valid: null });
  let gemini = $state<KeyState>({ checking: false, valid: null });
  let luma = $state<KeyState>({ checking: false, valid: null });

  async function test(state: KeyState, run: () => Promise<boolean>, key: string) {
    if (!key) { state.valid = false; return; }
    state.checking = true;
    try {
      state.valid = await run();
    } catch {
      state.valid = false;
    } finally {
      state.checking = false;
    }
  }

  const ai = $derived($settings.ai);
  const lumaAgents = $derived(isLumaAgentsModel(ai.lumaModel));
  let tokenCopied = $state(false);

  function copyToken() {
    void navigator.clipboard?.writeText($mcpStore.token ?? '');
    tokenCopied = true;
    setTimeout(() => { tokenCopied = false; }, 1500);
  }
</script>

{#snippet keyBadge(state: KeyState, configured: boolean)}
  {#if state.valid === true}
    <span class="gs-pill ok">Connected</span>
  {:else if state.valid === false}
    <span class="gs-pill error">Key rejected</span>
  {:else if configured}
    <span class="gs-pill">Key saved</span>
  {:else}
    <span class="gs-pill muted">Not set up</span>
  {/if}
{/snippet}

<SettingsCard title="Defaults" anchor="ai-defaults">
  <SettingsRow title="Shader AI" forId="ai-shader-provider" anchor="ai-shader-provider" hintText="The provider that writes shaders.">
    <select id="ai-shader-provider" value={ai.shaderProvider}
      onchange={(e) => settings.setShaderProvider(e.currentTarget.value as ShaderAIProvider)}>
      <option value="claude">Claude (Anthropic)</option>
      <option value="gemini">Gemini (Google)</option>
    </select>
  </SettingsRow>
  <SettingsRow title="Video AI" forId="ai-video-provider" anchor="ai-video-provider" hintText="The provider that generates videos.">
    <select id="ai-video-provider" value={ai.videoProvider}
      onchange={(e) => settings.setVideoProvider(e.currentTarget.value as VideoAIProvider)}>
      <option value="veo">Gemini Omni (Google)</option>
      <option value="luma">Luma Ray</option>
    </select>
  </SettingsRow>
</SettingsCard>

<SettingsCard title="Claude · Anthropic" anchor="ai-claude">
  {#snippet actions()}{@render keyBadge(claude, !!ai.claudeApiKey)}{/snippet}
  <SettingsRow title="API key" forId="claude-key" anchor="claude-key">
    {#snippet hint()}
      Get one at <button class="gs-link" onclick={() => openExternalUrl('https://console.anthropic.com')}>console.anthropic.com</button>
    {/snippet}
    <div class="key-row">
      <input id="claude-key" type="password" class="text-input key-input" placeholder="sk-ant-…" value={ai.claudeApiKey} autocomplete="off"
        oninput={(e) => { settings.setClaudeApiKey(e.currentTarget.value); claude.valid = null; }} />
      <button class="secondary-btn test-btn" disabled={claude.checking || !ai.claudeApiKey}
        onclick={() => test(claude, () => validateAPIKey('claude', ai.claudeApiKey, ai.claudeModel), ai.claudeApiKey)}>
        {claude.checking ? 'Testing…' : 'Test'}
      </button>
    </div>
  </SettingsRow>
  <SettingsRow title="Model" forId="claude-model">
    <select id="claude-model" value={ai.claudeModel} onchange={(e) => { settings.setClaudeModel(e.currentTarget.value); claude.valid = null; }}>
      {#each CLAUDE_MODELS as model}
        <option value={model.id}>{model.label}</option>
      {/each}
    </select>
  </SettingsRow>
</SettingsCard>

<SettingsCard title="Gemini · Google" anchor="ai-gemini">
  {#snippet actions()}{@render keyBadge(gemini, !!ai.geminiApiKey)}{/snippet}
  <SettingsRow title="API key" forId="gemini-key" anchor="gemini-key">
    {#snippet hint()}
      Also used for Gemini Omni video. Get one at <button class="gs-link" onclick={() => openExternalUrl('https://aistudio.google.com/apikey')}>aistudio.google.com</button>
    {/snippet}
    <div class="key-row">
      <input id="gemini-key" type="password" class="text-input key-input" placeholder="AIza…" value={ai.geminiApiKey} autocomplete="off"
        oninput={(e) => { settings.setGeminiApiKey(e.currentTarget.value); gemini.valid = null; }} />
      <button class="secondary-btn test-btn" disabled={gemini.checking || !ai.geminiApiKey}
        onclick={() => test(gemini, () => validateAPIKey('gemini', ai.geminiApiKey, ai.geminiModel), ai.geminiApiKey)}>
        {gemini.checking ? 'Testing…' : 'Test'}
      </button>
    </div>
  </SettingsRow>
  <SettingsRow title="Text model" forId="gemini-model">
    <select id="gemini-model" value={ai.geminiModel} onchange={(e) => { settings.setGeminiModel(e.currentTarget.value); gemini.valid = null; }}>
      {#each GEMINI_MODELS as model}
        <option value={model.id}>{model.label}</option>
      {/each}
    </select>
  </SettingsRow>
  <SettingsRow title="Video model" forId="gemini-video-model" anchor="gemini-video-model">
    <select id="gemini-video-model" value={ai.veoModel} onchange={(e) => settings.setVeoModel(e.currentTarget.value)}>
      {#each OMNI_MODELS as model}
        <option value={model.id}>{model.label}</option>
      {/each}
    </select>
  </SettingsRow>
</SettingsCard>

<SettingsCard title="Luma Ray" anchor="ai-luma">
  {#snippet actions()}{@render keyBadge(luma, !!ai.lumaApiKey)}{/snippet}
  <SettingsRow title="API key" forId="luma-key" anchor="luma-key">
    {#snippet hint()}
      {#if lumaAgents}
        Ray 3.2 needs a Luma Agents key from <button class="gs-link" onclick={() => openExternalUrl('https://platform.lumalabs.ai/')}>platform.lumalabs.ai</button>
      {:else}
        Ray 2 needs a Dream Machine key from <button class="gs-link" onclick={() => openExternalUrl('https://lumalabs.ai/dream-machine/api/keys')}>lumalabs.ai/api/keys</button>
      {/if}
    {/snippet}
    <div class="key-row">
      <input id="luma-key" type="password" class="text-input key-input" placeholder="luma-…" value={ai.lumaApiKey} autocomplete="off"
        oninput={(e) => { settings.setLumaApiKey(e.currentTarget.value); luma.valid = null; }} />
      <button class="secondary-btn test-btn" disabled={luma.checking || !ai.lumaApiKey}
        onclick={() => test(luma, () => validateLumaKey(ai.lumaApiKey, ai.lumaModel), ai.lumaApiKey)}>
        {luma.checking ? 'Testing…' : 'Test'}
      </button>
    </div>
  </SettingsRow>
  <SettingsRow title="Model" forId="luma-model">
    <select id="luma-model" value={ai.lumaModel} onchange={(e) => { settings.setLumaModel(e.currentTarget.value); luma.valid = null; }}>
      {#each LUMA_MODELS as model}
        <option value={model.id}>{model.label}</option>
      {/each}
    </select>
  </SettingsRow>
</SettingsCard>

<!-- MCP is off by default and never switched on for you: it is an open port
     that can black out the output mid-show, so turning it on is a decision. -->
<SettingsCard title="AI control (MCP server)" anchor="mcp"
  hintText="Let an AI client such as Claude Desktop operate Ghost Arcade: fire clips, move faders, launch columns, and look at the output to check the result. It listens on this computer only, and every request needs the token.">
  {#snippet actions()}
    {#if $mcpStore.running}
      <span class="gs-pill ok">Running</span>
    {:else if $mcpStore.enabled && $mcpStore.lastError}
      <span class="gs-pill error">Error</span>
    {/if}
  {/snippet}
  <SettingsRow title="Enable AI control" anchor="mcp-enable">
    <SettingsToggle ariaLabel="Enable AI control (MCP)" checked={$mcpStore.enabled} onchange={(on) => mcpStore.setEnabled(on)} />
  </SettingsRow>
  {#if $mcpStore.enabled}
    <SettingsRow title="Port" sub forId="mcp-port" anchor="mcp-port" hintText="Bound to 127.0.0.1, so nothing outside this computer can reach it.">
      <input id="mcp-port" type="number" min="1" max="65535" step="1" class="port-input" value={$mcpStore.port}
        onchange={(e) => mcpStore.setPort(parseInt(e.currentTarget.value) || 7420)} />
    </SettingsRow>
    <SettingsRow title="Status" sub>
      {#snippet hint()}
        {#if $mcpStore.running}
          <span class="osc-status-dot listening"></span>
          Serving on <code translate="no">http://127.0.0.1:{$mcpStore.port}/</code>
        {:else if $mcpStore.lastError}
          <span class="osc-status-dot error"></span>
          {$mcpStore.lastError}
        {:else}
          <span class="osc-status-dot idle"></span>
          Not running
        {/if}
      {/snippet}
    </SettingsRow>
    {#if $mcpStore.running && $mcpStore.token}
      <SettingsRow title="Token" sub anchor="mcp-token">
        {#snippet hint()}
          Send as <code>Authorization: Bearer &lt;token&gt;</code>. A new token is issued each time this is switched on, so switching it off and on revokes whatever a client holds.
        {/snippet}
        <button class="secondary-btn" onclick={copyToken}>{tokenCopied ? 'Copied' : 'Copy token'}</button>
      </SettingsRow>
    {/if}
    {#each groupRows as group (group.id)}
      <SettingsRow title={group.title} sub anchor={`mcp-group-${group.id}`} hintText={group.hint}>
        <SettingsToggle ariaLabel={group.title} checked={$mcpPolicy.groups.includes(group.id)} onchange={(on) => setMcpGroup(group.id, on)} />
      </SettingsRow>
    {/each}
    <SettingsRow title="Lock structural edits while live" sub anchor="mcp-live-lock"
      hintText="While an output is live, AI clients can still fade, set values and fire clips, but cannot add, remove or remap anything.">
      <SettingsToggle ariaLabel="Lock structural edits while live" checked={$mcpPolicy.lockWhileLive} onchange={(on) => setMcpLockWhileLive(on)} />
    </SettingsRow>
    {#if $mcpAudit.length > 0}
      <SettingsRow title="Recent calls" sub>
        {#snippet hint()}
          {#each $mcpAudit.slice(0, 5) as call (call.seq)}
            <span class="mcp-call" class:failed={!call.ok}>{call.name}</span>
          {/each}
        {/snippet}
      </SettingsRow>
    {/if}
  {/if}
</SettingsCard>
