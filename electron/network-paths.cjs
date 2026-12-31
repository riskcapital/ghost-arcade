'use strict';
/**
 * Paths on other computers (\\server\share\clip.mp4), on Windows.
 *
 * Windows signs in to a server the moment a program looks at a path on it.
 * A show that came from someone else can name any server, so the app looks
 * only at servers it already knows: the ones the person's own files, folders
 * and shows are on, and those they said yes to when a show was opened.
 */
const path = require('path');

/** A device path that is not simply a drive: nobody's media, so never known. */
const DEVICE = '?';

/** The server a path or file address leads to, in lower case. Null when it leads to none. */
function networkHost(value, platform = process.platform) {
  if (platform !== 'win32' || typeof value !== 'string' || !value || value.length > 4096 || /[\r\n]/.test(value)) return null;
  let p = value.trim();
  const address = /^(?:file:|ghost-asset:\/\/localhost(?=[\\/]))/i.exec(p);
  if (address) {
    p = p.slice(address[0].length);
    try { p = decodeURIComponent(p); } catch { /* as it stands */ }
  }
  p = p.replace(/\\/g, '/');
  if (address && /^file:/i.test(address[0])) {
    // file://server/share, file:////server/share; file:///C:/x is a drive.
    const slashes = /^\/*/.exec(p)[0].length;
    if (slashes < 2 || slashes === 3) return null;
    p = `//${p.slice(slashes)}`;
    if (/^\/\/(?:localhost)?(?:\/|$)/i.test(p) || /^\/\/[a-z]:(?:\/|$)/i.test(p)) return null;
  }
  const device = /^\/(?:\/[?.]|\?\?)\/+(.*)$/.exec(p);
  if (device) {
    if (/^[a-z]:\//i.test(device[1])) return null;
    const unc = /^unc\/+([^/\s]+)/i.exec(device[1]);
    return unc ? unc[1].toLowerCase() : DEVICE;
  }
  const server = /^\/{2,}([^/\s]+)\/+[^/]/.exec(p);
  return server ? server[1].toLowerCase() : null;
}

function eachText(data, change) {
  const visit = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > 64) return;
    for (const [key, value] of Object.entries(node)) {
      if (typeof value === 'string') {
        const next = change(value);
        if (next !== value) node[key] = next;
      } else visit(value, depth + 1);
    }
  };
  visit(data, 0);
}
const looksLikeFile = (value) => /\.[a-z0-9]{1,8}(?:[?#].*)?$/i.test(value.trim());

/** The servers a show's files are on, without the ones `knows` returns true for. */
function unknownHosts(data, knows, platform = process.platform) {
  const hosts = new Set();
  if (platform !== 'win32') return hosts;
  eachText(data, (value) => {
    const host = looksLikeFile(value) ? networkHost(value, platform) : null;
    if (host && !knows(host)) hosts.add(host);
    return value;
  });
  return hosts;
}

/** Leave only the file name of everything on these servers, so it shows as missing and can be found again. */
function withoutHosts(data, hosts, platform = process.platform) {
  eachText(data, (value) => {
    const host = networkHost(value, platform);
    if (!host || !hosts.has(host) || !looksLikeFile(value)) return value;
    return path.win32.basename(value.trim()).replace(/[?#].*$/, '');
  });
  return data;
}

/**
 * Ask once about the servers a show names and the app does not know. Yes
 * makes them known from now on; no takes them out of the show data.
 * `ask(hosts)` resolves to true or false.
 */
async function settleNetworkHosts(data, { knows, allow, ask, platform = process.platform }) {
  const hosts = unknownHosts(data, knows, platform);
  if (!hosts.size) return data;
  const named = [...hosts].filter((host) => host !== DEVICE);
  if (named.length && await ask(named)) {
    for (const host of named) { allow(host); hosts.delete(host); }
  }
  return hosts.size ? withoutHosts(data, hosts, platform) : data;
}

module.exports = { networkHost, unknownHosts, withoutHosts, settleNetworkHosts };
