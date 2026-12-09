// UI lifecycle only: SQL enforcement, credentials and server ownership stay native.
import { isPgError, type PgError, type PgOperation, type PgOutput, type PgPage, type PgSession, type PgTarget } from './explorer-types.ts';
import { needsClientRuntime } from './runtime-guidance.ts';
import type { Profile } from './profiles.ts';
import type { WorkspacePreferences } from './workspace-preferences.ts';
import { isPostgresError, type ManagedPostgresSnapshot } from './types.ts';
export type ConnectRequest = { confirmed: true; database: string; target: PgTarget | { kind: 'saved'; profile: Profile; password?: string } };
export type Source = { kind: 'managed'; clusterId: string } | { kind: 'external'; host: string; port: number; user: string };
function sameSource(a: Source, b: Source): boolean {
  return a.kind === 'managed' ? b.kind === 'managed' && a.clusterId === b.clusterId
    : b.kind === 'external' && a.host === b.host && a.port === b.port && a.user === b.user;
}
export type Connection = { session: PgSession; source: Source; profileId?: string; access: 'notChecked' | 'authenticated' | 'failed' };
export type Pane = 'rows' | 'columns' | 'indexes' | 'view' | 'query';
export type ServiceAction = 'provision' | 'initialize' | 'start' | 'stop' | 'restart';
export type Problem = { text: string; code?: string; sqlState?: string | null; position?: number | null; outcome?: string };
export type Port = {
  snapshot(): Promise<ManagedPostgresSnapshot>; health(): Promise<ManagedPostgresSnapshot>;
  service(action: ServiceAction, port?: number): Promise<ManagedPostgresSnapshot>;
  open(request: ConnectRequest): Promise<PgSession>; close(sessionId: string): Promise<void>;
  execute(request: { jobId: string; sessionId: string; operation: PgOperation }): Promise<PgOutput>; cancel(jobId: string): Promise<void>;
};
export type State = {
  managed: ManagedPostgresSnapshot | null; serviceError: Problem | null;
  connections: Connection[]; activeId: string; databases: string[]; schemas: string[];
  schema: string; relations: { name: string; kind: string }[]; relation: string; pane: Pane;
  data: PgOutput | null; query: PgOutput | null; error: Problem | null; notice: string | null;
  uncertainty: { database: string; server: string } | null;
  pending: { label: string; cancelling: boolean; canCancel: boolean; query: boolean } | null;
};
export function problem(error: unknown): Problem {
  if (isPgError(error)) return { text: error.message, code: error.code, sqlState: error.sqlState, position: error.position, outcome: error.outcome };
  if (isPostgresError(error)) return { text: error.message, code: error.code };
  // Unknown exceptions may contain a serialized request. Never stringify them.
  return { text: 'The PostgreSQL request could not complete. Check the connection and retry.' };
}
export function catalogValues(output: PgOutput, name: string): string[] {
  const index = output.columns.findIndex(column => column.name === name);
  return index < 0 ? [] : output.rows.flatMap(row => row[index] === null || row[index] === undefined ? [] : [row[index]!]);
}
export function jobId() { return crypto.randomUUID().replaceAll('-', ''); }
const cancelled = (): PgError => ({ code: 'cancelled', message: 'Operation cancelled. No further requests were started.', sqlState: null, position: null, outcome: 'notStarted' });
type Task = { live: boolean; cancelled: boolean; job: string | null; session: string; write: boolean; canCancel: boolean };
export class PostgresWorkspace {
  private state: State = { managed: null, serviceError: null, connections: [], activeId: '', databases: [], schemas: [], schema: '', relations: [], relation: '', pane: 'rows', data: null, query: null, error: null, notice: null, uncertainty: null, pending: null };
  private listeners = new Set<() => void>();
  private task: Task | null = null;
  private disposed = false;
  private api: Port;
  private preferences?: WorkspacePreferences;
  private queryTimeoutMs: number;
  constructor(api: Port, preferences?: WorkspacePreferences, queryTimeoutMs = 30000) { this.api = api; this.preferences = preferences; this.queryTimeoutMs = queryTimeoutMs; }
  snapshot = () => this.state;
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  private patch(value: Partial<State>) { if (this.disposed) return; this.state = { ...this.state, ...value }; this.listeners.forEach(fn => fn()); }
  private clear(): Partial<State> { return { databases: [], schemas: [], schema: '', relations: [], relation: '', pane: 'rows', data: null, query: null, error: null }; }
  private access(id: string, access: Connection['access']) { this.patch({ connections: this.state.connections.map(c => c.session.id === id ? { ...c, access } : c) }); }
  private uncertain(task: Task) {
    if (!task.write || this.state.uncertainty) return;
    const connection = this.state.connections.find(c => c.session.id === task.session);
    this.patch({ uncertainty: {
      database: connection?.session.database ?? 'Previous database',
      server: connection?.source.kind === 'external' ? `${connection.source.host}:${connection.source.port}` : 'Fairway managed PostgreSQL',
    } });
  }
  acknowledgeOutcome() { if (!this.task) this.patch({ uncertainty: null }); }
  private async releaseLate(session: PgSession, source: Source, profileId?: string) {
    try { await this.api.close(session.id); }
    catch {
      // Keep an unclosed descriptor reachable for Disconnect rather than silently
      // leaking its native session credential after a cancelled connection attempt.
      if (!this.state.connections.some(c => c.session.id === session.id)) this.patch({ connections: [...this.state.connections, { session, source, profileId, access: 'failed' }] });
      this.patch({ notice: 'A delayed connection could not be released. Select that session and use Disconnect to retry cleanup.' });
    }
  }
  private async run(label: string, action: (task: Task) => Promise<void>, write = false, clearIssue = true, canCancel = false): Promise<boolean> {
    if (this.task || this.disposed) return false;
    const task: Task = { live: true, cancelled: false, job: null, session: this.state.activeId, write, canCancel };
    this.task = task; this.patch({ pending: { label, cancelling: false, canCancel, query: false }, ...(clearIssue ? { error: null, notice: null } : {}) });
    try { await action(task); return task.live && !this.disposed; }
    catch (error) {
      if (task.live) {
        const issue = problem(error);
        // An untyped IPC failure cannot establish rollback of modifying SQL.
        if (task.write && !issue.outcome) issue.outcome = 'unknown';
        if (issue.outcome === 'unknown') this.uncertain(task);
        this.patch({ error: issue });
      }
      return false;
    }
    finally { task.live = false; if (this.task === task) { this.task = null; this.patch({ pending: null }); } }
  }
  private check(task: Task) { if (!task.live || task.cancelled || this.disposed) throw cancelled(); }
  private async request(task: Task, operation: PgOperation, keepOutcome = false): Promise<PgOutput> {
    this.check(task); const id = jobId(); task.job = id; task.canCancel = true;
    if (this.state.pending) this.patch({ pending: { ...this.state.pending, canCancel: true, query: true } });
    try {
      // Native workers have a 20-second ceiling. This longer UI deadline also
      // releases loading state if the bridge loses its reply; it proves no rollback.
      const result = await new Promise<PgOutput>((resolve, reject) => {
        const timer = setTimeout(() => {
          void this.api.cancel(id).catch(() => {});
          reject({ code: 'timedOut', message: 'No verified query response arrived. Check the connection before retrying.', sqlState: null, position: null, outcome: task.write ? 'unknown' : 'notCommitted' } satisfies PgError);
        }, this.queryTimeoutMs);
        try {
          this.api.execute({ jobId: id, sessionId: task.session, operation }).then(
            result => { clearTimeout(timer); resolve(result); },
            error => { clearTimeout(timer); reject(error); },
          );
        } catch (error) { clearTimeout(timer); reject(error); }
      });
      if (!task.live || this.disposed) throw cancelled();
      if (!keepOutcome) this.check(task);
      this.access(task.session, 'authenticated');
      return result;
    } catch (error) {
      if (task.live && isPgError(error) && (['connectionFailed', 'unavailable', 'staleSession', 'timedOut'].includes(error.code) || error.sqlState?.startsWith('08'))) this.access(task.session, 'failed');
      throw error;
    } finally { if (task.job === id) task.job = null; if (task.live && this.state.pending) this.patch({ pending: { ...this.state.pending, query: false } }); }
  }
  cancel() {
    const task = this.task; if (!task || !task.canCancel || task.cancelled) return;
    task.cancelled = true; this.patch({ pending: { label: 'Cancelling PostgreSQL operation…', cancelling: true, canCancel: true, query: !!task.job } });
    const job = task.job;
    if (!job) {
      // A descriptor/vault reply can arrive late. Stop waiting in the UI; the
      // connect path will close its descriptor before starting any catalog job.
      task.live = false; this.task = null;
      this.patch({ pending: null, notice: 'Connection attempt cancelled. Any delayed session will be closed when it arrives.' });
      return;
    }
    if (job) void this.api.cancel(job).catch(() => {
      if (task.live && this.task === task && task.job === job) this.patch({ notice: 'Cancellation could not be delivered. Waiting for the operation’s verified outcome; do not assume rollback.' });
    });
  }
  private catalogNotice(output: PgOutput) { if (output.truncated) this.patch({ notice: 'Catalog limit reached. This list is incomplete; narrow the context or use SQL.' }); }
  private async load(task: Task) {
    const schemas = await this.request(task, { kind: 'schemas' }); this.patch({ schemas: catalogValues(schemas, 'name') }); this.catalogNotice(schemas);
    const databases = await this.request(task, { kind: 'databases' }); this.patch({ databases: catalogValues(databases, 'name') }); this.catalogNotice(databases);
  }
  private remember() {
    const connection = this.state.connections.find(c => c.session.id === this.state.activeId);
    if (connection) this.preferences?.write(connection.source, { database: connection.session.database, schema: this.state.schema, relation: this.state.relation });
  }
  private async restore(task: Task, source: Source, database: string) {
    const location = this.preferences?.read(source);
    if (!location || location.database !== database || !location.schema) return;
    if (!this.state.schemas.includes(location.schema)) {
      this.patch({ notice: 'Connected. The previous schema is no longer available. Choose a schema to continue.' }); return;
    }
    this.patch({ schema: location.schema });
    const result = await this.request(task, { kind: 'relations', schema: location.schema });
    const names = catalogValues(result, 'name'), kinds = catalogValues(result, 'kind');
    this.patch({ relations: names.map((name, index) => ({ name, kind: kinds[index] ?? '' })) }); this.catalogNotice(result);
    if (!location.relation) return;
    if (!names.includes(location.relation)) {
      this.patch({ notice: 'Connected. The previous table is no longer available. Choose another table or view.' }); return;
    }
    this.patch({ relation: location.relation });
    this.patch({ data: await this.request(task, { kind: 'rows', schema: location.schema, relation: location.relation }) });
    this.patch({ notice: 'Restored your last database, schema and table. Rows were fetched again from the server.' });
  }
  connect(request: ConnectRequest, profileId?: string) {
    // Copy only nonsecret metadata into state. The password is never retained here.
    const target = request.target;
    const existing = target.kind === 'session' ? this.state.connections.find(c => c.session.id === target.sessionId) : undefined;
    profileId = target.kind === 'saved' ? target.profile.id : existing?.profileId ?? profileId;
    const source: Source | undefined = target.kind === 'managed' ? { kind: 'managed', clusterId: target.clusterId }
      : target.kind === 'session' ? existing?.source
      : target.kind === 'saved' ? { kind: 'external', host: target.profile.host, port: target.profile.port, user: target.profile.user }
      : { kind: 'external', host: target.host, port: target.port, user: target.user };
    if (!source || this.task || this.disposed) {
      if (target.kind === 'external') target.password = '';
      if (target.kind === 'saved') target.password = undefined;
      return Promise.resolve(false);
    }
    return this.run('Connecting to PostgreSQL…', async task => {
      // Retire a failed descriptor before a credential-based retry, including at
      // the native session limit. Session-based database switching still needs it.
      if (target.kind !== 'session') {
        for (const previous of this.state.connections.filter(c => c.access === 'failed' && c.session.database === request.database && c.profileId === profileId && sameSource(c.source, source))) {
          await this.api.close(previous.session.id); this.check(task);
          this.patch({ connections: this.state.connections.filter(c => c.session.id !== previous.session.id), ...(this.state.activeId === previous.session.id ? { ...this.clear(), activeId: '' } : {}) });
        }
      }
      let session: PgSession;
      try { session = await this.api.open(request); }
      finally { if (request.target.kind === 'external') request.target.password = ''; if (request.target.kind === 'saved') request.target.password = undefined; }
      if (this.disposed || !task.live || task.cancelled) { await this.releaseLate(session, source, profileId); throw cancelled(); }
      task.session = session.id;
      this.patch({ ...this.clear(), activeId: session.id, connections: [...this.state.connections, { session, source, profileId, access: 'notChecked' }] });
      try { await this.load(task); }
      catch (error) {
        try {
          await this.api.close(session.id);
          this.patch({ connections: this.state.connections.filter(c => c.session.id !== session.id), ...(this.state.activeId === session.id ? { ...this.clear(), activeId: '' } : {}) });
        } catch { /* Keep the session visible so Disconnect can retry credential release. */ }
        throw error;
      }
      const location = this.preferences?.read(source);
      // First authenticate against the configured database. Reuse only the native
      // session credential when restoring another accessible database.
      if (target.kind !== 'session' && location && location.database !== session.database) {
        if (this.state.databases.includes(location.database)) {
          const previous = this.state;
          let restored: PgSession | undefined;
          let loaded = false;
          try {
            restored = await this.api.open({ confirmed: true, database: location.database, target: { kind: 'session', sessionId: session.id } });
            this.check(task);
            this.patch({ connections: [...this.state.connections, { session: restored, source, profileId, access: 'notChecked' }], activeId: restored.id, ...this.clear() });
            task.session = restored.id;
            await this.load(task); loaded = true;
          } catch (error) {
            this.check(task);
            this.patch({ error: problem(error), notice: 'Connected to the configured database. Your previous database could not be reopened; choose a database to continue.' });
          } finally {
            if (restored && !loaded) {
              // A late descriptor must be closed even after disposal/cancellation.
              try {
                await this.api.close(restored.id);
                this.patch({ connections: this.state.connections.filter(c => c.session.id !== restored!.id) });
              } catch {
                if (!this.state.connections.some(c => c.session.id === restored!.id)) this.patch({ connections: [...this.state.connections, { session: restored, source, profileId, access: 'failed' }] });
                this.patch({ notice: 'A delayed connection could not be released. Use Disconnect on that session to retry cleanup.' });
              }
            }
            if (!loaded && task.live && !this.disposed && this.state.connections.some(c => c.session.id === session.id)) {
              task.session = session.id;
              this.patch({ activeId: session.id, databases: previous.databases, schemas: previous.schemas, schema: '', relations: [], relation: '', data: null });
            }
          }
          if (restored && loaded) {
            await this.api.close(session.id);
            this.patch({ connections: this.state.connections.filter(c => c.session.id !== session.id) });
            session = restored;
          }
        } else this.patch({ notice: 'Connected to the configured database. Your previous database is no longer available.' });
      }
      await this.restore(task, source, session.database);
      this.remember();
      for (const previous of this.state.connections.filter(c => c.session.id !== session.id && c.session.database === session.database && c.profileId === profileId && sameSource(c.source, source))) {
        try {
          await this.api.close(previous.session.id);
          this.patch({ connections: this.state.connections.filter(c => c.session.id !== previous.session.id) });
        } catch { if (task.live) this.patch({ notice: 'Connected, but an older session could not be released. Use Disconnect on that session to retry cleanup.' }); }
        this.check(task);
      }
    }, false, true, true).finally(() => {
      if (request.target.kind === 'external') request.target.password = '';
      if (request.target.kind === 'saved') request.target.password = undefined;
    });
  }
  select(id: string) {
    if (!this.state.connections.some(c => c.session.id === id)) return Promise.resolve(false);
    return this.run('Loading PostgreSQL connection…', async task => {
      const connection = this.state.connections.find(c => c.session.id === id)!;
      task.session = id; this.patch({ ...this.clear(), activeId: id }); await this.load(task);
      await this.restore(task, connection.source, connection.session.database); this.remember();
    });
  }
  refresh() { return this.select(this.state.activeId); }
  async disconnect(id: string) {
    const task = this.task;
    const uncertain = task?.session === id && task.write;
    if (uncertain) this.uncertain(task);
    if (task?.session === id) { task.live = false; task.cancelled = true; if (task.job) void this.api.cancel(task.job).catch(() => {}); }
    if (id === this.state.activeId) this.patch({ ...this.clear(), notice: uncertain ? 'Disconnected during modifying SQL. Its outcome is unknown; verify the database before rerunning.' : null });
    try {
      await this.api.close(id);
      this.patch({ connections: this.state.connections.filter(c => c.session.id !== id), ...(id === this.state.activeId ? { activeId: '' } : {}) });
    } catch { this.patch({ error: { text: 'Could not close the native session. Retry Disconnect to release its session-only credential.', outcome: uncertain ? 'unknown' : undefined } }); }
    finally {
      if (task && !task.live && this.task === task) { this.task = null; this.patch({ pending: null }); }
    }
  }
  schema(name: string) {
    if (!this.state.schemas.includes(name)) return Promise.resolve(false);
    return this.run('Loading tables and views…', async task => {
      this.patch({ schema: name, relation: '', relations: [], data: null, pane: 'rows' });
      const result = await this.request(task, { kind: 'relations', schema: name });
      const names = catalogValues(result, 'name'), kinds = catalogValues(result, 'kind');
      this.patch({ relations: names.map((name, index) => ({ name, kind: kinds[index] ?? '' })) }); this.catalogNotice(result); this.remember();
    });
  }
  relation(name: string) {
    if (!this.state.relations.some(r => r.name === name)) return Promise.resolve(false);
    return this.run('Loading PostgreSQL rows…', async task => {
      this.patch({ relation: name, pane: 'rows', data: null });
      this.patch({ data: await this.request(task, { kind: 'rows', schema: this.state.schema, relation: name }) });
      this.remember();
    });
  }
  pane(pane: Pane, page?: PgPage) {
    if (this.task) return Promise.resolve(false);
    if (pane === 'query') { this.patch({ pane, error: null }); return Promise.resolve(true); }
    if (!this.state.relation) { this.patch({ pane, data: null }); return Promise.resolve(true); }
    return this.run(`Loading PostgreSQL ${pane === 'view' ? 'view definition' : pane}…`, async task => {
      const { schema, relation } = this.state; this.patch({ pane, data: null });
      const operation: PgOperation = pane === 'rows' ? { kind: 'rows', schema, relation, page } : { kind: pane, schema, relation };
      this.patch({ data: await this.request(task, operation) });
    });
  }
  sql(sql: string, write: boolean) {
    if (write && this.state.uncertainty) {
      this.patch({ notice: 'Check the previous modifying statement’s outcome in the database before authorizing further changes.' });
      return Promise.resolve(false);
    }
    return this.run(write ? 'Running authorized modifying SQL…' : 'Running read-only SQL…', async task => {
      this.patch({ pane: 'query', query: null });
      // A successful reply after Cancel can still prove a commit. Never relabel it.
      const result = await this.request(task, { kind: 'query', sql, mode: write ? 'readWrite' : 'readOnly', confirmed: true }, true);
      if (result.outcome === 'unknown') this.uncertain(task);
      this.patch({ query: result, ...(task.cancelled ? { notice: 'Cancellation raced completion. The returned outcome is shown below; do not assume rollback.' } : {}) });
    }, write);
  }
  status(health = false) {
    return this.run(health ? 'Checking managed PostgreSQL access…' : 'Refreshing managed PostgreSQL status…', async () => {
      try { const managed = await (health ? this.api.health() : this.api.snapshot()); this.patch({ managed, serviceError: null }); }
      catch (error) { this.patch({ managed: null, serviceError: problem(error) }); }
    }, false, false);
  }
  service(action: ServiceAction, port?: number) {
    return this.run('Updating managed PostgreSQL…', async () => {
      try { this.patch({ managed: await this.api.service(action, port), serviceError: null, ...(action === 'provision' && needsClientRuntime(this.state.error) ? { error: null } : {}), notice: action === 'provision' ? 'Connection tools are ready. Connect to your server again. No cluster was initialized or started.' : 'Managed service action completed. Use Check access to verify authentication.' }); }
      catch (error) { this.patch({ serviceError: problem(error) }); }
    }, false, false);
  }
  dispose() {
    if (this.disposed) return; this.cancel(); this.disposed = true;
    if (this.task) this.task.live = false;
    this.state.connections.forEach(c => { void this.api.close(c.session.id).catch(() => {}); });
    this.listeners.clear();
  }
}
