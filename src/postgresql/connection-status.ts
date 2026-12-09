import type { Profile } from './profiles.ts';
import type { Connection, Problem } from './workspace-model.ts';

export function profileStatus(profile: Profile, connections: Connection[], connectingId: string, failure?: Problem) {
  const matches = connections.filter(c => c.source.kind === 'external' && c.source.host === profile.host && c.source.port === profile.port && c.source.user === profile.user && (c.profileId === profile.id || c.session.database === profile.database));
  const session = matches.find(c => c.access === 'authenticated');
  if (connectingId === profile.id) return { kind: 'pending', label: 'Connecting…', action: 'Connecting…' } as const;
  if (session) return { kind: 'connected', label: 'Connected', action: 'Open workspace', sessionId: session.session.id } as const;
  if (failure || matches.some(c => c.access === 'failed')) return { kind: 'failed', label: 'Connection needs attention', action: 'Retry connection' } as const;
  return { kind: 'saved', label: 'Saved · Not connected', action: 'Connect' } as const;
}
