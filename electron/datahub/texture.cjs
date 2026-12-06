'use strict';

// Packs conditioned signals into the float matrices the render core binds as
// `dataTex0..15` (update_data_texture). Layout, fixed so shaders can hard-code
// where to read:
//
//   dataTex0  "table": TABLE_COLUMNS x feeds. Row r = the r-th enabled feed,
//             column c = its c-th field. Texel = (value 0..1 smoothed,
//             raw value, trigger envelope 0..1, state).
//             state: 1 live, 0.5 replaying cache, 0.25 holding stale, 0 none.
//             Read it at u = (c + 0.5) / 16, v = (r + 0.5) / rows.
//   dataTex1  "history": 256 x signals. Row s = the s-th signal in table
//             order (feed by feed, field by field); column 255 is the newest
//             sample, one column per history step. Texel = (value, raw, trig, state).
//
// Slots 2..15 stay free for feeds that publish whole fields (wind grids,
// sensor arrays) in later tickets.

const TABLE_SLOT = 0;
const HISTORY_SLOT = 1;
const TABLE_COLUMNS = 16;
const HISTORY_COLUMNS = 256;
const MAX_ROWS = 256;

const STATE_CODE = { live: 1, replay: 0.5, stale: 0.25, waiting: 0, error: 0, off: 0 };

/** Float32Array table for dataTex0. `rows` = [{ state, signals: [{ value, raw, trigEnv }] }]. */
function packTable(rows) {
  const height = Math.max(1, Math.min(MAX_ROWS, rows.length));
  const floats = new Float32Array(TABLE_COLUMNS * height * 4);
  for (let r = 0; r < height && r < rows.length; r++) {
    const row = rows[r];
    const state = STATE_CODE[row.state] ?? 0;
    const signals = row.signals || [];
    for (let c = 0; c < TABLE_COLUMNS && c < signals.length; c++) {
      const s = signals[c];
      const at = (r * TABLE_COLUMNS + c) * 4;
      floats[at] = s.value;
      floats[at + 1] = s.raw;
      floats[at + 2] = s.trigEnv;
      floats[at + 3] = s.valid ? state : 0;
    }
  }
  return { slot: TABLE_SLOT, width: TABLE_COLUMNS, height, floats };
}

/**
 * Scrolling history for dataTex1. Keeps one ring of HISTORY_COLUMNS samples
 * per signal and packs it oldest-left, newest-right.
 */
function createHistory() {
  let rows = 0;
  let ring = new Float32Array(0);
  let head = 0; // next column to write
  let filled = 0;
  return {
    reset(signalCount) {
      rows = Math.max(1, Math.min(MAX_ROWS, signalCount));
      ring = new Float32Array(rows * HISTORY_COLUMNS * 4);
      head = 0;
      filled = 0;
    },
    /** `samples[s]` = { value, raw, trigEnv, state } for signal s. */
    push(samples) {
      if (!rows) this.reset(samples.length);
      for (let s = 0; s < rows; s++) {
        const sample = samples[s];
        const at = (s * HISTORY_COLUMNS + head) * 4;
        ring[at] = sample ? sample.value : 0;
        ring[at + 1] = sample ? sample.raw : 0;
        ring[at + 2] = sample ? sample.trigEnv : 0;
        ring[at + 3] = sample ? sample.state : 0;
      }
      head = (head + 1) % HISTORY_COLUMNS;
      filled = Math.min(HISTORY_COLUMNS, filled + 1);
    },
    pack() {
      const floats = new Float32Array(rows * HISTORY_COLUMNS * 4);
      for (let s = 0; s < rows; s++) {
        for (let c = 0; c < HISTORY_COLUMNS; c++) {
          // Column c shows the sample (HISTORY_COLUMNS - 1 - c) steps ago.
          const age = HISTORY_COLUMNS - 1 - c;
          if (age >= filled) continue;
          const src = (s * HISTORY_COLUMNS + ((head - 1 - age + HISTORY_COLUMNS * 2) % HISTORY_COLUMNS)) * 4;
          const dst = (s * HISTORY_COLUMNS + c) * 4;
          floats[dst] = ring[src];
          floats[dst + 1] = ring[src + 1];
          floats[dst + 2] = ring[src + 2];
          floats[dst + 3] = ring[src + 3];
        }
      }
      return { slot: HISTORY_SLOT, width: HISTORY_COLUMNS, height: rows, floats };
    },
  };
}

module.exports = {
  packTable,
  createHistory,
  TABLE_SLOT,
  HISTORY_SLOT,
  TABLE_COLUMNS,
  HISTORY_COLUMNS,
  MAX_ROWS,
  STATE_CODE,
};
