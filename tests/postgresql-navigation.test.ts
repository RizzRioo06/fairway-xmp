import assert from 'node:assert/strict';
import test from 'node:test';
import { workspacePreferences } from '../src/postgresql/workspace-preferences.ts';
import { connectionGuidance } from '../src/postgresql/runtime-guidance.ts';
import { profileStatus } from '../src/postgresql/connection-status.ts';
import { pageSummary } from '../src/postgresql/result-presentation.ts';

const source = { kind: 'external' as const, host: '127.0.0.1', port: 5432, user: 'student' };
test('workspace retention isolates servers/users, bounds history and omits extra fields', () => {
  let stored = '';
  const prefs = workspacePreferences(() => ({ getItem: () => stored, setItem: (_key, value) => { stored = value; } }));
  prefs.write(source, { database: 'summit', schema: 'public', relation: 'app_user', password: 'never-store', sql: 'never-replay' } as { database: string; schema: string; relation: string });
  assert.equal(stored.includes('never-'), false);
  assert.equal(prefs.read({ ...source, user: 'other' }), null);
  assert.equal(prefs.read({ ...source, port: 5433 }), null);
  assert.equal(prefs.read(source)?.relation, 'app_user');
  for (let port = 1; port < 50; port++) prefs.write({ ...source, port }, { database: 'db', schema: '', relation: '' });
  assert.equal(JSON.parse(stored).length, 32);
  stored = '{invalid'; assert.equal(prefs.read(source), null);
  stored = JSON.stringify([[JSON.stringify(['external', source.host, source.port, source.user]), { database: 'db', schema: 'x'.repeat(64), relation: '' }]]);
  assert.equal(prefs.read(source), null);
});
test('unavailable preference storage never blocks navigation', () => {
  const prefs = workspacePreferences(() => { throw Error('denied'); });
  assert.equal(prefs.read(source), null);
  assert.doesNotThrow(() => prefs.write(source, { database: 'db', schema: 'public', relation: 'users' }));
});
test('saved status follows actual authentication and keeps restored databases linked to their profile', () => {
  const profile = { ...source, id: 'a', revision: 'r', name: 'Local', database: 'postgres', rememberPassword: true };
  const session = { session: { id: 'session', kind: 'external' as const, database: 'summit', persistence: 'memoryOnly' as const, authentication: 'notChecked' as const }, source, profileId: profile.id, access: 'authenticated' as const };
  assert.equal(profileStatus(profile, [], '').kind, 'saved');
  assert.equal(profileStatus(profile, [session], 'a').kind, 'pending');
  assert.equal(profileStatus(profile, [session], '').action, 'Open workspace');
  assert.equal(profileStatus(profile, [{ ...session, access: 'failed' }], '').kind, 'failed');
  assert.equal(profileStatus(profile, [], '', { code: 'connectionFailed', text: 'Rejected' }).action, 'Retry connection');
});
test('connection guidance uses structured evidence and does not guess why generic connection failures happened', () => {
  assert.match(connectionGuidance({ code: 'connectionFailed', text: 'PostgreSQL connection failed' }).hint, /could not determine/);
  assert.match(connectionGuidance({ sqlState: '28P01', text: 'rejected' }).title, /rejected sign-in/);
  assert.match(connectionGuidance({ sqlState: '42501', text: 'denied' }).title, /Permission/);
  assert.match(connectionGuidance({ code: 'unavailable', text: 'Explicit runtime provisioning is required' }).title, /tools are missing/);
  assert.match(connectionGuidance({ code: 'unavailable', text: 'Unverified DLL' }).title, /needs attention/);
  assert.equal(pageSummary(50, 8, false), 'Rows 51–58 · End of results');
  assert.equal(pageSummary(100, 0, null), 'No rows on this page');
});
