'use strict';

/**
 * Is a URL the app's own page (the editor's index.html, or the vite dev
 * server in development), with an optional ?mode=?
 *
 * window.open from the editor gets the preload (and with it the whole
 * electronAPI) only for the app's own output and slice windows. Matching
 * the mode as a bare substring let any https://…/?mode=webgpu-display page
 * through, so the URL is parsed and compared with the editor's own page:
 * same protocol, host and path.
 */

function parse(url) {
  try { return new URL(String(url || '')); } catch { return null; }
}

/** True when `candidate` is the same page as `appUrl` (query and hash ignored). */
function isSameAppPage(candidate, appUrl) {
  const a = parse(candidate);
  const b = parse(appUrl);
  if (!a || !b) return false;
  if (a.protocol !== b.protocol) return false;
  if (a.protocol !== 'file:' && a.protocol !== 'http:' && a.protocol !== 'https:') return false;
  if (a.host !== b.host) return false;
  if (a.username || a.password) return false;
  return a.pathname === b.pathname;
}

/** The ?mode= of an app page URL, or null when the URL is not the app's page. */
function appPageMode(candidate, appUrl) {
  if (!isSameAppPage(candidate, appUrl)) return null;
  return parse(candidate).searchParams.get('mode');
}

/**
 * May a window showing `appUrl` navigate to `target`? Only within the app:
 * the same page (a reload, a ?mode change) or, in development, the same
 * dev-server origin.
 */
function isInAppNavigation(target, appUrl) {
  const a = parse(target);
  const b = parse(appUrl);
  if (!a || !b) return false;
  if (a.protocol === 'file:' && b.protocol === 'file:') return a.pathname === b.pathname;
  if ((a.protocol === 'http:' || a.protocol === 'https:') && a.protocol === b.protocol) {
    return a.host === b.host;
  }
  return false;
}

module.exports = { isSameAppPage, appPageMode, isInAppNavigation };
