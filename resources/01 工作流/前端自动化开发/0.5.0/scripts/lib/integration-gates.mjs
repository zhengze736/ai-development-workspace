import { join } from 'node:path';
import { copyFile, mkdir } from 'node:fs/promises';
import { checkedProjectPath, fail, hash, keys, normalizeRelative, readJson, strings, text, validId } from './common.mjs';
import { fingerprintFile } from './project.mjs';

export const ENVIRONMENTS = ['simulated', 'service', 'device'];
export const REQUIRED_CASES = ['happy_path', 'cancel_late', 'duplicate', 'session_isolation', 'reconnect'];
export const CLAIM_EVENTS = {
  'request.accepted': 'accepted', 'control.executed': 'executed', 'ui.rendered': 'rendered',
  'audio.capture': 'capture_started', 'audio.playback.started': 'playback_started',
  'audio.playback.service-completed': 'service_completed', 'audio.playback.ended': 'playback_ended',
};
export const CLAIMS = Object.keys(CLAIM_EVENTS);
export const EVENT_TYPES = ['request', ...Object.values(CLAIM_EVENTS), 'cancelled', 'duplicate', 'rejected', 'disconnected', 'reconnected'];
const reject = (condition, message) => fail(condition, 'INVALID_INTEGRATION', message);
const uniqueStrings = (value, name, limit = 32) => { strings(value, name, limit, 128); reject(new Set(value).size !== value.length, `${name} must be unique.`); return value; };

export function requirementContract(input) {
  keys(input, ['contractId', 'environment', 'claims'], 'integration requirement');
  reject(!validId(input.contractId) || !ENVIRONMENTS.includes(input.environment), 'Integration requirement needs a safe contractId and explicit environment.');
  uniqueStrings(input.claims, 'integration claims');
  reject(!input.claims.length || input.claims.some(claim => !CLAIMS.includes(claim)), 'Integration requirement has unknown or empty claims.');
  return input;
}

export function contractsContract(input) {
  reject(!Array.isArray(input) || input.length > 16, 'integrationContracts must be a bounded array.');
  const ids = new Set();
  return input.map(contract => {
    keys(contract, ['id', 'sdk', 'owners', 'completion', 'capabilities', 'evidenceFiles'], 'integration contract');
    reject(!validId(contract.id) || ids.has(contract.id), 'Integration contract IDs must be safe and unique.'); ids.add(contract.id);
    keys(contract.owners, ['request', 'auth', 'capture', 'playback'], 'integration owners');
    for (const role of ['request', 'auth', 'capture', 'playback']) reject(!['browser', 'sdk', 'server', 'ue', 'none', 'unknown'].includes(contract.owners[role]), `Explicit ${role} owner is required.`);
    keys(contract.completion, ['ack', 'playback'], 'completion semantics');
    reject(!['received', 'rendered', 'executed', 'none', 'unknown'].includes(contract.completion.ack) || !['none', 'service', 'local-ended', 'unknown'].includes(contract.completion.playback), 'Completion semantics must be explicit.');
    reject(!Array.isArray(contract.capabilities) || contract.capabilities.length > CLAIMS.length, 'Capabilities must be bounded.');
    const claims = new Set();
    for (const capability of contract.capabilities) {
      keys(capability, ['claim', 'status'], 'integration capability');
      reject(!CLAIMS.includes(capability.claim) || claims.has(capability.claim) || !['supported', 'unknown', 'unsupported'].includes(capability.status), 'Capabilities need unique known claims and explicit support status.'); claims.add(capability.claim);
    }
    strings(contract.evidenceFiles, 'contract evidence files', 32, 500);
    const evidenceFiles = contract.evidenceFiles.map(path => normalizeRelative(path));
    let sdk;
    if (contract.sdk !== undefined) {
      keys(contract.sdk, ['name', 'version', 'observedVersion', 'artifactFile'], 'SDK contract');
      text(contract.sdk.name, 'SDK name', 100); text(contract.sdk.version, 'expected SDK version', 100);
      if (contract.sdk.observedVersion !== undefined) text(contract.sdk.observedVersion, 'observed SDK version', 100);
      sdk = { ...contract.sdk };
      if (sdk.artifactFile !== undefined) { sdk.artifactFile = normalizeRelative(sdk.artifactFile); evidenceFiles.push(sdk.artifactFile); }
    }
    return { ...contract, ...(sdk ? { sdk } : {}), evidenceFiles: [...new Set(evidenceFiles)] };
  });
}

export function evidenceContract(input) {
  keys(input, ['contractId', 'environment', 'traceFile'], 'integration evidence');
  reject(!validId(input.contractId) || !ENVIRONMENTS.includes(input.environment), 'Integration evidence needs a safe contractId and explicit environment.');
  text(input.traceFile, 'traceFile', 510);
  reject(!/^(project|run):/.test(input.traceFile), 'traceFile must explicitly use project: or run:.');
  normalizeRelative(input.traceFile.slice(input.traceFile.indexOf(':') + 1));
  return input;
}

/** Array order is event order. Trace labels are reported observations, not device attestation. */
export function validateTrace(input) {
  const errors = [];
  const cases = [];
  try {
    keys(input, ['schemaVersion', 'contractId', 'environment', 'cases'], 'integration trace');
    reject(input.schemaVersion !== 1 || !validId(input.contractId) || !ENVIRONMENTS.includes(input.environment), 'Trace identity/environment is invalid.');
    reject(!Array.isArray(input.cases) || input.cases.length > 12, 'Trace cases must be bounded.');
    const seenCases = new Set();
    for (const scenario of input.cases) {
      keys(scenario, ['id', 'events'], 'trace scenario');
      reject(!REQUIRED_CASES.includes(scenario.id) || seenCases.has(scenario.id), 'Trace cases must use unique known IDs.'); seenCases.add(scenario.id);
      reject(!Array.isArray(scenario.events) || !scenario.events.length || scenario.events.length > 128, 'Trace events must be nonempty and bounded.');
      let request; let cancelled = false; let disconnected = false; let recovered = false; let duplicate = false;
      const results = new Set(); const rejected = new Set();
      for (const event of scenario.events) {
        keys(event, ['type', 'requestId', 'sessionId', 'playbackId', 'reason', 'attemptedType'], 'trace event');
        reject(!EVENT_TYPES.includes(event.type) || !validId(event.requestId) || !validId(event.sessionId) || (event.playbackId !== undefined && !validId(event.playbackId)), 'Trace event needs known type and safe correlation IDs.');
        if (event.type !== 'rejected') reject(event.reason !== undefined || event.attemptedType !== undefined, 'Only rejected input may carry a rejection reason.');
        if (!request) { reject(event.type !== 'request', 'A scenario must begin with request.'); request = event; continue; }
        reject(event.type === 'request', 'A scenario cannot replay a request, including across reconnect.');
        const matches = event.requestId === request.requestId && event.sessionId === request.sessionId && event.playbackId === request.playbackId;
        if (event.type === 'rejected') {
          reject(!['cancelled', 'duplicate', 'session_mismatch'].includes(event.reason) || !Object.values(CLAIM_EVENTS).includes(event.attemptedType), 'Rejected input needs an explicit reason and attempted result type.');
          if (event.reason === 'cancelled') reject(!cancelled || !matches, 'Late cancelled input must match the cancelled request.');
          if (event.reason === 'duplicate') reject(!duplicate || !matches || !results.has(event.attemptedType), 'Duplicate rejection needs a previously observed result and duplicate input.');
          if (event.reason === 'session_mismatch') reject(matches || event.sessionId === request.sessionId, 'Session isolation must reject a different session.');
          rejected.add(event.reason); continue;
        }
        reject(!matches, 'An applied/control event belongs to a different request/session/playback.');
        if (event.type === 'cancelled') { reject(cancelled || ['executed', 'rendered', 'service_completed', 'playback_ended'].some(type => results.has(type)), 'Cancellation coverage must cancel pending work, before its terminal side effects.'); cancelled = true; continue; }
        if (event.type === 'duplicate') { duplicate = true; continue; }
        if (event.type === 'disconnected') { reject(disconnected || recovered, 'Reconnect scenario needs a single ordered disconnect/reconnect.'); disconnected = true; continue; }
        if (event.type === 'reconnected') { reject(!disconnected, 'Reconnect must follow disconnect.'); disconnected = false; recovered = true; continue; }
        reject(cancelled || disconnected, 'Results cannot be applied after cancellation or during disconnection.');
        reject(results.has(event.type), 'Duplicate result/side effect was applied more than once.');
        if (event.type !== 'accepted') reject(!results.has('accepted'), 'Execution/capture/playback must follow acceptance.');
        if (['service_completed', 'playback_ended'].includes(event.type)) reject(!results.has('playback_started'), 'Playback completion must follow playback start.');
        if (['playback_started', 'service_completed', 'playback_ended'].includes(event.type)) reject(!request.playbackId, 'Playback events require a playbackId.');
        results.add(event.type);
      }
      if (scenario.id === 'cancel_late') reject(!cancelled || !rejected.has('cancelled'), 'Cancellation coverage needs a cancelled request and rejected late result.');
      if (scenario.id === 'duplicate') reject(!duplicate || !rejected.has('duplicate'), 'Duplicate coverage needs a duplicate input and explicit rejection.');
      if (scenario.id === 'session_isolation') reject(!rejected.has('session_mismatch'), 'Session isolation coverage needs a rejected foreign-session result.');
      if (scenario.id === 'reconnect') reject(!recovered || disconnected, 'Reconnect coverage needs disconnect then reconnect.');
      if (scenario.id === 'reconnect') {
        const resumed = scenario.events.findIndex(event => event.type === 'reconnected');
        reject(!scenario.events.slice(resumed + 1).some(event => Object.values(CLAIM_EVENTS).includes(event.type)), 'Reconnect must observe a current result after recovery, without replaying request.');
      }
      cases.push({ id: scenario.id, claims: CLAIMS.filter(claim => results.has(CLAIM_EVENTS[claim])) });
    }
    for (const id of REQUIRED_CASES) reject(!seenCases.has(id), `Missing required case: ${id}.`);
  } catch (error) { errors.push(error.message); }
  return { valid: errors.length === 0, errors, cases };
}

export async function captureTrace(data, input, directory) {
  if (!input) return undefined;
  evidenceContract(input);
  try {
    const fromRun = input.traceFile.startsWith('run:');
    const checked = await checkedProjectPath(fromRun ? data.run : data.task.projectRoot, input.traceFile.slice(input.traceFile.indexOf(':') + 1), fromRun ? {} : data.task.scope, false);
    const trace = await readJson(checked.path, 256 * 1024);
    const validation = validateTrace(trace);
    if (trace.contractId !== input.contractId || trace.environment !== input.environment) { validation.valid = false; validation.errors.push('Trace identity/environment differs from its evidence metadata.'); }
    const destination = `${directory}/integration-trace.json`;
    await mkdir(join(data.run, directory), { recursive: true }); await copyFile(checked.path, join(data.run, destination));
    const info = await fingerprintFile(join(data.run, destination), destination);
    return { ...input, trace: { path: destination, sha256: info.sha256, bytes: info.bytes }, validation };
  } catch (error) { return { ...input, trace: null, validation: { valid: false, errors: [error.code || 'TRACE_UNAVAILABLE'], cases: [] } }; }
}

async function inspectEvidence(run, item) {
  const record = item.integrationEvidence;
  if (!record?.trace) return null;
  try {
    const { evidenceIntegrity } = await import('./checks.mjs');
    if (!(await evidenceIntegrity(run, item))) return null;
    const checked = await checkedProjectPath(run, record.trace.path, {}, false);
    const info = await fingerprintFile(checked.path, checked.relative);
    if (!info.exists || info.sha256 !== record.trace.sha256) return null;
    const trace = await readJson(checked.path);
    const validation = validateTrace(trace);
    if (!validation.valid || trace.contractId !== record.contractId || trace.environment !== record.environment) return null;
    return { ...validation, contractId: trace.contractId, environment: trace.environment };
  } catch { return null; }
}

export async function evaluateIntegrationGate({ run, task, plan, baseline, evidence, mappings, taskHash, planHash }) {
  const contracts = new Map((plan.integrationContracts || []).map(contract => [contract.id, contract]));
  const files = new Map(baseline.files.map(file => [file.path, file]));
  const reports = [];
  for (const criterion of task.acceptanceCriteria) {
    const requirement = criterion.integrationRequirement; if (!requirement) continue;
    const gaps = []; const usedEvidenceIds = []; const observed = new Set();
    const contract = contracts.get(requirement.contractId);
    if (!contract) gaps.push('The required integration contract is missing.');
    else {
      if (!contract.evidenceFiles.length || contract.evidenceFiles.some(path => !files.get(path)?.exists)) gaps.push('Integration contract/SDK source files are missing from the current baseline.');
      if (contract.sdk && (!contract.sdk.observedVersion || contract.sdk.observedVersion.toLowerCase() === 'unknown' || contract.sdk.observedVersion !== contract.sdk.version || !contract.sdk.artifactFile || !files.get(contract.sdk.artifactFile)?.exists)) gaps.push('Expected/observed SDK version and a baseline-bound delivered artifact must agree.');
      for (const claim of requirement.claims) if (!contract.capabilities.some(capability => capability.claim === claim && capability.status === 'supported')) gaps.push(`Capability is unknown or unsupported: ${claim}.`);
      if (Object.values(contract.owners).includes('unknown')) gaps.push('Network/audio ownership is unknown.');
      if (contract.completion.ack === 'unknown') gaps.push('ACK semantics are unknown.');
      if (requirement.claims.includes('ui.rendered') && !['rendered', 'executed'].includes(contract.completion.ack)) gaps.push('Received/no ACK semantics cannot support a rendered claim.');
      if (requirement.claims.includes('control.executed') && contract.completion.ack !== 'executed') gaps.push('Execution requires an executed completion contract and a separate executed observation.');
      if (requirement.claims.includes('request.accepted') && ['none', 'unknown'].includes(contract.owners.request)) gaps.push('Request acceptance requires an identified request owner.');
      if (requirement.claims.includes('audio.playback.service-completed') && !['service', 'local-ended'].includes(contract.completion.playback)) gaps.push('Service playback completion semantics must be declared.');
      if (requirement.claims.includes('audio.playback.ended') && contract.completion.playback !== 'local-ended') gaps.push('Service completion/ACK cannot replace local playback-ended semantics.');
      if (requirement.claims.some(claim => claim.startsWith('audio.playback.')) && ['none', 'unknown'].includes(contract.owners.playback)) gaps.push('Playback owner must be identified.');
      if (requirement.claims.includes('audio.capture') && ['none', 'unknown'].includes(contract.owners.capture)) gaps.push('Capture owner must be identified.');
    }
    for (const id of mappings.get(criterion.id) || []) {
      const item = evidence.get(id); if (!item || item.status !== 'passed' || item.baselineHash !== baseline.hash || item.taskHash !== taskHash || item.planHash !== planHash) continue;
      if (criterion.evidenceType !== 'any' && item.type !== criterion.evidenceType) continue;
      const inspected = await inspectEvidence(run, item); if (!inspected || inspected.contractId !== requirement.contractId) continue;
      observed.add(inspected.environment);
      if (inspected.environment !== requirement.environment) continue;
      if (!inspected.cases.every(scenario => scenario.id === 'cancel_late' || requirement.claims.every(claim => scenario.claims.includes(claim)))) continue;
      usedEvidenceIds.push(id);
    }
    if (!usedEvidenceIds.length) gaps.push(`No valid ${requirement.environment} trace covers all required claims and five scenarios.`);
    reports.push({ criterionId: criterion.id, contractId: requirement.contractId, requiredEnvironment: requirement.environment, observedEnvironments: [...observed], requiredCases: REQUIRED_CASES, claims: requirement.claims, status: gaps.length ? 'not_run' : 'passed', evidenceIds: usedEvidenceIds, gaps,
      limitations: 'Environment, SDK version and observed events are executor declarations backed by hashed artifacts. These checks do not independently prove physical audibility or remote device identity.' });
  }
  return reports;
}

export const requirementChanged = (old, next) => Boolean(old && (!next || old.contractId !== next.contractId || old.environment !== next.environment || old.claims.some(claim => !next.claims.includes(claim))));
