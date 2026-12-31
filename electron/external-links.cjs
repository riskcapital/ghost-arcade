'use strict';
/**
 * The web pages the app may open in the browser: our own site and downloads,
 * and the pages the app links to by name (help, keys, credits). Anything else
 * a link or a page asks for stays closed.
 */
const HOSTS = new Set([
  'ghostarcade.live',
  // The sketch editor's sketches and learning links.
  'p5js.org', 'editor.p5js.org', 'natureofcode.com', 'thecodingtrain.com',
  // "Get one at…" beside the AI keys in Settings.
  'console.anthropic.com', 'platform.claude.com', 'aistudio.google.com', 'lumalabs.ai', 'platform.lumalabs.ai',
  // Credits.
  'ndi.video',
]);
const GITHUB = ['/riskcapital/ghost-arcade-releases/', '/hvianna/audioMotion-analyzer', '/ojack/hydra', '/foobar404/Wave', '/jberg/butterchurn'];
// This app's own App Store listing only.
const IPHONE_APP = /^\/(?:[a-z]{2}\/)?app\/ghost-arcade\/id6783072881$/;

/** The address to hand to the browser, or null when it is not one of ours. */
function externalLink(raw) {
  let url;
  try { url = new URL(String(raw || '')); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  const host = url.hostname.replace(/^www\./, '');
  const allowed = HOSTS.has(host)
    || (host === 'github.com' && GITHUB.some((path) => (path.endsWith('/') ? url.pathname.startsWith(path) : url.pathname === path)))
    || (host === 'apps.apple.com' && IPHONE_APP.test(url.pathname));
  return allowed ? url.toString() : null;
}

module.exports = { externalLink };
