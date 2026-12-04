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

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {
  COMPONENT_ID_ATTRIBUTE,
  ComponentInspector,
  SURFACE_ID_ATTRIBUTE,
} from './component-inspector';

function host(surfaceId: string, componentId: string, ...children: Element[]): HTMLElement {
  const element = document.createElement('a2ui-host');
  element.setAttribute(SURFACE_ID_ATTRIBUTE, surfaceId);
  element.setAttribute(COMPONENT_ID_ATTRIBUTE, componentId);
  element.append(...children);
  return element;
}

function overlays(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-a2ui-inspector-overlay] > div'));
}

function overlayRect(overlay: HTMLElement) {
  const {left, top, width, height} = overlay.style;
  return {left, top, width, height};
}

describe('ComponentInspector', () => {
  let inspector: ComponentInspector;

  beforeEach(() => {
    inspector = new ComponentInspector();
  });

  afterEach(() => {
    inspector.stop();
    document.body.textContent = '';
    vi.restoreAllMocks();
  });

  it('outlines and clears the instances of a component', () => {
    const text = document.createElement('my-text');
    vi.spyOn(text, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 30, 40));
    document.body.append(host('s1', 'root', text), host('s1', 'other'));

    inspector.highlight({surfaceId: 's1', componentId: 'root', label: 'Text #root'});

    const [overlay, ...rest] = overlays();
    expect(rest).toHaveLength(0);
    expect(overlayRect(overlay)).toEqual({
      left: '10px',
      top: '20px',
      width: '30px',
      height: '40px',
    });
    expect(overlay.textContent).toBe('Text #root');

    inspector.highlight({surfaceId: 's1', componentId: null});
    expect(overlays()).toHaveLength(0);
  });

  it('outlines every rendered instance of a component in the matching surface only', () => {
    const itemA = document.createElement('my-text');
    const itemB = document.createElement('my-text');
    const otherSurfaceItem = document.createElement('my-text');
    vi.spyOn(itemA, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 20, 100, 24));
    vi.spyOn(itemB, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 50, 100, 24));
    vi.spyOn(otherSurfaceItem, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 80, 100, 24),
    );
    document.body.append(
      host('s1', 'item', itemA),
      host('s1', 'item', itemB),
      host('s2', 'item', otherSurfaceItem),
    );

    inspector.highlight({surfaceId: 's1', componentId: 'item'});

    expect(overlays().map(el => el.style.top)).toEqual(['20px', '50px']);
  });

  it('computes the union bounding box of descendants for display: contents hosts', () => {
    const first = document.createElement('span');
    const second = document.createElement('span');
    vi.spyOn(first, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 30, 10));
    vi.spyOn(second, 'getBoundingClientRect').mockReturnValue(new DOMRect(25, 35, 50, 15));
    const hostEl = host('s1', 'group', first, second);
    hostEl.style.display = 'contents';
    vi.spyOn(hostEl, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 0, 0));
    document.body.append(hostEl);

    inspector.highlight({surfaceId: 's1', componentId: 'group'});

    const [overlay] = overlays();
    // x: [10..40] U [25..75] = 65px wide; y: [20..30] U [35..50] = 30px tall.
    expect(overlayRect(overlay)).toEqual({
      left: '10px',
      top: '20px',
      width: '65px',
      height: '30px',
    });
  });

  it('repositions overlays on scroll and resize while started and cleans up on stop', () => {
    const text = document.createElement('my-text');
    let currentRect = new DOMRect(10, 40, 30, 20);
    vi.spyOn(text, 'getBoundingClientRect').mockImplementation(() => currentRect);
    document.body.append(host('s1', 'root', text));

    inspector.start();
    inspector.highlight({surfaceId: 's1', componentId: 'root'});
    expect(overlays()[0].style.top).toBe('40px');

    currentRect = new DOMRect(10, 15, 30, 20);
    window.dispatchEvent(new Event('scroll'));
    expect(overlays()[0].style.top).toBe('15px');

    currentRect = new DOMRect(25, 30, 50, 20);
    window.dispatchEvent(new Event('resize'));
    expect([overlays()[0].style.left, overlays()[0].style.width]).toEqual(['25px', '50px']);

    inspector.stop();
    expect(document.querySelector('[data-a2ui-inspector-overlay]')).toBeNull();
  });

  it('places the label above the overlay when there is top clearance', () => {
    const lowerItem = document.createElement('my-text');
    vi.spyOn(lowerItem, 'getBoundingClientRect').mockReturnValue(new DOMRect(8, 40, 120, 24));
    document.body.append(host('s1', 'lower', lowerItem));

    inspector.highlight({surfaceId: 's1', componentId: 'lower', label: 'Text #lower'});

    const label = overlays()[0].firstElementChild as HTMLElement;
    expect(label.style.bottom).toBe('100%');
    expect(label.style.top).toBe('');
  });

  it('places the label inside the top edge when the host is near the top of the viewport', () => {
    const topItem = document.createElement('my-text');
    vi.spyOn(topItem, 'getBoundingClientRect').mockReturnValue(new DOMRect(8, 4, 120, 24));
    document.body.append(host('s1', 'top', topItem));

    inspector.highlight({surfaceId: 's1', componentId: 'top', label: 'Column #top'});

    const label = overlays()[0].firstElementChild as HTMLElement;
    expect(label.style.top).toBe('0px');
    expect(label.style.bottom).toBe('');
  });

  it('hides overlays on clearOverlays and restores them at updated bounds on refresh', () => {
    const text = document.createElement('my-text');
    let currentRect = new DOMRect(10, 40, 30, 20);
    vi.spyOn(text, 'getBoundingClientRect').mockImplementation(() => currentRect);
    document.body.append(host('s1', 'root', text));

    inspector.highlight({surfaceId: 's1', componentId: 'root', label: 'Text #root'});
    expect(overlays()).toHaveLength(1);

    inspector.clearOverlays();
    expect(overlays()).toHaveLength(0);

    currentRect = new DOMRect(20, 60, 40, 25);
    inspector.refresh();
    expect(overlays()).toHaveLength(1);
    expect([overlays()[0].style.left, overlays()[0].style.top]).toEqual(['20px', '60px']);
  });

  it('descends into a display: inline host wrapping a block child', () => {
    const cardHost = document.createElement('a2ui-v09-card');
    cardHost.style.display = 'inline';
    // Browser inline continuation around a block child has width 0 and line-box height > 0.
    vi.spyOn(cardHost, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 0, 18));
    const cardBox = document.createElement('div');
    cardBox.style.display = 'block';
    vi.spyOn(cardBox, 'getBoundingClientRect').mockReturnValue(new DOMRect(16, 24, 240, 120));
    cardHost.append(cardBox);
    document.body.append(host('s1', 'card', cardHost));

    inspector.highlight({surfaceId: 's1', componentId: 'card'});

    expect(overlayRect(overlays()[0])).toEqual({
      left: '16px',
      top: '24px',
      width: '240px',
      height: '120px',
    });
  });

  it('unions a display: inline host with a taller inline-block child', () => {
    const buttonHost = document.createElement('a2ui-v09-button');
    buttonHost.style.display = 'inline';
    vi.spyOn(buttonHost, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 32, 100, 18));
    const button = document.createElement('button');
    button.style.display = 'inline-block';
    vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 24, 100, 36));
    buttonHost.append(button);
    document.body.append(host('s1', 'btn', buttonHost));

    inspector.highlight({surfaceId: 's1', componentId: 'btn'});

    expect(overlayRect(overlays()[0])).toEqual({
      left: '20px',
      top: '24px',
      width: '100px',
      height: '36px',
    });
  });

  it('marks the overlay container aria-hidden and out of document flow', () => {
    const text = document.createElement('my-text');
    vi.spyOn(text, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 30, 40));
    document.body.append(host('s1', 'root', text));

    inspector.highlight({surfaceId: 's1', componentId: 'root', label: 'Text #root'});

    const container = document.querySelector<HTMLElement>('[data-a2ui-inspector-overlay]')!;
    expect(container.getAttribute('aria-hidden')).toBe('true');
    expect(container.style.position).toBe('fixed');
    expect(container.style.pointerEvents).toBe('none');
  });

  it('pins the label to the visible top edge when scrolled partially above the viewport', () => {
    const scrolledTall = document.createElement('div');
    vi.spyOn(scrolledTall, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(10, -120, 300, 400),
    );
    document.body.append(host('s1', 'tall', scrolledTall));

    inspector.highlight({surfaceId: 's1', componentId: 'tall', label: 'Column #tall'});

    const label = overlays()[0].firstElementChild as HTMLElement;
    expect(label.style.top).toBe('120px');
    expect(label.style.left).toBe('0px');
  });

  it('right-aligns the label when the host starts in the right half of the viewport', () => {
    const rightSide = document.createElement('button');
    vi.spyOn(rightSide, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(window.innerWidth - 60, 40, 48, 32),
    );
    document.body.append(host('s1', 'right', rightSide));

    inspector.highlight({surfaceId: 's1', componentId: 'right', label: 'Button #right'});

    const label = overlays()[0].firstElementChild as HTMLElement;
    expect(label.style.right).toBe('-2px');
    expect(label.style.left).toBe('');
    expect(label.style.bottom).toBe('100%');
  });

  it('falls back to element bounds when getComputedStyle returns null', () => {
    const text = document.createElement('my-text');
    vi.spyOn(text, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 30, 40));
    vi.spyOn(window, 'getComputedStyle').mockReturnValue(null as unknown as CSSStyleDeclaration);
    document.body.append(host('s1', 'root', text));

    inspector.highlight({surfaceId: 's1', componentId: 'root'});

    expect(overlayRect(overlays()[0])).toEqual({
      left: '10px',
      top: '20px',
      width: '30px',
      height: '40px',
    });
  });
});
