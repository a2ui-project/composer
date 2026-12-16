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
import type {RenderA2uiItem, ThemePreference} from './bridge-message.js';

/**
 * A lightweight, framework-agnostic representation of an observable data model stream.
 * Enables subscribing to reactive updates on component value states.
 */
export declare interface DataModelObservable {
  /**
   * Subscribes a callback function to be notified of data model updates.
   *
   * @param path The nested object path to observe (empty string for the root model).
   * @param cb The callback executed with the updated data model value payload.
   * @return A subscription handle exposing an unsubscribe cleanup method.
   */
  subscribe(path: string, cb: (val: unknown) => void): {unsubscribe(): void};
}

/**
 * Represents an active component surface instance rendered within a sandbox container.
 */
export declare interface SurfaceInstance {
  /** The unique identifier of the surface, corresponding to a Composer surface layout. */
  id: string;
  /** The reactive data model observable facilitating component value synchronization. */
  dataModel: DataModelObservable;
}

/**
 * A framework-agnostic structural interface representing a collection or group of rendering surfaces.
 */
export declare interface SurfaceGroupLike {
  /** An observable stream emitting notifications when a new surface instance is created. */
  onSurfaceCreated: {
    /**
     * Subscribes a callback to listen to new surface creation events.
     *
     * @param cb The callback executed with the newly created surface instance.
     * @return A subscription handle exposing an unsubscribe cleanup method.
     */
    subscribe(cb: (surface: SurfaceInstance) => void): {unsubscribe(): void};
  };
}

/** Represents a usage sample for a component, including its UI tree and optional data model. */
export declare interface ComponentUsage {
  /** The component tree definition array. */
  usage: Record<string, unknown>[];
  /** Optional initial data model state for the surface. */
  data?: Record<string, unknown>;
}

/** A record mapping component names to their usage definition. */
export type ComponentUsages = Record<string, ComponentUsage>;

/**
 * Represents a single named demo the renderer can serve over the Preview Bridge.
 *
 * NOTE: Declared as a `declare interface` so `tsickle` generates compiler externs
 * definitions for JSCompiler (Closure Compiler), preventing property renaming across frame boundaries.
 */
export declare interface Demo {
  /** The unique identifier of the demo. */
  id: string;
  /** The display name of the demo. */
  name: string;
  /** A short description of the demo. */
  description: string;
  /** The array of A2UI layout commands used to render the demo. */
  a2ui: RenderA2uiItem[];
}

/** Configuration and lifecycle callbacks for attaching a renderer. */
export declare interface RendererConfig {
  /** The reactive surface group model to connect for data synchronization. */
  surfaceGroup: SurfaceGroupLike;
  /**
   * Invoked with the dynamic surfaceId when a new surface layout is built.
   *
   * Surface-scoped highlighting via `data-a2ui-id` assumes the renderer displays only the single
   * surface passed here; newest-surface and multi-surface renderers are not disambiguated until
   * surface containers carry a surface marker.
   */
  onSurfaceReady: (surfaceId: string) => void;
  /**
   * Called once after the first root component of a new or reset surface is
   * processed; the returned promise resolves when the framework has committed
   * that content to the DOM. Once that content has also settled (webfonts and
   * images loaded, dimensions unchanged for a quiet period; see
   * content-settle.ts), the bridge reports `contentReady: true` with the next
   * SURFACE_RESIZE. Renderers without this hook report dimensions only.
   */
  onInitialRender?: () => Promise<void>;
  /** Invoked when the surface needs to unmount or reset. */
  onSurfaceCleared?: () => void;
  /** A preloaded in-memory component/layout catalog payload definition. */
  catalogJson?: unknown;
  /** A preloaded in-memory component/layout catalog payload definition (legacy). */
  catalog?: unknown;
  /** Preloaded catalog list, Catalog instance(s), or catalog factory (v1.0 / multi-catalog). */
  catalogs?: unknown;
  /** Invoked when a dynamic catalog URN ID is resolved. */
  onCatalogResolved?: (catalogId: string) => void;
  /** Invoked when the theme preference changes. */
  onThemeChange?: (theme: ThemePreference) => void;
  /** Optional callback to retrieve component usage samples. */
  getComponentUsages?: () => Promise<ComponentUsages>;
  /** Optional callback to retrieve the renderer's demos. */
  getDemos?: () => Promise<Demo[]>;
  /** Invoked with rendering errors (or null when cleared). */
  onError?: (error: Error | null) => void;
}

/** A subscription handle to detach a renderer and clean up connections. */
export declare interface SurfaceStateSubscription {
  /** Unsubscribes the renderer and cleans up all active bridge bindings. */
  unsubscribe(): void;
}
