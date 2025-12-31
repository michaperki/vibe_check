const test = require('node:test');
const assert = require('node:assert');

const { buildRunModel } = require('../dist/ui/model.js');

test('buildRunModel derives summary for simple run', () => {
  const runId = 'r-123';
  const events = [
    { type: 'task_started', time: '2025-01-01T00:00:00.000Z', data: { request: 'Do a thing', runId, cwd: '/tmp/x' } },
    { type: 'note', time: '2025-01-01T00:00:00.100Z', data: { phase: 'context', instruction: 'Do a thing', cwd: '/tmp/x', runId } },
    { type: 'tool_start', time: '2025-01-01T00:00:01.000Z', data: { tool: 'read', file: 'README.md', runId } },
    { type: 'tool_result', time: '2025-01-01T00:00:01.050Z', data: { tool: 'read', ok: true, path: 'README.md', runId } },
    { type: 'tool_start', time: '2025-01-01T00:00:02.000Z', data: { tool: 'run', cmd: 'echo', args: ['hi'], runId } },
    { type: 'run_result', time: '2025-01-01T00:00:02.050Z', data: { cmd: 'echo', args: ['hi'], exitCode: 0, stdoutPreview: 'hi\n', stderrPreview: '', runId } },
    { type: 'task_completed', time: '2025-01-01T00:00:03.000Z', data: { ok: true, runId } },
  ];

  const m = buildRunModel(events);
  assert.equal(m.runId, runId);
  assert.equal(m.ok, true);
  assert.equal(m.cwd, '/tmp/x');
  assert.equal(m.instruction, 'Do a thing');
  assert.equal(m.steps.length, 2);
  assert.equal(m.steps[0].tool, 'read');
  assert.equal(m.steps[0].ok, true);
  assert.equal(m.steps[1].tool, 'run');
  assert.equal(m.steps[1].ok, true);
  assert.ok(m.artifacts.lastRun);
  assert.equal(m.artifacts.lastRun.exitCode, 0);
});

