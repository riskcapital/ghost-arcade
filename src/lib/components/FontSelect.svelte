<script lang="ts">
  /**
   * Font menu for text: the fonts that ship with the app (they work on every
   * computer) grouped by feel, then the fonts on this computer, then a font
   * file of your own. A family from another computer stays listed, marked.
   */
  import { BUNDLED_FONT_GROUPS, BUNDLED_FONTS, ensureFontFile, fontFamilyFromFileName } from '../text/bundledFonts';
  import { installedFontChoices, isFontInstalled } from '../text/fontAvailability';
  import { createDurableAssetRefFromFile } from '../storage/assetRegistry';
  import type { TextContent } from '../types';

  let {
    value,
    fontFile = undefined,
    systemFonts,
    onchange,
    onopen = () => {},
  }: {
    value: string;
    fontFile?: TextContent['fontFile'];
    systemFonts: readonly string[];
    onchange: (updates: Partial<Pick<TextContent, 'fontFamily' | 'fontFile'>>) => void;
    /** Opening the menu (the panel may list this computer's fonts then). */
    onopen?: () => void;
  } = $props();

  const ADD = '__add_font_file__';
  let fileInput: HTMLInputElement | undefined = $state();
  const bundled = new Set(BUNDLED_FONTS);
  const own = $derived(fontFile?.family ? [fontFile.family] : []);
  const local = $derived(installedFontChoices(systemFonts.filter((f) => !bundled.has(f) && !own.includes(f)),
    bundled.has(value) || own.includes(value) ? null : value));

  function pick(event: Event) {
    const select = event.target as HTMLSelectElement;
    if (select.value === ADD) {
      select.value = value;
      fileInput?.click();
      return;
    }
    onchange({ fontFamily: select.value });
  }

  async function addFile(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const { assetRef, runtimeUrl } = await createDurableAssetRefFromFile(file);
    const next = { family: fontFamilyFromFileName(file.name), src: runtimeUrl, _assetRef: assetRef };
    ensureFontFile(next);
    onchange({ fontFamily: next.family, fontFile: next });
  }
</script>

<select {value} onclick={onopen} onchange={pick} aria-label="Font">
  {#if own.length}
    <optgroup label="Your font file">
      {#each own as font}<option value={font}>{font}</option>{/each}
    </optgroup>
  {/if}
  {#each BUNDLED_FONT_GROUPS as group}
    <optgroup label={group.label}>
      {#each group.fonts as font}<option value={font} style="font-family: '{font}'">{font}</option>{/each}
    </optgroup>
  {/each}
  <optgroup label="On this computer">
    {#each local as font}
      <option value={font} style="font-family: '{font}'">{isFontInstalled(font) ? font : `${font} (not installed)`}</option>
    {/each}
  </optgroup>
  <option value={ADD}>Add font file…</option>
</select>
<input bind:this={fileInput} type="file" accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2" hidden onchange={addFile} />
