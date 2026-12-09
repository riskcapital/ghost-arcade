'use strict';

// The page a data script runs in (script-host.cjs), built as one data: URL.
// Its CSP allows only its own inline scripts: no eval, no network, no
// workers, no frames. The runtime calls the person's update(input, state)
// for each input the host sends and hands back only plain numbers.
// Kept free of Electron imports so it can be unit tested.

const SCRIPT_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "connect-src 'none'",
  "img-src 'none'",
  "media-src 'none'",
  "font-src 'none'",
  "worker-src 'none'",
  "child-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const RUNTIME = `
(() => {
  const bridge = window.ghostData;
  const state = {};
  bridge.onInput((input) => {
    try {
      if (typeof update !== 'function') throw new Error('Define update(input, state)');
      const out = update(input, state);
      const values = {};
      if (out && typeof out === 'object') {
        for (const key of Object.keys(out).slice(0, 64)) {
          const v = Number(out[key]);
          if (Number.isFinite(v)) values[String(key).slice(0, 64)] = v;
        }
      }
      bridge.result(values);
    } catch (err) {
      bridge.error(String((err && err.message) || err).slice(0, 300));
    }
  });
})();`;

/** The person's code cannot close the script tag early. */
function escapeScript(code) {
  return String(code).replace(/<\/(script)/gi, '<\\/$1');
}

function scriptPageUrl(code) {
  const html = `<!doctype html><html><head><meta charset="utf-8">`
    + `<meta http-equiv="Content-Security-Policy" content="${SCRIPT_CSP}">`
    + `</head><body><script>${escapeScript(code)}\n</script><script>${RUNTIME}</script></body></html>`;
  return `data:text/html;base64,${Buffer.from(html, 'utf8').toString('base64')}`;
}

module.exports = { scriptPageUrl, escapeScript, SCRIPT_CSP };
