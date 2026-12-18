<!--
  A small WGSL editor for the Custom Magic block: line numbers, highlighting,
  and the core's errors underlined on their own lines as you type.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { EditorView, basicSetup } from 'codemirror';
  import { EditorState } from '@codemirror/state';
  import { keymap } from '@codemirror/view';
  import { indentWithTab } from '@codemirror/commands';
  import { javascript } from '@codemirror/lang-javascript';
  import { lintGutter, setDiagnostics } from '@codemirror/lint';

  interface Problem {
    line: number;
    column: number;
    message: string;
  }
  interface Props {
    value: string;
    problems?: Problem[];
    onchange: (code: string) => void;
    label?: string;
  }
  let { value, problems = [], onchange, label = 'Code' }: Props = $props();

  let host = $state<HTMLDivElement | null>(null);
  let view: EditorView | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const theme = EditorView.theme(
    {
      '&': { fontSize: '12px', backgroundColor: 'var(--ga-slot)', color: 'var(--ga-ink-0)', border: '1px solid var(--ga-line-2)', borderRadius: 'var(--ga-r-hard)' },
      '&.cm-focused': { outline: 'none', borderColor: 'var(--ga-focus)' },
      '.cm-scroller': { fontFamily: "'JetBrains Mono', 'Cascadia Code', Menlo, monospace", lineHeight: '1.5', maxHeight: '320px' },
      '.cm-gutters': { backgroundColor: 'var(--ga-slot)', color: 'var(--ga-ink-2)', border: 'none' },
      '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'color-mix(in srgb, var(--ga-ink-0) 4%, transparent)' },
      '.cm-lintRange-error': { backgroundImage: 'none', textDecoration: 'underline wavy #ff6b6b', textUnderlineOffset: '3px' },
      '.cm-tooltip': { backgroundColor: 'var(--ga-panel)', border: '1px solid var(--ga-line-2)', color: 'var(--ga-ink-0)' },
    },
    { dark: true },
  );

  function show(list: Problem[]) {
    if (!view) return;
    const doc = view.state.doc;
    view.dispatch(setDiagnostics(view.state, list.map((p) => {
      const line = doc.line(Math.min(doc.lines, Math.max(1, p.line || 1)));
      const from = Math.min(line.to, line.from + Math.max(0, (p.column || 1) - 1));
      return { from, to: Math.max(from + 1, line.to), severity: 'error' as const, message: p.message };
    })));
  }

  onMount(() => {
    view = new EditorView({
      parent: host!,
      state: EditorState.create({
        doc: value,
        extensions: [
          basicSetup,
          javascript(),
          lintGutter(),
          theme,
          keymap.of([indentWithTab]),
          EditorView.updateListener.of((u) => {
            if (!u.docChanged) return;
            clearTimeout(timer);
            const code = u.state.doc.toString();
            timer = setTimeout(() => onchange(code), 350);
          }),
        ],
      }),
    });
    show(problems);
    return () => {
      clearTimeout(timer);
      view?.destroy();
      view = null;
    };
  });

  // A new block, undo, or an agent's edit: take the text unless it is ours.
  $effect(() => {
    const next = value;
    if (view && next !== view.state.doc.toString()) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next } });
  });
  $effect(() => show(problems));
</script>

<div class="wgsl" bind:this={host} aria-label={label}></div>
{#if problems.length}
  <ul class="problems">
    {#each problems.slice(0, 3) as p}<li>{p.line ? `Line ${p.line}: ` : ''}{p.message}</li>{/each}
  </ul>
{/if}

<style>
  .wgsl {
    min-width: 0;
  }
  .problems {
    margin: 6px 0 0;
    padding: 0;
    list-style: none;
    color: #ffb4a8;
    font-size: var(--ga-text-meta);
  }
</style>
