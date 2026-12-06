import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

// <style src="./file.css"></style>: a component's scoped styles kept in a file
// of their own. The CSS is inlined before compiling, so Svelte scopes it
// exactly as it would a <style> block written in the component.
const styleSrc = {
  name: 'style-src',
  style({ attributes, filename }) {
    if (typeof attributes.src !== 'string' || !filename) return undefined;
    const file = resolve(dirname(filename), attributes.src);
    const { src: _src, ...rest } = attributes;
    return { code: readFileSync(file, 'utf8'), dependencies: [file], attributes: rest };
  },
};

export default {
  // Keep TS/script preprocessing, but avoid style preprocessing to prevent
  // intermittent esbuild spawn failures during diagnostics on Windows.
  preprocess: [vitePreprocess({ style: false }), styleSrc],
};
