import { fail, keys, normalizeRelative, object, projectRoot, strings, text, validId } from './common.mjs';
import { isAbsolute, resolve } from 'node:path';
import { contractsContract, evidenceContract, requirementContract } from './integration-gates.mjs';

export async function taskContract(input, baseDirectory) {
  keys(input, ['schemaVersion', 'id', 'projectRoot', 'request', 'deployment', 'acceptanceCriteria', 'references', 'scope', 'context', 'sourceRouting'], 'task');
  fail(input.schemaVersion !== 1 || !validId(input.id), 'INVALID_TASK', 'Task needs schemaVersion:1 and a safe id.');
  fail(input.deployment !== false, 'DEPLOYMENT_DISABLED', 'Task must explicitly set deployment:false.');
  text(input.projectRoot, 'projectRoot', 1000); text(input.request, 'request', 16000, true);
  const root = await projectRoot(isAbsolute(input.projectRoot) ? input.projectRoot : resolve(baseDirectory, input.projectRoot));
  const acceptance = input.acceptanceCriteria || [];
  fail(!Array.isArray(acceptance) || acceptance.length > 100, 'INVALID_TASK', 'acceptanceCriteria must be a bounded array.');
  const ids = new Set();
  for (const item of acceptance) {
    keys(item, ['id', 'text', 'required', 'evidenceType', 'integrationRequirement'], 'acceptance criterion');
    if (item.integrationRequirement !== undefined) requirementContract(item.integrationRequirement);
    fail(!validId(item.id) || ids.has(item.id), 'INVALID_TASK', 'Acceptance IDs must be safe and unique.'); ids.add(item.id);
    text(item.text, 'criterion text'); fail(item.required !== undefined && typeof item.required !== 'boolean', 'INVALID_TASK', 'required must be boolean.');
    fail(item.evidenceType !== undefined && !['any', 'automatic_check', 'manual_browser', 'external_validation'].includes(item.evidenceType), 'INVALID_TASK', 'Unknown required evidence type.');
  }
  const scope = input.scope || {};
  keys(scope, ['include', 'exclude'], 'scope');
  for (const name of ['include', 'exclude']) if (scope[name] !== undefined) strings(scope[name], `scope.${name}`);
  const references = input.references || [];
  fail(!Array.isArray(references) || references.length > 50, 'INVALID_TASK', 'references must be a bounded array.');
  references.forEach(reference => {
    if (typeof reference === 'string') text(reference, 'reference path', 1000);
    else { keys(reference, ['path', 'role', 'description'], 'reference'); text(reference.path, 'reference path', 1000); if (reference.description !== undefined) text(reference.description, 'reference description', 300, true); fail(reference.role !== undefined && !['requirement', 'design', 'api', 'asset', 'other'].includes(reference.role), 'INVALID_TASK', 'Unknown reference role.'); }
  });
  if (input.context !== undefined) object(input.context, 'context'); if (input.sourceRouting !== undefined) object(input.sourceRouting, 'sourceRouting');
  return { ...input, projectRoot: root, acceptanceCriteria: acceptance.map(item => ({
    ...item, required: item.required !== false, evidenceType: item.evidenceType || 'any',
  })), references, scope: {
    include: (scope.include || []).map(path => normalizeRelative(path, true)),
    exclude: (scope.exclude || []).map(path => normalizeRelative(path, true, { exclusion: true })),
  }, context: input.context || {}, sourceRouting: input.sourceRouting || {} };
}

export function planContract(input, task) {
  keys(input, ['schemaVersion', 'taskId', 'summary', 'steps', 'changedFiles', 'baselineFiles', 'assumptions', 'questions', 'skillUsage', 'integrationContracts'], 'plan');
  fail(input.schemaVersion !== 1 || (input.taskId !== undefined && input.taskId !== task.id), 'INVALID_PLAN', 'Plan must target this task and schemaVersion.');
  text(input.summary, 'plan summary', 2000);
  fail(!Array.isArray(input.steps) || !input.steps.length || input.steps.length > 50, 'INVALID_PLAN', 'Plan needs bounded implementation steps.');
  input.steps.forEach(step => { if (typeof step === 'string') text(step, 'step', 500); else { keys(step, ['id', 'text'], 'step'); fail(!validId(step.id), 'INVALID_PLAN', 'Step ID is invalid.'); text(step.text, 'step text', 500); } });
  strings(input.changedFiles, 'changedFiles'); strings(input.baselineFiles || [], 'baselineFiles', 128);
  const changedFiles = input.changedFiles.map(path => normalizeRelative(path));
  fail(new Set(changedFiles).size !== changedFiles.length, 'INVALID_PLAN', 'changedFiles must be unique.');
  strings(input.assumptions || [], 'assumptions', 20); strings(input.questions || [], 'questions', 20);
  if(input.skillUsage!==undefined){
    fail(!Array.isArray(input.skillUsage)||input.skillUsage.length>16,'INVALID_PLAN','skillUsage must be a bounded array.');const names=new Set();
    for(const item of input.skillUsage){keys(item,['name','path','sha256','status','reason'],'skill usage');text(item.name,'skill name',100);text(item.reason,'skill reason',1000);fail(names.has(item.name)||!['applied','unavailable'].includes(item.status),'INVALID_PLAN','Skill names must be unique and status explicit.');names.add(item.name);if(item.path!==undefined)text(item.path,'skill path',1000);if(item.sha256!==undefined)fail(!/^[a-f0-9]{64}$/.test(item.sha256),'INVALID_PLAN','Skill fingerprint must be SHA256.');fail(item.status==='applied'&&(!item.path||!item.sha256),'INVALID_PLAN','Applied skills need an explicit source path and fingerprint; this is agent attestation, not automatic execution proof.');}
  }
  const integrationContracts = input.integrationContracts === undefined ? undefined : contractsContract(input.integrationContracts);
  const baselineFiles = [...new Set([...(input.baselineFiles || []).map(path => normalizeRelative(path)), ...(integrationContracts || []).flatMap(contract => contract.evidenceFiles)])];
  return { ...input, taskId: task.id, changedFiles, baselineFiles, assumptions: input.assumptions || [], questions: input.questions || [], ...(integrationContracts ? { integrationContracts } : {}) };
}

export function commandContract(input) {
  keys(input, ['argv', 'cwd', 'reviewed', 'reviewNote', 'timeoutMs', 'integrationEvidence'], 'check command');
  if (input.integrationEvidence !== undefined) evidenceContract(input.integrationEvidence);
  strings(input.argv, 'argv', 100, 4000); fail(!input.argv.length || input.argv.some(arg => arg.includes('\0')), 'INVALID_CHECK', 'argv must contain an executable and no NUL characters.');
  fail(input.argv.join('\0').length > 16000, 'INVALID_CHECK', 'Combined argv exceeds 16000 characters.');
  fail(input.reviewed !== true, 'COMMAND_NOT_REVIEWED', 'Agent must first review command and script content and declare reviewed:true. This declaration is not a sandbox.');
  if (input.cwd !== undefined) text(input.cwd, 'cwd', 1000); if (input.reviewNote !== undefined) text(input.reviewNote, 'reviewNote', 1000, true);
  fail(input.timeoutMs !== undefined && (!Number.isInteger(input.timeoutMs) || input.timeoutMs < 10 || input.timeoutMs > 600000), 'INVALID_TIMEOUT', 'Timeout must be an integer between 10 and 600000 ms.');
  return input;
}

export function manualContract(input) {
  keys(input, ['id', 'type', 'status', 'summary', 'files', 'integrationEvidence'], 'manual evidence');
  if (input.integrationEvidence !== undefined) evidenceContract(input.integrationEvidence);
  fail(!validId(input.id) || !['manual_browser', 'external_validation'].includes(input.type) || !['passed', 'failed', 'not_run'].includes(input.status), 'INVALID_EVIDENCE', 'Manual evidence needs a safe ID, truthful type and outcome.');
  text(input.summary, 'evidence summary', 1000); strings(input.files || [], 'evidence files', 20);
  return { ...input, files: input.files || [] };
}

export function resultDraft(input) {
  keys(input, ['summary', 'changedFiles', 'acceptance', 'remaining', 'context'], 'result draft');
  text(input.summary, 'result summary', 2000); strings(input.changedFiles, 'changedFiles'); strings(input.remaining || [], 'remaining', 100, 1000);
  fail(!Array.isArray(input.acceptance) || input.acceptance.length > 100, 'INVALID_RESULT', 'Result draft needs acceptance mappings.');
  const ids = new Set();
  for (const item of input.acceptance) { keys(item, ['id', 'evidenceIds'], 'acceptance mapping'); fail(!validId(item.id) || ids.has(item.id), 'INVALID_RESULT', 'Acceptance mapping IDs must be unique.'); ids.add(item.id); strings(item.evidenceIds || [], 'evidenceIds', 100, 128); }
  if (input.context !== undefined) object(input.context, 'result context');
  const changedFiles = input.changedFiles.map(path => normalizeRelative(path));
  fail(new Set(changedFiles).size !== changedFiles.length, 'INVALID_RESULT', 'Result changedFiles must be unique.');
  return { ...input, changedFiles };
}
