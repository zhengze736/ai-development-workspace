export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | JsonObject;
export interface JsonObject { [key: string]: JsonValue }

export interface WidgetStyle {
  color?: string;
  backgroundColor?: string;
  fontSize?: number;
  padding?: number;
  borderRadius?: number;
  minHeight?: number;
  flex?: number;
}

export interface PageRegion {
  id: string;
  title: string;
  weight: number;
  gap: number;
}

export interface PageNode {
  id: string;
  type: string;
  componentVersion: string;
  title: string;
  regionId: string;
  order: number;
  visible: boolean;
  props: JsonObject;
  style: WidgetStyle;
  binding?: { sourceId: string };
}

export interface PageDocument {
  schemaVersion: 1;
  id: string;
  title: string;
  revision: number;
  regions: PageRegion[];
  nodes: PageNode[];
}

export interface ComponentManifest {
  type: string;
  version: string;
  label: string;
  description: string;
  aliases?: string[];
  propsSchema: JsonObject;
  defaultProps: JsonObject;
  minHeight?: number;
  /** Trusted component authors explicitly allow non-sensitive configuration in model context. */
  contextProps?: string[];
  /** Trusted authors declare runtime capabilities; omitted fields retain legacy behavior. */
  allowedOperations?: OperationType[];
  mutableProps?: string[];
  mutableStyle?: Array<keyof WidgetStyle>;
  movableTo?: string[];
}

export interface DataSourceDescriptor {
  id: string;
  label: string;
  fields?: Array<{ name: string; label?: string; type?: string }>;
  allowedTypes?: string[];
}

export type Operation =
  | { type: 'add'; node: PageNode }
  | { type: 'remove'; id: string }
  | { type: 'move'; id: string; regionId: string; order?: number }
  | { type: 'visibility'; id: string; visible: boolean }
  | { type: 'props'; id: string; patch: JsonObject }
  | { type: 'style'; id: string; patch: WidgetStyle }
  | { type: 'title'; id: string; title: string }
  | { type: 'layout'; regionId: string; patch: { weight?: number; gap?: number } }
  | { type: 'bind'; id: string; sourceId: string | null };

export type OperationType = Operation['type'];
export interface CommandBatch {
  id: string;
  pageId: string;
  baseRevision: number;
  operations: Operation[];
}

export type ExecutionCode =
  | 'OK' | 'NO_CHANGE' | 'INVALID_COMMAND' | 'INVALID_PAGE'
  | 'REVISION_CONFLICT' | 'COMMAND_ID_CONFLICT' | 'PERMISSION_DENIED'
  | 'UNKNOWN_COMPONENT' | 'UNKNOWN_NODE' | 'UNKNOWN_REGION' | 'UNKNOWN_SOURCE'
  | 'INVALID_PROPS' | 'INVALID_OPERATION' | 'EMPTY_HISTORY';

export interface ExecutionResult {
  ok: boolean;
  code: ExecutionCode;
  message: string;
  revision: number;
  changedIds?: string[];
  duplicate?: boolean;
}

export interface EngineOptions {
  dataSources?: DataSourceDescriptor[];
  canEdit?: boolean | (() => boolean);
  allowedOperations?: OperationType[];
  authorize?: (operation: Operation, page: PageDocument) => boolean;
  historyLimit?: number;
  commandCacheLimit?: number;
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

export interface PageContext {
  pageId: string;
  title: string;
  revision: number;
  selectedId?: string;
  regions: PageRegion[];
  nodes: Array<Omit<PageNode, 'props'> & { contextProps?: JsonObject }>;
  components: ComponentManifest[];
  dataSources: DataSourceDescriptor[];
}
