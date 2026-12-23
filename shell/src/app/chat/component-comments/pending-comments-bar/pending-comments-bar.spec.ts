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
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {describe, expect, it, vi} from 'vitest';
import {ComponentComment} from '../component-comments';
import {PendingCommentsBar} from './pending-comments-bar';
import {PendingCommentsBarHarness} from './test/pending-comments-bar.harness';

@Component({
  standalone: true,
  imports: [PendingCommentsBar],
  template: `
    <a2ui-composer-pending-comments-bar
      [comments]="comments()"
      [disabled]="disabled()"
      (selectComment)="onSelect($event)"
      (removeComment)="onRemove($event)"
      (clearComments)="onClear()"
    />
  `,
})
class PendingCommentsBarHost {
  readonly comments = signal<readonly ComponentComment[]>([]);
  readonly disabled = signal(false);
  readonly onSelect = vi.fn();
  readonly onRemove = vi.fn();
  readonly onClear = vi.fn();
}

describe('PendingCommentsBar', () => {
  async function createHost(initialComments: readonly ComponentComment[]): Promise<{
    fixture: ComponentFixture<PendingCommentsBarHost>;
    host: PendingCommentsBarHost;
    harness: PendingCommentsBarHarness;
  }> {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [PendingCommentsBarHost],
    }).compileComponents();

    const fixture = TestBed.createComponent(PendingCommentsBarHost);
    fixture.componentInstance.comments.set(initialComments);
    fixture.detectChanges();
    const loader = TestbedHarnessEnvironment.loader(fixture);
    const harness = await loader.getHarness(PendingCommentsBarHarness);
    return {fixture, host: fixture.componentInstance, harness};
  }

  it('renders summary, items, and links aria-controls to the expanded list id', async () => {
    const comment: ComponentComment = {
      surfaceId: 'main',
      componentId: 'book_button',
      componentType: 'Button',
      text: 'Make primary',
    };
    const {harness} = await createHost([comment]);

    expect(await harness.getSummary()).toBe('1 comment to send');
    expect(await harness.isExpanded()).toBe(true);
    expect(await harness.getToggleAriaExpanded()).toBe('true');
    const listId = await harness.getListId();
    expect(listId).toMatch(/^pending-comments-list-\d+$/);
    expect(await harness.getToggleAriaControls()).toBe(listId);
    expect(await harness.getItems()).toEqual([
      {label: 'Button #book_button', preview: 'Make primary'},
    ]);
    expect(await harness.getRemoveAriaLabelAt(0)).toBe('Remove comment on #book_button');
  });

  it('collapses the list and clears aria-controls when toggled', async () => {
    const comment: ComponentComment = {
      surfaceId: 'main',
      componentId: 'book_button',
      componentType: 'Button',
      text: 'Make primary',
    };
    const {fixture, harness} = await createHost([comment]);

    await harness.toggleExpanded();
    fixture.detectChanges();

    expect(await harness.isExpanded()).toBe(false);
    expect(await harness.getToggleAriaExpanded()).toBe('false');
    expect(await harness.getToggleAriaControls()).toBeNull();
  });

  it('stays collapsed when another comment is added while non-empty', async () => {
    const first: ComponentComment = {
      surfaceId: 'main',
      componentId: 'book_button',
      componentType: 'Button',
      text: 'Make primary',
    };
    const second: ComponentComment = {
      surfaceId: 'main',
      componentId: 'title',
      componentType: 'Text',
      text: 'Increase size',
    };
    const {fixture, host, harness} = await createHost([first]);
    await harness.toggleExpanded();
    fixture.detectChanges();

    host.comments.set([first, second]);
    fixture.detectChanges();

    expect(await harness.isExpanded()).toBe(false);
  });

  it('re-expands when comments become empty and non-empty again while mounted', async () => {
    const first: ComponentComment = {
      surfaceId: 'main',
      componentId: 'book_button',
      componentType: 'Button',
      text: 'Make primary',
    };
    const next: ComponentComment = {
      surfaceId: 'main',
      componentId: 'subtitle',
      componentType: 'Text',
      text: 'Add subtitle',
    };
    const {fixture, host, harness} = await createHost([first]);
    await harness.toggleExpanded();
    fixture.detectChanges();

    host.comments.set([]);
    fixture.detectChanges();
    host.comments.set([next]);
    fixture.detectChanges();

    expect(await harness.isExpanded()).toBe(true);
  });

  it('disambiguates labels and remove aria-labels across multiple surfaces', async () => {
    const comments: ComponentComment[] = [
      {surfaceId: 'header', componentId: 'title', componentType: 'Text', text: 'Bold'},
      {surfaceId: 'footer', componentId: 'title', componentType: null, text: 'Smaller'},
    ];
    const {harness} = await createHost(comments);

    expect(await harness.getSummary()).toBe('2 comments to send');
    expect(await harness.getItems()).toEqual([
      {label: 'header · Text #title', preview: 'Bold'},
      {label: 'footer · #title', preview: 'Smaller'},
    ]);
    expect(await harness.getRemoveAriaLabelAt(0)).toBe('Remove comment on header #title');
    expect(await harness.getRemoveAriaLabelAt(1)).toBe('Remove comment on footer #title');
  });

  it('emits select, remove, and clear events', async () => {
    const comment: ComponentComment = {
      surfaceId: 'main',
      componentId: 'book_button',
      componentType: 'Button',
      text: 'Make primary',
    };
    const {host, harness} = await createHost([comment]);

    await harness.clickItemAt(0);
    await harness.clickRemoveAt(0);
    await harness.clickClear();

    expect(host.onSelect).toHaveBeenCalledWith(comment);
    expect(host.onRemove).toHaveBeenCalledWith(comment);
    expect(host.onClear).toHaveBeenCalledTimes(1);
  });

  it('disables remove and clear buttons when disabled is true', async () => {
    const comment: ComponentComment = {
      surfaceId: 'main',
      componentId: 'book_button',
      componentType: 'Button',
      text: 'Make primary',
    };
    const {fixture, host, harness} = await createHost([comment]);

    host.disabled.set(true);
    fixture.detectChanges();

    expect(await harness.isClearDisabled()).toBe(true);
    expect(await harness.isRemoveDisabledAt(0)).toBe(true);
  });

  it('moves focus to the next remove button when a non-last comment is removed', async () => {
    const comments: ComponentComment[] = [
      {surfaceId: 's1', componentId: 'first', componentType: 'Button', text: 'First'},
      {surfaceId: 's1', componentId: 'second', componentType: 'Text', text: 'Second'},
      {surfaceId: 's1', componentId: 'third', componentType: 'Card', text: 'Third'},
    ];
    const {fixture, host, harness} = await createHost(comments);
    host.onRemove.mockImplementation(removed => {
      host.comments.update(items => items.filter(item => item !== removed));
    });

    await harness.clickRemoveAt(1);
    fixture.detectChanges();

    expect(await harness.getRemoveAriaLabelAt(1)).toBe('Remove comment on #third');
    expect(await harness.isRemoveFocusedAt(1)).toBe(true);
  });

  it('moves focus to the previous remove button when the last comment is removed', async () => {
    const comments: ComponentComment[] = [
      {surfaceId: 's1', componentId: 'first', componentType: 'Button', text: 'First'},
      {surfaceId: 's1', componentId: 'second', componentType: 'Text', text: 'Second'},
    ];
    const {fixture, host, harness} = await createHost(comments);
    host.onRemove.mockImplementation(removed => {
      host.comments.update(items => items.filter(item => item !== removed));
    });

    await harness.clickRemoveAt(1);
    fixture.detectChanges();

    expect(await harness.getRemoveAriaLabelAt(0)).toBe('Remove comment on #first');
    expect(await harness.isRemoveFocusedAt(0)).toBe(true);
  });

  it('does not move focus when the parent ignores removeComment', async () => {
    const comments: ComponentComment[] = [
      {surfaceId: 's1', componentId: 'first', componentType: 'Button', text: 'First'},
      {surfaceId: 's1', componentId: 'second', componentType: 'Text', text: 'Second'},
    ];
    const {fixture, harness} = await createHost(comments);

    await harness.clickRemoveAt(0);
    fixture.detectChanges();

    expect(await harness.isRemoveFocusedAt(0)).toBe(false);
    expect(await harness.isRemoveFocusedAt(1)).toBe(false);
  });
});
