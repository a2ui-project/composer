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

import type {HighlightComponentPayload} from './bridge-message';

/**
 * DOM attribute holding the A2UI component id on the element hosting a
 * rendered A2UI component instance.
 *
 * Renderers opt into component highlighting by setting this attribute (and
 * {@link SURFACE_ID_ATTRIBUTE}) on the element wrapping each rendered A2UI
 * component.
 */
export const COMPONENT_ID_ATTRIBUTE = 'data-a2ui-component-id';

/** DOM attribute holding the surface id on an A2UI component host element. */
export const SURFACE_ID_ATTRIBUTE = 'data-a2ui-surface-id';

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
 * {@link COMPONENT_ID_ATTRIBUTE} / {@link SURFACE_ID_ATTRIBUTE}. Renderers that
 * do not mark their hosts simply match no elements.
 */
export class ComponentInspector {
  private overlayContainer: HTMLElement | null = null;
  private lastHighlight: HighlightComponentPayload | null = null;
  private repositionListener?: () => void;

  /** Starts listening for scroll and resize events to keep highlights aligned. */
  start(): void {
    if (this.repositionListener || typeof window === 'undefined') return;
    this.repositionListener = () => this.refresh();
    window.addEventListener('scroll', this.repositionListener, true);
    window.addEventListener('resize', this.repositionListener);
  }

  /** Stops listening and clears and removes any highlight overlay. */
  stop(): void {
    if (this.repositionListener && typeof window !== 'undefined') {
      window.removeEventListener('scroll', this.repositionListener, true);
      window.removeEventListener('resize', this.repositionListener);
      this.repositionListener = undefined;
    }
    this.clearHighlight();
    this.overlayContainer?.remove();
    this.overlayContainer = null;
  }

  /**
   * Outlines every rendered instance of the payload's component, or clears
   * the outline if it has no component.
   */
  highlight(payload: HighlightComponentPayload): void {
    this.clearHighlight();
    const {surfaceId, componentId, label} = payload;
    if (surfaceId == null || componentId == null) return;
    this.lastHighlight = payload;
    if (typeof document === 'undefined' || !document.body) return;
    for (const host of Array.from(document.querySelectorAll(`[${COMPONENT_ID_ATTRIBUTE}]`))) {
      if (
        host.getAttribute(SURFACE_ID_ATTRIBUTE) !== surfaceId ||
        host.getAttribute(COMPONENT_ID_ATTRIBUTE) !== componentId
      ) {
        continue;
      }
      const rect = boundsOf(host);
      if (rect) this.addOverlay(rect, label);
    }
  }

  /** Recomputes overlay boxes for the active highlight, if any. */
  refresh(): void {
    if (this.lastHighlight) this.highlight(this.lastHighlight);
  }

  /** Removes any rendered overlay elements without clearing the active highlight target. */
  clearOverlays(): void {
    if (this.overlayContainer) this.overlayContainer.textContent = '';
  }

  /** Removes any highlight outline and clears the active highlight target. */
  clearHighlight(): void {
    this.lastHighlight = null;
    this.clearOverlays();
  }

  private addOverlay(rect: Rect, label: string | undefined): void {
    if (!this.overlayContainer || !this.overlayContainer.isConnected) {
      this.overlayContainer = document.createElement('div');
      this.overlayContainer.setAttribute(OVERLAY_ATTRIBUTE, '');
      this.overlayContainer.setAttribute('aria-hidden', 'true');
      Object.assign(this.overlayContainer.style, {
        position: 'fixed',
        top: '0',
        left: '0',
        width: '0',
        height: '0',
        pointerEvents: 'none',
        zIndex: '2147483646',
      });
      document.body.appendChild(this.overlayContainer);
    }
    const overlay = document.createElement('div');
    Object.assign(overlay.style, {
      position: 'fixed',
      pointerEvents: 'none',
      boxSizing: 'border-box',
      border: '2px solid #1a73e8',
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
      const alignRight =
        typeof window !== 'undefined' && window.innerWidth > 0 && rect.left > window.innerWidth / 2;
      const edgeOffset = fitsAbove ? '-2px' : '0';
      const insideTop =
        rect.top < 0 && rect.bottom > LABEL_TOP_CLEARANCE_PX ? `${Math.ceil(-rect.top)}px` : '0';
      Object.assign(labelElement.style, {
        position: 'absolute',
        ...(alignRight ? {right: edgeOffset} : {left: edgeOffset}),
        ...(fitsAbove
          ? {bottom: '100%', borderRadius: '2px 2px 0 0'}
          : {top: insideTop, borderRadius: alignRight ? '0 0 0 2px' : '0 0 2px 0'}),
        whiteSpace: 'nowrap',
        font: '500 11px/16px Roboto, sans-serif',
        color: '#ffffff',
        background: '#1a73e8',
        padding: '0 4px',
      });
      overlay.appendChild(labelElement);
    }
    this.overlayContainer.appendChild(overlay);
  }
}

/**
 * The union of the visible boxes rendered under `element`. Component hosts
 * typically use `display: contents`, and Angular catalog hosts often default
 * to `display: inline` around block or taller `inline-block` children, so this
 * descends into children whenever `element` does not form its own enclosing box.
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
  for (const child of Array.from(element.children)) {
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
  return union ?? (rect.width > 0 || rect.height > 0 ? rect : null);
}
