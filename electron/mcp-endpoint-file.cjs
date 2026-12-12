'use strict';

/**
 * The MCP endpoint, written where a program on this machine can find it.
 *
 * The bearer token changes every time the MCP server starts, which is right
 * for a person pasting it into an AI client once. An installation that
 * restarts itself unattended (a gallery, a show controller) cannot have
 * someone copy a fresh token from Settings after every restart, so while the
 * server runs its URL and token sit in `mcp-endpoint.json` in the app's user
 * data folder, readable only by this user (0600 on macOS/Linux; on Windows
 * the profile folder is already private to the user). The file is removed
 * when the server stops.
 *
 * This grants nothing a process running as the same user could not already
 * do (it can read the app's storage), and nothing at all off this machine:
 * the server still binds to loopback only.
 */

const fs = require('fs');
const path = require('path');

const FILE_NAME = 'mcp-endpoint.json';

function endpointPath(userDataDir) {
  return path.join(userDataDir, FILE_NAME);
}

function writeEndpointFile(userDataDir, { port, token }) {
  const file = endpointPath(userDataDir);
  const body = JSON.stringify({
    url: `http://127.0.0.1:${port}/`,
    token,
    pid: process.pid,
    startedAt: new Date().toISOString(),
  }, null, 2);
  try {
    fs.mkdirSync(userDataDir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, body, { mode: 0o600 });
    fs.renameSync(tmp, file);
    try { fs.chmodSync(file, 0o600); } catch { /* Windows: ACLs, not modes */ }
    return file;
  } catch (err) {
    console.warn('[MCP] could not write endpoint file:', err?.message || err);
    return null;
  }
}

function removeEndpointFile(userDataDir) {
  try { fs.unlinkSync(endpointPath(userDataDir)); } catch { /* already gone */ }
}

module.exports = { writeEndpointFile, removeEndpointFile, endpointPath, FILE_NAME };
