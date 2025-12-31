const test = require('node:test');
const assert = require('node:assert');

const { buildRunModel } = require('../dist/ui/model.js');

test('buildRunModel collects edits from multiple shapes', () => {
  const runId = 'r-456';
  const events = [
    { type: 'tool_start', time: '2025-01-01T00:00:00.000Z', data: { tool: 'edit', runId } },
    { type: 'file_patch', time: '2025-01-01T00:00:00.010Z', data: { files: [ { newPath: 'b/a.txt', hunks: 2 } ], runId } },
    { type: 'tool_result', time: '2025-01-01T00:00:00.020Z', data: { tool: 'edit', ok: true, applied: [ { path: 'b.txt', hunks: 1 } ], runId } },
    { type: 'note', time: '2025-01-01T00:00:00.030Z', data: { phase: 'summary', artifacts: { edits: [ { path: 'c.txt', hunks: 3 } ] }, runId } },
  ];
  const m = buildRunModel(events);
  const names = m.artifacts.edits.map(e => e.path).sort();
  assert.deepEqual(names, ['a.txt', 'b.txt', 'c.txt']);
});

