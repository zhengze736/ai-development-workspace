import Ajv, { type ValidateFunction } from 'ajv';
import type { ComponentManifest, JsonObject, ValidationResult } from './types';
import { cloneJson, deepFreeze, formatSchemaErrors, validateJsonInput } from './validation';

export class ComponentRegistry {
  private readonly entries = new Map<string, { manifest: ComponentManifest; validator: ValidateFunction }>();
  private readonly ajv = new Ajv({ allErrors: true, strict: true, validateFormats: false });

  register(manifest: ComponentManifest): this {
    const safe = validateJsonInput(manifest);
    if (!safe.valid) throw new Error(safe.errors.join('; '));
    if (!manifest || typeof manifest !== 'object' || Object.keys(manifest).some(key => !['type', 'version', 'label', 'description', 'aliases', 'propsSchema', 'defaultProps', 'minHeight', 'contextProps', 'allowedOperations', 'mutableProps', 'mutableStyle', 'movableTo'].includes(key))) throw new Error('Unknown component metadata field');
    if (typeof manifest.type !== 'string' || typeof manifest.version !== 'string' || !/^[A-Za-z][A-Za-z0-9._:-]{0,127}$/.test(manifest.type) || !/^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/.test(manifest.version)) throw new Error('Invalid component type or version');
    if (typeof manifest.label !== 'string' || !manifest.label.trim() || manifest.label.length > 160 || typeof manifest.description !== 'string' || manifest.description.length > 2000) throw new Error('Invalid component metadata');
    if (manifest.aliases && (!Array.isArray(manifest.aliases) || manifest.aliases.some(alias => typeof alias !== 'string' || !alias.trim() || alias.length > 160))) throw new Error('Invalid component aliases');
    if (manifest.minHeight !== undefined && (!Number.isFinite(manifest.minHeight) || manifest.minHeight < 80 || manifest.minHeight > 1600)) throw new Error('Invalid component minimum height');
    if (!manifest.propsSchema || manifest.propsSchema.type !== 'object' || manifest.propsSchema.additionalProperties !== false) throw new Error('Component props schema must be an object with additionalProperties:false');
    if (manifest.contextProps && (!Array.isArray(manifest.contextProps) || manifest.contextProps.length > 32 || manifest.contextProps.some(key => typeof key !== 'string' || !Object.hasOwn(manifest.propsSchema.properties as object || {}, key)))) throw new Error('Context properties must name registered schema fields');
    const operations = ['add', 'remove', 'move', 'visibility', 'props', 'style', 'title', 'layout', 'bind'];
    const styles = ['color', 'backgroundColor', 'fontSize', 'padding', 'borderRadius', 'minHeight', 'flex'];
    if (manifest.allowedOperations !== undefined && (!Array.isArray(manifest.allowedOperations) || manifest.allowedOperations.length > operations.length || manifest.allowedOperations.some(operation => !operations.includes(operation)) || new Set(manifest.allowedOperations).size !== manifest.allowedOperations.length)) throw new Error('Invalid component operation policy');
    if (manifest.mutableProps !== undefined && (!Array.isArray(manifest.mutableProps) || manifest.mutableProps.length > 64 || manifest.mutableProps.some(key => typeof key !== 'string' || !Object.hasOwn(manifest.propsSchema.properties as object || {}, key)) || new Set(manifest.mutableProps).size !== manifest.mutableProps.length)) throw new Error('Mutable properties must name registered schema fields');
    if (manifest.mutableStyle !== undefined && (!Array.isArray(manifest.mutableStyle) || manifest.mutableStyle.length > styles.length || manifest.mutableStyle.some(key => !styles.includes(key)) || new Set(manifest.mutableStyle).size !== manifest.mutableStyle.length)) throw new Error('Invalid mutable style policy');
    if (manifest.movableTo !== undefined && (!Array.isArray(manifest.movableTo) || manifest.movableTo.length > 24 || manifest.movableTo.some(regionId => typeof regionId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(regionId)) || new Set(manifest.movableTo).size !== manifest.movableTo.length)) throw new Error('Invalid component move destinations');
    const key = `${manifest.type}@${manifest.version}`;
    if (this.entries.has(key)) throw new Error(`Component already registered: ${key}`);
    const copy = cloneJson(manifest);
    // Schemas come from explicitly trusted component registration, never from AI commands.
    const validator = this.ajv.compile(copy.propsSchema);
    if ((validator as { $async?: boolean }).$async) throw new Error('Async props schemas are not supported by the synchronous engine');
    if (!validator(copy.defaultProps)) throw new Error(`Invalid default props: ${formatSchemaErrors(validator.errors).join('; ')}`);
    this.entries.set(key, { manifest: deepFreeze(copy), validator });
    return this;
  }

  get(type: string, version?: string): ComponentManifest | undefined {
    if (version) return this.entries.get(`${type}@${version}`)?.manifest;
    return [...this.entries.values()].reverse().find(entry => entry.manifest.type === type)?.manifest;
  }

  list(): ComponentManifest[] {
    return [...this.entries.values()].map(entry => entry.manifest);
  }

  validateProps(type: string, version: string, props: JsonObject): ValidationResult {
    const safe = validateJsonInput(props);
    if (!safe.valid) return safe;
    const entry = this.entries.get(`${type}@${version}`);
    if (!entry) return { valid: false, errors: [`Unknown component: ${type}@${version}`] };
    const valid = entry.validator(props);
    return { valid: Boolean(valid), errors: valid ? [] : formatSchemaErrors(entry.validator.errors) };
  }
}
