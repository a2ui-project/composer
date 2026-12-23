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

import {ComponentHarness} from '@angular/cdk/testing';
import {MatButtonHarness} from '@angular/material/button/testing';

/**
 * Test harness for {@link ComponentCommentDialog}.
 */
export class ComponentCommentDialogHarness extends ComponentHarness {
  static hostSelector = 'a2ui-composer-component-comment-dialog';

  private readonly getTitleElement = this.locatorFor('.dialog-title-text');
  private readonly getTextareaElement = this.locatorFor('.comment-textarea');
  private readonly getSaveButton = this.locatorFor(
    MatButtonHarness.with({selector: '.save-button'}),
  );
  private readonly getCancelButton = this.locatorFor(
    MatButtonHarness.with({selector: '.cancel-button'}),
  );
  private readonly getDeleteButton = this.locatorForOptional(
    MatButtonHarness.with({selector: '.delete-button'}),
  );

  async getTitleText(): Promise<string> {
    return (await (await this.getTitleElement()).text()).replace(/\s+/g, ' ').trim();
  }

  async getCommentText(): Promise<string> {
    return (await this.getTextareaElement()).getProperty<string>('value');
  }

  async getMaxLength(): Promise<string | null> {
    return (await this.getTextareaElement()).getAttribute('maxlength');
  }

  async setCommentText(value: string): Promise<void> {
    const textarea = await this.getTextareaElement();
    await textarea.setInputValue(value);
    await textarea.dispatchEvent('input');
  }

  async pressKeyInTextarea(
    key: string,
    options?: {shiftKey?: boolean; isComposing?: boolean},
  ): Promise<void> {
    const textarea = await this.getTextareaElement();
    await textarea.dispatchEvent('keydown', {
      key,
      shiftKey: options?.shiftKey ?? false,
      isComposing: options?.isComposing ?? false,
    });
  }

  async isSaveDisabled(): Promise<boolean> {
    return (await this.getSaveButton()).isDisabled();
  }

  async getSaveButtonText(): Promise<string> {
    return (await (await this.getSaveButton()).getText()).trim();
  }

  async clickSave(): Promise<void> {
    await (await this.getSaveButton()).click();
  }

  async clickCancel(): Promise<void> {
    await (await this.getCancelButton()).click();
  }

  async hasDeleteButton(): Promise<boolean> {
    return (await this.getDeleteButton()) !== null;
  }

  async clickDelete(): Promise<void> {
    const button = await this.getDeleteButton();
    if (!button) {
      throw new Error('Delete button not found in ComponentCommentDialog.');
    }
    await button.click();
  }
}
