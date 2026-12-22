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

import {TestbedHarnessEnvironment} from '@angular/cdk/testing/testbed';
import {Component, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {describe, expect, it} from 'vitest';
import {ComponentComment} from '../component-comments';
import {BubbleCommentsList} from './bubble-comments-list';
import {BubbleCommentsListHarness} from './test/bubble-comments-list.harness';

@Component({
  standalone: true,
  imports: [BubbleCommentsList],
  template: `<a2ui-composer-bubble-comments-list [comments]="comments()" />`,
})
class BubbleCommentsListHost {
  readonly comments = signal<readonly ComponentComment[]>([]);
}

describe('BubbleCommentsList', () => {
  async function createHarness(
    comments: readonly ComponentComment[],
  ): Promise<BubbleCommentsListHarness> {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [BubbleCommentsListHost],
    }).compileComponents();

    const fixture = TestBed.createComponent(BubbleCommentsListHost);
    fixture.componentInstance.comments.set(comments);
    fixture.detectChanges();
    const loader = TestbedHarnessEnvironment.loader(fixture);
    return loader.getHarness(BubbleCommentsListHarness);
  }

  it('renders single-surface comment cards without surface prefixes', async () => {
    const harness = await createHarness([
      {surfaceId: 'main', componentId: 'btn', componentType: 'Button', text: 'Make primary'},
      {surfaceId: 'main', componentId: 'ghost', componentType: null, text: 'Add component'},
    ]);

    expect(await harness.getListAriaLabel()).toBe('Component comments');
    expect(await harness.getComments()).toEqual([
      {label: 'Button #btn', text: 'Make primary'},
      {label: '#ghost', text: 'Add component'},
    ]);
  });

  it('omits the list element when comments are empty', async () => {
    const harness = await createHarness([]);

    expect(await harness.getListAriaLabel()).toBeNull();
    expect(await harness.getComments()).toEqual([]);
  });

  it('prefixes labels with surface IDs when comments span multiple surfaces', async () => {
    const harness = await createHarness([
      {surfaceId: 'header', componentId: 'title', componentType: 'Text', text: 'Bold'},
      {surfaceId: 'footer', componentId: 'title', componentType: 'Text', text: 'Muted'},
    ]);

    expect(await harness.getComments()).toEqual([
      {label: 'header · Text #title', text: 'Bold'},
      {label: 'footer · Text #title', text: 'Muted'},
    ]);
  });
});
