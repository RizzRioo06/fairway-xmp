import { Bookmark, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type { Profile } from './profiles';
import { credentialStoreName } from './credential-store';
import type { Connection, Problem } from './workspace-model';
import { profileStatus } from './connection-status';
import { connectionGuidance } from './runtime-guidance';
export default function SavedConnections({ profiles, platform, connections, failures, connectingId, atCapacity, busy, loading, onConnect, onOpen, onEdit, onRemove, onNew, onRefresh }: {
  profiles: Profile[]; platform: string; connections: Connection[]; failures: Record<string, Problem>; connectingId: string; atCapacity: boolean; busy: boolean; loading: boolean; onConnect: (p: Profile) => void; onOpen: (id: string) => void; onEdit: (p: Profile) => void;
  onRemove: (p: Profile) => void; onNew: () => void; onRefresh: () => void;
}) {
  return <section className="pg-saved settings-card" aria-label="Saved PostgreSQL connections">
    <div className="card-title"><div><h2><Bookmark size={16} />Saved connections</h2><p className="db-hint">Saved on this device. Connect when you need them.</p></div><div className="pg-actions"><button className="secondary" disabled={busy || loading} aria-label="Refresh saved connections" onClick={onRefresh}><RefreshCw size={14} /></button><button className="primary" disabled={busy || loading || atCapacity} onClick={onNew}><Plus size={14} />New connection</button></div></div>
    {loading ? <p role="status" className="db-hint">Loading saved connections…</p> : profiles.length ? <div className="pg-saved-list">{profiles.map(p => {
      const status = profileStatus(p, connections, connectingId, failures[p.id]);
      return <div className="pg-saved-row" key={p.id}>
      <div className="pg-saved-description"><strong>{p.name}<span className={`pg-connection-status pg-status-${status.kind}`} role="status">{status.label}</span></strong><span>{p.user} · {p.host}:{p.port} / {p.database}</span><small>{p.rememberPassword ? `Password in ${credentialStoreName(platform)}` : 'Password requested on connect'}</small>{status.kind === 'failed' && failures[p.id] && <p className="pg-saved-failure">{connectionGuidance(failures[p.id]).title}. Choose Retry connection or edit the details.</p>}</div>
      <div className="pg-actions"><button className="primary" disabled={busy || atCapacity && status.kind !== 'connected'} onClick={() => status.kind === 'connected' ? onOpen(status.sessionId) : onConnect(p)}>{status.action}</button><button className="secondary" disabled={busy} aria-label={`Edit ${p.name}`} onClick={() => onEdit(p)}><Pencil size={14} /></button><button className="secondary" disabled={busy} aria-label={`Remove ${p.name}`} onClick={() => onRemove(p)}><Trash2 size={14} /></button></div>
    </div>; })}</div> : <div className="pg-saved-empty"><strong>Connect once. Keep the details.</strong><p>Add your running PostgreSQL server and save it here. Choose whether to remember its password.</p></div>}
    <p className="db-hint">Connection status reflects your last request, not live monitoring. Reopening the app keeps saved details; connect when you are ready.</p>
  </section>;
}
