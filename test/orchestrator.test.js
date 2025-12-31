const test = require('node:test');
const assert = require('node:assert');
const { classifyIntent } = require('../dist/agent/orchestrator.js');
const { filterEvents } = require('../dist/lib/replay.js');

test('classifyIntent: answer_only', () => {
  assert.equal(classifyIntent('what did the readme say?'), 'answer_only');
});

test('classifyIntent: single_op', () => {
  assert.equal(classifyIntent('read README'), 'single_op');
  assert.equal(classifyIntent('search for TODOs'), 'single_op');
});

test('classifyIntent: multi_step', () => {
  assert.equal(classifyIntent('edit hello.js to print hi'), 'multi_step');
});

test('replay filter: by runIdPrefix and runs', () => {
  const base = (t, data) => ({ time: new Date(1700000000000 + t).toISOString(), type: t, data });
  const evts = [
    { time: '2025-01-01T00:00:00.000Z', type: 'tool_start', data: { tool: 'edit', runId: 'demo-1' } },
    { time: '2025-01-01T00:00:01.000Z', type: 'tool_result', data: { tool: 'edit', ok: true } },
    { time: '2025-01-01T00:00:02.000Z', type: 'tool_start', data: { tool: 'run', runId: 'demo-1' } },
    { time: '2025-01-01T00:00:03.000Z', type: 'run_result', data: { exitCode: 0 } },
    { time: '2025-01-02T00:00:00.000Z', type: 'tool_start', data: { tool: 'edit', runId: 'demo-2' } },
    { time: '2025-01-02T00:00:01.000Z', type: 'tool_result', data: { tool: 'edit', ok: true } },
  ];
  const f1 = filterEvents(evts, { runIdPrefix: 'demo-2' });
  assert.equal(f1.length, 2);
  const since = Date.parse('2025-01-02T00:00:00.000Z');
  const f2 = filterEvents(evts, { since });
  assert.equal(f2.length, 2);
  const f3 = filterEvents(evts, { runsLimit: 1 });
  // last run group should be last 2 events
  assert.equal(f3.length, 2);
});
