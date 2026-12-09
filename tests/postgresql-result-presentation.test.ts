import assert from 'node:assert/strict';
import test from 'node:test';
import { cellPreview, resultOutcome, rowJson } from '../src/postgresql/result-presentation.ts';
import type { PgOutput } from '../src/postgresql/explorer-types.ts';
test('table previews preserve exact short values and do not coerce large numeric strings', () => {
  for (const value of ['', '9007199254740993', '  padded\ntext\t', '{"big":9007199254740993}', '<script>text</script>']) assert.equal(cellPreview(value), value);
});
test('long previews are bounded without splitting Unicode; original cell values are unchanged', () => {
  const value = '😀日本'.repeat(100);
  assert.equal(cellPreview(value, 4), '😀日本😀…');
  assert.equal(value, '😀日本'.repeat(100));
  assert.equal(Array.from(cellPreview(value)).length, 161);
  assert.equal(cellPreview('😀日本', 3), '😀日本');
});
test('result summaries distinguish not-started, uncommitted and uncertain outcomes', () => {
  assert.equal(resultOutcome({ outcome: 'notStarted' }), 'Not started');
  assert.equal(resultOutcome({ outcome: 'notCommitted' }), 'Transaction not committed');
  assert.equal(resultOutcome({ outcome: 'committed' }), 'Changes committed');
  assert.match(resultOutcome({ outcome: 'unknown' }), /unknown.*verify before retrying/);
});
test('row copy preserves duplicate column names, exact bigint text, NULL and empty strings', () => {
  const values = ['9007199254740993', null, '', '日本\n\t  padded', 'null'];
  const output: PgOutput = {
    columns: ['id', 'same', 'same', '__proto__', 'literal'].map(name => ({ name, typeName: 'text', typeOid: 25, typeModifier: -1, tableOid: 0, attributeNumber: 0 })),
    rows: [values], command: 'SELECT', affectedRows: null, truncated: false, hasMore: false, warnings: [], outcome: 'notCommitted',
  };
  const copied = JSON.parse(rowJson(output, 0));
  assert.deepEqual(copied.map((field: { value: unknown }) => field.value), values);
  assert.equal(copied.filter((field: { column: string }) => field.column === 'same').length, 2);
  assert.equal(copied[3].column, '__proto__');
  assert.deepEqual(output.rows[0], values);
  assert.throws(() => rowJson(output, 1), /no longer available/);
  assert.throws(() => rowJson({ ...output, rows: [[null]] }, 0), /no longer available/);
});
