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

import {ComponentHarness, TestElement, TestKey} from '@angular/cdk/testing';
import {MatButtonHarness} from '@angular/material/button/testing';
import {MatTooltipHarness} from '@angular/material/tooltip/testing';

/**
 * Snapshot of a rendered row in the ComponentTree panel.
 */
export interface ComponentTreeRowSummary {
  readonly via: string | null;
  readonly type: string;
  readonly id: string;
  readonly badges: readonly string[];
  readonly missing: boolean;
  readonly cycle: boolean;
  readonly expanded: boolean | null;
  readonly selected: boolean;
  readonly level: number | null;
  readonly tabIndex: number | null;
  readonly focused: boolean;
  readonly toggleIsInteractive: boolean;
  readonly toggleAriaHidden: string | null;
  readonly hasComment: boolean;
  readonly role: string | null;
  readonly gridcellCount: number;
}

/**
 * Snapshot of a `role="treegrid"` section in the ComponentTree panel.
 */
export interface ComponentTreeSectionSummary {
  readonly label: string | null;
  readonly rowIds: readonly string[];
  readonly tabStops: readonly string[];
}

/**
 * Test harness for the standalone ComponentTree panel.
 */
export class ComponentTreeHarness extends ComponentHarness {
  static hostSelector = 'a2ui-composer-component-tree';

  private readonly getMessageElements = this.locatorForAll('.tree-message');
  private readonly getErrorMessageElement = this.locatorForOptional('.tree-message.error');
  private readonly getTruncatedBadgeElement = this.locatorForOptional(
    '.surface-header .badge.warn',
  );
  private readonly getUnreachableHeaderElement = this.locatorForOptional('.unreachable-header');
  private readonly getTreeHarnesses = this.locatorForAll(ComponentTreeSectionHarness);
  private readonly getRowHarnesses = this.locatorForAll(ComponentTreeRowHarness);
  private readonly getRowTooltips = this.locatorForAll(
    MatTooltipHarness.with({selector: '.tree-row'}),
  );

  /**
   * Returns the text of all informational or empty-state messages in display order.
   */
  async getMessages(): Promise<string[]> {
    const elements = await this.getMessageElements();
    return Promise.all(elements.map(async element => (await element.text()).trim()));
  }

  /**
   * Returns the invalid-JSON error banner text, or null when the draft parses cleanly.
   */
  async getErrorMessage(): Promise<string | null> {
    const element = await this.getErrorMessageElement();
    return element ? (await element.text()).trim() : null;
  }

  /**
   * Checks whether the surface header displays the truncation warning badge.
   */
  async hasTruncatedBadge(): Promise<boolean> {
    return (await this.getTruncatedBadgeElement()) !== null;
  }

  /**
   * Checks whether the "Not reachable from root" section header is rendered.
   */
  async hasUnreachableHeader(): Promise<boolean> {
    return (await this.getUnreachableHeaderElement()) !== null;
  }

  /**
   * Returns structured summaries of all rendered `role="treegrid"` sections in display order.
   */
  async getTrees(): Promise<ComponentTreeSectionSummary[]> {
    const trees = await this.getTreeHarnesses();
    return Promise.all(trees.map(tree => tree.getSummary()));
  }

  /**
   * Returns structured summaries of all rendered tree rows in pre-order display sequence.
   */
  async getRows(): Promise<ComponentTreeRowSummary[]> {
    const rows = await this.getRowHarnesses();
    return Promise.all(rows.map(row => row.getSummary()));
  }

  /**
   * Returns the `#id` labels of all visible tree rows in display order.
   */
  async getRowIds(): Promise<string[]> {
    const rows = await this.getRowHarnesses();
    return Promise.all(rows.map(row => row.getId()));
  }

  /**
   * Returns the `#id` label of the currently focused tree row, or null if none is focused.
   */
  async getFocusedRowId(): Promise<string | null> {
    const rows = await this.getRows();
    return rows.find(row => row.focused)?.id ?? null;
  }

  /**
   * Clicks the matching `#id` row (at the given occurrence) to select it.
   */
  async selectRow(id: string, occurrence = 0): Promise<void> {
    await (await this.getRowHarness(id, occurrence)).select();
  }

  /**
   * Focuses the matching `#id` row (at the given occurrence).
   */
  async focusRow(id: string, occurrence = 0): Promise<void> {
    await (await this.getRowHarness(id, occurrence)).focus();
  }

  /**
   * Blurs the matching `#id` row (at the given occurrence).
   */
  async blurRow(id: string, occurrence = 0): Promise<void> {
    const index = await this.findRowIndex(id, occurrence);
    const rows = await this.getRowHarnesses();
    await rows[index].blur();
  }

  /**
   * Hovers the matching `#id` row (at the given occurrence). When `pointer` is
   * provided, dispatches only `mouseenter` at those client coordinates instead
   * of calling `TestElement.hover()` (which also fires `pointerenter` and
   * `mouseover`).
   */
  async hoverRow(
    id: string,
    occurrence = 0,
    pointer?: {readonly x: number; readonly y: number},
  ): Promise<void> {
    const index = await this.findRowIndex(id, occurrence);
    const rows = await this.getRowHarnesses();
    await rows[index].hover(pointer);
  }

  /**
   * Moves the pointer away from the matching `#id` row (at the given
   * occurrence). When `pointer` is provided, dispatches only `mouseleave` at
   * those client coordinates instead of calling `TestElement.mouseAway()`
   * (which also fires `pointerleave` and `mouseout`).
   */
  async unhoverRow(
    id: string,
    occurrence = 0,
    pointer?: {readonly x: number; readonly y: number},
  ): Promise<void> {
    const index = await this.findRowIndex(id, occurrence);
    const rows = await this.getRowHarnesses();
    await rows[index].unhover(pointer);
  }

  /** Dispatches a `mousemove` event on the panel host at the given client coordinates. */
  async movePointer(pointer: {readonly x: number; readonly y: number}): Promise<void> {
    await (await this.host()).dispatchEvent('mousemove', {clientX: pointer.x, clientY: pointer.y});
  }

  /** Dispatches a `mouseleave` event on the panel host. */
  async leavePanel(): Promise<void> {
    await (await this.host()).dispatchEvent('mouseleave');
  }

  /**
   * Focuses the matching `#id` row (at the given occurrence) and dispatches the given key.
   */
  async pressKeyOnRow(id: string, key: string | TestKey, occurrence = 0): Promise<void> {
    await (await this.getRowHarness(id, occurrence)).pressKey(key);
  }

  /**
   * Clicks the expand/collapse toggle on the matching `#id` row (at the given occurrence).
   */
  async toggleRow(id: string, occurrence = 0): Promise<void> {
    await (await this.getRowHarness(id, occurrence)).toggle();
  }

  /**
   * Shows, reads, and hides the tooltip text for the matching `#id` row (at the given occurrence).
   */
  async getTooltipText(id: string, occurrence = 0): Promise<string> {
    const index = await this.findRowIndex(id, occurrence);
    const tooltips = await this.getRowTooltips();
    const tooltip = tooltips[index];
    if (await tooltip.isDisabled()) {
      return '';
    }
    await tooltip.show();
    const text = await tooltip.getTooltipText();
    await tooltip.hide();
    return text;
  }

  /**
   * Clicks the edit comment icon button for the matching `#id` row (at the given occurrence).
   */
  async clickEditCommentForRow(id: string, occurrence = 0): Promise<void> {
    await (await this.getRowHarness(id, occurrence)).clickEditComment();
  }

  /**
   * Focuses the edit comment icon button for the matching `#id` row and dispatches the given key.
   */
  async pressKeyOnEditCommentForRow(
    id: string,
    key: string | TestKey,
    occurrence = 0,
  ): Promise<void> {
    await (await this.getRowHarness(id, occurrence)).pressKeyOnEditComment(key);
  }

  /**
   * Returns whether the edit comment icon button is disabled for the matching `#id` row.
   */
  async isEditCommentDisabledForRow(id: string, occurrence = 0): Promise<boolean> {
    return (await this.getRowHarness(id, occurrence)).isEditCommentDisabled();
  }

  /**
   * Focuses the edit comment icon button for the matching `#id` row (at the given occurrence).
   */
  async focusEditCommentForRow(id: string, occurrence = 0): Promise<void> {
    await (await this.getRowHarness(id, occurrence)).focusEditComment();
  }

  /**
   * Returns the `tabindex` of the edit comment icon button for the matching `#id` row.
   */
  async getEditCommentTabIndexForRow(id: string, occurrence = 0): Promise<number | null> {
    return (await this.getRowHarness(id, occurrence)).getEditCommentTabIndex();
  }

  /**
   * Returns the accessible label of the edit comment icon button for the matching `#id` row.
   */
  async getEditCommentAriaLabelForRow(id: string, occurrence = 0): Promise<string | null> {
    return (await this.getRowHarness(id, occurrence)).getEditCommentAriaLabel();
  }

  /**
   * Returns the Material icon ligature rendered inside the edit comment button for the matching `#id` row.
   */
  async getEditCommentIconForRow(id: string, occurrence = 0): Promise<string> {
    return (await this.getRowHarness(id, occurrence)).getEditCommentIcon();
  }

  private async getRowHarness(id: string, occurrence: number): Promise<ComponentTreeRowHarness> {
    const index = await this.findRowIndex(id, occurrence);
    const rows = await this.getRowHarnesses();
    return rows[index];
  }

  private async findRowIndex(id: string, occurrence: number): Promise<number> {
    const ids = await this.getRowIds();
    let seen = 0;
    for (let index = 0; index < ids.length; index++) {
      if (ids[index] === id) {
        if (seen === occurrence) {
          return index;
        }
        seen++;
      }
    }
    throw new Error(`Row "${id}" (occurrence ${occurrence}) not found in [${ids.join(', ')}].`);
  }
}

class ComponentTreeSectionHarness extends ComponentHarness {
  static hostSelector = '[role="treegrid"]';

  private readonly getRowHarnesses = this.locatorForAll(ComponentTreeRowHarness);

  async getSummary(): Promise<ComponentTreeSectionSummary> {
    const rows = await Promise.all((await this.getRowHarnesses()).map(row => row.getSummary()));
    return {
      label: await (await this.host()).getAttribute('aria-label'),
      rowIds: rows.map(row => row.id),
      tabStops: rows.filter(row => row.tabIndex === 0).map(row => row.id),
    };
  }
}

class ComponentTreeRowHarness extends ComponentHarness {
  static hostSelector = '.tree-row';

  private readonly getViaElement = this.locatorForOptional('.via');
  private readonly getTypeElement = this.locatorFor('.type');
  private readonly getIdElement = this.locatorFor('.id');
  private readonly getBadgeElements = this.locatorForAll('.badge');
  private readonly getToggleElement = this.locatorForOptional('.toggle');
  private readonly getGridcellElements = this.locatorForAll('[role="gridcell"]');
  private readonly getEditCommentButton = this.locatorFor(
    MatButtonHarness.with({selector: '.edit-comment-button'}),
  );
  private readonly getEditCommentIconElement = this.locatorFor('.edit-comment-button mat-icon');

  async getSummary(): Promise<ComponentTreeRowSummary> {
    const host = await this.host();
    const viaElement = await this.getViaElement();
    const typeElement = await this.getTypeElement();
    const idElement = await this.getIdElement();
    const badgeElements = await this.getBadgeElements();
    const toggleElement = await this.getToggleElement();
    const gridcellElements = await this.getGridcellElements();

    const expandedAttribute = await host.getAttribute('aria-expanded');
    const levelAttribute = await host.getAttribute('aria-level');
    const tabIndexAttribute = await host.getAttribute('tabindex');

    return {
      via: viaElement ? await viaElement.text() : null,
      type: await typeElement.text(),
      id: await idElement.text(),
      badges: await Promise.all(badgeElements.map(badge => badge.text())),
      missing: await host.hasClass('missing'),
      cycle: await host.hasClass('cycle'),
      expanded: expandedAttribute === null ? null : expandedAttribute === 'true',
      selected: (await host.getAttribute('aria-selected')) === 'true',
      level: levelAttribute === null ? null : Number(levelAttribute),
      tabIndex: tabIndexAttribute === null ? null : Number(tabIndexAttribute),
      focused: await host.isFocused(),
      toggleIsInteractive: toggleElement
        ? await toggleElement.matchesSelector('button, [role="button"], a[href]')
        : false,
      toggleAriaHidden: toggleElement ? await toggleElement.getAttribute('aria-hidden') : null,
      hasComment: await host.hasClass('has-comment'),
      role: await host.getAttribute('role'),
      gridcellCount: gridcellElements.length,
    };
  }

  async getId(): Promise<string> {
    return (await this.getIdElement()).text();
  }

  async select(): Promise<void> {
    await (await this.host()).click();
  }

  async focus(): Promise<void> {
    await (await this.host()).focus();
  }

  async blur(): Promise<void> {
    await (await this.host()).blur();
  }

  async hover(pointer?: {readonly x: number; readonly y: number}): Promise<void> {
    const host = await this.host();
    if (pointer) {
      await host.dispatchEvent('mouseenter', {clientX: pointer.x, clientY: pointer.y});
      return;
    }
    await host.hover();
  }

  async unhover(pointer?: {readonly x: number; readonly y: number}): Promise<void> {
    const host = await this.host();
    if (pointer) {
      await host.dispatchEvent('mouseleave', {clientX: pointer.x, clientY: pointer.y});
      return;
    }
    await host.mouseAway();
  }

  async pressKey(key: string | TestKey): Promise<void> {
    await (await this.host()).sendKeys(key);
  }

  async toggle(): Promise<void> {
    const toggle = await this.getToggleElement();
    if (!toggle) {
      throw new Error(`Row ${await this.getId()} does not have an expand/collapse toggle.`);
    }
    await toggle.click();
  }

  private async getEditCommentButtonHost(): Promise<TestElement> {
    const button = await this.getEditCommentButton();
    return button.host();
  }

  async clickEditComment(): Promise<void> {
    await (await this.getEditCommentButton()).click();
  }

  async pressKeyOnEditComment(key: string | TestKey): Promise<void> {
    const buttonHost = await this.getEditCommentButtonHost();
    await buttonHost.focus();
    await buttonHost.sendKeys(key);
  }

  async isEditCommentDisabled(): Promise<boolean> {
    return (await this.getEditCommentButton()).isDisabled();
  }

  async focusEditComment(): Promise<void> {
    const buttonHost = await this.getEditCommentButtonHost();
    await buttonHost.focus();
  }

  async getEditCommentTabIndex(): Promise<number | null> {
    const buttonHost = await this.getEditCommentButtonHost();
    const value = await buttonHost.getAttribute('tabindex');
    if (value === null || value.trim() === '') return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  async getEditCommentAriaLabel(): Promise<string | null> {
    const buttonHost = await this.getEditCommentButtonHost();
    return buttonHost.getAttribute('aria-label');
  }

  async getEditCommentIcon(): Promise<string> {
    return (await (await this.getEditCommentIconElement()).text()).trim();
  }
}
