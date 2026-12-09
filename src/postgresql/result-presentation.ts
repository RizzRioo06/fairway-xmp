import type { PgOutput } from './explorer-types.ts';
/** Shorten only the display preview; callers keep the exact value for inspection. */
export function cellPreview(value: string, limit = 160): string {
  let preview = ''; let count = 0;
  for (const character of value) {
    if (count === limit) return `${preview}…`;
    preview += character; count++;
  }
  return preview;
}
export function resultOutcome(output: Pick<PgOutput, 'outcome'>): string {
  switch (output.outcome) {
    case 'committed': return 'Changes committed';
    case 'unknown': return 'Outcome unknown — verify before retrying';
    case 'notStarted': return 'Not started';
    case 'notCommitted': return 'Transaction not committed';
  }
}
export function pageSummary(offset: number, count: number, hasMore: boolean | null): string {
  return count ? `Rows ${offset + 1}–${offset + count}${hasMore ? ' · More rows available' : hasMore === false ? ' · End of results' : ''}` : offset ? 'No rows on this page' : 'No matching rows';
}
/** Ordered field entries preserve duplicate SQL column labels and exact text. */
export function rowJson(output: PgOutput, rowIndex: number): string {
  const row = output.rows[rowIndex];
  if (!row || row.length !== output.columns.length) throw new Error('Row is no longer available. Refresh the result and try again.');
  return JSON.stringify(output.columns.map((column, index) => ({ column: column.name, value: row[index] })), null, 2);
}
