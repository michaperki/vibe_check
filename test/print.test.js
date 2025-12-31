const test = require('node:test');
const assert = require('node:assert');
const { sanitize, formatCmdArgs } = require('../dist/lib/print.js');

test('sanitize removes control chars/newlines', () => {
  const s = sanitize('a\n\rb\t\x07c');
  assert.equal(s, 'a b c');
});

test('formatCmdArgs prints safe cmd and args', () => {
  const line = formatCmdArgs('node', ['hello.js', 'a\n\tb']);
  // Should not contain newlines or tabs
  assert.ok(!/\r|\n|\t/.test(line));
});

