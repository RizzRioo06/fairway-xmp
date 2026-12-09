import type { Source } from './workspace-model.ts';

export type Location = { database: string; schema: string; relation: string };
export type WorkspacePreferences = { read(source: Source): Location | null; write(source: Source, location: Location): void };
type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>;
const key = 'fairway.pg.workspace.v1';
const identity = (source: Source) => JSON.stringify(source.kind === 'managed'
  ? ['managed', source.clusterId] : ['external', source.host, source.port, source.user]);
const valid = (value: unknown): value is Location => {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return ['database', 'schema', 'relation'].every(k => typeof v[k] === 'string' && new TextEncoder().encode(v[k]).length <= 63 && !v[k].includes('\0')) && !!v.database;
};
/** Optional, bounded navigation metadata only. Never persist SQL, rows or credentials. */
export function workspacePreferences(storage: () => Storage): WorkspacePreferences {
  function entries(): [string, Location][] {
    try {
      const raw = storage().getItem(key);
      if (!raw || raw.length > 65536) return [];
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.slice(-32).filter((entry): entry is [string, Location] => Array.isArray(entry) && entry.length === 2 && typeof entry[0] === 'string' && entry[0].length <= 1024 && valid(entry[1])) : [];
    } catch { return []; }
  }
  return {
    read: source => entries().find(([id]) => id === identity(source))?.[1] ?? null,
    write(source, location) {
      if (!valid(location)) return;
      try {
        const id = identity(source);
        // Copy only the three allowed fields, even if a caller passes extra data.
        storage().setItem(key, JSON.stringify([...entries().filter(([k]) => k !== id), [id, { database: location.database, schema: location.schema, relation: location.relation }]].slice(-32)));
      } catch { /* Storage unavailable/full: navigation still works. */ }
    },
  };
}
