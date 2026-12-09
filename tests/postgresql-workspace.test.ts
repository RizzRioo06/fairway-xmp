import assert from 'node:assert/strict';
import test from 'node:test';
import { PostgresWorkspace, jobId, problem, type Port } from '../src/postgresql/workspace-model.ts';
import { workspacePreferences, type WorkspacePreferences } from '../src/postgresql/workspace-preferences.ts';
import type { PgOperation, PgOutput, PgSession, PgError } from '../src/postgresql/explorer-types.ts';
const output = (names: string[], rows: (string | null)[][] = []): PgOutput => ({ columns: names.map(name => ({ name, typeOid: 25, typeName: 'text', typeModifier: -1, tableOid: 0, attributeNumber: 0 })), rows, command: 'SELECT', affectedRows: null, truncated: false, hasMore: false, warnings: [], outcome: 'notCommitted' });
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (value: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
function fixture(preferences?: WorkspacePreferences, queryTimeoutMs?: number) {
  let count = 0;
  const closed: string[] = [], cancelled: string[] = [], operations: PgOperation[] = [];
  const port: Port = {
    open: async request => ({ id: (++count).toString(16).padStart(32, '0'), database: request.database, kind: request.target.kind === 'managed' ? 'managed' : 'external', persistence: 'memoryOnly', authentication: 'notChecked' }),
    close: async id => { closed.push(id); }, cancel: async id => { cancelled.push(id); },
    execute: async request => { operations.push(request.operation); return request.operation.kind === 'schemas' ? output(['name'], [['public']]) : request.operation.kind === 'databases' ? output(['name'], [['postgres']]) : output(['id'], [['exact']]); },
    snapshot: async () => ({ supported: true, runtimeVersion: '18.6', clusterId: 'a'.repeat(32), port: 15432, running: true, responsiveness: 'notChecked', authentication: 'notChecked', message: null }),
    health: async () => { throw new Error('not used'); }, service: async () => { throw new Error('not used'); },
  };
  const model = new PostgresWorkspace(port, preferences, queryTimeoutMs);
  const connect = () => model.connect({ confirmed: true, database: 'postgres', target: { kind: 'managed', clusterId: 'a'.repeat(32) } });
  return { model, port, closed, cancelled, operations, connect };
}
test('PostgreSQL job identities are native 32-character hex and diagnostics never stringify unknown requests', () => {
  assert.match(jobId(), /^[0-9a-f]{32}$/);
  assert.equal(problem({ password: 'never-print-this', toString: () => { throw new Error('leak'); } }).text.includes('never-print-this'), false);
});
test('descriptors do not establish authentication; passwords stay out of controller state and are cleared after native open', async () => {
  const f = fixture(); const gate = deferred<PgOutput>(); f.port.execute = () => gate.promise;
  const request = { confirmed: true as const, database: 'postgres', target: { kind: 'external' as const, host: '127.0.0.1', port: 5432, user: 'fixture', password: 'private-marker', transport: 'loopback' as const } };
  const task = f.model.connect(request); await Promise.resolve(); await Promise.resolve();
  assert.equal(f.model.snapshot().connections[0].access, 'notChecked');
  assert.equal(JSON.stringify(f.model.snapshot()).includes('private-marker'), false);
  assert.equal(request.target.password, ''); gate.resolve(output(['name'], [])); await task;
  assert.equal(f.model.snapshot().connections[0].access, 'authenticated'); f.model.dispose();
});
test('dispose closes a descriptor arriving after unmount and never starts catalog jobs', async () => {
  const f = fixture(); const gate = deferred<PgSession>(); f.port.open = () => gate.promise;
  const task = f.connect(); f.model.dispose(); gate.resolve({ id: 'f'.repeat(32), kind: 'managed', database: 'postgres', persistence: 'memoryOnly', authentication: 'notChecked' }); await task;
  assert.deepEqual(f.closed, ['f'.repeat(32)]); assert.equal(f.operations.length, 0);
});
test('disconnect invalidates late rows and cancellation owns only the current job', async () => {
  const f = fixture(); await f.connect(); const gate = deferred<PgOutput>(); f.port.execute = () => gate.promise;
  const task = f.model.sql('SELECT 1', false); await f.model.disconnect(f.model.snapshot().activeId);
  gate.resolve(output(['old'], [['stale']])); await task;
  assert.equal(f.model.snapshot().query, null); assert.equal(f.model.snapshot().activeId, ''); assert.equal(f.cancelled.length, 1); assert.equal(f.closed.length, 1); f.model.dispose();
});
test('Cancel racing a commit preserves committed outcome and emits no follow-up query', async () => {
  const f = fixture(); await f.connect(); const gate = deferred<PgOutput>(); f.port.execute = () => gate.promise;
  const task = f.model.sql('UPDATE fixture SET value=1', true); f.model.cancel();
  gate.resolve({ ...output([], []), command: 'UPDATE 1', outcome: 'committed', affectedRows: '1' }); await task;
  assert.equal(f.model.snapshot().query?.outcome, 'committed'); assert.match(f.model.snapshot().notice!, /raced completion/); assert.equal(f.cancelled.length, 1); f.model.dispose();
});
test('unknown commit failures survive status refresh; pending read cancellation blocks follow-up catalogs', async () => {
  const f = fixture(); await f.connect();
  const error: PgError = { code: 'connectionFailed', message: 'Commit response unavailable', outcome: 'unknown', sqlState: null, position: null };
  f.port.execute = async () => { throw error; }; await f.model.sql('UPDATE fixture SET value=1', true); await f.model.status();
  assert.equal(f.model.snapshot().error?.outcome, 'unknown');
  const gate = deferred<PgOutput>(); let calls = 0; f.port.execute = () => { calls++; return gate.promise; };
  const task = f.model.refresh(); f.model.cancel(); gate.resolve(output(['name'], [['public']])); await task;
  assert.equal(calls, 1); assert.equal(f.model.snapshot().error?.code, 'cancelled'); f.model.dispose();
});

test('saved profile credentials are cleared on open failure and never enter workspace state', async () => {
  const f = fixture(); f.port.open = async () => { throw { code: 'connectionFailed', message: 'Fixture rejection', outcome: 'notStarted', sqlState: null, position: null }; };
  const profile = { id: 'a'.repeat(32), revision: 'b'.repeat(32), name: 'Local', host: '127.0.0.1', port: 5432, user: 'student', database: 'postgres', rememberPassword: false };
  const request = { confirmed: true as const, database: 'postgres', target: { kind: 'saved' as const, profile, password: 'fixture-secret' } };
  assert.equal(await f.model.connect(request), false);
  assert.equal(request.target.password, undefined);
  assert.equal(JSON.stringify(f.model.snapshot()).includes('fixture-secret'), false);
  assert.equal(f.model.snapshot().connections.length, 0); f.model.dispose();
});
test('failed authentication releases the descriptor so repeated retries do not exhaust native sessions', async () => {
  const f = fixture(); f.port.execute = async () => { throw { code: 'connectionFailed', message: 'Fixture rejection', outcome: 'notStarted', sqlState: null, position: null }; };
  for (let i = 0; i < 18; i++) assert.equal(await f.connect(), false);
  assert.equal(f.closed.length, 18); assert.equal(f.model.snapshot().connections.length, 0);
  assert.equal(f.model.snapshot().error?.code, 'connectionFailed'); f.model.dispose();
});
test('database switching preserves nonsecret server identity without asking the renderer for credentials', async () => {
  const f = fixture();
  await f.model.connect({ confirmed: true, database: 'postgres', target: { kind: 'external', host: '::1', port: 5432, user: 'student', password: 'fixture-secret', transport: 'loopback' } });
  const first = f.model.snapshot().activeId;
  let target: unknown;
  f.port.open = async request => { target = request.target; return { id: 'd'.repeat(32), database: request.database, kind: 'external', persistence: 'memoryOnly', authentication: 'notChecked' }; };
  assert.equal(await f.model.connect({ confirmed: true, database: 'other', target: { kind: 'session', sessionId: first } }), true);
  assert.deepEqual(target, { kind: 'session', sessionId: first });
  assert.deepEqual(f.model.snapshot().connections[1].source, { kind: 'external', host: '::1', port: 5432, user: 'student' });
  assert.equal(await f.model.connect({ confirmed: true, database: 'other', target: { kind: 'session', sessionId: 'missing' } }), false); f.model.dispose();
});
test('a rejected concurrent connection attempt still clears its password', async () => {
  const f = fixture(); const gate = deferred<PgSession>(); f.port.open = () => gate.promise;
  const pending = f.connect();
  const request = { confirmed: true as const, database: 'postgres', target: { kind: 'external' as const, host: '127.0.0.1', port: 5432, user: 'student', password: 'fixture-secret', transport: 'loopback' as const } };
  assert.equal(await f.model.connect(request), false); assert.equal(request.target.password, '');
  f.model.dispose(); gate.resolve({ id: 'f'.repeat(32), kind: 'managed', database: 'postgres', persistence: 'memoryOnly', authentication: 'notChecked' }); await pending;
});

test('explicit client provisioning clears only missing-runtime errors and never connects or starts a server', async () => {
  const f = fixture();
  f.port.execute = async () => { throw { code: 'unavailable', message: 'Explicit runtime provisioning is required', outcome: 'notStarted', sqlState: null, position: null }; };
  assert.equal(await f.connect(), false);
  assert.equal(f.model.snapshot().error?.code, 'unavailable');
  const actions: string[] = [];
  f.port.service = async action => { actions.push(action); return f.port.snapshot(); };
  const requests = f.operations.length;
  await f.model.service('provision');
  assert.deepEqual(actions, ['provision']); assert.equal(f.operations.length, requests);
  assert.equal(f.model.snapshot().connections.length, 0); assert.equal(f.model.snapshot().error, null);
  assert.match(f.model.snapshot().notice!, /Connect to your server again/);
  f.model.dispose();
});
test('failed client provisioning retains the retry context and reports the provisioning failure', async () => {
  const f = fixture();
  f.port.execute = async () => { throw { code: 'unavailable', message: 'Explicit runtime provisioning is required', outcome: 'notStarted', sqlState: null, position: null }; };
  await f.connect(); f.port.service = async () => { throw { code: 'unavailable', message: 'Runtime verification failed' }; };
  await f.model.service('provision');
  assert.equal(f.model.snapshot().error?.text, 'Explicit runtime provisioning is required');
  assert.equal(f.model.snapshot().serviceError?.text, 'Runtime verification failed');
  f.model.dispose();
});

function preferenceFixture() {
  const values = new Map<string, string>();
  return { values, preferences: workspacePreferences(() => ({ getItem: key => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); } })) };
}
test('relaunch restores database/schema/table only after explicit connection and never replays SQL', async () => {
  const { values, preferences } = preferenceFixture();
  const first = fixture(preferences);
  first.port.execute = async request => request.operation.kind === 'schemas' ? output(['name'], [['public']]) : request.operation.kind === 'databases' ? output(['name'], [['postgres'], ['summit']]) : request.operation.kind === 'relations' ? output(['name', 'kind'], [['app_user', 'r']]) : output(['id'], [['1']]);
  await first.connect();
  await first.model.connect({ confirmed: true, database: 'summit', target: { kind: 'session', sessionId: first.model.snapshot().activeId } });
  await first.model.schema('public'); await first.model.relation('app_user');
  await first.model.sql('SELECT secret_query_marker', false);
  assert.equal(JSON.stringify([...values]).includes('secret_query_marker'), false);
  first.model.dispose();
  const second = fixture(preferences); const opened: string[] = [];
  const open = second.port.open;
  second.port.open = async request => { opened.push(request.database); return open(request); };
  second.port.execute = first.port.execute;
  assert.equal(second.operations.length, 0); assert.equal(opened.length, 0);
  assert.equal(await second.connect(), true);
  assert.deepEqual(opened, ['postgres', 'summit']);
  assert.equal(second.model.snapshot().connections.length, 1);
  assert.equal(second.model.snapshot().connections[0].session.database, 'summit');
  assert.equal(second.model.snapshot().schema, 'public'); assert.equal(second.model.snapshot().relation, 'app_user');
  assert.equal(second.model.snapshot().pane, 'rows'); assert.equal(second.model.snapshot().query, null);
  assert.equal(second.closed.length, 1); second.model.dispose();
});
test('missing remembered tables fall back to schema without requesting an unavailable relation', async () => {
  const { preferences } = preferenceFixture();
  preferences.write({ kind: 'managed', clusterId: 'a'.repeat(32) }, { database: 'postgres', schema: 'public', relation: 'removed' });
  const f = fixture(preferences); assert.equal(await f.connect(), true);
  assert.equal(f.model.snapshot().schema, 'public'); assert.equal(f.model.snapshot().relation, '');
  assert.match(f.model.snapshot().notice!, /previous table is no longer available/);
  assert.equal(f.operations.some(o => o.kind === 'rows'), false); f.model.dispose();
});
test('restore closes a late database descriptor after disposal', async () => {
  const { preferences } = preferenceFixture();
  preferences.write({ kind: 'managed', clusterId: 'a'.repeat(32) }, { database: 'summit', schema: 'public', relation: 'users' });
  const f = fixture(preferences); const gate = deferred<PgSession>(); const waiting = deferred<void>();
  const open = f.port.open;
  f.port.open = request => request.target.kind === 'session' ? (waiting.resolve(), gate.promise) : open(request);
  f.port.execute = async request => request.operation.kind === 'databases' ? output(['name'], [['summit']]) : output(['name'], [['public']]);
  const task = f.connect(); await waiting.promise; f.model.dispose();
  gate.resolve({ id: 'e'.repeat(32), kind: 'managed', database: 'summit', persistence: 'memoryOnly', authentication: 'notChecked' });
  assert.equal(await task, false); assert.ok(f.closed.includes('e'.repeat(32)));
});

test('failed remembered-database authentication keeps the configured connection and releases the rejected descriptor', async () => {
  const { preferences } = preferenceFixture();
  preferences.write({ kind: 'managed', clusterId: 'a'.repeat(32) }, { database: 'summit', schema: 'public', relation: 'users' });
  const f = fixture(preferences);
  f.port.execute = async request => {
    if (request.sessionId !== '1'.padStart(32, '0')) throw { code: 'connectionFailed', message: 'Fixture rejection', outcome: 'notStarted', sqlState: null, position: null };
    return request.operation.kind === 'databases' ? output(['name'], [['summit']]) : output(['name'], [['public']]);
  };
  assert.equal(await f.connect(), true);
  assert.equal(f.model.snapshot().connections.length, 1);
  assert.equal(f.model.snapshot().connections[0].session.database, 'postgres');
  assert.equal(f.model.snapshot().connections[0].access, 'authenticated');
  assert.deepEqual(f.closed, ['2'.padStart(32, '0')]);
  assert.match(f.model.snapshot().notice!, /previous database could not be reopened/);
  f.model.dispose();
});
test('disconnect during database restoration cannot reactivate a closed session', async () => {
  const { preferences } = preferenceFixture();
  preferences.write({ kind: 'managed', clusterId: 'a'.repeat(32) }, { database: 'summit', schema: 'public', relation: 'users' });
  const f = fixture(preferences); const gate = deferred<PgSession>(); const waiting = deferred<void>();
  const open = f.port.open;
  f.port.open = request => request.target.kind === 'session' ? (waiting.resolve(), gate.promise) : open(request);
  f.port.execute = async request => request.operation.kind === 'databases' ? output(['name'], [['summit']]) : output(['name'], [['public']]);
  const task = f.connect(); await waiting.promise;
  await f.model.disconnect(f.model.snapshot().activeId);
  gate.resolve({ id: 'e'.repeat(32), kind: 'managed', database: 'summit', persistence: 'memoryOnly', authentication: 'notChecked' });
  assert.equal(await task, false);
  assert.equal(f.model.snapshot().activeId, ''); assert.equal(f.model.snapshot().connections.length, 0);
  assert.ok(f.closed.includes('e'.repeat(32))); f.model.dispose();
});

test('uncertain writes survive navigation/reconnect and require verification before another write', async () => {
  const f = fixture(); await f.connect(); const original = f.port.execute; let writes = 0;
  f.port.execute = async request => {
    if (request.operation.kind === 'query' && request.operation.mode === 'readWrite') {
      writes++; throw { code: 'connectionFailed', message: 'Reply lost', outcome: 'unknown', sqlState: null, position: null };
    }
    return original(request);
  };
  await f.model.sql('UPDATE fixture SET x=1', true);
  assert.equal(f.model.snapshot().uncertainty?.database, 'postgres');
  await f.model.pane('query'); await f.model.refresh();
  await f.model.sql('SELECT 1', false);
  await f.model.disconnect(f.model.snapshot().activeId); await f.connect();
  assert.ok(f.model.snapshot().uncertainty);
  assert.equal(await f.model.sql('UPDATE fixture SET x=1', true), false);
  assert.equal(writes, 1, 'no automatic or accidental replay');
  f.model.acknowledgeOutcome(); assert.equal(f.model.snapshot().uncertainty, null);
  f.port.execute = original;
  assert.equal(await f.model.sql('UPDATE fixture SET x=2', true), true); f.model.dispose();
});
test('untyped bridge failures during writes are uncertain without leaking serialized requests', async () => {
  const f = fixture(); await f.connect();
  f.port.execute = async () => { throw { password: 'PRIVATE_MARKER', request: 'UPDATE PRIVATE_MARKER' }; };
  await f.model.sql('UPDATE fixture SET x=1', true);
  assert.equal(f.model.snapshot().error?.outcome, 'unknown');
  assert.ok(f.model.snapshot().uncertainty);
  assert.equal(JSON.stringify(f.model.snapshot()).includes('PRIVATE_MARKER'), false); f.model.dispose();
});
test('a lost query reply ends loading, cancels the owned job and ignores a late commit', async () => {
  const f = fixture(undefined, 15); await f.connect(); const gate = deferred<PgOutput>();
  f.port.execute = () => gate.promise;
  assert.equal(await f.model.sql('UPDATE fixture SET x=1', true), false);
  assert.equal(f.model.snapshot().pending, null); assert.equal(f.cancelled.length, 1);
  assert.equal(f.model.snapshot().error?.code, 'timedOut'); assert.ok(f.model.snapshot().uncertainty);
  gate.resolve({ ...output([], []), outcome: 'committed' }); await Promise.resolve(); await Promise.resolve();
  assert.equal(f.model.snapshot().query, null); assert.ok(f.model.snapshot().uncertainty); f.model.dispose();
});
test('late cancellation failure cannot overwrite a verified commit or a newer request', async () => {
  const f = fixture(); await f.connect(); const gate = deferred<PgOutput>(), cancellation = deferred<void>();
  const original = f.port.execute; f.port.execute = () => gate.promise; f.port.cancel = () => cancellation.promise;
  const task = f.model.sql('UPDATE fixture SET x=1', true); f.model.cancel(); f.model.cancel();
  gate.resolve({ ...output([], []), outcome: 'committed' }); assert.equal(await task, true);
  f.port.execute = original; await f.model.sql('SELECT 2', false);
  cancellation.reject(Error('late')); await Promise.resolve(); await Promise.resolve();
  assert.equal(f.model.snapshot().error, null); assert.equal(f.model.snapshot().uncertainty, null);
  assert.equal(f.model.snapshot().notice, null); f.model.dispose();
});
test('cancel during a delayed open releases loading and never replaces a successful retry', async () => {
  const f = fixture(); const gate = deferred<PgSession>(); const open = f.port.open;
  f.port.open = () => gate.promise; const old = f.connect(); f.model.cancel();
  assert.equal(f.model.snapshot().pending, null);
  f.port.open = open; assert.equal(await f.connect(), true); const active = f.model.snapshot().activeId;
  gate.resolve({ id: 'e'.repeat(32), kind: 'managed', database: 'postgres', persistence: 'memoryOnly', authentication: 'notChecked' });
  assert.equal(await old, false); assert.ok(f.closed.includes('e'.repeat(32)));
  assert.equal(f.model.snapshot().activeId, active); assert.equal(f.model.snapshot().connections.length, 1); f.model.dispose();
});
test('disconnect during a lost write reply keeps uncertainty and permits a fresh connection', async () => {
  const f = fixture(); await f.connect(); const original = f.port.execute; const gate = deferred<PgOutput>();
  f.port.execute = () => gate.promise; const task = f.model.sql('UPDATE fixture SET x=1', true);
  await f.model.disconnect(f.model.snapshot().activeId);
  assert.equal(f.model.snapshot().pending, null); assert.ok(f.model.snapshot().uncertainty);
  f.port.execute = original; assert.equal(await f.connect(), true);
  gate.reject({ code: 'connectionFailed', message: 'Lost', outcome: 'unknown', sqlState: null, position: null }); await task;
  assert.equal(f.model.snapshot().error, null); assert.ok(f.model.snapshot().uncertainty); f.model.dispose();
});
test('SQLSTATE connection loss marks access failed; the same session can recover on explicit retry', async () => {
  const f = fixture(); await f.connect(); const original = f.port.execute;
  f.port.execute = async () => { throw { code: 'queryFailed', message: 'Connection lost', outcome: 'notCommitted', sqlState: '08006', position: null }; };
  await f.model.sql('SELECT 1', false);
  assert.equal(f.model.snapshot().connections[0].access, 'failed');
  assert.equal(f.model.snapshot().pending, null); assert.equal(f.model.snapshot().uncertainty, null);
  f.port.execute = original; assert.equal(await f.model.sql('SELECT 1', false), true);
  assert.equal(f.model.snapshot().connections[0].access, 'authenticated'); f.model.dispose();
});

test('repeated retries replace failed descriptors without consuming more native session slots', async () => {
  const f = fixture(); const original = f.port.execute;
  for (let attempt = 0; attempt < 18; attempt++) {
    assert.equal(await f.connect(), true);
    assert.equal(f.model.snapshot().connections.length, 1);
    f.port.execute = async () => { throw { code: 'connectionFailed', message: 'Server unavailable', outcome: 'notStarted', sqlState: null, position: null }; };
    await f.model.sql('SELECT 1', false); f.port.execute = original;
  }
  assert.equal(f.closed.length, 17); f.model.dispose();
});
test('failed descriptor cleanup blocks replacement and remains available for explicit Disconnect retry', async () => {
  const f = fixture(); await f.connect(); const original = f.port.execute;
  f.port.execute = async () => { throw { code: 'connectionFailed', message: 'Server unavailable', outcome: 'notStarted', sqlState: null, position: null }; };
  await f.model.sql('SELECT 1', false); f.port.execute = original;
  f.port.close = async () => { throw Error('close failed'); };
  let opens = 0; const open = f.port.open; f.port.open = request => { opens++; return open(request); };
  assert.equal(await f.connect(), false); assert.equal(opens, 0);
  assert.equal(f.model.snapshot().connections.length, 1); assert.equal(f.model.snapshot().pending, null);
  f.port.close = async id => { f.closed.push(id); };
  await f.model.disconnect(f.model.snapshot().activeId); assert.equal(f.model.snapshot().connections.length, 0); f.model.dispose();
});

test('cancelled late-session cleanup failures stay reachable without contaminating a new active connection', async () => {
  const f = fixture(); const gate = deferred<PgSession>(); const open = f.port.open;
  f.port.open = () => gate.promise; const old = f.connect(); f.model.cancel();
  f.port.open = open; await f.connect(); const active = f.model.snapshot().activeId;
  f.port.close = async () => { throw Error('cleanup failed'); };
  gate.resolve({ id: 'e'.repeat(32), kind: 'managed', database: 'postgres', persistence: 'memoryOnly', authentication: 'notChecked' });
  assert.equal(await old, false); assert.equal(f.model.snapshot().activeId, active);
  assert.equal(f.model.snapshot().connections.length, 2);
  assert.match(f.model.snapshot().notice!, /could not be released/);
  f.port.close = async id => { f.closed.push(id); };
  await f.model.disconnect('e'.repeat(32)); assert.equal(f.model.snapshot().connections.length, 1); f.model.dispose();
});
test('cleanup failure before opening a replacement still clears the supplied password', async () => {
  const f = fixture();
  const request = () => ({ confirmed: true as const, database: 'postgres', target: { kind: 'external' as const, host: '127.0.0.1', port: 5432, user: 'fixture', password: 'PRIVATE_PASSWORD', transport: 'loopback' as const } });
  await f.model.connect(request());
  f.port.execute = async () => { throw { code: 'connectionFailed', message: 'Unavailable', outcome: 'notStarted', sqlState: null, position: null }; };
  await f.model.sql('SELECT 1', false); f.port.close = async () => { throw Error('cleanup failed'); };
  const retry = request(); assert.equal(await f.model.connect(retry), false);
  assert.equal(retry.target.password, ''); assert.equal(JSON.stringify(f.model.snapshot()).includes('PRIVATE_PASSWORD'), false); f.model.dispose();
});
