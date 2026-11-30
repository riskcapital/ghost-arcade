<script lang="ts">
  import SettingsCard from '../SettingsCard.svelte';
  import SettingsRow from '../SettingsRow.svelte';
  import SettingsToggle from '../SettingsToggle.svelte';
  import { uiLanguage, UI_LANGUAGES } from '../../../i18n';
  import { isMac, isDesktopApp } from '$lib/bridge';
  import { INTERFACE_SIZES, interfaceScale } from '../../../stores/interfaceScale';
  import { tooltipsEnabled } from '../../../help/preferences';
  import { settings, COLOR_SCHEMES } from '../../../stores/settings';
  // Theme templates: a whole visual style (fonts, surfaces, corners,
  // accents). See src/lib/theming/themes/.
  import { activeThemeId, themes } from '../../../theming/store';

  const themesList = themes.list();
  const mod = isMac ? 'Cmd' : 'Ctrl';
</script>

<SettingsCard title="Interface">
  <SettingsRow title="Language" forId="ui-language" anchor="language"
    hintText="The language of menus, buttons and help. {mod}+Shift+E always returns to English.">
    <select id="ui-language" translate="no" value={$uiLanguage} onchange={(e) => uiLanguage.set(e.currentTarget.value)}>
      {#each UI_LANGUAGES as language}
        <option value={language.code}>{language.name}{language.beta ? ' · beta' : ''}</option>
      {/each}
    </select>
  </SettingsRow>
  {#if isDesktopApp}
    <SettingsRow title="Interface size" forId="interface-scale" anchor="interface-size"
      hintText="Resize controls and text for your display. Auto fits everything to the window. Projector output resolution stays unchanged.">
      <select id="interface-scale" value={String($interfaceScale)}
        onchange={(e) => interfaceScale.set(e.currentTarget.value === 'auto' ? 'auto' : Number(e.currentTarget.value))}>
        <option value="auto">Auto · fits the window</option>
        {#each INTERFACE_SIZES as scale}
          <option value={String(scale)}>{Math.round(scale * 100)}%</option>
        {/each}
      </select>
    </SettingsRow>
  {/if}
  <SettingsRow title="Tooltips" forId="tooltips-enabled" anchor="tooltips"
    hintText="Show feature explanations and documentation links when hovering or focusing controls.">
    <SettingsToggle id="tooltips-enabled" checked={$tooltipsEnabled} onchange={(v) => tooltipsEnabled.set(v)} />
  </SettingsRow>
</SettingsCard>

<SettingsCard title="Theme" anchor="theme"
  hintText="The whole visual style: fonts, surfaces, corners and accents. Switches the app at once.">
  <div class="theme-template-grid">
    {#each themesList as theme}
      <button
        class="theme-template-card"
        class:active={$activeThemeId === theme.id}
        aria-pressed={$activeThemeId === theme.id}
        onclick={() => activeThemeId.set(theme.id)}
      >
        <div class="theme-preview" style:background={theme.tokens.void} style:border-color={theme.tokens.line3} style:font-family={theme.tokens.fontUi}>
          <div class="theme-bar" style:background={theme.tokens.bar} style:border-bottom-color={theme.tokens.line2}></div>
          <div class="theme-body">
            <div class="theme-panel" style:background={theme.tokens.panel}>
              <div class="theme-card" style:background={theme.tokens.card}>
                <i style:background={theme.tokens.coral}></i>
                <i style:background={theme.tokens.violet}></i>
                <i style:background={theme.tokens.blue}></i>
              </div>
            </div>
          </div>
        </div>
        <span class="theme-name">{theme.name}</span>
        <span class="theme-desc">{theme.description ?? ''}</span>
      </button>
    {/each}
  </div>
</SettingsCard>

<SettingsCard title="Accent colours" anchor="accent"
  hintText="Accent colours on top of the theme: selection, highlights and active controls.">
  <div class="color-scheme-grid">
    {#each COLOR_SCHEMES as scheme}
      <button
        class="color-scheme-card"
        class:active={$settings.ui.colorScheme === scheme.id}
        aria-pressed={$settings.ui.colorScheme === scheme.id}
        onclick={() => settings.setColorScheme(scheme.id)}
      >
        <div class="scheme-preview" style:background={scheme.colors.bgPrimary} style:border-color={scheme.colors.borderPrimary}>
          <div class="scheme-accent" style:background={scheme.colors.accentPrimary}></div>
          <div class="scheme-accent-secondary" style:background={scheme.colors.accentSecondary}></div>
        </div>
        <span class="scheme-name">{scheme.name}</span>
        <span class="scheme-desc">{scheme.description}</span>
      </button>
    {/each}
  </div>
</SettingsCard>
