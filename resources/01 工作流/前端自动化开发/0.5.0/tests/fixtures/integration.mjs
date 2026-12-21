import { CLAIM_EVENTS } from '../../scripts/lib/integration-gates.mjs';

export function integrationContract(claims = ['ui.rendered']) {
  return { id: 'sample-flow', sdk: { name: 'fixture-sdk', version: '1.0.0', observedVersion: '1.0.0', artifactFile: 'sdk.mjs' },
    owners: { request: 'browser', auth: 'server', capture: claims.includes('audio.capture') ? 'sdk' : 'none', playback: claims.some(claim => claim.startsWith('audio.playback.')) ? 'sdk' : 'none' },
    completion: { ack: claims.includes('control.executed') ? 'executed' : 'rendered', playback: claims.includes('audio.playback.ended') ? 'local-ended' : claims.some(claim => claim.startsWith('audio.playback.')) ? 'service' : 'none' },
    capabilities: claims.map(claim => ({ claim, status: 'supported' })), evidenceFiles: ['contract.mjs'] };
}

export function integrationTrace(environment = 'simulated', claims = ['ui.rendered']) {
  const types = new Set(['accepted', ...claims.map(claim => CLAIM_EVENTS[claim])]);
  if (types.has('service_completed') || types.has('playback_ended')) types.add('playback_started');
  const ordered = ['accepted', 'executed', 'rendered', 'capture_started', 'playback_started', 'service_completed', 'playback_ended'].filter(type => types.has(type));
  const cases = ['happy_path', 'cancel_late', 'duplicate', 'session_isolation', 'reconnect'].map((id, index) => {
    const correlation = { requestId: `request-${index}`, sessionId: `session-${index}`, ...(ordered.includes('playback_started') ? { playbackId: `playback-${index}` } : {}) };
    const event = (type, extra = {}) => ({ type, ...correlation, ...extra });
    const outcome = ordered.at(-1);
    const results = ordered.map(type => event(type));
    let events;
    if (id === 'cancel_late') events = [event('request'), event('accepted'), event('cancelled'), event('rejected', { reason: 'cancelled', attemptedType: outcome })];
    else if (id === 'duplicate') events = [event('request'), ...results, event('duplicate'), event('rejected', { reason: 'duplicate', attemptedType: outcome })];
    else if (id === 'session_isolation') events = [event('request'), event('rejected', { sessionId: 'foreign-session', reason: 'session_mismatch', attemptedType: outcome }), ...results];
    else if (id === 'reconnect') events = [event('request'), event('disconnected'), event('reconnected'), ...results];
    else events = [event('request'), ...results];
    return { id, events };
  });
  return { schemaVersion: 1, contractId: 'sample-flow', environment, cases };
}
