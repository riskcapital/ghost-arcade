import { writable } from 'svelte/store';

/** A phone app is linked to this desktop (set by the editor's server link). */
export const phoneLinked = writable(false);
