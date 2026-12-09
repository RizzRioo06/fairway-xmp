/** Recognize only the native missing-runtime failures; don't relabel auth/TLS errors. */
export function needsClientRuntime(error: { code?: string; text: string } | null): boolean {
  return error?.code === 'unavailable' && ['Explicit runtime provisioning is required', 'Runtime not provisioned'].includes(error.text);
}
export const clientRuntimeExplanation = 'Fairway needs its verified PostgreSQL connection tools in this app profile before it can connect to your running server. Preparing them does not initialize a database or start, stop or change your server.';

export function connectionGuidance(error: { code?: string; text: string; sqlState?: string | null }) {
  if (needsClientRuntime(error)) return { title: 'Connection tools are missing', hint: clientRuntimeExplanation };
  if (error.sqlState?.startsWith('28')) return { title: 'PostgreSQL rejected sign-in', hint: 'Check the username and password. If the password changed, edit the saved connection and replace it. Server authentication rules may also deny access.' };
  if (error.sqlState === '3D000') return { title: 'Database is unavailable', hint: 'Check the database name and whether it still exists on this server.' };
  if (error.sqlState === '3F000') return { title: 'Schema is unavailable', hint: 'The schema may have been removed or renamed. Refresh the connection and choose an available schema.' };
  if (error.sqlState === '42P01') return { title: 'Table or view is unavailable', hint: 'A table used by this request may have been removed or renamed. Refresh the connection and select an available table, or check the names in your SQL.' };
  if (error.sqlState === '42501') return { title: 'Permission required', hint: 'This account does not have permission for this operation. Ask the database owner to check its access.' };
  if (error.code === 'staleSession') return { title: 'Connection has expired', hint: 'Reconnect using your saved connection. Your server details are still saved.' };
  if (error.code === 'connectionFailed') return { title: 'Could not connect to PostgreSQL', hint: 'Check that your server is running and the host and port are correct, then check your username and password. Fairway could not determine whether the server was unreachable or rejected sign-in. Your saved details are kept.' };
  if (error.code === 'timedOut') return { title: 'Operation timed out', hint: 'The server did not finish within the time limit. Check its availability or narrow your query.' };
  if (error.code === 'cancelled') return { title: 'Operation cancelled', hint: 'You can retry a read when ready. Check the reported outcome before repeating any changes.' };
  if (error.code === 'busy') return { title: 'PostgreSQL is busy', hint: 'Wait for the current operation to finish, or cancel it before trying again.' };
  return { title: 'PostgreSQL needs attention', hint: 'Review the message below. Check your connection details or retry the operation when ready.' };
}
