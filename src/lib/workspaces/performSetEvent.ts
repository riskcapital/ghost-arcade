/** The event that ends the Perform set (see performSet.ts). Kept free of
 *  imports so the project store can send it without an import cycle. */
export const END_PERFORM_SET_EVENT = 'ga-end-perform-set';

/** Ask the VJ panel to end a running set (no-op outside a browser). */
export function dispatchEndPerformSet(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(END_PERFORM_SET_EVENT));
}
