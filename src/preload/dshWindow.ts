/**
 * Workbench-managed DSH window bootstrap. Runs in Electron's isolated preload
 * world before the DSH page scripts. The page itself receives no preload API,
 * no Node access, and no Workbench IPC. Only the target Session selected by the
 * trusted parent workbench is written into this window's private partition.
 */
const params = new URL(location.href).searchParams
const sessionId = params.get('workbenchSession')
if (sessionId && sessionId.length <= 200 && /^[A-Za-z0-9._:-]+$/.test(sessionId)) {
  try {
    localStorage.setItem('dsh.sessions.current', JSON.stringify({ sessionId }))
  } catch {
    // The workbench's DOM-ready adapter retries after the origin is ready.
  }
}
