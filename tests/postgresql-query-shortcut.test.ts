import assert from 'node:assert/strict';
import test from 'node:test';
import { readOnlyShortcut } from '../src/postgresql/query-shortcut.ts';

const key = { key: 'Enter', metaKey: false, ctrlKey: true, altKey: false, shiftKey: false, repeat: false, isComposing: false };
test('SQL shortcut supports Mac/Windows modifiers but never bypasses modifying-SQL consent', () => {
  assert.equal(readOnlyShortcut(key, 'readOnly', false, 'SELECT 1'), true);
  assert.equal(readOnlyShortcut({ ...key, ctrlKey: false, metaKey: true }, 'readOnly', false, 'SELECT 1'), true);
  assert.equal(readOnlyShortcut(key, 'readWrite', false, 'UPDATE users SET active=true'), false);
  assert.equal(readOnlyShortcut(key, 'readOnly', true, 'SELECT 1'), false);
  for (const modifier of ['repeat', 'isComposing', 'shiftKey', 'altKey'] as const) {
    assert.equal(readOnlyShortcut({ ...key, [modifier]: true }, 'readOnly', false, 'SELECT 1'), false);
  }
  assert.equal(readOnlyShortcut({ ...key, ctrlKey: false }, 'readOnly', false, 'SELECT 1'), false);
});
test('SQL shortcut respects the byte limit and blank queries', () => {
  assert.equal(readOnlyShortcut(key, 'readOnly', false, '   \n'), false);
  assert.equal(readOnlyShortcut(key, 'readOnly', false, 'a'.repeat(65536)), true);
  assert.equal(readOnlyShortcut(key, 'readOnly', false, 'a'.repeat(65537)), false);
  assert.equal(readOnlyShortcut(key, 'readOnly', false, '日'.repeat(21846)), false);
});
