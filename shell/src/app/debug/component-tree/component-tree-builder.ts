/**
 * Copyright 2026 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import {Catalog} from '../../storage/models/catalog-storage.model';
import {asRecord} from '../../utils/json';

/**
 * Builds the component tree of A2UI surfaces from their messages.
 *
 * A2UI v0.9 describes a surface as a flat list of components (an adjacency
 * list) in which components reference other components by id, via properties
 * typed `ComponentId` (a single child) or `ChildList` (a list of ids or a
 * data-bound template). The tree is the expansion of these references from
 * the `root` component. The protocol does not guarantee that the references
 * form a tree, so the builder also reports:
 * - references to undefined components (`missing`),
 * - references to an ancestor (`cycle`, not expanded further),
 * - components referenced more than once (`shared`; expanded at each use),
 * - components not reachable from `root` (`unreachable`).
 *
 * Reference properties are discovered from the catalog's JSON schema
 * (`$ref`s to `ComponentId` / `Child` / `ChildList`, at any depth, e.g.
 * `tabs[].child`), falling back to the conventional `child` / `children`
 * properties for components whose schema is unknown.
 */

/** Reference status of a tree node. */
export type ComponentTreeNodeStatus = 'ok' | 'missing' | 'cycle';

/** A component occurrence in the expanded tree. */
export interface ComponentTreeNode {
  /** Unique key of this occurrence (surface-scoped reference path). */
  readonly key: string;
  /** The referenced component id. */
  readonly id: string;
  /** The component type, or null if the component is not defined. */
  readonly type: string | null;
  /** The referencing property, e.g. `children`, `tabs[1].child`. */
  readonly via: string | null;
  readonly status: ComponentTreeNodeStatus;
  /** True if the component is referenced from more than one place. */
  readonly shared: boolean;
  /**
   * For template children, the data model path whose items each render one
   * instance of this component.
   */
  readonly template: string | null;
  readonly children: readonly ComponentTreeNode[];
}

/** The component tree of one surface. */
export interface SurfaceComponentTree {
  readonly surfaceId: string;
  /** The tree from the `root` component, or null if there is none yet. */
  readonly root: ComponentTreeNode | null;
  /** Subtrees of components that are not reachable from `root`. */
  readonly unreachable: readonly ComponentTreeNode[];
  /** Number of defined components. */
  readonly componentCount: number;
  /** True if expansion stopped early because the tree was too large. */
  readonly truncated: boolean;
}

/** Root component id mandated by the A2UI protocol. */
export const ROOT_COMPONENT_ID = 'root';

/** Upper bound on expanded nodes (shared references can multiply nodes). */
const MAX_NODES = 5000;

/** Upper bound on descendant component definitions included for targeted prompt context. */
const MAX_SUBTREE_DESCENDANTS = 25;

/**
 * Snapshot of a component definition and its reachable descendant definitions within a surface.
 */
export interface SurfaceComponentSubtree {
  /** Current definition of the target component, or null if not defined in the surface. */
  readonly component: Record<string, unknown> | null;
  /** Unique reachable descendant component definitions in pre-order (excluding the target). */
  readonly descendants: ReadonlyArray<Record<string, unknown>>;
  /** True if additional reachable descendants were omitted due to the context cap. */
  readonly truncated: boolean;
}

const COMPONENT_ID_DEF = 'ComponentId';
const CHILD_DEF = 'Child';
const CHILD_LIST_DEF = 'ChildList';
const LOCAL_DEFS_PREFIX = '#/$defs/';
const LOCAL_DEFINITIONS_PREFIX = '#/definitions/';
const ANY_INDEX = '*';

type ReferenceKind = 'single' | 'list';

/**
 * Returns the kind of component reference a `$ref` points to, if any. Matches
 * both separate common-types schemas (`common_types.json#/$defs/ChildList`)
 * and bundled catalogs with namespaced definitions
 * (`#/$defs/common_types_ChildList`).
 */
function referenceKindOf(ref: string): ReferenceKind | null {
  const is = (def: string) => ref === def || ref.endsWith(`/${def}`) || ref.endsWith(`_${def}`);
  if (is(COMPONENT_ID_DEF) || is(CHILD_DEF)) return 'single';
  if (is(CHILD_LIST_DEF)) return 'list';
  return null;
}

/** A property path (within a component) holding component references. */
interface ReferenceSlot {
  /** Property names, with `*` for "every array item". */
  readonly path: readonly string[];
  readonly kind: ReferenceKind;
}

/** A concrete reference found in a component instance. */
interface Reference {
  readonly id: string;
  readonly via: string;
  readonly template: string | null;
}

type ComponentRecord = Record<string, unknown>;

interface SurfaceState {
  readonly components: Map<string, ComponentRecord>;
}

const FALLBACK_SLOTS: readonly ReferenceSlot[] = [
  {path: ['child'], kind: 'single'},
  {path: ['children'], kind: 'list'},
];

/** Collects the surfaces described by a list of A2UI messages, in order. */
function collectSurfaces(messages: readonly unknown[]): Map<string, SurfaceState> {
  const surfaces = new Map<string, SurfaceState>();
  const surfaceFor = (id: string) => {
    let state = surfaces.get(id);
    if (!state) {
      state = {components: new Map()};
      surfaces.set(id, state);
    }
    return state;
  };
  const addComponents = (state: SurfaceState, components: unknown) => {
    if (!Array.isArray(components)) return;
    for (const component of components) {
      const componentRecord = asRecord(component);
      if (componentRecord && typeof componentRecord['id'] === 'string') {
        state.components.set(componentRecord['id'], componentRecord);
      }
    }
  };
  for (const message of messages) {
    const record = asRecord(message);
    if (!record) continue;
    const create = asRecord(record['createSurface']);
    if (create && typeof create['surfaceId'] === 'string') {
      const state = surfaceFor(create['surfaceId']);
      state.components.clear();
      addComponents(state, create['components']);
    }
    const update = asRecord(record['updateComponents']);
    if (update && typeof update['surfaceId'] === 'string' && Array.isArray(update['components'])) {
      addComponents(surfaceFor(update['surfaceId']), update['components']);
    }
    const del = asRecord(record['deleteSurface']);
    if (del && typeof del['surfaceId'] === 'string') {
      surfaces.delete(del['surfaceId']);
    }
  }
  return surfaces;
}

const SCHEMA_STRUCTURE_KEYS = ['$ref', 'allOf', 'anyOf', 'oneOf', 'properties', 'items'] as const;

/** Maximum recursion depth when walking a catalog component schema. */
const MAX_SCHEMA_WALK_DEPTH = 64;

/** Maximum schema nodes visited when discovering reference slots for a component type. */
const MAX_SCHEMA_NODE_VISITS = 10_000;

/** Maximum schema nodes visited across all component types in one catalog. */
const MAX_CATALOG_SCHEMA_VISITS = 50_000;

/** Maximum distinct reference slots cached for a single component type. */
const MAX_REFERENCE_SLOTS_PER_TYPE = 256;

/** Maximum distinct reference slots cached across all component types in one catalog. */
const MAX_CATALOG_REFERENCE_SLOTS = 2_048;

/** Maximum joined character length of a discovered reference slot property path. */
const MAX_SCHEMA_PATH_LENGTH = 512;

/** Maximum character length of a schema `$ref` string inspected or resolved. */
const MAX_SCHEMA_REF_LENGTH = 512;

const EMPTY_SLOTS: readonly ReferenceSlot[] = [];

interface SchemaWalkState {
  readonly out: ReferenceSlot[];
  readonly seenSlots: Set<string>;
  readonly visitingSchemas: Set<Record<string, unknown>>;
  remaining: number;
}

function hasSchemaStructure(schema: unknown): boolean {
  const record = asRecord(schema);
  return record !== null && SCHEMA_STRUCTURE_KEYS.some(key => Object.hasOwn(record, key));
}

/** Discovers the reference slots of each component type from the catalog. */
class ReferenceSchema {
  private readonly cache = new Map<string, readonly ReferenceSlot[]>();
  private remainingCatalogVisits = MAX_CATALOG_SCHEMA_VISITS;
  private totalCatalogSlots = 0;

  constructor(private readonly catalog: Catalog | null) {}

  slotsFor(type: string): readonly ReferenceSlot[] {
    const components = this.catalog?.components;
    const schema = components && Object.hasOwn(components, type) ? components[type] : undefined;
    if (!hasSchemaStructure(schema)) return FALLBACK_SLOTS;
    const cached = this.cache.get(type);
    if (cached) return cached;
    if (this.remainingCatalogVisits <= 0 || this.totalCatalogSlots >= MAX_CATALOG_REFERENCE_SLOTS) {
      return EMPTY_SLOTS;
    }
    const state: SchemaWalkState = {
      out: [],
      seenSlots: new Set(),
      visitingSchemas: new Set(),
      remaining: MAX_SCHEMA_NODE_VISITS,
    };
    this.walk(schema, [], 0, state, 0);
    this.cache.set(type, state.out);
    return state.out;
  }

  private canContinue(state: SchemaWalkState): boolean {
    return (
      state.remaining > 0 &&
      this.remainingCatalogVisits > 0 &&
      state.out.length < MAX_REFERENCE_SLOTS_PER_TYPE &&
      this.totalCatalogSlots < MAX_CATALOG_REFERENCE_SLOTS
    );
  }

  private walk(
    schema: unknown,
    path: readonly string[],
    pathLength: number,
    state: SchemaWalkState,
    depth: number,
  ): void {
    if (depth > MAX_SCHEMA_WALK_DEPTH || !this.canContinue(state)) return;
    state.remaining--;
    this.remainingCatalogVisits--;
    if (pathLength > MAX_SCHEMA_PATH_LENGTH) return;
    const s = asRecord(schema);
    if (!s || state.visitingSchemas.has(s)) return;
    const rawRef = s['$ref'];
    const ref =
      typeof rawRef === 'string' && rawRef.length <= MAX_SCHEMA_REF_LENGTH ? rawRef : null;
    if (ref !== null) {
      const kind = referenceKindOf(ref);
      if (kind) {
        if (!(path.length === 1 && path[0] === 'id')) {
          const slotKey = `${kind}:${JSON.stringify(path)}`;
          if (!state.seenSlots.has(slotKey)) {
            state.seenSlots.add(slotKey);
            state.out.push({path, kind});
            this.totalCatalogSlots++;
          }
        }
        return;
      }
    }
    if (depth >= MAX_SCHEMA_WALK_DEPTH || !this.canContinue(state)) return;
    state.visitingSchemas.add(s);
    try {
      if (ref !== null) {
        const target = this.resolveLocalDefinition(ref);
        if (target !== undefined) {
          this.walk(target, path, pathLength, state, depth + 1);
        }
      }
      for (const key of ['allOf', 'anyOf', 'oneOf']) {
        if (!this.canContinue(state)) return;
        const variants = s[key];
        if (Array.isArray(variants)) {
          for (const variant of variants) {
            this.walk(variant, path, pathLength, state, depth + 1);
            if (!this.canContinue(state)) return;
          }
        }
      }
      if (!this.canContinue(state)) return;
      const properties = asRecord(s['properties']);
      if (properties) {
        for (const name in properties) {
          if (!Object.hasOwn(properties, name)) continue;
          if (!this.canContinue(state)) return;
          const nextPathLength = path.length > 0 ? pathLength + 1 + name.length : name.length;
          this.walk(properties[name], [...path, name], nextPathLength, state, depth + 1);
        }
      }
      if (!this.canContinue(state)) return;
      const items = s['items'];
      if (items !== undefined) {
        const nextPathLength =
          path.length > 0 ? pathLength + 1 + ANY_INDEX.length : ANY_INDEX.length;
        this.walk(items, [...path, ANY_INDEX], nextPathLength, state, depth + 1);
      }
    } finally {
      state.visitingSchemas.delete(s);
    }
  }

  private resolveLocalDefinition(ref: string): unknown {
    if (ref.startsWith(LOCAL_DEFS_PREFIX)) {
      const name = ref.slice(LOCAL_DEFS_PREFIX.length);
      const defs = this.catalog?.$defs;
      return defs && Object.hasOwn(defs, name) ? defs[name] : undefined;
    }
    if (ref.startsWith(LOCAL_DEFINITIONS_PREFIX)) {
      const name = ref.slice(LOCAL_DEFINITIONS_PREFIX.length);
      const definitions = asRecord(asRecord(this.catalog)?.['definitions']);
      return definitions && Object.hasOwn(definitions, name) ? definitions[name] : undefined;
    }
    return undefined;
  }
}

/** Returns the references held by [component], in property order. */
function referencesOf(component: ComponentRecord, schema: ReferenceSchema): Reference[] {
  const type = typeof component['component'] === 'string' ? component['component'] : '';
  const refs: Reference[] = [];
  for (const slot of schema.slotsFor(type)) {
    collect(component, slot.path, 0, '', slot.kind, refs);
  }
  return refs;
}

function collect(
  value: unknown,
  path: readonly string[],
  index: number,
  label: string,
  kind: ReferenceKind,
  out: Reference[],
): void {
  if (index === path.length) {
    if (kind === 'single') {
      if (typeof value === 'string') out.push({id: value, via: label, template: null});
      return;
    }
    if (Array.isArray(value)) {
      for (const id of value) {
        if (typeof id === 'string') out.push({id, via: label, template: null});
      }
      return;
    }
    const template = asRecord(value);
    if (!template || !Object.hasOwn(template, 'componentId')) return;
    const templateComponentId = template['componentId'];
    if (typeof templateComponentId !== 'string') return;
    const templatePath = Object.hasOwn(template, 'path') ? template['path'] : undefined;
    out.push({
      id: templateComponentId,
      via: label,
      template: typeof templatePath === 'string' ? templatePath : '',
    });
    return;
  }
  const segment = path[index];
  if (segment === ANY_INDEX) {
    if (!Array.isArray(value)) return;
    value.forEach((item, i) => {
      collect(item, path, index + 1, `${label}[${i}]`, kind, out);
    });
    return;
  }
  const record = asRecord(value);
  if (!record || !Object.hasOwn(record, segment)) return;
  collect(record[segment], path, index + 1, label ? `${label}.${segment}` : segment, kind, out);
}

const NULL_REFERENCE_SCHEMA = new ReferenceSchema(null);
const referenceSchemaCache = new WeakMap<Catalog, ReferenceSchema>();

function referenceSchemaFor(catalog: Catalog | null): ReferenceSchema {
  if (!catalog) return NULL_REFERENCE_SCHEMA;
  let schema = referenceSchemaCache.get(catalog);
  if (!schema) {
    schema = new ReferenceSchema(catalog);
    referenceSchemaCache.set(catalog, schema);
  }
  return schema;
}

/**
 * Builds the component trees of all surfaces described by [messages] (a list
 * of A2UI v0.9 server-to-client messages), using [catalog] to find reference
 * properties.
 */
export function buildComponentTrees(
  messages: readonly unknown[],
  catalog: Catalog | null,
): SurfaceComponentTree[] {
  const schema = referenceSchemaFor(catalog);
  const trees: SurfaceComponentTree[] = [];
  for (const [surfaceId, state] of collectSurfaces(messages)) {
    trees.push(buildSurfaceTree(surfaceId, state, schema));
  }
  return trees;
}

function buildSurfaceTree(
  surfaceId: string,
  state: SurfaceState,
  schema: ReferenceSchema,
): SurfaceComponentTree {
  const {components} = state;
  const references = new Map<string, Reference[]>();
  const referenceCounts = new Map<string, number>();
  for (const [id, component] of components) {
    const refs = referencesOf(component, schema);
    references.set(id, refs);
    for (const ref of refs) {
      referenceCounts.set(ref.id, (referenceCounts.get(ref.id) ?? 0) + 1);
    }
  }

  const visited = new Set<string>();
  let nodeCount = 0;
  let truncated = false;

  const expand = (
    id: string,
    via: string | null,
    template: string | null,
    key: string,
    ancestors: ReadonlySet<string>,
  ): ComponentTreeNode => {
    nodeCount++;
    const component = components.get(id);
    const type =
      component && typeof component['component'] === 'string' ? component['component'] : null;
    const shared = (referenceCounts.get(id) ?? 0) > 1;
    const base = {key, id, type, via, shared, template};
    if (!component) {
      return {...base, status: 'missing', children: []};
    }
    if (ancestors.has(id)) {
      return {...base, status: 'cycle', children: []};
    }
    visited.add(id);
    const nextAncestors = new Set(ancestors).add(id);
    const children: ComponentTreeNode[] = [];
    for (const [i, ref] of (references.get(id) ?? []).entries()) {
      if (nodeCount >= MAX_NODES) {
        truncated = true;
        break;
      }
      children.push(expand(ref.id, ref.via, ref.template, `${key}/${i}:${ref.id}`, nextAncestors));
    }
    return {...base, status: 'ok', children};
  };

  const root = components.has(ROOT_COMPONENT_ID)
    ? expand(ROOT_COMPONENT_ID, null, null, `${surfaceId}/${ROOT_COMPONENT_ID}`, new Set())
    : null;

  // Unreachable components: start from those no other unreachable component
  // references, then pick up any remaining (cyclic) ones.
  const unreachable: ComponentTreeNode[] = [];
  const pending = [...components.keys()].filter(id => !visited.has(id));
  const referencedByPending = new Set<string>();
  for (const id of pending) {
    for (const ref of references.get(id) ?? []) referencedByPending.add(ref.id);
  }
  const orderedStarts = [
    ...pending.filter(id => !referencedByPending.has(id)),
    ...pending.filter(id => referencedByPending.has(id)),
  ];
  for (const id of orderedStarts) {
    if (visited.has(id)) continue;
    if (nodeCount >= MAX_NODES) {
      truncated = true;
      break;
    }
    unreachable.push(expand(id, null, null, `${surfaceId}/~${id}`, new Set()));
  }

  return {
    surfaceId,
    root,
    unreachable,
    componentCount: components.size,
    truncated,
  };
}

/**
 * Returns the definition of component [componentId] in [surfaceId] from [messages], or null.
 */
export function getSurfaceComponent(
  messages: readonly unknown[],
  surfaceId: string,
  componentId: string,
): Record<string, unknown> | null {
  return collectSurfaces(messages).get(surfaceId)?.components.get(componentId) ?? null;
}

/**
 * Pre-indexed view of surface component definitions for repeated subtree lookups
 * against the same A2UI message list and catalog.
 */
export interface SurfaceComponentIndex {
  /**
   * Returns the definition of component [componentId] in [surfaceId] along with its
   * unique reachable descendant component definitions in pre-order (cycle-safe and
   * capped at {@link MAX_SUBTREE_DESCENDANTS}).
   */
  getSubtree(surfaceId: string, componentId: string): SurfaceComponentSubtree;
}

/**
 * Indexes the surfaces and component definitions described by [messages] once so
 * callers can look up multiple component subtrees without re-parsing the draft.
 */
export function createSurfaceComponentIndex(
  messages: readonly unknown[],
  catalog: Catalog | null = null,
): SurfaceComponentIndex {
  const surfaces = collectSurfaces(messages);
  const schema = referenceSchemaFor(catalog);

  return {
    getSubtree(surfaceId: string, componentId: string): SurfaceComponentSubtree {
      const state = surfaces.get(surfaceId);
      const component = state?.components.get(componentId) ?? null;
      if (!state || !component) {
        return {component: null, descendants: [], truncated: false};
      }

      const visited = new Set<string>([componentId]);
      const descendants: Array<Record<string, unknown>> = [];
      let truncated = false;

      const walk = (current: ComponentRecord) => {
        for (const ref of referencesOf(current, schema)) {
          if (visited.has(ref.id)) continue;
          visited.add(ref.id);
          const child = state.components.get(ref.id);
          if (!child) continue;
          if (descendants.length >= MAX_SUBTREE_DESCENDANTS) {
            truncated = true;
            return;
          }
          descendants.push(child);
          walk(child);
          if (truncated) return;
        }
      };

      walk(component);
      return {component, descendants, truncated};
    },
  };
}

function replaceLastMatchingComponent(
  components: readonly unknown[],
  componentId: string,
  updatedComponent: Record<string, unknown>,
): unknown[] | null {
  for (let componentIndex = components.length - 1; componentIndex >= 0; componentIndex--) {
    const component = asRecord(components[componentIndex]);
    if (component && component['id'] === componentId) {
      const nextComponents = [...components];
      nextComponents[componentIndex] = updatedComponent;
      return nextComponents;
    }
  }
  return null;
}

/**
 * Returns a copy of [messages] with component [componentId] in [surfaceId]
 * replaced by [updatedComponent] in its latest `updateComponents` or inline
 * `createSurface` message, or [messages] unchanged if no matching component is
 * found.
 */
export function updateSurfaceComponent(
  messages: readonly unknown[],
  surfaceId: string,
  componentId: string,
  updatedComponent: Record<string, unknown>,
): readonly unknown[] {
  for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex--) {
    const record = asRecord(messages[messageIndex]);
    if (!record) continue;
    const deleteSurface = asRecord(record['deleteSurface']);
    if (deleteSurface && deleteSurface['surfaceId'] === surfaceId) break;
    const updateComponents = asRecord(record['updateComponents']);
    if (
      updateComponents &&
      updateComponents['surfaceId'] === surfaceId &&
      Array.isArray(updateComponents['components'])
    ) {
      const nextComponents = replaceLastMatchingComponent(
        updateComponents['components'],
        componentId,
        updatedComponent,
      );
      if (nextComponents) {
        const nextMessages = [...messages];
        nextMessages[messageIndex] = {
          ...record,
          updateComponents: {
            ...updateComponents,
            components: nextComponents,
          },
        };
        return nextMessages;
      }
    }
    const createSurface = asRecord(record['createSurface']);
    if (createSurface && createSurface['surfaceId'] === surfaceId) {
      if (Array.isArray(createSurface['components'])) {
        const nextComponents = replaceLastMatchingComponent(
          createSurface['components'],
          componentId,
          updatedComponent,
        );
        if (nextComponents) {
          const nextMessages = [...messages];
          nextMessages[messageIndex] = {
            ...record,
            createSurface: {
              ...createSurface,
              components: nextComponents,
            },
          };
          return nextMessages;
        }
      }
      break;
    }
  }
  return messages;
}
