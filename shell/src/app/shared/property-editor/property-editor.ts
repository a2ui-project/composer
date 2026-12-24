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

import {
  AfterRenderRef,
  Component,
  ElementRef,
  Injector,
  Signal,
  WritableSignal,
  afterNextRender,
  computed,
  inject,
  input,
  linkedSignal,
  output,
} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {NgTemplateOutlet} from '@angular/common';
import {FormsModule} from '@angular/forms';
import {Subject} from 'rxjs';
import {debounceTime} from 'rxjs/operators';
import {MatInputModule} from '@angular/material/input';
import {MatSlideToggleModule} from '@angular/material/slide-toggle';
import {MatButtonModule} from '@angular/material/button';
import {MatIconModule} from '@angular/material/icon';
import {isPrototypePollutionKey, stripPrototypePollutionKeys} from 'a2ui-bridge';
import {CatalogManagement} from '../../storage/catalog-management/catalog-management';
import {Catalog, CatalogComponentSchema} from '../../storage/models/catalog-storage.model';
import {CatalogSchemaResolver, ParsedProperty} from '../../gallery/schema/catalog-schema-resolver';
import {
  createDefaultPropertyValue,
  describeUneditableValue,
  matchesSimpleSchema,
  PropertyControl,
  resolvePropertyControl,
  setDeepPropertyValue,
} from './property-control';
import {ErrorLogger} from '../../debug/error-logger.service';
import {formatJson} from '../../utils/json';
import {stableStringify} from '../../storage/stable-stringify/stable-stringify';

type PropertyPath = ReadonlyArray<string | number>;

interface EditOptions {
  readonly emitStatus?: boolean;
  readonly debounce?: boolean;
}

const TEXT_INPUT_DEBOUNCE_MS = 300;

let nextPropertyEditorId = 0;

/**
 * Metadata and control state for one editable catalog property of the selected component.
 */
interface EditableProperty {
  name: string;
  required: boolean;
  control: PropertyControl;
  kind: PropertyControl['kind'];
  /** The current value, or undefined when the example omits the property. */
  value: unknown;
  /** Set when the value is a binding or call that only the JSON tab can edit. */
  note: string | null;
  /** True for properties every component in the catalog shares, such as accessibility. */
  common: boolean;
  /** True on the first common property, where the list starts its common section. */
  firstCommon: boolean;
}

/**
 * An unparsed JSON property edit, kept so the field shows what was typed.
 */
interface JsonFieldError {
  text: string;
  message: string;
}

/**
 * Standalone property editor component that renders schema-driven form controls
 * for an A2UI component definition.
 */
@Component({
  selector: 'a2ui-composer-property-editor',
  standalone: true,
  imports: [
    NgTemplateOutlet,
    FormsModule,
    MatInputModule,
    MatSlideToggleModule,
    MatButtonModule,
    MatIconModule,
  ],
  templateUrl: './property-editor.ng.html',
  styleUrl: './property-editor.scss',
})
export class PropertyEditor {
  private readonly catalogManagement = inject(CatalogManagement);
  private readonly errorLogger = inject(ErrorLogger);
  private readonly injector = inject(Injector);
  private readonly elementRef = inject<ElementRef<HTMLElement>>(ElementRef);
  private pendingFocusRef: AfterRenderRef | null = null;

  /** The A2UI component object being inspected and edited. */
  readonly component = input<Record<string, unknown> | null | undefined>(null);

  /**
   * Optional pre-resolved property specifications; when omitted, resolved automatically
   * from the active catalog and `component()['component']`.
   */
  readonly properties = input<ParsedProperty[] | null | undefined>(undefined);

  /** Whether all property controls and actions are disabled. */
  readonly disabled = input<boolean>(false);

  /**
   * Optional identity key from the host that resets inline JSON field errors when changed.
   */
  readonly resetKey = input<unknown>(null);

  /** Message shown when no component is selected (`component()` is null or undefined). */
  readonly emptyMessage = input<string>('Select a component to inspect its properties.');

  /** Whether to render a header showing the selected component's type and id. */
  readonly showHeader = input<boolean>(false);

  /** Whether to render emitted validation/status messages inline inside the editor. */
  readonly showStatus = input<boolean>(false);

  /** Emits the updated component record when a property is updated or removed. */
  readonly componentChange = output<Record<string, unknown>>();

  /** Emits a status or validation message when an edit requires user feedback. */
  readonly statusMessage = output<string>();

  protected readonly idPrefix = `property-editor-${nextPropertyEditorId++}-`;
  protected readonly formatJson = formatJson;
  protected readonly describeUneditableValue = describeUneditableValue;

  private readonly catalogSignature: Signal<string | null> = computed(() => {
    const catalog =
      this.catalogManagement.mergedActiveCatalog() ?? this.catalogManagement.activeCatalog();
    return catalog ? stableStringify(catalog) : null;
  });

  private readonly resolvedComponentKey: Signal<string | null> = computed(() => {
    const typeName = this.component()?.['component'];
    return typeof typeName === 'string' && typeName ? typeName : null;
  });

  private readonly resolvedComponentId: Signal<string | null> = computed(() => {
    const rawId = this.component()?.['id'];
    return typeof rawId === 'string' ? rawId.trim() || null : null;
  });

  /**
   * Memoized schema resolver and shared property names, computed once per active catalog.
   */
  private readonly activeCatalogResolver: Signal<{
    resolver: CatalogSchemaResolver;
    common: Set<string>;
  } | null> = computed(() => {
    const catalog =
      this.catalogManagement.mergedActiveCatalog() ?? this.catalogManagement.activeCatalog();
    if (!catalog) {
      return null;
    }
    const resolver = new CatalogSchemaResolver(catalog, this.errorLogger);
    return {
      resolver,
      common: this.commonPropertyNames(resolver, catalog),
    };
  });

  /**
   * Memoized property schemas for the active component so keystrokes don't re-resolve schemas.
   */
  private readonly selectedComponentSchemas: Signal<Record<string, CatalogComponentSchema>> =
    computed(() => {
      const key = this.resolvedComponentKey();
      const resolved = this.activeCatalogResolver();
      return key && resolved ? resolved.resolver.resolveComponentPropertiesSchema(key) : {};
    });

  private readonly resolvedProperties: Signal<ParsedProperty[]> = computed(() => {
    const explicitProperties = this.properties();
    if (explicitProperties) {
      return explicitProperties;
    }
    const key = this.resolvedComponentKey();
    const resolved = this.activeCatalogResolver();
    return key && resolved ? resolved.resolver.resolveComponentProperties(key) : [];
  });

  private readonly contextIdentity: Signal<string> = computed(() => {
    const target = this.component();
    return JSON.stringify([
      this.catalogSignature(),
      this.resolvedComponentKey(),
      target?.['id'] ?? null,
      this.resetKey(),
    ]);
  });

  /**
   * `jsonFieldErrors` tracks invalid per-property JSON edits keyed by property path,
   * automatically resetting to an empty `Map` whenever the component context identity changes.
   */
  protected readonly jsonFieldErrors: WritableSignal<ReadonlyMap<string, JsonFieldError>> =
    linkedSignal({
      source: this.contextIdentity,
      computation: (): ReadonlyMap<string, JsonFieldError> => new Map(),
    });

  /**
   * Latest status or validation message emitted by the editor, resetting when the
   * component context identity changes.
   */
  protected readonly inlineStatusMessage: WritableSignal<string> = linkedSignal({
    source: this.contextIdentity,
    computation: () => '',
  });

  /** Type and optional id of the active component for the optional header. */
  protected readonly componentHeader: Signal<{type: string; id: string | null} | null> = computed(
    () =>
      this.component()
        ? {type: this.resolvedComponentKey() ?? '?', id: this.resolvedComponentId()}
        : null,
  );

  private readonly pendingCommit$ = new Subject<Record<string, unknown>>();

  /** Uncommitted debounced text/number edit awaiting its 300ms timer or input blur. */
  private readonly pendingCommit: WritableSignal<Record<string, unknown> | null> = linkedSignal({
    source: () => [this.component(), this.contextIdentity(), this.disabled()] as const,
    computation: (): Record<string, unknown> | null => null,
  });

  /**
   * Latest emitted component record awaiting the next change-detection pass so a sibling
   * control triggered in the same frame (e.g. blur + click) doesn't overwrite a flushed edit.
   */
  private readonly lastCommitted: WritableSignal<Record<string, unknown> | null> = linkedSignal({
    source: () => [this.component(), this.contextIdentity(), this.disabled()] as const,
    computation: (): Record<string, unknown> | null => null,
  });

  /**
   * Component record read by edit mutations: layers any in-flight debounced or just-committed
   * edit on top of `component()` so discrete controls or sibling fields don't lose keystrokes.
   */
  private readonly activeComponent = computed(
    () => this.pendingCommit() ?? this.lastCommitted() ?? this.component(),
  );

  /**
   * Every catalog property of the selected component except its identity and constants.
   */
  protected readonly editableProperties: Signal<EditableProperty[]> = computed(() => {
    const target = this.component();
    const resolved = this.activeCatalogResolver();
    if (!target || !resolved) {
      return [];
    }
    const schemas = this.selectedComponentSchemas();
    const {common} = resolved;
    const properties = this.resolvedProperties().flatMap(prop => {
      if (prop.name === 'id' || prop.name === 'component' || isPrototypePollutionKey(prop.name)) {
        return [];
      }
      const schema = Object.hasOwn(schemas, prop.name) ? schemas[prop.name] : undefined;
      if (schema?.['const'] !== undefined) {
        return [];
      }
      const value = Object.hasOwn(target, prop.name) ? target[prop.name] : undefined;
      const control = resolvePropertyControl(schema, value);
      return [
        {
          name: prop.name,
          required: prop.required,
          control,
          kind: control.kind,
          value,
          note: describeUneditableValue(value, control),
          common: !prop.required && common.has(prop.name),
          firstCommon: false,
        },
      ];
    });
    // Required properties first, then the component's own, then the shared ones.
    const rank = (prop: EditableProperty) => (prop.required ? 0 : prop.common ? 2 : 1);
    const sorted = properties
      .map((prop, index) => ({prop, index}))
      .sort((a, b) => rank(a.prop) - rank(b.prop) || a.index - b.index)
      .map(({prop}) => prop);
    const firstCommon = sorted.findIndex(prop => prop.common);
    return sorted.map((prop, index) =>
      index === firstCommon ? {...prop, firstCommon: true} : prop,
    );
  });

  constructor() {
    this.pendingCommit$
      .pipe(debounceTime(TEXT_INPUT_DEBOUNCE_MS), takeUntilDestroyed())
      .subscribe(updatedComponent => {
        if (this.pendingCommit() === updatedComponent) {
          this.commitPending(updatedComponent);
        }
      });
  }

  /**
   * Clears any pending inline JSON field validation errors, status feedback, and debounced edits.
   */
  clearErrors(): void {
    this.pendingCommit.set(null);
    this.lastCommitted.set(null);
    this.jsonFieldErrors.set(new Map());
    this.setStatusMessage('');
  }

  /**
   * Emits any pending debounced text/number edit immediately (for example on input blur).
   */
  protected flushPendingCommit(): void {
    const pending = this.pendingCommit();
    if (pending) {
      this.commitPending(pending);
    }
  }

  private commitPending(updatedComponent: Record<string, unknown>) {
    this.pendingCommit.set(null);
    const baseline = this.lastCommitted() ?? this.component();
    if (!baseline || stableStringify(updatedComponent) === stableStringify(baseline)) {
      return;
    }
    this.emitComponentChange(updatedComponent);
  }

  private emitComponentChange(updatedComponent: Record<string, unknown>) {
    this.lastCommitted.set(updatedComponent);
    this.componentChange.emit(updatedComponent);
    afterNextRender(
      () => {
        if (this.lastCommitted() === updatedComponent) {
          this.lastCommitted.set(null);
        }
      },
      {injector: this.injector},
    );
  }

  /**
   * Property names every component in the catalog declares.
   */
  private commonPropertyNames(resolver: CatalogSchemaResolver, catalog: Catalog): Set<string> {
    const names = Object.keys(catalog.components ?? {});
    if (names.length < 2) {
      return new Set();
    }
    const [first, ...rest] = names.map(
      name => new Set(Object.keys(resolver.resolveComponentPropertiesSchema(name))),
    );
    return new Set([...first].filter(prop => rest.every(set => set.has(prop))));
  }

  /**
   * Returns the array's elements for `@for` if it is set in the sample, or an empty
   * list when an optional array property is unset (`undefined`).
   */
  protected ensureArray(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
  }

  protected getObjectField(value: unknown, key: string): unknown {
    return value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      !isPrototypePollutionKey(key) &&
      Object.hasOwn(value, key)
      ? (value as Record<string, unknown>)[key]
      : undefined;
  }

  protected appendPath(path: PropertyPath, segment: string | number): PropertyPath {
    return [...path, segment];
  }

  /**
   * Removes an optional property via its remove button and restores focus to the row's control.
   */
  protected removeProperty(name: string): void {
    const target = this.activeComponent();
    if (!target || this.disabled() || isPrototypePollutionKey(name)) {
      return;
    }
    this.editProperty(name, undefined);
    this.scheduleFocusRestore(() => {
      const rendered = this.component();
      if (!rendered || (Object.hasOwn(rendered, name) && rendered[name] !== undefined)) {
        return;
      }
      const row = this.findElementByAttr('.property-row', 'data-property-row', name);
      const focusable = row?.querySelector(
        '.property-control input:not(:disabled), .property-control select:not(:disabled), .property-control textarea:not(:disabled), .property-control button:not(:disabled):not([aria-disabled="true"])',
      );
      if (focusable instanceof HTMLElement) {
        focusable.focus();
      }
    });
  }

  /**
   * Sets one property on the target component, or removes it when value is undefined.
   */
  protected editProperty(name: string, value: unknown, options: EditOptions = {}): string | null {
    const {emitStatus = true, debounce = false} = options;
    const target = this.activeComponent();
    if (!target || this.disabled() || isPrototypePollutionKey(name)) {
      return null;
    }
    if (value === undefined) {
      this.jsonFieldErrors.update(
        errors =>
          new Map([...errors].filter(([key]) => key !== name && !key.startsWith(`${name}.`))),
      );
    }
    this.setStatusMessage('');
    const schemas = this.selectedComponentSchemas();
    const schema = Object.hasOwn(schemas, name) ? schemas[name] : undefined;
    if (value !== undefined && schema && !matchesSimpleSchema(value, schema)) {
      if (debounce) {
        this.pendingCommit.set(null);
      }
      const componentId = this.resolvedComponentId() ?? this.resolvedComponentKey() ?? 'target';
      const reason = `"${name}" on "${componentId}" does not match its catalog property type or choices.`;
      if (emitStatus) {
        this.setStatusMessage(`${reason} Preview keeps its previous value.`);
      }
      return reason;
    }
    let updatedComponent: Record<string, unknown>;
    if (value !== undefined) {
      updatedComponent = {...target, [name]: value};
    } else {
      const {[name]: _removed, ...rest} = target;
      updatedComponent = rest;
    }
    if (debounce) {
      this.pendingCommit.set(updatedComponent);
      this.pendingCommit$.next(updatedComponent);
    } else {
      this.pendingCommit.set(null);
      this.emitComponentChange(updatedComponent);
    }
    return null;
  }

  /**
   * Updates a top-level or nested property at `path`.
   */
  protected editAtPath(
    path: PropertyPath,
    value: unknown,
    options: EditOptions = {},
  ): string | null {
    if (
      path.length === 0 ||
      path.some(segment => typeof segment === 'string' && isPrototypePollutionKey(segment))
    ) {
      return null;
    }
    const [rootName, ...rest] = path;
    if (typeof rootName !== 'string') {
      return null;
    }
    if (rest.length === 0) {
      return this.editProperty(rootName, value, options);
    }
    const active = this.activeComponent();
    const currentRoot = active && Object.hasOwn(active, rootName) ? active[rootName] : undefined;
    const topProp = this.editableProperties().find(prop => prop.name === rootName);
    const updatedRoot = setDeepPropertyValue(currentRoot, rest, value, {
      control: topProp?.control,
      required: topProp?.required ?? false,
    });
    return this.editProperty(rootName, updatedRoot, options);
  }

  /**
   * Empty optional text removes the property; required text may be empty.
   */
  protected editTextAtPath(path: PropertyPath, value: string, required: boolean): void {
    this.editAtPath(path, value === '' && !required ? undefined : value, {debounce: true});
  }

  /**
   * Empty optional numbers remove the property; a required number keeps its value.
   */
  protected editNumberAtPath(
    path: PropertyPath,
    value: number | null,
    required: boolean,
    label: string,
  ): void {
    if (!this.component() || this.disabled()) {
      return;
    }
    if (value !== null && Number.isFinite(value)) {
      this.editAtPath(path, value, {debounce: true});
    } else if (!required) {
      this.editAtPath(path, undefined, {debounce: true});
    } else {
      this.pendingCommit.set(null);
      this.setStatusMessage(`Enter a number for ${label}. Preview keeps its previous value.`);
    }
  }

  private setStatusMessage(message: string): void {
    this.inlineStatusMessage.set(message);
    this.statusMessage.emit(message);
  }

  /**
   * Parses a structured JSON property; invalid JSON stays in its field and leaves the draft alone.
   */
  protected editJsonAtPath(
    path: PropertyPath,
    pathKey: string,
    required: boolean,
    label: string,
    text: string,
  ): void {
    if (!this.component() || this.disabled()) {
      return;
    }
    const setError = (message: string) => {
      this.jsonFieldErrors.update(errors => new Map(errors).set(pathKey, {text, message}));
    };
    let value: unknown;
    if (!text.trim()) {
      if (required) {
        this.setStatusMessage('');
        setError(`${label} is required.`);
        return;
      }
      value = undefined;
    } else {
      try {
        value = stripPrototypePollutionKeys(JSON.parse(text));
      } catch {
        this.setStatusMessage('');
        setError('Invalid JSON. The example keeps its previous value.');
        return;
      }
    }
    const error = this.editAtPath(path, value, {emitStatus: false});
    if (error) {
      setError(`${error} The example keeps its previous value.`);
      return;
    }
    this.jsonFieldErrors.update(errors => {
      const next = new Map(errors);
      next.delete(pathKey);
      return next;
    });
  }

  /**
   * Adds an entry to an array property: duplicates the latest entry if non-empty, or creates
   * a brand-new item based on the array's item control type when empty.
   */
  protected addArrayItem(path: PropertyPath, itemControl: PropertyControl | undefined): void {
    const current = this.getValueAtPath(path);
    const items = Array.isArray(current) ? current : [];
    const nextItem =
      items.length > 0
        ? stripPrototypePollutionKeys(items[items.length - 1])
        : createDefaultPropertyValue(itemControl);
    this.editAtPath(path, [...items, nextItem]);
  }

  /**
   * Deletes the item at `index` from the array at `path` and restores focus when the deleted
   * item's button unmounts.
   */
  protected removeArrayItem(path: PropertyPath, index: number): void {
    if (this.disabled()) {
      return;
    }
    const current = this.getValueAtPath(path);
    if (!Array.isArray(current) || index < 0 || index >= current.length) {
      return;
    }
    const renderedBefore = this.getValueAtPath(path, this.component());
    const renderedLengthBefore = Array.isArray(renderedBefore) ? renderedBefore.length : 0;
    const pathKey = path.map(String).join('.');
    const prefix = `${pathKey}.`;
    this.jsonFieldErrors.update(
      errors => new Map([...errors].filter(([key]) => !key.startsWith(prefix))),
    );
    const error = this.editAtPath(
      path,
      current.filter((_, idx) => idx !== index),
    );
    if (error) {
      return;
    }
    this.scheduleFocusRestore(() => {
      const renderedAfter = this.getValueAtPath(path, this.component());
      if (renderedAfter !== undefined && !Array.isArray(renderedAfter)) {
        return;
      }
      const remainingCount = Array.isArray(renderedAfter) ? renderedAfter.length : 0;
      if (remainingCount >= renderedLengthBefore) {
        return;
      }
      const target =
        remainingCount > 0
          ? this.findElementByAttr(
              '.delete-array-item',
              'data-delete-array-item',
              `${pathKey}.${Math.min(index, remainingCount - 1)}`,
            )
          : this.findElementByAttr('.add-array-item', 'data-add-array-item', pathKey);
      if (target instanceof HTMLButtonElement && !target.disabled) {
        target.focus();
      }
    });
  }

  private scheduleFocusRestore(restore: () => void): void {
    const expectedContext = this.contextIdentity();
    this.pendingFocusRef?.destroy();
    this.pendingFocusRef = afterNextRender(
      () => {
        this.pendingFocusRef = null;
        if (this.disabled() || this.contextIdentity() !== expectedContext) {
          return;
        }
        restore();
      },
      {injector: this.injector},
    );
  }

  private findElementByAttr(selector: string, attr: string, value: string): HTMLElement | null {
    for (const element of this.elementRef.nativeElement.querySelectorAll(selector)) {
      if (element instanceof HTMLElement && element.getAttribute(attr) === value) {
        return element;
      }
    }
    return null;
  }

  /**
   * Deep-gets a value from the editable component by the property path.
   */
  private getValueAtPath(path: PropertyPath, root: unknown = this.activeComponent()): unknown {
    let current = root;
    for (const segment of path) {
      if (typeof segment === 'number') {
        if (!Array.isArray(current)) {
          return undefined;
        }
        current = current[segment];
      } else {
        if (
          current === null ||
          typeof current !== 'object' ||
          Array.isArray(current) ||
          isPrototypePollutionKey(segment) ||
          !Object.hasOwn(current, segment)
        ) {
          return undefined;
        }
        current = (current as Record<string, unknown>)[segment];
      }
    }
    return current;
  }
}
