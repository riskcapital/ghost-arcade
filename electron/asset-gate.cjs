'use strict';
/**
 * Who may read files through ghost-asset://.
 *
 * Pages from a project (three.js, p5.js) play in sandboxed frames beside the
 * editor. They can come from anyone and have the internet, so the show's
 * media files are not theirs to read.
 *
 * A request says which frame made it, but one made by a worker says nothing
 * at all, and never reaches the request hooks. So the rule is the other way
 * round: a request from one of the app's own pages is marked with a key that
 * exists only in this process, and the file is handed out for that key alone.
 */
const crypto = require('crypto');

const HEADER = 'x-ghost-own-page';
const FILTER = { urls: ['ghost-asset://*/*'] };
const FILES_TOO = { urls: ['ghost-asset://*/*', 'file://*/*'] };

/**
 * `ownOrigins`: the origins the app's own pages load from.
 * `slidePages`: slides are written by the app into sandboxed frames placed
 * directly in its own pages, and play video files there.
 * `mayUseServer(url)`: whether a file: address that names a server is one the
 * app knows (see network-paths.cjs).
 */
function createAssetGate({ ownOrigins, slidePages = false, mayUseServer = () => false }) {
  const key = crypto.randomBytes(32).toString('hex');
  const own = new Set(ownOrigins);

  function isOwnPage(frame) {
    try {
      if (!frame) return false;
      if (own.has(frame.origin)) return true;
      return slidePages && frame.url === 'about:srcdoc' && !!frame.parent && own.has(frame.parent.origin);
    } catch {
      return false; // The frame is gone.
    }
  }

  return {
    isOwnPage,
    /** Mark the app's own requests on this session and stop the others early. */
    watch(webRequest) {
      webRequest.onBeforeRequest(FILES_TOO, (details, callback) => {
        const url = String(details.url || '');
        if (/^file:/i.test(url)) callback(/^file:\/\/\//i.test(url) || mayUseServer(url) ? {} : { cancel: true });
        else callback(isOwnPage(details.frame) ? {} : { cancel: true });
      });
      webRequest.onBeforeSendHeaders(FILTER, (details, callback) => {
        const requestHeaders = { ...details.requestHeaders };
        delete requestHeaders[HEADER];
        if (isOwnPage(details.frame)) requestHeaders[HEADER] = key;
        callback({ requestHeaders });
      });
    },
    /** For the protocol handler: may this request have a file? */
    allows: (request) => request.headers.get(HEADER) === key,
  };
}

module.exports = { createAssetGate, ASSET_GATE_HEADER: HEADER };
