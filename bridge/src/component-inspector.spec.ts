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
import {COMPONENT_ID_ATTRIBUTE, ComponentInspector} from './component-inspector';

function host(componentId: string, ...children: Element[]): HTMLElement {
  const element = document.createElement('a2ui-host');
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
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('outlines and clears the instances of a component', () => {
    const text = document.createElement('my-text');
    vi.spyOn(text, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 30, 40));
    document.body.append(host('root', text), host('other'));

    inspector.highlight({componentId: 'root', label: 'Text #root'});

    const [overlay, ...rest] = overlays();
    expect(rest).toHaveLength(0);
    expect(overlayRect(overlay)).toEqual({
      left: '10px',
      top: '20px',
      width: '30px',
      height: '40px',
    });
    expect(overlay.textContent).toBe('Text #root');

    inspector.highlight({componentId: null});
    expect(overlays()).toHaveLength(0);
  });

  it('outlines every rendered instance of a component', () => {
    const itemA = document.createElement('my-text');
    const itemB = document.createElement('my-text');
    const otherItem = document.createElement('my-text');
    vi.spyOn(itemA, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 20, 100, 24));
    vi.spyOn(itemB, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 50, 100, 24));
    vi.spyOn(otherItem, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 80, 100, 24));
    document.body.append(host('item', itemA), host('item', itemB), host('other', otherItem));

    inspector.highlight({componentId: 'item'});

    expect(overlays().map(el => el.style.top)).toEqual(['20px', '50px']);
  });

  it('does not draw duplicate overlays when a matched host wraps a descendant with the same id', () => {
    const innerButton = document.createElement('button');
    innerButton.setAttribute(COMPONENT_ID_ATTRIBUTE, 'submit');
    vi.spyOn(innerButton, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 80, 32));
    document.body.append(host('submit', innerButton));

    inspector.highlight({componentId: 'submit', label: 'Button #submit'});

    expect(overlays()).toHaveLength(1);
    expect(overlayRect(overlays()[0])).toEqual({
      left: '10px',
      top: '20px',
      width: '80px',
      height: '32px',
    });
  });

  it('computes the union bounding box of descendants for display: contents hosts', () => {
    const first = document.createElement('span');
    const second = document.createElement('span');
    vi.spyOn(first, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 30, 10));
    vi.spyOn(second, 'getBoundingClientRect').mockReturnValue(new DOMRect(25, 35, 50, 15));
    const hostEl = host('group', first, second);
    hostEl.style.display = 'contents';
    vi.spyOn(hostEl, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 0, 0));
    document.body.append(hostEl);

    inspector.highlight({componentId: 'group'});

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
    vi.useFakeTimers();
    const text = document.createElement('my-text');
    let currentRect = new DOMRect(10, 40, 30, 20);
    vi.spyOn(text, 'getBoundingClientRect').mockImplementation(() => currentRect);
    document.body.append(host('root', text));

    inspector.start();
    inspector.highlight({componentId: 'root'});
    expect(overlays()[0].style.top).toBe('40px');

    currentRect = new DOMRect(10, 15, 30, 20);
    window.dispatchEvent(new Event('scroll'));
    vi.advanceTimersToNextFrame();
    expect(overlays()[0].style.top).toBe('15px');

    currentRect = new DOMRect(25, 30, 50, 20);
    window.dispatchEvent(new Event('resize'));
    vi.advanceTimersToNextFrame();
    expect([overlays()[0].style.left, overlays()[0].style.width]).toEqual(['25px', '50px']);

    inspector.stop();
    expect(document.querySelector('[data-a2ui-inspector-overlay]')).toBeNull();
  });

  it('places the label above the overlay when there is top clearance', () => {
    const lowerItem = document.createElement('my-text');
    vi.spyOn(lowerItem, 'getBoundingClientRect').mockReturnValue(new DOMRect(8, 40, 120, 24));
    document.body.append(host('lower', lowerItem));

    inspector.highlight({componentId: 'lower', label: 'Text #lower'});

    const label = overlays()[0].firstElementChild as HTMLElement;
    expect(label.style.bottom).toBe('100%');
    expect(label.style.top).toBe('');
  });

  it('places the label inside the top edge when the host is near the top of the viewport', () => {
    const topItem = document.createElement('my-text');
    vi.spyOn(topItem, 'getBoundingClientRect').mockReturnValue(new DOMRect(8, 4, 120, 24));
    document.body.append(host('top', topItem));

    inspector.highlight({componentId: 'top', label: 'Column #top'});

    const label = overlays()[0].firstElementChild as HTMLElement;
    expect(label.style.top).toBe('0px');
    expect(label.style.bottom).toBe('');
  });

  it('hides overlays on clearOverlays and restores them at updated bounds on refresh', () => {
    const text = document.createElement('my-text');
    let currentRect = new DOMRect(10, 40, 30, 20);
    vi.spyOn(text, 'getBoundingClientRect').mockImplementation(() => currentRect);
    document.body.append(host('root', text));

    inspector.highlight({componentId: 'root', label: 'Text #root'});
    expect(overlays()).toHaveLength(1);

    inspector.clearOverlays();
    expect(overlays()).toHaveLength(0);

    currentRect = new DOMRect(20, 60, 40, 25);
    inspector.refresh();
    expect(overlays()).toHaveLength(1);
    expect([overlays()[0].style.left, overlays()[0].style.top]).toEqual(['20px', '60px']);
  });

  it('stores a highlight target without querying the DOM until refresh runs when deferred', () => {
    const text = document.createElement('my-text');
    const rectSpy = vi
      .spyOn(text, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(10, 40, 30, 20));
    document.body.append(host('root', text));

    inspector.highlight({componentId: 'root', label: 'Text #root'}, {defer: true});

    expect(rectSpy).not.toHaveBeenCalled();
    expect(overlays()).toHaveLength(0);

    inspector.refresh();

    expect(rectSpy).toHaveBeenCalledTimes(1);
    expect(overlays()).toHaveLength(1);
    expect(overlays()[0].textContent).toBe('Text #root');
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
    document.body.append(host('card', cardHost));

    inspector.highlight({componentId: 'card'});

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
    vi.spyOn(buttonHost, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 32, 140, 18));
    const button = document.createElement('button');
    button.style.display = 'inline-block';
    vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 24, 100, 36));
    buttonHost.append(button);
    document.body.append(host('btn', buttonHost));

    inspector.highlight({componentId: 'btn'});

    expect(overlayRect(overlays()[0])).toEqual({
      left: '20px',
      top: '24px',
      width: '140px',
      height: '36px',
    });
  });

  it('marks the overlay container aria-hidden and out of document flow', () => {
    const text = document.createElement('my-text');
    vi.spyOn(text, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 30, 40));
    document.body.append(host('root', text));

    inspector.highlight({componentId: 'root', label: 'Text #root'});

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
    document.body.append(host('tall', scrolledTall));

    inspector.highlight({componentId: 'tall', label: 'Column #tall'});

    const label = overlays()[0].firstElementChild as HTMLElement;
    expect(label.style.top).toBe('120px');
    expect(label.style.left).toBe('0px');
  });

  it('right-aligns the label when the host starts in the right half of the viewport', () => {
    const rightSide = document.createElement('button');
    vi.spyOn(rightSide, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(window.innerWidth - 60, 40, 48, 32),
    );
    document.body.append(host('right', rightSide));

    inspector.highlight({componentId: 'right', label: 'Button #right'});

    const label = overlays()[0].firstElementChild as HTMLElement;
    expect(label.style.right).toBe('-2px');
    expect(label.style.left).toBe('');
    expect(label.style.bottom).toBe('100%');
  });

  it('falls back to element bounds when getComputedStyle returns null', () => {
    const text = document.createElement('my-text');
    vi.spyOn(text, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 30, 40));
    vi.spyOn(window, 'getComputedStyle').mockReturnValue(null as unknown as CSSStyleDeclaration);
    document.body.append(host('root', text));

    inspector.highlight({componentId: 'root'});

    expect(overlayRect(overlays()[0])).toEqual({
      left: '10px',
      top: '20px',
      width: '30px',
      height: '40px',
    });
  });

  it('finds and outlines hosts inside nested open Shadow DOM trees', () => {
    const appRoot = document.createElement('div');
    const appShadow = appRoot.attachShadow({mode: 'open'});
    const surfaceEl = document.createElement('div');
    const surfaceShadow = surfaceEl.attachShadow({mode: 'open'});
    const button = document.createElement('button');
    vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(new DOMRect(14, 28, 90, 32));
    surfaceShadow.append(host('btn', button));
    appShadow.append(surfaceEl);
    document.body.append(appRoot);

    inspector.highlight({componentId: 'btn', label: 'Button #btn'});

    const [overlay] = overlays();
    expect(overlayRect(overlay)).toEqual({
      left: '14px',
      top: '28px',
      width: '90px',
      height: '32px',
    });
    expect(overlay.textContent).toBe('Button #btn');
  });

  it('computes bounds from shadowRoot children for display: contents shadow hosts', () => {
    const hostEl = host('card');
    hostEl.style.display = 'contents';
    vi.spyOn(hostEl, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 0, 0));
    const shadow = hostEl.attachShadow({mode: 'open'});
    const content = document.createElement('section');
    vi.spyOn(content, 'getBoundingClientRect').mockReturnValue(new DOMRect(12, 34, 200, 80));
    shadow.append(content);
    document.body.append(hostEl);

    inspector.highlight({componentId: 'card'});

    expect(overlayRect(overlays()[0])).toEqual({
      left: '12px',
      top: '34px',
      width: '200px',
      height: '80px',
    });
  });

  it('repositions overlays when an element inside a Shadow DOM scrolls', () => {
    vi.useFakeTimers();
    const appRoot = document.createElement('div');
    const appShadow = appRoot.attachShadow({mode: 'open'});
    const scroller = document.createElement('div');
    const item = document.createElement('my-text');
    let currentRect = new DOMRect(10, 60, 100, 24);
    vi.spyOn(item, 'getBoundingClientRect').mockImplementation(() => currentRect);
    scroller.append(host('item', item));
    appShadow.append(scroller);
    document.body.append(appRoot);
    inspector.start();
    inspector.highlight({componentId: 'item'});

    currentRect = new DOMRect(10, 22, 100, 24);
    // Element scroll events are non-composed and do not cross shadow boundaries to window.
    scroller.dispatchEvent(new Event('scroll', {bubbles: false, composed: false}));
    vi.advanceTimersToNextFrame();

    expect(overlays()[0].style.top).toBe('22px');
  });

  it('removes shadow scroll listeners on stop', () => {
    const appRoot = document.createElement('div');
    const appShadow = appRoot.attachShadow({mode: 'open'});
    const item = document.createElement('my-text');
    vi.spyOn(item, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 60, 100, 24));
    appShadow.append(host('item', item));
    document.body.append(appRoot);
    inspector.start();
    inspector.highlight({componentId: 'item'});
    const removeListenerSpy = vi.spyOn(appShadow, 'removeEventListener');

    inspector.stop();

    expect(removeListenerSpy).toHaveBeenCalledWith('scroll', expect.any(Function), true);
  });

  it('repositions overlays when a Shadow DOM container scrolls a slotted light-DOM host', () => {
    vi.useFakeTimers();
    const card = document.createElement('div');
    const cardShadow = card.attachShadow({mode: 'open'});
    const scroller = document.createElement('div');
    scroller.append(document.createElement('slot'));
    cardShadow.append(scroller);

    const item = document.createElement('my-text');
    let currentRect = new DOMRect(10, 60, 100, 24);
    vi.spyOn(item, 'getBoundingClientRect').mockImplementation(() => currentRect);
    card.append(host('item', item));
    document.body.append(card);

    inspector.start();
    inspector.highlight({componentId: 'item'});
    expect(overlays()[0].style.top).toBe('60px');

    currentRect = new DOMRect(10, 18, 100, 24);
    scroller.dispatchEvent(new Event('scroll', {bubbles: false, composed: false}));
    vi.advanceTimersToNextFrame();

    expect(overlays()[0].style.top).toBe('18px');
  });

  it('coalesces multiple scroll and resize events into a single animation frame refresh', () => {
    vi.useFakeTimers();
    const text = document.createElement('my-text');
    let currentRect = new DOMRect(10, 40, 30, 20);
    const rectSpy = vi.spyOn(text, 'getBoundingClientRect').mockImplementation(() => currentRect);
    document.body.append(host('root', text));

    inspector.start();
    inspector.highlight({componentId: 'root'});
    rectSpy.mockClear();

    currentRect = new DOMRect(10, 20, 30, 20);
    window.dispatchEvent(new Event('scroll'));
    window.dispatchEvent(new Event('scroll'));
    window.dispatchEvent(new Event('resize'));
    expect(rectSpy).not.toHaveBeenCalled();

    vi.advanceTimersToNextFrame();
    expect(rectSpy).toHaveBeenCalledTimes(1);
    expect(overlays()[0].style.top).toBe('20px');
  });

  it('cancels a pending animation frame refresh when clearOverlays runs before the frame fires', () => {
    vi.useFakeTimers();
    const text = document.createElement('my-text');
    const rectSpy = vi
      .spyOn(text, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(10, 40, 30, 20));
    document.body.append(host('root', text));

    inspector.start();
    inspector.highlight({componentId: 'root'});
    rectSpy.mockClear();

    window.dispatchEvent(new Event('scroll'));
    inspector.clearOverlays();
    vi.advanceTimersToNextFrame();

    expect(rectSpy).not.toHaveBeenCalled();
    expect(overlays()).toHaveLength(0);
  });

  it('reads all host bounds before mutating overlay DOM on highlight and refresh', () => {
    const itemA = document.createElement('my-text');
    const itemB = document.createElement('my-text');
    const overlayCountsDuringReads: number[] = [];
    vi.spyOn(itemA, 'getBoundingClientRect').mockImplementation(() => {
      overlayCountsDuringReads.push(overlays().length);
      return new DOMRect(0, 20, 100, 24);
    });
    vi.spyOn(itemB, 'getBoundingClientRect').mockImplementation(() => {
      overlayCountsDuringReads.push(overlays().length);
      return new DOMRect(0, 50, 100, 24);
    });
    document.body.append(host('item', itemA), host('item', itemB));

    inspector.highlight({componentId: 'item'});
    expect(overlayCountsDuringReads).toEqual([0, 0]);
    expect(overlays()).toHaveLength(2);

    // On refresh, existing overlays remain untouched until after all host bounds are read.
    overlayCountsDuringReads.length = 0;
    inspector.refresh();
    expect(overlayCountsDuringReads).toEqual([2, 2]);
    expect(overlays()).toHaveLength(2);
  });

  it('mounts overlays on documentElement with isolated styles, truncation, and forced-colors border', () => {
    const text = document.createElement('my-text');
    vi.spyOn(text, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 40, 120, 24));
    document.body.append(host('root', text));

    inspector.highlight({componentId: 'root', label: 'Text #root'});

    const container = document.querySelector<HTMLElement>('[data-a2ui-inspector-overlay]')!;
    const [overlay] = overlays();
    const label = overlay.firstElementChild as HTMLElement;
    expect(container.parentElement).toBe(document.documentElement);
    expect([container.style.all, overlay.style.all, label.style.all]).toEqual([
      'initial',
      'initial',
      'initial',
    ]);
    expect(label.style.pointerEvents).toBe('none');
    expect(label.style.direction).toBe('ltr');
    expect(label.style.maxWidth).toBe('calc(100vw - 8px)');
    expect(label.style.overflow).toBe('hidden');
    expect(label.style.textOverflow).toBe('ellipsis');
    expect(label.style.border).toBe('1px solid transparent');
  });

  it('pins the label to the viewport top when only a thin bottom slice of the host is visible', () => {
    const scrolled = document.createElement('div');
    vi.spyOn(scrolled, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, -120, 300, 128));
    document.body.append(host('sliver', scrolled));

    inspector.highlight({componentId: 'sliver', label: 'Column #sliver'});

    const label = overlays()[0].firstElementChild as HTMLElement;
    expect(label.style.top).toBe('120px');
  });

  it('does not pin the label into view when the host is scrolled completely above the viewport', () => {
    const offscreen = document.createElement('div');
    vi.spyOn(offscreen, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, -120, 300, 100));
    document.body.append(host('offscreen', offscreen));

    inspector.highlight({componentId: 'offscreen', label: 'Column #offscreen'});

    const label = overlays()[0].firstElementChild as HTMLElement;
    expect(label.style.top).toBe('0px');
  });

  it('skips drawing an overlay for a zero-width display: inline host with no visible children', () => {
    const inlineHost = document.createElement('a2ui-v09-row');
    inlineHost.style.display = 'inline';
    vi.spyOn(inlineHost, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 0, 18));
    const hiddenChild = document.createElement('div');
    hiddenChild.style.display = 'none';
    vi.spyOn(hiddenChild, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 100, 40));
    inlineHost.append(hiddenChild);
    document.body.append(host('empty', inlineHost));

    inspector.highlight({componentId: 'empty', label: 'Row #empty'});

    expect(overlays()).toHaveLength(0);
  });

  it.each(['', '   '])(
    'clears the active highlight and skips scroll refreshes for blank component id %j',
    componentId => {
      const text = document.createElement('my-text');
      vi.spyOn(text, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 30, 40));
      document.body.append(host('root', text));
      inspector.start();
      inspector.highlight({componentId: 'root'});
      const rafSpy = vi.spyOn(window, 'requestAnimationFrame');

      inspector.highlight({componentId});
      window.dispatchEvent(new Event('scroll'));

      expect(overlays()).toHaveLength(0);
      expect(rafSpy).not.toHaveBeenCalled();
    },
  );

  it('repositions overlays when a nested light-DOM container scrolls', () => {
    vi.useFakeTimers();
    const scroller = document.createElement('div');
    const text = document.createElement('my-text');
    let currentRect = new DOMRect(10, 40, 30, 20);
    vi.spyOn(text, 'getBoundingClientRect').mockImplementation(() => currentRect);
    scroller.append(host('root', text));
    document.body.append(scroller);
    inspector.start();
    inspector.highlight({componentId: 'root'});
    const initialTop = overlays()[0].style.top;

    currentRect = new DOMRect(10, 15, 30, 20);
    // Element scroll events do not bubble, so window capture-phase registration is required.
    scroller.dispatchEvent(new Event('scroll', {bubbles: false}));
    vi.advanceTimersToNextFrame();

    expect(initialTop).toBe('40px');
    expect(overlays()[0].style.top).toBe('15px');
  });

  it('stops repositioning overlays on scroll and resize after stop', () => {
    vi.useFakeTimers();
    const scroller = document.createElement('div');
    const text = document.createElement('my-text');
    let currentRect = new DOMRect(10, 40, 30, 20);
    vi.spyOn(text, 'getBoundingClientRect').mockImplementation(() => currentRect);
    scroller.append(host('root', text));
    document.body.append(scroller);
    inspector.start();
    inspector.stop();
    inspector.highlight({componentId: 'root'});

    currentRect = new DOMRect(25, 15, 50, 20);
    scroller.dispatchEvent(new Event('scroll', {bubbles: false}));
    window.dispatchEvent(new Event('resize'));
    vi.advanceTimersToNextFrame();

    expect(overlayRect(overlays()[0])).toEqual({
      left: '10px',
      top: '40px',
      width: '30px',
      height: '20px',
    });
  });
});
