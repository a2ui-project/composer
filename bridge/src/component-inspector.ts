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

/**
 * DOM attribute holding the A2UI component id on the element hosting a
 * rendered A2UI component instance.
 *
 * Renderers opt into component highlighting by setting this attribute on the
 * element wrapping each rendered A2UI component.
 */
export const COMPONENT_ID_ATTRIBUTE = 'data-a2ui-id';

/** Target component to outline in the active rendered surface. */
export interface ComponentHighlightTarget {
  readonly componentId: string | null;
  readonly label?: string;
}

/** Attribute marking the inspector's own (highlight overlay) elements. */
const OVERLAY_ATTRIBUTE = 'data-a2ui-inspector-overlay';

/** Minimum clearance above an overlay needed to render the label badge outside its top edge. */
const LABEL_TOP_CLEARANCE_PX = 18;

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Renderer-side implementation of the preview bridge's `HIGHLIGHT_COMPONENT`
 * message: outlines the rendered instances of a component on request.
 *
 * It is framework agnostic: rendered A2UI components are found in the DOM via
 * {@link COMPONENT_ID_ATTRIBUTE} after `PreviewBridge` verifies the requested
 * surface matches the rendered surface. Renderers that do not mark their hosts
 * simply match no elements.
 */
export class ComponentInspector {
  private overlayContainer: HTMLElement | null = null;
  private lastHighlight: ComponentHighlightTarget | null = null;
  private repositionListener?: () => void;
  private pendingRefreshFrame?: number;
  private readonly shadowScrollRoots = new Set<ShadowRoot>();

  /** Starts listening for scroll and resize events to keep highlights aligned. */
  start(): void {
    if (this.repositionListener || typeof window === 'undefined') return;
    this.repositionListener = () => this.scheduleRefresh();
    window.addEventListener('scroll', this.repositionListener, true);
    window.addEventListener('resize', this.repositionListener);
    this.refresh();
  }

  /** Stops listening and clears and removes any highlight overlay. */
  stop(): void {
    this.clearHighlight();
    if (this.repositionListener && typeof window !== 'undefined') {
      window.removeEventListener('scroll', this.repositionListener, true);
      window.removeEventListener('resize', this.repositionListener);
      this.repositionListener = undefined;
    }
    this.overlayContainer?.remove();
    this.overlayContainer = null;
  }

  /**
   * Outlines every rendered instance of the target component, or clears
   * the outline if it has no component id. When `options.defer` is true,
   * stores the target without querying the DOM so a later `refresh()` or
   * `scheduleRefresh()` draws it after layout settles.
   */
  highlight(target: ComponentHighlightTarget, options?: {defer?: boolean}): void {
    const {componentId, label} = target;
    if (!componentId?.trim()) {
      this.clearHighlight();
      return;
    }
    this.lastHighlight = target;
    if (options?.defer) return;
    if (typeof document === 'undefined' || !document.body) {
      this.clearOverlays();
      return;
    }
    this.cancelScheduledRefresh();

    // Read all matching hosts and bounds before mutating overlay DOM to avoid layout thrashing.
    const hosts = collectMatchingHosts(document.body, componentId);
    const rects = hosts.map(boundsOf).filter((rect): rect is Rect => rect !== null);
    const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 0;

    this.clearShadowScrollListeners();
    this.attachShadowScrollListeners(hosts);
    if (rects.length === 0) {
      this.overlayContainer?.replaceChildren();
      return;
    }
    this.ensureOverlayContainer().replaceChildren(
      ...rects.map(rect => this.createOverlay(rect, label, viewportWidth)),
    );
  }

  /** Recomputes overlay boxes for the active highlight, if any. */
  refresh(): void {
    if (this.lastHighlight) this.highlight(this.lastHighlight);
  }

  /** Coalesces overlay refreshes onto the next animation frame. */
  scheduleRefresh(): void {
    if (!this.lastHighlight || this.pendingRefreshFrame !== undefined) return;
    if (typeof requestAnimationFrame !== 'function') {
      this.refresh();
      return;
    }
    this.pendingRefreshFrame = requestAnimationFrame(() => {
      this.pendingRefreshFrame = undefined;
      this.refresh();
    });
  }

  /** Removes any rendered overlay elements without clearing the active highlight target. */
  clearOverlays(): void {
    this.cancelScheduledRefresh();
    this.clearShadowScrollListeners();
    this.overlayContainer?.replaceChildren();
  }

  /** Removes any highlight outline and clears the active highlight target. */
  clearHighlight(): void {
    this.lastHighlight = null;
    this.clearOverlays();
  }

  private ensureOverlayContainer(): HTMLElement {
    if (!this.overlayContainer || !this.overlayContainer.isConnected) {
      this.overlayContainer = document.createElement('div');
      this.overlayContainer.setAttribute(OVERLAY_ATTRIBUTE, '');
      this.overlayContainer.setAttribute('aria-hidden', 'true');
      Object.assign(this.overlayContainer.style, {
        all: 'initial',
        position: 'fixed',
        top: '0',
        left: '0',
        width: '0',
        height: '0',
        pointerEvents: 'none',
        // Below sandbox .error-overlay (9999) and #a2ui-blocking-overlay (999999).
        zIndex: '9998',
      });
      (document.documentElement ?? document.body).appendChild(this.overlayContainer);
    }
    return this.overlayContainer;
  }

  private createOverlay(rect: Rect, label: string | undefined, viewportWidth: number): HTMLElement {
    const overlay = document.createElement('div');
    Object.assign(overlay.style, {
      all: 'initial',
      position: 'fixed',
      pointerEvents: 'none',
      boxSizing: 'border-box',
      border: '2px solid #1a73e8',
      boxShadow: '0 0 0 1px #ffffff, inset 0 0 0 1px #ffffff',
      background: 'rgba(26, 115, 232, 0.12)',
      borderRadius: '2px',
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${rect.right - rect.left}px`,
      height: `${rect.bottom - rect.top}px`,
    });
    if (label) {
      const labelElement = document.createElement('div');
      labelElement.textContent = label;
      const fitsAbove = rect.top >= LABEL_TOP_CLEARANCE_PX;
      const alignRight = viewportWidth > 0 && rect.left > viewportWidth / 2;
      const edgeOffset = fitsAbove ? '-2px' : '0';
      const insideTop = rect.top < 0 && rect.bottom > 0 ? `${Math.ceil(-rect.top)}px` : '0';
      Object.assign(labelElement.style, {
        all: 'initial',
        direction: 'ltr',
        pointerEvents: 'none',
        boxSizing: 'border-box',
        position: 'absolute',
        ...(alignRight ? {right: edgeOffset} : {left: edgeOffset}),
        ...(fitsAbove
          ? {bottom: '100%', borderRadius: '2px 2px 0 0'}
          : {top: insideTop, borderRadius: alignRight ? '0 0 0 2px' : '0 0 2px 0'}),
        maxWidth: 'calc(100vw - 8px)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        font: '500 11px/1.45 Roboto, sans-serif',
        color: '#ffffff',
        background: '#1a73e8',
        border: '1px solid transparent',
        padding: '0 4px',
      });
      overlay.appendChild(labelElement);
    }
    return overlay;
  }

  private cancelScheduledRefresh(): void {
    if (this.pendingRefreshFrame !== undefined && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.pendingRefreshFrame);
    }
    this.pendingRefreshFrame = undefined;
  }

  private attachShadowScrollListeners(hosts: readonly Element[]): void {
    if (!this.repositionListener || typeof ShadowRoot === 'undefined') return;
    for (const host of hosts) {
      let node: Node | null = host;
      while (node) {
        if (node instanceof ShadowRoot) {
          if (this.shadowScrollRoots.has(node)) break;
          node.addEventListener('scroll', this.repositionListener, true);
          this.shadowScrollRoots.add(node);
          node = node.host;
        } else if (node instanceof Element && node.assignedSlot) {
          node = node.assignedSlot;
        } else {
          node = node.parentNode;
        }
      }
    }
  }

  private clearShadowScrollListeners(): void {
    if (this.repositionListener) {
      for (const root of this.shadowScrollRoots) {
        root.removeEventListener('scroll', this.repositionListener, true);
      }
    }
    this.shadowScrollRoots.clear();
  }
}

/**
 * Collects elements matching `componentId` across `root` and any nested open
 * Shadow DOM trees, skipping the inspector's own overlay container and nested
 * elements carrying the same id inside an already-matched host.
 */
function collectMatchingHosts(
  root: ParentNode,
  componentId: string,
  out: Element[] = [],
): Element[] {
  for (let el = root.firstElementChild; el; el = el.nextElementSibling) {
    if (el.hasAttribute(OVERLAY_ATTRIBUTE)) continue;
    if (el.getAttribute(COMPONENT_ID_ATTRIBUTE) === componentId) {
      out.push(el);
      continue;
    }
    if (el.shadowRoot) {
      collectMatchingHosts(el.shadowRoot, componentId, out);
    }
    if (el.firstElementChild) {
      collectMatchingHosts(el, componentId, out);
    }
  }
  return out;
}

/**
 * Returns the union of the visible boxes rendered under `element`. Component
 * hosts typically use `display: contents`, and Angular catalog hosts often
 * default to `display: inline` around block or taller `inline-block` children,
 * so this descends into light and open shadow children whenever `element` does
 * not form its own enclosing box.
 */
function boundsOf(element: Element): Rect | null {
  const style = typeof getComputedStyle === 'function' ? getComputedStyle(element) : null;
  const display = style?.display ?? '';
  if (display === 'none') return null;

  const rect = element.getBoundingClientRect();
  const hasArea = rect.width > 0 && rect.height > 0;
  if (hasArea && display !== 'contents' && display !== 'inline') {
    return rect;
  }

  let union: Rect | null = hasArea && display !== 'contents' ? rect : null;
  const children = element.shadowRoot
    ? [...Array.from(element.shadowRoot.children), ...Array.from(element.children)]
    : Array.from(element.children);
  for (const child of children) {
    const childRect = boundsOf(child);
    if (!childRect) continue;
    union = union
      ? {
          left: Math.min(union.left, childRect.left),
          top: Math.min(union.top, childRect.top),
          right: Math.max(union.right, childRect.right),
          bottom: Math.max(union.bottom, childRect.bottom),
        }
      : childRect;
  }
  return union;
}
