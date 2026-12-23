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
 * Harness for interacting with {@link PendingCommentsBar} in unit tests.
 */
export class PendingCommentsBarHarness extends ComponentHarness {
  static hostSelector = 'a2ui-composer-pending-comments-bar';

  private readonly getSummaryElement = this.locatorFor('.pending-comments-summary');
  private readonly getToggleButton = this.locatorFor('.pending-comments-toggle');
  private readonly getListElement = this.locatorForOptional('.pending-comments-list');
  private readonly getClearButton = this.locatorFor('.clear-comments-button');
  private readonly getItemHarnesses = this.locatorForAll(PendingCommentItemHarness);

  async getSummary(): Promise<string> {
    return (await (await this.getSummaryElement()).text()).replace(/\s+/g, ' ').trim();
  }

  async toggleExpanded(): Promise<void> {
    await (await this.getToggleButton()).click();
  }

  async isExpanded(): Promise<boolean> {
    return (await this.getListElement()) !== null;
  }

  async getToggleAriaExpanded(): Promise<string | null> {
    return (await this.getToggleButton()).getAttribute('aria-expanded');
  }

  async getToggleAriaControls(): Promise<string | null> {
    return (await this.getToggleButton()).getAttribute('aria-controls');
  }

  async getListId(): Promise<string | null> {
    const list = await this.getListElement();
    return list ? list.getAttribute('id') : null;
  }

  async getItems(): Promise<Array<{label: string; preview: string}>> {
    const items = await this.getItemHarnesses();
    return Promise.all(items.map(item => item.getSummary()));
  }

  async clickItemAt(index: number): Promise<void> {
    await (await this.getItemAt(index)).clickTarget();
  }

  async clickRemoveAt(index: number): Promise<void> {
    await (await this.getItemAt(index)).clickRemove();
  }

  async isRemoveDisabledAt(index: number): Promise<boolean> {
    return (await this.getItemAt(index)).isRemoveDisabled();
  }

  async getRemoveAriaLabelAt(index: number): Promise<string | null> {
    return (await this.getItemAt(index)).getRemoveAriaLabel();
  }

  async isRemoveFocusedAt(index: number): Promise<boolean> {
    return (await this.getItemAt(index)).isRemoveFocused();
  }

  async clickClear(): Promise<void> {
    await (await this.getClearButton()).click();
  }

  async isClearDisabled(): Promise<boolean> {
    return (await this.getClearButton()).getProperty<boolean>('disabled');
  }

  private async getItemAt(index: number): Promise<PendingCommentItemHarness> {
    const items = await this.getItemHarnesses();
    if (index < 0 || index >= items.length) {
      throw new Error(`Index ${index} out of bounds for pending comment items!`);
    }
    return items[index];
  }
}

class PendingCommentItemHarness extends ComponentHarness {
  static hostSelector = '.pending-comment-item';

  private readonly getTargetButton = this.locatorFor('.pending-comment-target');
  private readonly getLabelElement = this.locatorFor('.pending-comment-label');
  private readonly getPreviewElement = this.locatorFor('.pending-comment-preview');
  private readonly getRemoveButton = this.locatorFor(
    MatButtonHarness.with({selector: '.remove-comment-button'}),
  );

  async getSummary(): Promise<{label: string; preview: string}> {
    const label = await this.getLabelElement();
    const preview = await this.getPreviewElement();
    return {
      label: (await label.text()).replace(/\s+/g, ' ').trim(),
      preview: (await preview.text()).trim(),
    };
  }

  async clickTarget(): Promise<void> {
    await (await this.getTargetButton()).click();
  }

  async clickRemove(): Promise<void> {
    await (await this.getRemoveButton()).click();
  }

  async isRemoveDisabled(): Promise<boolean> {
    return (await this.getRemoveButton()).isDisabled();
  }

  async getRemoveAriaLabel(): Promise<string | null> {
    const button = await this.getRemoveButton();
    return (await button.host()).getAttribute('aria-label');
  }

  async isRemoveFocused(): Promise<boolean> {
    return (await this.getRemoveButton()).isFocused();
  }
}
