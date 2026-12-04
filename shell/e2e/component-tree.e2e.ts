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

import {type Page} from '@playwright/test';
import {expect, test} from './fixtures';
import {previewFrame} from '../src/app/preview/testing/preview-frame-locators';
import {RENDERER_URLS} from '../src/app/preview/testing/renderer-urls';
import {ComposerPanelId} from '../src/app/shell/composer-workspace/composer-panel-id';
import {getMonacoContent, resetStorageOnce} from './helpers';

async function dockPanelRight(page: Page, panelId: ComposerPanelId): Promise<boolean> {
  return page.evaluate(id => {
    const host = document.querySelector('a2ui-composer-workspace');
    if (!host) return false;
    const workspace = (
      window as unknown as {
        ng?: {
          getComponent: (el: Element) => {
            composerDockview?: {
              api: {
                getGroupPanel: (panelId: string) => {
                  api: {group: unknown; moveTo: (opts: unknown) => void};
                };
              };
            };
          };
        };
      }
    ).ng?.getComponent(host);
    const panel = workspace?.composerDockview?.api?.getGroupPanel(id);
    if (!panel) return false;
    panel.api.moveTo({group: panel.api.group, position: 'right'});
    return true;
  }, panelId);
}

test.beforeEach(async ({page}) => {
  await resetStorageOnce(page, {
    a2ui_composer_force_1p: 'true',
  });
});

test.describe('Component Tree Panel', () => {
  test('opens Component Tree tab and renders collapsible surface hierarchy', async ({page}) => {
    const pageErrors: string[] = [];
    page.on('pageerror', error => pageErrors.push(error.message));

    await page.goto(`/?renderer=${RENDERER_URLS.angular}`);
    await expect(previewFrame(page).getByRole('button', {name: 'Search Cars'})).toBeVisible();

    await page.locator('.dv-tab', {hasText: /^Component Tree/}).click();

    const treeContainer = page.locator('a2ui-composer-component-tree .component-tree-container');
    await expect(treeContainer).toBeVisible();
    await expect(treeContainer.locator('.surface-header')).toContainText('sample-surface');
    await expect(treeContainer.locator('.surface-header')).toContainText('7 components');

    const rowIds = treeContainer.locator('.tree-row .id');
    await expect(rowIds).toHaveText([
      '#root',
      '#title',
      '#location_input',
      '#pickup_input',
      '#dropoff_input',
      '#book_button',
      '#book_button_text',
    ]);

    const bookButtonToggle = treeContainer
      .locator('.tree-row', {hasText: '#book_button'})
      .first()
      .locator('.toggle');
    await bookButtonToggle.click();
    await expect(rowIds).toHaveText([
      '#root',
      '#title',
      '#location_input',
      '#pickup_input',
      '#dropoff_input',
      '#book_button',
    ]);

    await bookButtonToggle.click();
    await expect(rowIds).toHaveText([
      '#root',
      '#title',
      '#location_input',
      '#pickup_input',
      '#dropoff_input',
      '#book_button',
      '#book_button_text',
    ]);
    expect(pageErrors).toEqual([]);
  });

  test('selects a component from the tree, edits its property, and updates the preview and draft', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto(`/?renderer=${RENDERER_URLS.angular}`);
    await expect(previewFrame(page).getByRole('button', {name: 'Search Cars'})).toBeVisible();

    await page.getByRole('tab', {name: 'Component Tree'}).click();
    await page.getByRole('treeitem', {name: /#book_button_text/}).click();

    await expect(page.getByRole('tab', {name: 'Property Editor', selected: true})).toBeVisible();
    const propertyEditor = page.locator('a2ui-composer-property-editor');
    await expect(propertyEditor.locator('[data-property-header]')).toContainText(
      'Text #book_button_text',
    );
    const textInput = propertyEditor.getByRole('textbox', {name: 'text', exact: true});
    await expect(textInput).toHaveValue('Search Cars');

    await textInput.fill('Book Now');

    await page.getByRole('tab', {name: 'Rendered A2UI Preview'}).click();
    await expect(previewFrame(page).getByRole('button', {name: 'Book Now'})).toBeVisible();
    await expect
      .poll(async () => {
        const draft: unknown = JSON.parse(await getMonacoContent(page));
        return draft;
      })
      .toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            createSurface: expect.objectContaining({
              components: expect.arrayContaining([
                {
                  id: 'book_button_text',
                  component: 'Text',
                  text: 'Book Now',
                },
              ]),
            }),
          }),
        ]),
      );
    expect(pageErrors).toEqual([]);
  });

  test('highlights the preview component on hover and focus and clears when unhovered or blurred', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto(`/?renderer=${RENDERER_URLS.angular}`);

    const preview = previewFrame(page);
    const searchButton = preview.getByRole('button', {name: 'Search Cars'});
    await expect(searchButton).toBeVisible();

    // Dock Component Tree beside Rendered A2UI Preview so both panels stay visible together.
    expect(await dockPanelRight(page, ComposerPanelId.ComponentTree)).toBe(true);
    await expect(searchButton).toBeVisible();

    // TODO: Remove this fallback once renderer hosts stamp data-a2ui-surface-id
    // and data-a2ui-component-id on rendered components.
    await searchButton.evaluate(button => {
      if (document.querySelector('[data-a2ui-component-id="book_button"]')) return;
      button.setAttribute('data-a2ui-surface-id', 'sample-surface');
      button.setAttribute('data-a2ui-component-id', 'book_button');
    });

    const bookButtonRow = page.getByRole('treeitem', {name: /#book_button\b/});
    const overlays = preview.locator('[data-a2ui-inspector-overlay] > div');

    await bookButtonRow.hover();
    await expect(overlays).toHaveCount(1);
    await expect(overlays.first()).toBeVisible();
    await expect(overlays.first()).toContainText('Button #book_button');

    const [buttonBox, overlayBox] = await Promise.all([
      searchButton.boundingBox(),
      overlays.first().boundingBox(),
    ]);
    expect(buttonBox).not.toBeNull();
    expect(overlayBox).not.toBeNull();
    expect(Math.abs(overlayBox!.x - buttonBox!.x)).toBeLessThanOrEqual(4);
    expect(Math.abs(overlayBox!.y - buttonBox!.y)).toBeLessThanOrEqual(4);
    expect(Math.abs(overlayBox!.width - buttonBox!.width)).toBeLessThanOrEqual(4);
    expect(Math.abs(overlayBox!.height - buttonBox!.height)).toBeLessThanOrEqual(4);

    await page.getByRole('tab', {name: 'Component Tree'}).hover();
    await expect(overlays).toHaveCount(0);

    await bookButtonRow.focus();
    await expect(overlays).toHaveCount(1);
    await expect(overlays.first()).toBeVisible();
    await expect(overlays.first()).toContainText('Button #book_button');

    await bookButtonRow.blur();
    await expect(overlays).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });
});
