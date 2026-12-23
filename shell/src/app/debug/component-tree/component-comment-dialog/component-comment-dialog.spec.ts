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
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {MAT_DIALOG_DATA, MatDialogRef} from '@angular/material/dialog';
import {describe, expect, it, vi} from 'vitest';
import {MAX_COMPONENT_COMMENT_LENGTH} from '../../../chat/component-comments/component-comments';
import {
  ComponentCommentDialog,
  ComponentCommentDialogAction,
  ComponentCommentDialogData,
} from './component-comment-dialog';
import {ComponentCommentDialogHarness} from './test/component-comment-dialog.harness';

describe('ComponentCommentDialog', () => {
  async function openDialog(overrides: Partial<ComponentCommentDialogData> = {}): Promise<{
    fixture: ComponentFixture<ComponentCommentDialog>;
    harness: ComponentCommentDialogHarness;
    closeSpy: ReturnType<typeof vi.fn>;
  }> {
    const data: ComponentCommentDialogData = {
      componentId: 'book_button',
      componentType: 'Button',
      existingComment: null,
      ...overrides,
    };
    const closeSpy = vi.fn();
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [ComponentCommentDialog],
      providers: [
        {provide: MAT_DIALOG_DATA, useValue: data},
        {provide: MatDialogRef, useValue: {close: closeSpy}},
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(ComponentCommentDialog);
    fixture.detectChanges();
    const harness = await TestbedHarnessEnvironment.harnessForFixture(
      fixture,
      ComponentCommentDialogHarness,
    );
    return {fixture, harness, closeSpy};
  }

  it('renders create mode without a Remove button and disables submit when empty', async () => {
    const {harness} = await openDialog({
      componentId: 'book_button',
      componentType: 'Button',
      existingComment: null,
    });

    expect(await harness.getTitleText()).toBe('Comment on Button #book_button');
    expect(await harness.hasDeleteButton()).toBe(false);
    expect(await harness.getSaveButtonText()).toBe('Add comment');
    expect(await harness.isSaveDisabled()).toBe(true);
  });

  it('keeps submit disabled when comment text contains only whitespace', async () => {
    const {fixture, harness} = await openDialog();

    await harness.setCommentText('   ');
    fixture.detectChanges();

    expect(await harness.isSaveDisabled()).toBe(true);
  });

  it('enables submit once non-whitespace comment text is entered', async () => {
    const {fixture, harness} = await openDialog();

    await harness.setCommentText('  Make primary  ');
    fixture.detectChanges();

    expect(await harness.isSaveDisabled()).toBe(false);
  });

  it('omits the component type from the title when componentType is null', async () => {
    const {harness} = await openDialog({
      componentId: 'ghost',
      componentType: null,
      existingComment: null,
    });

    expect(await harness.getTitleText()).toBe('Comment on #ghost');
  });

  it('does not close when Enter is pressed with only whitespace text', async () => {
    const {fixture, harness, closeSpy} = await openDialog();
    await harness.setCommentText('   ');
    fixture.detectChanges();

    await harness.pressKeyInTextarea('Enter');

    expect(closeSpy).not.toHaveBeenCalled();
  });

  it('keeps the dialog open when Shift+Enter is pressed in the textarea', async () => {
    const {fixture, harness, closeSpy} = await openDialog();
    await harness.setCommentText('Make primary');
    fixture.detectChanges();

    await harness.pressKeyInTextarea('Enter', {shiftKey: true});

    expect(closeSpy).not.toHaveBeenCalled();
  });

  it('keeps the dialog open when Enter is pressed during IME composition', async () => {
    const {fixture, harness, closeSpy} = await openDialog();
    await harness.setCommentText('Make primary');
    fixture.detectChanges();

    await harness.pressKeyInTextarea('Enter', {isComposing: true});

    expect(closeSpy).not.toHaveBeenCalled();
  });

  it('saves trimmed comment text when Enter is pressed in the textarea', async () => {
    const {fixture, harness, closeSpy} = await openDialog();
    await harness.setCommentText('  Make primary  ');
    fixture.detectChanges();

    await harness.pressKeyInTextarea('Enter');

    expect(closeSpy).toHaveBeenCalledWith({
      action: ComponentCommentDialogAction.SAVE,
      text: 'Make primary',
    });
  });

  it('renders edit mode with pre-filled text, Save label, and Remove button', async () => {
    const {harness} = await openDialog({
      componentId: 'title',
      componentType: 'Text',
      existingComment: 'Make heading larger',
    });

    expect(await harness.getTitleText()).toBe('Comment on Text #title');
    expect(await harness.getCommentText()).toBe('Make heading larger');
    expect(await harness.hasDeleteButton()).toBe(true);
    expect(await harness.getSaveButtonText()).toBe('Save');
  });

  it('closes without a result when Cancel is clicked', async () => {
    const {harness, closeSpy} = await openDialog({existingComment: 'Make heading larger'});

    await harness.clickCancel();

    expect(closeSpy).toHaveBeenCalledWith();
  });

  it('emits a delete result when Remove is clicked', async () => {
    const {harness, closeSpy} = await openDialog({existingComment: 'Make heading larger'});

    await harness.clickDelete();

    expect(closeSpy).toHaveBeenCalledWith({action: ComponentCommentDialogAction.DELETE});
  });

  it('emits trimmed updated text when Save is clicked', async () => {
    const {fixture, harness, closeSpy} = await openDialog({
      existingComment: 'Make heading larger',
    });

    await harness.setCommentText('  Use h1 style  ');
    fixture.detectChanges();
    await harness.clickSave();

    expect(closeSpy).toHaveBeenCalledWith({
      action: ComponentCommentDialogAction.SAVE,
      text: 'Use h1 style',
    });
  });

  it('sets maxlength on the textarea to MAX_COMPONENT_COMMENT_LENGTH', async () => {
    const {harness} = await openDialog();

    expect(await harness.getMaxLength()).toBe(String(MAX_COMPONENT_COMMENT_LENGTH));
  });

  it('caps saved comments to MAX_COMPONENT_COMMENT_LENGTH', async () => {
    const {fixture, harness, closeSpy} = await openDialog();
    const oversized = `${'a'.repeat(MAX_COMPONENT_COMMENT_LENGTH - 1)}   extra`;

    await harness.setCommentText(oversized);
    fixture.detectChanges();
    await harness.clickSave();

    expect(closeSpy).toHaveBeenCalledWith({
      action: ComponentCommentDialogAction.SAVE,
      text: 'a'.repeat(MAX_COMPONENT_COMMENT_LENGTH - 1),
    });
  });
});
