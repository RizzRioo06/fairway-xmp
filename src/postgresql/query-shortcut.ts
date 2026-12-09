type Key = { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; repeat: boolean; isComposing: boolean };
/** The shortcut only runs the read-only mode; writes keep explicit consent. */
export function readOnlyShortcut(event: Key, mode: 'readOnly' | 'readWrite', blocked: boolean, sql: string): boolean {
  return event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && !event.repeat && !event.isComposing && mode === 'readOnly' && !blocked && !!sql.trim() && new TextEncoder().encode(sql).length <= 65536;
}
