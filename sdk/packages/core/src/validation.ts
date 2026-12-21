import Ajv, { type ErrorObject } from 'ajv';
import type { JsonObject, PageDocument, DataSourceDescriptor, ValidationResult } from './types';
import type { ComponentRegistry } from './registry';

const id = { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9._:-]*$', maxLength: 128 };
const title = { type: 'string', minLength: 1, maxLength: 160 };
const order = { type: 'integer', minimum: 0, maximum: 10000 };
const color = { type: 'string', maxLength: 100, pattern: '^(#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|[a-zA-Z]{1,24}|(rgb|rgba|hsl|hsla)\\([0-9.,% +\\-]+\\))$' };

export const widgetStyleSchema: JsonObject = {
  type: 'object', additionalProperties: false,
  properties: {
    color, backgroundColor: color,
    fontSize: { type: 'number', minimum: 10, maximum: 72 },
    padding: { type: 'number', minimum: 0, maximum: 64 },
    borderRadius: { type: 'number', minimum: 0, maximum: 48 },
    minHeight: { type: 'number', minimum: 80, maximum: 1600 },
    flex: { type: 'number', minimum: 0.1, maximum: 10 },
  },
};

export const pageNodeSchema: JsonObject = {
  type: 'object', additionalProperties: false,
  required: ['id', 'type', 'componentVersion', 'title', 'regionId', 'order', 'visible', 'props', 'style'],
  properties: {
    id, type: id,
    componentVersion: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9._+\\-]*$', maxLength: 64 },
    title, regionId: id, order, visible: { type: 'boolean' },
    props: { type: 'object' }, style: widgetStyleSchema,
    binding: { type: 'object', additionalProperties: false, required: ['sourceId'], properties: { sourceId: id } },
  },
};

const regionSchema: JsonObject = {
  type: 'object', additionalProperties: false, required: ['id', 'title', 'weight', 'gap'],
  properties: {
    id, title, weight: { type: 'number', minimum: 0.1, maximum: 10 },
    gap: { type: 'number', minimum: 0, maximum: 64 },
  },
};

export const pageDocumentSchema: JsonObject = {
  type: 'object', additionalProperties: false,
  required: ['schemaVersion', 'id', 'title', 'revision', 'regions', 'nodes'],
  properties: {
    schemaVersion: { const: 1 }, id, title,
    revision: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
    regions: { type: 'array', minItems: 1, maxItems: 24, items: regionSchema },
    nodes: { type: 'array', maxItems: 200, items: pageNodeSchema },
  },
};

function operationSchema(type: string, properties: JsonObject, required: string[]): JsonObject {
  return { type: 'object', additionalProperties: false, required: ['type', ...required], properties: { type: { const: type }, ...properties } };
}

export const commandBatchSchema: JsonObject = {
  type: 'object', additionalProperties: false, required: ['id', 'pageId', 'baseRevision', 'operations'],
  properties: {
    id, pageId: id, baseRevision: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
    operations: {
      type: 'array', minItems: 1, maxItems: 100,
      items: { oneOf: [
        operationSchema('add', { node: pageNodeSchema }, ['node']),
        operationSchema('remove', { id }, ['id']),
        operationSchema('move', { id, regionId: id, order }, ['id', 'regionId']),
        operationSchema('visibility', { id, visible: { type: 'boolean' } }, ['id', 'visible']),
        operationSchema('props', { id, patch: { type: 'object', minProperties: 1 } }, ['id', 'patch']),
        operationSchema('style', { id, patch: { ...widgetStyleSchema, minProperties: 1 } }, ['id', 'patch']),
        operationSchema('title', { id, title }, ['id', 'title']),
        operationSchema('layout', { regionId: id, patch: { type: 'object', additionalProperties: false, minProperties: 1, properties: { weight: { type: 'number', minimum: 0.1, maximum: 10 }, gap: { type: 'number', minimum: 0, maximum: 64 } } } }, ['regionId', 'patch']),
        operationSchema('bind', { id, sourceId: { anyOf: [id, { type: 'null' }] } }, ['id', 'sourceId']),
      ] },
    },
  },
};

const ajv = new Ajv({ allErrors: true, strict: true, validateFormats: false });
const commandValidator = ajv.compile(commandBatchSchema);
const documentValidator = ajv.compile(pageDocumentSchema);

export function formatSchemaErrors(errors: ErrorObject[] | null | undefined): string[] {
  return (errors ?? []).slice(0, 10).map(error => `${error.instancePath || '/'} ${error.message ?? error.keyword}`);
}

export function validateJsonInput(input: unknown): ValidationResult {
  let count = 0;
  let characters = 0;
  const seen = new Set<object>();
  const inspect = (value: unknown, depth: number): string | undefined => {
    if (++count > 20000 || depth > 40) return 'JSON input exceeds size or nesting limits';
    if (value === null || typeof value === 'boolean') return;
    if (typeof value === 'string') {
      characters += value.length;
      return value.length > 32768 || characters > 2 * 1024 * 1024 ? 'JSON strings exceed size limits' : undefined;
    }
    if (typeof value === 'number') return Number.isFinite(value) ? undefined : 'JSON numbers must be finite';
    if (typeof value !== 'object') return 'Only JSON values are allowed';
    if (seen.has(value)) return 'Circular object references are not allowed';
    seen.add(value);
    if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) return 'Only plain JSON objects are allowed';
    const descriptors = Object.getOwnPropertyDescriptors(value);
    const keys = Object.keys(descriptors).filter(key => !(Array.isArray(value) && key === 'length'));
    if (Array.isArray(value) && (value.length > 2000 || keys.length !== value.length)) return 'Arrays must be dense and within size limits';
    for (const key of keys) {
      characters += key.length;
      if (characters > 2 * 1024 * 1024) return 'JSON keys exceed size limits';
      const descriptor = descriptors[key];
      if (['__proto__', 'constructor', 'prototype'].includes(key)) return 'Prototype-related keys are forbidden';
      if (!descriptor.enumerable || !('value' in descriptor)) return 'JSON accessors and hidden properties are forbidden';
      if (Array.isArray(value) && !/^(0|[1-9][0-9]*)$/.test(key)) return 'Array properties are forbidden';
      const problem = inspect(descriptor.value, depth + 1);
      if (problem) return problem;
    }
    if (Object.getOwnPropertySymbols(value).length) return 'JSON symbols are forbidden';
    seen.delete(value);
    return;
  };
  try {
    const error = inspect(input, 0);
    return { valid: !error, errors: error ? [error] : [] };
  } catch {
    return { valid: false, errors: ['Invalid JSON input'] };
  }
}

export function validateCommandBatch(input: unknown): ValidationResult {
  const safe = validateJsonInput(input);
  if (!safe.valid) return safe;
  const valid = commandValidator(input);
  return { valid: Boolean(valid), errors: valid ? [] : formatSchemaErrors(commandValidator.errors) };
}

export function validatePageDocument(input: unknown, registry?: ComponentRegistry, dataSources?: DataSourceDescriptor[]): ValidationResult {
  const safe = validateJsonInput(input);
  if (!safe.valid) return safe;
  if (!documentValidator(input)) return { valid: false, errors: formatSchemaErrors(documentValidator.errors) };
  const page = input as PageDocument;
  const errors: string[] = [];
  const ids = new Set<string>();
  const regionIds = new Set<string>();
  for (const region of page.regions) {
    if (ids.has(region.id)) errors.push(`Duplicate ID: ${region.id}`);
    ids.add(region.id);
    regionIds.add(region.id);
  }
  const orders = new Set<string>();
  for (const node of page.nodes) {
    if (ids.has(node.id)) errors.push(`Duplicate ID: ${node.id}`);
    ids.add(node.id);
    if (!regionIds.has(node.regionId)) errors.push(`Unknown region: ${node.regionId}`);
    const orderKey = `${node.regionId}:${node.order}`;
    if (orders.has(orderKey)) errors.push(`Duplicate order in region: ${node.regionId}`);
    orders.add(orderKey);
    if (registry) {
      const manifest = registry.get(node.type, node.componentVersion);
      if (!manifest) errors.push(`Unknown component: ${node.type}@${node.componentVersion}`);
      else {
        const props = registry.validateProps(node.type, node.componentVersion, node.props);
        errors.push(...props.errors.map(error => `${node.id}: ${error}`));
        if (manifest.minHeight && node.style.minHeight && node.style.minHeight < manifest.minHeight) errors.push(`${node.id}: minHeight is below the component minimum`);
      }
    }
    if (node.binding && dataSources) {
      const source = dataSources.find(item => item.id === node.binding?.sourceId);
      if (!source) errors.push(`Unknown data source: ${node.binding.sourceId}`);
      else if (source.allowedTypes && !source.allowedTypes.includes(node.type)) errors.push(`Data source ${source.id} does not support ${node.type}`);
    }
  }
  return { valid: errors.length === 0, errors: errors.slice(0, 10) };
}

export function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(child => deepFreeze(child));
    Object.freeze(value);
  }
  return value;
}
