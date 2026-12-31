/**
 * The address of one of the pages that ship with the app (public/threejs),
 * or null for anything else.
 *
 * These pages play in a same-origin iframe, so they could reach the app's
 * window. The address comes from a project file, so only the page's name is
 * taken from it and the address is built here: a `javascript:` address, a
 * file elsewhere on disk or a remote page never loads.
 */
export function bundledPageUrl(src: unknown, base: string = document.baseURI): string | null {
  if (typeof src !== 'string') return null;
  if (/^\s*(?:javascript|data|blob|https?:\/\/(?!localhost|127\.0\.0\.1))/i.test(src)) return null;
  const match = /(?:^|\/)threejs\/([A-Za-z0-9_-]+)\/index\.html$/.exec(src);
  if (!match) return null;
  try {
    return new URL(`threejs/${match[1]}/index.html`, base).href;
  } catch {
    return null;
  }
}
