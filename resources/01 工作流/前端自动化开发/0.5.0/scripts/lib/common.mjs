import { createHash, randomUUID } from 'node:crypto';
import { closeSync, openSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { mkdir, readFile, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export class RuntimeError extends Error {
  constructor(code, message, exitCode = 2, details) { super(message); this.code = code; this.exitCode = exitCode; this.details = details; }
}
export const fail = (condition, code, message, exitCode = 2, details) => { if (condition) throw new RuntimeError(code, message, exitCode, details); };
export const canonical = value => Array.isArray(value) ? `[${value.map(canonical).join(',')}]` : value && typeof value === 'object' ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}` : JSON.stringify(value);
export const hash = value => createHash('sha256').update(typeof value === 'string' || Buffer.isBuffer(value) ? value : canonical(value) ?? 'undefined').digest('hex');
export const now = () => new Date().toISOString();
export const validId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value);
export function object(value, name) { fail(!value || typeof value !== 'object' || Array.isArray(value), 'INVALID_INPUT', `${name} must be a JSON object.`); return value; }
export function keys(value, allowed, name) { object(value, name); fail(Object.keys(value).some(key => !allowed.includes(key)), 'UNKNOWN_FIELD', `${name} contains an unsupported field.`); }
export function text(value, name, max = 1000, empty = false) { fail(typeof value !== 'string' || value.length > max || (!empty && !value.trim()), 'INVALID_INPUT', `${name} must be ${empty ? 'a' : 'a nonempty'} string of at most ${max} characters.`); return value; }
export function strings(value, name, maxItems = 100, maxLength = 500) { fail(!Array.isArray(value) || value.length > maxItems, 'INVALID_INPUT', `${name} must be a bounded string array.`); value.forEach(entry => text(entry, name, maxLength)); return value; }
function safeJson(value, depth = 0, counter = { value: 0 }) {
  fail(depth > 16 || ++counter.value > 10000, 'INPUT_TOO_LARGE', 'JSON structure exceeds the allowed complexity.');
  if (value && typeof value === 'object') for (const [key, entry] of Object.entries(value)) { fail(['__proto__', 'prototype', 'constructor'].includes(key), 'UNSAFE_JSON', 'Prototype metadata is forbidden.'); safeJson(entry, depth + 1, counter); }
}
export async function readJson(path, maximum = 256 * 1024) {
  const info = await stat(path).catch(() => { throw new RuntimeError('FILE_NOT_FOUND', 'Requested JSON file does not exist.', 2, { path }); });
  fail(!info.isFile() || info.size > maximum, 'INPUT_TOO_LARGE', 'JSON input exceeds the bounded file size.');
  let value; try { value = JSON.parse(await readFile(path, 'utf8')); } catch { throw new RuntimeError('INVALID_JSON', 'Requested file is not valid JSON.'); }
  safeJson(value); return value;
}
export async function atomicJson(path, value) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = join(dirname(path), `.${randomUUID()}.tmp`);
  try { await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx', mode: 0o600 }); await rename(temporary, path); }
  finally { await unlink(temporary).catch(() => undefined); }
}
export async function exists(path) { return stat(path).then(() => true, () => false); }
export async function projectRoot(path) {
  const root = await realpath(resolve(path)).catch(() => { throw new RuntimeError('PROJECT_NOT_FOUND', 'Project directory does not exist.'); });
  fail(!(await stat(root)).isDirectory(), 'INVALID_PROJECT', 'projectRoot must identify a directory.'); return root;
}
export function normalizeRelative(value, allowRoot = false, { exclusion = false } = {}) {
  text(value, 'project-relative path', 500);
  const normalized = value.replaceAll('\\', '/').replace(/\/$/, '');
  if (allowRoot && normalized === '.') return '.';
  // Brackets in route filenames ([id], [...slug], [[...slug]]) are literal.
  // Only simple route parameters are accepted; character classes and globs stay invalid.
  const parts = normalized.split('/');
  const unsafePart = part => !part || part === '..' || part === '.' ||
    /[\[\]]/.test(part.replace(/\[\[(?:\.\.\.)?[\p{L}\p{N}_-]+\]\]|\[(?:\.\.\.)?[\p{L}\p{N}_-]+\]/gu, ''));
  fail(isAbsolute(value) || /^[A-Za-z]:/.test(value) || normalized.startsWith('/') || parts.some(unsafePart) || /[*?\0]/.test(normalized), 'PATH_OUTSIDE_SCOPE', 'Use a plain relative file or directory prefix, without traversal or globs.');
  // An exclusion narrows scope and grants no access. Targets and evidence still pass the full guard.
  fail(!exclusion && parts.some(part => /^(node_modules|\.git|\.codegraph|\.codex|logs?|secrets?|credentials?|history\.jsonl|\.env(?:\..*)?)$/i.test(part)), 'PROTECTED_PATH', 'Dependencies, history, logs and secrets are outside this workflow.');
  return normalized;
}
export function scopeAllows(path, scope = {}) {
  const matches = prefix => prefix === '.' || path === prefix || path.startsWith(`${prefix}/`);
  return !(scope.exclude || []).some(matches) && (!(scope.include || []).length || scope.include.some(matches));
}
export function scopeExcludes(path, scope = {}) { return (scope.exclude || []).some(prefix => prefix === '.' || path === prefix || path.startsWith(`${prefix}/`)); }
export async function checkedProjectPath(root, value, scope, enforceScope = true) {
  const normalized = normalizeRelative(value);
  fail(enforceScope && !scopeAllows(normalized, scope), 'PATH_OUTSIDE_SCOPE', 'File is outside the declared include/exclude modification scope.', 2);
  const path = resolve(root, ...normalized.split('/'));
  let ancestor = path;
  while (!(await exists(ancestor))) ancestor = dirname(ancestor);
  const resolved = await realpath(ancestor);
  const diff = relative(root, resolved);
  fail(diff === '..' || diff.startsWith(`..${sep}`) || isAbsolute(diff), 'PATH_TRAVERSAL', 'A symbolic link resolves outside the project root.');
  return { path, relative: normalized };
}
export function processExited(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); }
  catch (error) { return error.code === 'ESRCH'; }
  return false;
}

// Bridge.prepare is a synchronous public API. It shares the same short write
// lock as runtime mutations and never holds it while the executor is running.
export function acquireRunLock(run) {
  const path = join(run, '.runtime.lock');
  const busy = () => new RuntimeError('RUN_BUSY', 'Another runtime invocation owns this run.');
  const create = file => {
    let fd;
    try { fd = openSync(file, 'wx', 0o600); }
    catch (error) { if (error.code === 'EEXIST') throw busy(); throw error; }
    try { writeFileSync(fd, `${process.pid}\n`); }
    catch (error) { closeSync(fd); unlinkSync(file); throw error; }
    closeSync(fd);
  };
  try { create(path); }
  catch (error) {
    if (error.code !== 'RUN_BUSY') throw error;
    const previous = readFileSync(path, 'utf8');
    if (!processExited(Number(previous.trim()))) throw busy();
    // Serialize competing stale-lock recoveries before removing the old lock.
    const guard = join(run, '.runtime.recovery');
    create(guard);
    try {
      if (readFileSync(path, 'utf8') !== previous) throw busy();
      unlinkSync(path);
      create(path);
    } finally { unlinkSync(guard); }
  }
  return () => unlinkSync(path);
}

export async function withLock(run, operation) {
  const release = acquireRunLock(run);
  try { return await operation(); } finally { release(); }
}

export function executorLockStatus(run) {
  const file = join(run, '.executor.lock');
  let lock;
  try {
    const info = statSync(file);
    if (!info.isFile() || info.size > 4096) return { status: 'unverified', recoverable: false };
    lock = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    return { status: 'unverified', recoverable: false };
  }
  if (!Number.isSafeInteger(lock?.pid) || lock.pid <= 0) return { status: 'unverified', recoverable: false };
  const { pid, childPid, phase, startedAt, attemptId } = lock;
  const info = { pid, childPid, phase, startedAt, attemptId };
  if (!processExited(pid)) return { ...info, status: 'active', recoverable: false };
  if (childPid && !processExited(childPid)) return { ...info, status: 'child_active', recoverable: false };
  // Legacy locks and a crash between spawn() and publishing the child PID
  // leave child ownership unknown. They require explicit operator review.
  if (phase === 'preparing' || phase === 'returned' || (phase === 'running' && processExited(childPid))) {
    return { ...info, status: 'stale', recoverable: true };
  }
  return { ...info, status: 'unverified', recoverable: false };
}
