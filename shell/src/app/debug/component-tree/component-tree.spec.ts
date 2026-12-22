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

import {TestKey} from '@angular/cdk/testing';
import {TestbedHarnessEnvironment} from '@angular/cdk/testing/testbed';
import {DOCUMENT, signal, WritableSignal} from '@angular/core';
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {MatDialog} from '@angular/material/dialog';
import {firstValueFrom} from 'rxjs';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {type HighlightComponentPayload, PreviewBridgeMessageType} from 'a2ui-bridge';
import {ChatState} from '../../chat/chat-state/chat-state';
import {ComponentComments} from '../../chat/component-comments/component-comments';
import {StateSync} from '../../chat/state-sync/state-sync';
import {ComposerPanelId, OpenPanelEvent} from '../../shell/composer-workspace/composer-panel-id';
import {HostCommunication} from '../../shell/host-communication/host-communication';
import {CatalogManagement} from '../../storage/catalog-management/catalog-management';
import {Catalog} from '../../storage/models/catalog-storage.model';
import {formatJson} from '../../utils/json';
import {ComponentTree} from './component-tree';
import {ComponentCommentDialogHarness} from './component-comment-dialog/test/component-comment-dialog.harness';
import {ComponentTreeHarness} from './test/component-tree.harness';

const COMMON = 'https://a2ui.org/specification/v1_0/common_types.json#/$defs';

const PRIMARY_CATALOG: Catalog = {
  catalogId: 'primary-catalog',
  components: {
    Column: {properties: {children: {$ref: `${COMMON}/ChildList`}}},
    Card: {properties: {child: {$ref: `${COMMON}/Child`}}},
    Text: {properties: {text: {type: 'string'}}},
  },
};

const MERGED_CATALOG: Catalog = {
  catalogId: 'primary-catalog',
  components: {
    ...PRIMARY_CATALOG.components,
    Modal: {
      properties: {
        trigger: {$ref: `${COMMON}/Child`},
        content: {$ref: `${COMMON}/Child`},
      },
    },
  },
};

const SECONDARY_MODAL_MESSAGES = [
  {
    version: '1.0',
    createSurface: {
      surfaceId: 's',
      catalogId: 'primary-catalog',
      components: [
        {id: 'root', component: 'Column', children: ['modal']},
        {id: 'modal', component: 'Modal', trigger: 'open', content: 'body'},
        {id: 'open', component: 'Text', text: 'Open'},
        {id: 'body', component: 'Text', text: 'Details'},
      ],
    },
  },
];

const surfaceDraft = (components: Array<Record<string, unknown>>) =>
  formatJson([
    {
      version: '1.0',
      createSurface: {surfaceId: 's', catalogId: 'primary-catalog', components},
    },
  ]);

describe('ComponentTree', () => {
  let fixture: ComponentFixture<ComponentTree>;
  let harness: ComponentTreeHarness;
  let component: ComponentTree;
  let activeDraft: WritableSignal<string>;
  let sessionResetNonce: WritableSignal<number>;
  let activeCatalog: WritableSignal<Catalog | null>;
  let mergedActiveCatalog: WritableSignal<Catalog | null>;
  let highlightSession: WritableSignal<number | null>;
  let updateDraftSpy: ReturnType<typeof vi.fn>;
  let sendMessageSpy: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    activeDraft = signal(formatJson(SECONDARY_MODAL_MESSAGES));
    sessionResetNonce = signal(0);
    activeCatalog = signal<Catalog | null>(null);
    mergedActiveCatalog = signal<Catalog | null>(null);
    highlightSession = signal<number | null>(1);
    updateDraftSpy = vi.fn((next: string) => activeDraft.set(next));
    sendMessageSpy = vi.fn().mockReturnValue(true);

    await TestBed.configureTestingModule({
      imports: [ComponentTree],
      providers: [
        {
          provide: StateSync,
          useValue: {
            activeDraft,
            sessionResetNonce,
            externalDraftNonce: signal(0),
            updateDraft: updateDraftSpy,
          },
        },
        {
          provide: CatalogManagement,
          useValue: {
            activeCatalog,
            mergedActiveCatalog,
          },
        },
        {
          provide: HostCommunication,
          useValue: {
            highlightSession,
            sendMessage: sendMessageSpy,
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ComponentTree);
    component = fixture.componentInstance;
    fixture.detectChanges();
    harness = await TestbedHarnessEnvironment.harnessForFixture(fixture, ComponentTreeHarness);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('prefers mergedActiveCatalog over activeCatalog so secondary catalog reference slots are expanded', async () => {
    activeCatalog.set(PRIMARY_CATALOG);
    mergedActiveCatalog.set(MERGED_CATALOG);
    fixture.detectChanges();

    const rows = await harness.getRows();

    expect(rows.map(row => row.id)).toEqual(['#root', '#modal', '#open', '#body']);
    expect(rows.map(row => row.via)).toEqual([null, 'children:', 'trigger:', 'content:']);
    expect(await harness.hasUnreachableHeader()).toBe(false);
  });

  it('falls back to activeCatalog when mergedActiveCatalog is null', async () => {
    activeCatalog.set(MERGED_CATALOG);
    mergedActiveCatalog.set(null);
    fixture.detectChanges();

    const rows = await harness.getRows();

    expect(rows.map(row => row.id)).toEqual(['#root', '#modal', '#open', '#body']);
    expect(rows.map(row => row.via)).toEqual([null, 'children:', 'trigger:', 'content:']);
    expect(await harness.hasUnreachableHeader()).toBe(false);
  });

  it('renders a parse error message and no tree rows when the active draft is invalid JSON', async () => {
    activeDraft.set('{invalid');
    fixture.detectChanges();

    expect(await harness.getErrorMessage()).toContain('The A2UI JSON is invalid:');
    expect(await harness.getTrees()).toEqual([]);
    expect(await harness.getRowIds()).toEqual([]);
  });

  it('renders an empty-state message when the draft has no surfaces', async () => {
    activeDraft.set('[]');
    fixture.detectChanges();

    expect(await harness.getMessages()).toEqual(['No surfaces.']);
    expect(await harness.getTrees()).toEqual([]);
    expect(await harness.getRowIds()).toEqual([]);
  });

  it.each([
    {label: 'empty', draft: ''},
    {label: 'whitespace-only', draft: '   \n\t  '},
  ])(
    'renders an empty-state message without a parse error when the draft is $label',
    async ({draft}) => {
      activeDraft.set(draft);
      fixture.detectChanges();

      expect(await harness.getErrorMessage()).toBeNull();
      expect(await harness.getMessages()).toEqual(['No surfaces.']);
      expect(await harness.getRowIds()).toEqual([]);
    },
  );

  it('renders a missing-root message and unreachable section when root is absent', async () => {
    activeCatalog.set(PRIMARY_CATALOG);
    activeDraft.set(
      formatJson([
        {
          version: '1.0',
          createSurface: {
            surfaceId: 's',
            catalogId: 'primary-catalog',
            components: [{id: 'orphan', component: 'Text', text: 'Standalone'}],
          },
        },
      ]),
    );
    fixture.detectChanges();

    expect(await harness.getMessages()).toEqual(['No root component.']);
    expect(await harness.hasUnreachableHeader()).toBe(true);
    expect(await harness.getTrees()).toEqual([
      {
        label: 'Surface s, not reachable from root',
        rowIds: ['#orphan'],
        tabStops: ['#orphan'],
      },
    ]);
  });

  it('collapses and re-expands child rows when toggling a branch node', async () => {
    activeCatalog.set(MERGED_CATALOG);
    fixture.detectChanges();

    await harness.toggleRow('#modal');

    const collapsedRows = await harness.getRows();
    expect(collapsedRows.map(row => row.id)).toEqual(['#root', '#modal']);
    expect(collapsedRows[1].expanded).toBe(false);

    await harness.toggleRow('#modal');

    const expandedRows = await harness.getRows();
    expect(expandedRows.map(row => row.id)).toEqual(['#root', '#modal', '#open', '#body']);
    expect(expandedRows[1].expanded).toBe(true);
  });

  it('isolates collapsed state per surface when surfaces share component ids', async () => {
    activeCatalog.set(PRIMARY_CATALOG);
    activeDraft.set(
      formatJson([
        {
          version: '1.0',
          createSurface: {
            surfaceId: 'first',
            catalogId: 'primary-catalog',
            components: [
              {id: 'root', component: 'Column', children: ['childA']},
              {id: 'childA', component: 'Text', text: 'A'},
            ],
          },
        },
        {
          version: '1.0',
          createSurface: {
            surfaceId: 'second',
            catalogId: 'primary-catalog',
            components: [
              {id: 'root', component: 'Column', children: ['childB']},
              {id: 'childB', component: 'Text', text: 'B'},
            ],
          },
        },
      ]),
    );
    fixture.detectChanges();

    await harness.toggleRow('#root', 0);

    const rows = await harness.getRows();
    expect(rows.map(row => ({id: row.id, expanded: row.expanded}))).toEqual([
      {id: '#root', expanded: false},
      {id: '#root', expanded: true},
      {id: '#childB', expanded: null},
    ]);
  });

  it('renders badges and tooltips for missing, cyclic, template, and shared nodes', async () => {
    activeCatalog.set(PRIMARY_CATALOG);
    activeDraft.set(
      formatJson([
        {
          version: '1.0',
          createSurface: {
            surfaceId: 's',
            catalogId: 'primary-catalog',
            components: [
              {
                id: 'root',
                component: 'Column',
                children: ['ghost', 'loop', 'templatedPath', 'templatedNoPath', 'sharedLeaf'],
              },
              {id: 'loop', component: 'Card', child: 'loop'},
              {
                id: 'templatedPath',
                component: 'Column',
                children: {componentId: 'sharedLeaf', path: '/items'},
              },
              {
                id: 'templatedNoPath',
                component: 'Column',
                children: {componentId: 'itemRow'},
              },
              {id: 'sharedLeaf', component: 'Text', text: 'Shared'},
              {id: 'itemRow', component: 'Text', text: 'Row'},
            ],
          },
        },
      ]),
    );
    fixture.detectChanges();

    const rows = await harness.getRows();

    expect(rows.map(row => ({id: row.id, badges: row.badges}))).toEqual([
      {id: '#root', badges: []},
      {id: '#ghost', badges: ['missing']},
      {id: '#loop', badges: ['shared']},
      {id: '#loop', badges: ['shared', 'cycle']},
      {id: '#templatedPath', badges: []},
      {id: '#sharedLeaf', badges: ['each /items', 'shared']},
      {id: '#templatedNoPath', badges: []},
      {id: '#itemRow', badges: ['each item']},
      {id: '#sharedLeaf', badges: ['shared']},
    ]);
    expect(await harness.getTooltipText('#root')).toBe('');
    expect(await harness.getTooltipText('#ghost')).toBe(
      'Component "ghost" is not defined in this surface.',
    );
    expect(await harness.getTooltipText('#loop', 1)).toBe(
      'Reference cycle: "loop" is one of its own ancestors, so it is not expanded again.',
    );
    expect(await harness.getTooltipText('#sharedLeaf')).toBe(
      'Rendered once per item of /items.\n"sharedLeaf" is referenced from more than one place.',
    );
    expect(await harness.getTooltipText('#itemRow')).toBe(
      'Rendered once per item of the data list.',
    );
  });

  it('renders the truncated warning badge when a surface exceeds MAX_NODES', async () => {
    activeCatalog.set(MERGED_CATALOG);
    fixture.detectChanges();
    // Collapse root first so jsdom does not instantiate 5,000 MatTooltip DOM rows.
    await harness.toggleRow('#root');

    const levels = Array.from({length: 12}, (_, index) => ({
      id: `n${index}`,
      component: 'Column',
      children: [`n${index + 1}`, `n${index + 1}`],
    }));
    activeDraft.set(
      formatJson([
        {
          version: '1.0',
          createSurface: {
            surfaceId: 's',
            catalogId: 'primary-catalog',
            components: [
              {id: 'root', component: 'Column', children: ['n0', 'n0']},
              ...levels,
              {id: 'n12', component: 'Text', text: 'Leaf'},
            ],
          },
        },
      ]),
    );
    fixture.detectChanges();

    expect(await harness.hasTruncatedBadge()).toBe(true);
    expect(await harness.getRowIds()).toEqual(['#root']);
  });

  describe('selection and keyboard navigation', () => {
    beforeEach(() => {
      activeCatalog.set(MERGED_CATALOG);
      fixture.detectChanges();
    });

    it('starts with no node selected', () => {
      expect(component.selected()).toBeNull();
      expect(component.selectedComponent()).toBeNull();
    });

    it('selects a node on click and dispatches OpenPanelEvent for PropertyEditor', async () => {
      const dispatchSpy = vi.spyOn(window, 'dispatchEvent');

      await harness.selectRow('#open');

      expect(dispatchSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: OpenPanelEvent.TYPE,
          detail: {panelId: ComposerPanelId.PropertyEditor},
        }),
      );
      const rows = await harness.getRows();
      expect(rows.map(row => row.selected)).toEqual([false, false, true, false]);
      expect(component.selectedComponent()).toEqual({
        id: 'open',
        component: 'Text',
        text: 'Open',
      });
    });

    it('does not select the row or open PropertyEditor when toggling expansion', async () => {
      const dispatchSpy = vi.spyOn(window, 'dispatchEvent');

      await harness.toggleRow('#modal');

      expect(dispatchSpy).not.toHaveBeenCalled();
      expect(component.selected()).toBeNull();
      const rows = await harness.getRows();
      expect(
        rows.map(row => ({id: row.id, expanded: row.expanded, selected: row.selected})),
      ).toEqual([
        {id: '#root', expanded: true, selected: false},
        {id: '#modal', expanded: false, selected: false},
      ]);
    });

    it('updates the selected component in the active draft via updateSelectedComponent', async () => {
      await harness.selectRow('#open');

      component.updateSelectedComponent({
        id: 'open',
        component: 'Text',
        text: 'Updated Open',
      });
      fixture.detectChanges();

      expect(updateDraftSpy).toHaveBeenCalledTimes(1);
      const updatedPayload = JSON.parse(activeDraft());
      expect(updatedPayload[0].createSurface.components).toEqual([
        {id: 'root', component: 'Column', children: ['modal']},
        {id: 'modal', component: 'Modal', trigger: 'open', content: 'body'},
        {id: 'open', component: 'Text', text: 'Updated Open'},
        {id: 'body', component: 'Text', text: 'Details'},
      ]);
    });

    it('skips updateDraft when the selected component does not exist in the draft', async () => {
      activeDraft.set(surfaceDraft([{id: 'root', component: 'Column', children: ['ghost']}]));
      fixture.detectChanges();
      await harness.selectRow('#ghost');

      component.updateSelectedComponent({id: 'ghost', component: 'Text', text: 'Ignored'});

      expect(component.selected()?.id).toBe('ghost');
      expect(updateDraftSpy).not.toHaveBeenCalled();
    });

    it('switches selection when a different node is clicked', async () => {
      await harness.selectRow('#open');

      await harness.selectRow('#root');

      const rows = await harness.getRows();
      expect(rows.map(row => row.selected)).toEqual([true, false, false, false]);
      expect(component.selected()?.id).toBe('root');
    });

    it('keeps the highlight on the selected occurrence of a shared component when edited', async () => {
      activeDraft.set(
        surfaceDraft([
          {id: 'root', component: 'Column', children: ['shared', 'shared']},
          {id: 'shared', component: 'Text', text: 'Initial'},
        ]),
      );
      fixture.detectChanges();
      await harness.selectRow('#shared', 1);

      component.updateSelectedComponent({id: 'shared', component: 'Text', text: 'Updated'});
      fixture.detectChanges();

      expect((await harness.getRows()).map(row => row.selected)).toEqual([false, false, true]);
      expect(component.selected()?.key).toBe('s/root/1:shared');
    });

    it('re-resolves selection by (surfaceId, id) when sibling indices shift', async () => {
      await harness.selectRow('#body');

      activeDraft.set(
        surfaceDraft([
          {id: 'root', component: 'Column', children: ['modal']},
          {id: 'modal', component: 'Modal', content: 'body'},
          {id: 'body', component: 'Text', text: 'Details'},
        ]),
      );
      fixture.detectChanges();

      expect((await harness.getRows()).map(row => ({id: row.id, selected: row.selected}))).toEqual([
        {id: '#root', selected: false},
        {id: '#modal', selected: false},
        {id: '#body', selected: true},
      ]);
      expect(component.selected()?.key).toBe('s/root/0:modal/0:body');
    });

    it('re-resolves selection when a catalog update moves the selected component into the tree', async () => {
      activeCatalog.set(null);
      fixture.detectChanges();
      await harness.selectRow('#open');

      activeCatalog.set(MERGED_CATALOG);
      fixture.detectChanges();

      expect((await harness.getRows()).map(row => ({id: row.id, selected: row.selected}))).toEqual([
        {id: '#root', selected: false},
        {id: '#modal', selected: false},
        {id: '#open', selected: true},
        {id: '#body', selected: false},
      ]);
      expect(component.selected()?.key).toBe('s/root/0:modal/0:open');
    });

    it('clears selection when the selected component is removed', async () => {
      await harness.selectRow('#open');

      activeDraft.set(
        surfaceDraft([
          {id: 'root', component: 'Column', children: ['body']},
          {id: 'body', component: 'Text', text: 'Details'},
        ]),
      );
      fixture.detectChanges();

      expect((await harness.getRows()).map(row => ({id: row.id, selected: row.selected}))).toEqual([
        {id: '#root', selected: false},
        {id: '#body', selected: false},
      ]);
      expect(component.selected()).toBeNull();
      expect(component.selectedComponent()).toBeNull();
    });

    it('clears selection when the session resets even if the draft keeps the same component', async () => {
      await harness.selectRow('#root');

      sessionResetNonce.update(count => count + 1);
      fixture.detectChanges();

      expect((await harness.getRows()).map(row => row.selected)).toEqual([
        false,
        false,
        false,
        false,
      ]);
      expect(component.selected()).toBeNull();
      expect(component.selectedComponent()).toBeNull();
    });

    it('preserves selection across transient invalid JSON and re-resolves once valid again', async () => {
      await harness.selectRow('#body');

      activeDraft.set('{invalid');
      fixture.detectChanges();
      activeDraft.set(
        surfaceDraft([
          {id: 'root', component: 'Column', children: ['body']},
          {id: 'body', component: 'Text', text: 'Details'},
        ]),
      );
      fixture.detectChanges();

      expect((await harness.getRows()).map(row => ({id: row.id, selected: row.selected}))).toEqual([
        {id: '#root', selected: false},
        {id: '#body', selected: true},
      ]);
      expect(component.selected()?.key).toBe('s/root/0:body');
    });

    describe('keyboard navigation', () => {
      it('sets roving tabindex, aria-level, and treegrid row/gridcell roles on tree rows', async () => {
        const rows = await harness.getRows();

        expect(rows.map(row => row.tabIndex)).toEqual([0, -1, -1, -1]);
        expect(rows.map(row => row.level)).toEqual([1, 2, 3, 3]);
        expect(rows.map(row => ({role: row.role, gridcellCount: row.gridcellCount}))).toEqual([
          {role: 'row', gridcellCount: 2},
          {role: 'row', gridcellCount: 2},
          {role: 'row', gridcellCount: 2},
          {role: 'row', gridcellCount: 2},
        ]);
      });

      it('hides branch toggles from the accessibility tree without rendering them as interactive controls', async () => {
        const rows = await harness.getRows();

        expect(
          rows.map(row => ({
            id: row.id,
            toggleIsInteractive: row.toggleIsInteractive,
            toggleAriaHidden: row.toggleAriaHidden,
          })),
        ).toEqual([
          {id: '#root', toggleIsInteractive: false, toggleAriaHidden: 'true'},
          {id: '#modal', toggleIsInteractive: false, toggleAriaHidden: 'true'},
          {id: '#open', toggleIsInteractive: false, toggleAriaHidden: null},
          {id: '#body', toggleIsInteractive: false, toggleAriaHidden: null},
        ]);
      });

      it('resets tabindex to the first row when the focused node is collapsed', async () => {
        await harness.focusRow('#open');

        await harness.toggleRow('#modal');

        const rows = await harness.getRows();
        expect(rows.map(row => ({id: row.id, tabIndex: row.tabIndex}))).toEqual([
          {id: '#root', tabIndex: 0},
          {id: '#modal', tabIndex: -1},
        ]);
      });

      it('resets tabindex to the first row when the focused node is removed from the draft', async () => {
        await harness.focusRow('#open');

        activeDraft.set(
          formatJson([
            {
              version: '1.0',
              createSurface: {
                surfaceId: 's',
                catalogId: 'primary-catalog',
                components: [
                  {id: 'root', component: 'Column', children: ['body']},
                  {id: 'body', component: 'Text', text: 'Details'},
                ],
              },
            },
          ]),
        );
        fixture.detectChanges();

        const rows = await harness.getRows();
        expect(rows.map(row => ({id: row.id, tabIndex: row.tabIndex}))).toEqual([
          {id: '#root', tabIndex: 0},
          {id: '#body', tabIndex: -1},
        ]);
      });

      it('moves focus with ArrowDown and ArrowUp across visible rows without selecting', async () => {
        await harness.pressKeyOnRow('#root', TestKey.DOWN_ARROW);
        expect(await harness.getFocusedRowId()).toBe('#modal');
        expect(component.selected()).toBeNull();

        await harness.pressKeyOnRow('#modal', TestKey.DOWN_ARROW);
        expect(await harness.getFocusedRowId()).toBe('#open');

        await harness.pressKeyOnRow('#open', TestKey.DOWN_ARROW);
        expect(await harness.getFocusedRowId()).toBe('#body');

        await harness.pressKeyOnRow('#body', TestKey.UP_ARROW);
        expect(await harness.getFocusedRowId()).toBe('#open');

        await harness.pressKeyOnRow('#open', TestKey.UP_ARROW);
        expect(await harness.getFocusedRowId()).toBe('#modal');
      });

      it('selects the focused node and opens PropertyEditor on Enter or Space', async () => {
        const dispatchSpy = vi.spyOn(window, 'dispatchEvent');

        await harness.pressKeyOnRow('#open', TestKey.ENTER);
        expect(component.selected()?.id).toBe('open');
        expect((await harness.getRows()).map(row => row.selected)).toEqual([
          false,
          false,
          true,
          false,
        ]);
        expect(dispatchSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            type: OpenPanelEvent.TYPE,
            detail: {panelId: ComposerPanelId.PropertyEditor},
          }),
        );

        dispatchSpy.mockClear();

        await harness.pressKeyOnRow('#modal', ' ');
        expect(component.selected()?.id).toBe('modal');
        expect((await harness.getRows()).map(row => row.selected)).toEqual([
          false,
          true,
          false,
          false,
        ]);
        expect(dispatchSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            type: OpenPanelEvent.TYPE,
            detail: {panelId: ComposerPanelId.PropertyEditor},
          }),
        );
      });

      it('collapses an expanded node on ArrowLeft', async () => {
        await harness.pressKeyOnRow('#modal', TestKey.LEFT_ARROW);

        const rows = await harness.getRows();
        expect(rows.map(row => ({id: row.id, expanded: row.expanded}))).toEqual([
          {id: '#root', expanded: true},
          {id: '#modal', expanded: false},
        ]);
      });

      it('focuses the parent node on ArrowLeft from a leaf or collapsed node', async () => {
        await harness.pressKeyOnRow('#open', TestKey.LEFT_ARROW);
        expect(await harness.getFocusedRowId()).toBe('#modal');

        await harness.toggleRow('#modal');
        await harness.pressKeyOnRow('#modal', TestKey.LEFT_ARROW);
        expect(await harness.getFocusedRowId()).toBe('#root');
      });

      it('expands a collapsed node on ArrowRight', async () => {
        await harness.toggleRow('#modal');

        await harness.pressKeyOnRow('#modal', TestKey.RIGHT_ARROW);

        const rows = await harness.getRows();
        expect(rows.map(row => row.id)).toEqual(['#root', '#modal', '#open', '#body']);
        expect(rows[1].expanded).toBe(true);
      });

      it('focuses the first child on ArrowRight from an expanded node', async () => {
        await harness.pressKeyOnRow('#root', TestKey.RIGHT_ARROW);
        expect(await harness.getFocusedRowId()).toBe('#modal');

        await harness.pressKeyOnRow('#modal', TestKey.RIGHT_ARROW);
        expect(await harness.getFocusedRowId()).toBe('#open');
      });

      it('labels each surface and unreachable section as its own tree with independent tab stops', async () => {
        activeDraft.set(
          formatJson([
            {
              version: '1.0',
              createSurface: {
                surfaceId: 'first',
                catalogId: 'primary-catalog',
                components: [
                  {id: 'root', component: 'Column', children: ['childA']},
                  {id: 'childA', component: 'Text', text: 'A'},
                  {id: 'orphan', component: 'Text', text: 'Orphan'},
                ],
              },
            },
            {
              version: '1.0',
              createSurface: {
                surfaceId: 'second',
                catalogId: 'primary-catalog',
                components: [{id: 'root', component: 'Text', text: 'B'}],
              },
            },
          ]),
        );
        fixture.detectChanges();

        await harness.focusRow('#childA');

        expect(await harness.getTrees()).toEqual([
          {label: 'Surface first', rowIds: ['#root', '#childA'], tabStops: ['#childA']},
          {
            label: 'Surface first, not reachable from root',
            rowIds: ['#orphan'],
            tabStops: ['#orphan'],
          },
          {label: 'Surface second', rowIds: ['#root'], tabStops: ['#root']},
        ]);
      });

      it('scopes ArrowDown and ArrowUp navigation to the active tree', async () => {
        activeDraft.set(
          formatJson([
            {
              version: '1.0',
              createSurface: {
                surfaceId: 'first',
                catalogId: 'primary-catalog',
                components: [
                  {id: 'root', component: 'Text', text: 'A'},
                  {id: 'orphan', component: 'Text', text: 'Orphan'},
                ],
              },
            },
            {
              version: '1.0',
              createSurface: {
                surfaceId: 'second',
                catalogId: 'primary-catalog',
                components: [{id: 'root', component: 'Text', text: 'B'}],
              },
            },
          ]),
        );
        fixture.detectChanges();

        await harness.pressKeyOnRow('#root', TestKey.DOWN_ARROW, 0);
        expect((await harness.getRows()).map(row => row.focused)).toEqual([true, false, false]);

        await harness.pressKeyOnRow('#orphan', TestKey.UP_ARROW);
        expect(await harness.getFocusedRowId()).toBe('#orphan');

        await harness.pressKeyOnRow('#root', TestKey.UP_ARROW, 1);
        expect((await harness.getRows()).map(row => row.focused)).toEqual([false, false, true]);
      });

      it('moves focus to the first and last visible rows on Home and End without changing selection', async () => {
        await harness.selectRow('#open');

        await harness.pressKeyOnRow('#open', TestKey.END);
        const focusedAfterEnd = await harness.getFocusedRowId();
        await harness.pressKeyOnRow('#body', TestKey.HOME);
        const focusedAfterHome = await harness.getFocusedRowId();

        expect(focusedAfterEnd).toBe('#body');
        expect(focusedAfterHome).toBe('#root');
        expect(component.selected()?.id).toBe('open');
        expect(
          (await harness.getRows()).map(row => ({
            id: row.id,
            selected: row.selected,
            tabIndex: row.tabIndex,
          })),
        ).toEqual([
          {id: '#root', selected: false, tabIndex: 0},
          {id: '#modal', selected: false, tabIndex: -1},
          {id: '#open', selected: true, tabIndex: -1},
          {id: '#body', selected: false, tabIndex: -1},
        ]);
      });

      it('scopes Home and End to visible rows in the active tree without expanding collapsed branches', async () => {
        activeDraft.set(
          surfaceDraft([
            {id: 'root', component: 'Column', children: ['modal']},
            {id: 'modal', component: 'Modal', trigger: 'open', content: 'body'},
            {id: 'open', component: 'Text', text: 'Open'},
            {id: 'body', component: 'Text', text: 'Details'},
            {id: 'orphanA', component: 'Text', text: 'Orphan A'},
            {id: 'orphanB', component: 'Text', text: 'Orphan B'},
          ]),
        );
        fixture.detectChanges();
        await harness.toggleRow('#modal');

        await harness.pressKeyOnRow('#root', TestKey.END);
        const focusedAfterEnd = await harness.getFocusedRowId();
        await harness.pressKeyOnRow('#orphanB', TestKey.HOME);
        const focusedAfterOrphanHome = await harness.getFocusedRowId();

        expect(focusedAfterEnd).toBe('#modal');
        expect(focusedAfterOrphanHome).toBe('#orphanA');
        expect(
          (await harness.getRows()).map(row => ({id: row.id, expanded: row.expanded})),
        ).toEqual([
          {id: '#root', expanded: true},
          {id: '#modal', expanded: false},
          {id: '#orphanA', expanded: null},
          {id: '#orphanB', expanded: null},
        ]);
      });
    });
  });

  describe('preview highlighting', () => {
    const highlightMessage = (payload: HighlightComponentPayload) => ({
      type: PreviewBridgeMessageType.HIGHLIGHT_COMPONENT,
      payload,
    });
    const CLEAR_HIGHLIGHT = highlightMessage({surfaceId: null, componentId: null});

    beforeEach(() => {
      activeCatalog.set(MERGED_CATALOG);
      fixture.detectChanges();
    });

    it('does not send HIGHLIGHT_COMPONENT on initial render', () => {
      expect(sendMessageSpy).not.toHaveBeenCalled();
    });

    it('highlights a component on hover and clears the highlight on mouseleave', async () => {
      await harness.hoverRow('#open');

      expect(sendMessageSpy).toHaveBeenLastCalledWith(
        highlightMessage({surfaceId: 's', componentId: 'open', label: 'Text #open'}),
      );

      await harness.unhoverRow('#open');

      expect(sendMessageSpy).toHaveBeenLastCalledWith(CLEAR_HIGHLIGHT);
    });

    it('highlights a component on focus and clears the highlight on blur', async () => {
      await harness.focusRow('#modal');

      expect(sendMessageSpy).toHaveBeenLastCalledWith(
        highlightMessage({surfaceId: 's', componentId: 'modal', label: 'Modal #modal'}),
      );

      await harness.blurRow('#modal');

      expect(sendMessageSpy).toHaveBeenLastCalledWith(CLEAR_HIGHLIGHT);
    });

    it('updates the highlight without clearing in between when navigating with arrow keys', async () => {
      await harness.focusRow('#root');
      sendMessageSpy.mockClear();

      await harness.pressKeyOnRow('#root', TestKey.DOWN_ARROW);

      expect(sendMessageSpy).toHaveBeenCalledTimes(1);
      expect(sendMessageSpy).toHaveBeenCalledWith(
        highlightMessage({surfaceId: 's', componentId: 'modal', label: 'Modal #modal'}),
      );
    });

    it('moves the highlight to the newly focused row even when the pointer remains over a previously hovered row', async () => {
      await harness.hoverRow('#root');
      await harness.focusRow('#root');
      sendMessageSpy.mockClear();

      await harness.pressKeyOnRow('#root', TestKey.DOWN_ARROW);

      expect(sendMessageSpy).toHaveBeenCalledWith(
        highlightMessage({surfaceId: 's', componentId: 'modal', label: 'Modal #modal'}),
      );
    });

    it('prioritizes hover over focus and restores focus highlight when hover ends', async () => {
      await harness.focusRow('#root');
      await harness.hoverRow('#open');

      expect(sendMessageSpy).toHaveBeenLastCalledWith(
        highlightMessage({surfaceId: 's', componentId: 'open', label: 'Text #open'}),
      );

      await harness.unhoverRow('#open');

      expect(sendMessageSpy).toHaveBeenLastCalledWith(
        highlightMessage({surfaceId: 's', componentId: 'root', label: 'Column #root'}),
      );
    });

    it('clears the highlight instead of highlighting missing or cyclic nodes', async () => {
      activeDraft.set(
        surfaceDraft([
          {id: 'root', component: 'Column', children: ['ghost', 'loop']},
          {id: 'loop', component: 'Card', child: 'loop'},
        ]),
      );
      fixture.detectChanges();

      await harness.hoverRow('#ghost', 0, {x: 10, y: 10});
      expect(sendMessageSpy).not.toHaveBeenCalled();

      await harness.focusRow('#root');
      expect(sendMessageSpy).toHaveBeenLastCalledWith(
        highlightMessage({surfaceId: 's', componentId: 'root', label: 'Column #root'}),
      );

      // Occurrence 1 is the cyclic child reference; occurrence 0 is the Card #loop definition.
      await harness.hoverRow('#loop', 1, {x: 10, y: 40});
      expect(sendMessageSpy).toHaveBeenLastCalledWith(CLEAR_HIGHLIGHT);
    });

    it('clears the highlight when a highlighted node is collapsed and does not restore it on expand', async () => {
      await harness.focusRow('#open');
      sendMessageSpy.mockClear();

      await harness.toggleRow('#modal');
      expect(sendMessageSpy).toHaveBeenLastCalledWith(CLEAR_HIGHLIGHT);

      sendMessageSpy.mockClear();
      await harness.toggleRow('#modal');
      expect(sendMessageSpy).not.toHaveBeenCalled();
    });

    it('clears an active highlight when the component is destroyed', async () => {
      await harness.hoverRow('#open');
      sendMessageSpy.mockClear();

      fixture.destroy();

      expect(sendMessageSpy).toHaveBeenCalledWith(CLEAR_HIGHLIGHT);
    });

    it('suppresses HIGHLIGHT_COMPONENT until the renderer supports highlighting', async () => {
      highlightSession.set(null);
      fixture.detectChanges();

      await harness.hoverRow('#open');
      expect(sendMessageSpy).not.toHaveBeenCalled();

      highlightSession.set(1);
      fixture.detectChanges();
      expect(sendMessageSpy).toHaveBeenCalledWith(
        highlightMessage({surfaceId: 's', componentId: 'open', label: 'Text #open'}),
      );
    });

    it('re-sends the active highlight after losing and regaining highlight support without emitting a clear', async () => {
      await harness.hoverRow('#open');
      sendMessageSpy.mockClear();

      highlightSession.set(null);
      fixture.detectChanges();
      expect(sendMessageSpy).not.toHaveBeenCalled();

      highlightSession.set(2);
      fixture.detectChanges();
      expect(sendMessageSpy).toHaveBeenCalledWith(
        highlightMessage({surfaceId: 's', componentId: 'open', label: 'Text #open'}),
      );
    });

    it.each<number | null>([null, 2])(
      'skips the destroy-time clear if highlightSession changes to %s before change detection runs',
      async nextSession => {
        await harness.hoverRow('#open');
        sendMessageSpy.mockClear();

        highlightSession.set(nextSession);
        fixture.destroy();

        expect(sendMessageSpy).not.toHaveBeenCalled();
      },
    );

    it('re-sends an active highlight across a synchronous swap between highlight-capable sessions without sending an empty clear', async () => {
      highlightSession.set(2);
      fixture.detectChanges();
      expect(sendMessageSpy).not.toHaveBeenCalled();

      await harness.hoverRow('#open');
      sendMessageSpy.mockClear();

      highlightSession.set(3);
      fixture.detectChanges();
      expect(sendMessageSpy).toHaveBeenCalledTimes(1);
      expect(sendMessageSpy).toHaveBeenCalledWith(
        highlightMessage({surfaceId: 's', componentId: 'open', label: 'Text #open'}),
      );
    });

    it('does not send a destroy-time clear when the highlight send returned false', async () => {
      sendMessageSpy.mockReturnValue(false);
      await harness.hoverRow('#open');
      expect(sendMessageSpy).toHaveBeenCalledTimes(1);

      sendMessageSpy.mockClear();
      fixture.destroy();

      expect(sendMessageSpy).not.toHaveBeenCalled();
    });

    it('clears active hover and focus highlights on clearHighlight and does not re-send on session bump', async () => {
      await harness.focusRow('#open');
      await harness.hoverRow('#body');
      sendMessageSpy.mockClear();

      fixture.componentInstance.clearHighlight();
      fixture.detectChanges();
      expect(sendMessageSpy).toHaveBeenCalledWith(CLEAR_HIGHLIGHT);

      sendMessageSpy.mockClear();
      highlightSession.set(2);
      fixture.detectChanges();
      expect(sendMessageSpy).not.toHaveBeenCalled();
    });

    it.each<[string, Array<Record<string, unknown>>, string]>([
      [
        'blank component id',
        [
          {
            version: '1.0',
            createSurface: {
              surfaceId: 's',
              catalogId: 'primary-catalog',
              components: [
                {id: 'root', component: 'Column', children: [' ']},
                {id: ' ', component: 'Text', text: 'Blank id'},
              ],
            },
          },
        ],
        '#',
      ],
      [
        'blank surface id',
        [
          {
            version: '1.0',
            createSurface: {
              surfaceId: 's',
              catalogId: 'primary-catalog',
              components: [{id: 'root', component: 'Column'}],
            },
          },
          {
            version: '1.0',
            createSurface: {
              surfaceId: ' ',
              catalogId: 'primary-catalog',
              components: [{id: 'orphan', component: 'Text', text: 'Blank surface'}],
            },
          },
        ],
        '#orphan',
      ],
    ])(
      'clears the highlight instead of highlighting a node with a %s',
      async (_caseName, messages, blankRowId) => {
        activeDraft.set(formatJson(messages));
        fixture.detectChanges();
        await harness.focusRow('#root');
        sendMessageSpy.mockClear();

        await harness.hoverRow(blankRowId);

        expect(sendMessageSpy).toHaveBeenCalledTimes(1);
        expect(sendMessageSpy).toHaveBeenCalledWith(CLEAR_HIGHLIGHT);
      },
    );

    it.each<[string, string]>([
      [
        'component is removed from activeDraft',
        surfaceDraft([{id: 'root', component: 'Column', children: []}]),
      ],
      [
        'surface is removed from activeDraft',
        formatJson([
          {
            version: '1.0',
            createSurface: {
              surfaceId: 'other',
              catalogId: 'primary-catalog',
              components: [{id: 'root', component: 'Column'}],
            },
          },
        ]),
      ],
    ])('clears the highlight when a highlighted %s', async (_caseName, updatedDraft) => {
      await harness.focusRow('#open');
      await harness.hoverRow('#body');
      sendMessageSpy.mockClear();

      activeDraft.set(updatedDraft);
      fixture.detectChanges();

      expect(sendMessageSpy).toHaveBeenCalledTimes(1);
      expect(sendMessageSpy).toHaveBeenCalledWith(CLEAR_HIGHLIGHT);
    });

    it('ignores a stale mouseleave from an earlier row after hovering another row', async () => {
      await harness.hoverRow('#open');
      await harness.hoverRow('#body');
      sendMessageSpy.mockClear();

      await harness.unhoverRow('#open');

      expect(sendMessageSpy).not.toHaveBeenCalled();
    });

    it('ignores a stale blur from an earlier row after focusing another row', async () => {
      await harness.focusRow('#open');
      await harness.focusRow('#body');
      sendMessageSpy.mockClear();

      await harness.blurRow('#open');

      expect(sendMessageSpy).not.toHaveBeenCalled();
    });

    it('dismisses hover and focus highlights on document Escape without moving focus', async () => {
      const doc = TestBed.inject(DOCUMENT);
      await harness.focusRow('#open');
      await harness.hoverRow('#body');
      sendMessageSpy.mockClear();

      const escapeEvent = new KeyboardEvent('keydown', {key: 'Escape', cancelable: true});
      doc.dispatchEvent(escapeEvent);
      fixture.detectChanges();

      expect(sendMessageSpy).toHaveBeenCalledTimes(1);
      expect(sendMessageSpy).toHaveBeenCalledWith(CLEAR_HIGHLIGHT);
      expect(await harness.getFocusedRowId()).toBe('#open');
      expect(escapeEvent.defaultPrevented).toBe(false);
    });

    it('ignores non-Escape document keydown events while a highlight is active', async () => {
      const doc = TestBed.inject(DOCUMENT);
      await harness.hoverRow('#open');
      sendMessageSpy.mockClear();

      doc.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter'}));
      fixture.detectChanges();

      expect(sendMessageSpy).not.toHaveBeenCalled();
    });

    const keydownListeners = (spy: {mock: {calls: ReadonlyArray<readonly unknown[]>}}) =>
      spy.mock.calls.filter(([type]) => type === 'keydown').map(([, listener]) => listener);

    it('keeps a single document keydown listener across highlight moves', async () => {
      const doc = TestBed.inject(DOCUMENT);
      const addSpy = vi.spyOn(doc, 'addEventListener');
      const removeSpy = vi.spyOn(doc, 'removeEventListener');

      await harness.hoverRow('#open');
      await harness.hoverRow('#body');
      await harness.focusRow('#modal');

      expect(keydownListeners(addSpy)).toHaveLength(1);
      expect(removeSpy.mock.calls.some(([type]) => type === 'keydown')).toBe(false);
    });

    it('removes the document keydown listener when cleared on Escape', async () => {
      const doc = TestBed.inject(DOCUMENT);
      const addSpy = vi.spyOn(doc, 'addEventListener');
      const removeSpy = vi.spyOn(doc, 'removeEventListener');
      await harness.hoverRow('#open');
      const [registeredListener] = keydownListeners(addSpy);

      doc.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'}));
      fixture.detectChanges();

      expect(registeredListener).toBeDefined();
      expect(keydownListeners(removeSpy)).toEqual([registeredListener]);
    });

    it('removes the document keydown listener when destroyed while highlighted', async () => {
      const doc = TestBed.inject(DOCUMENT);
      const addSpy = vi.spyOn(doc, 'addEventListener');
      const removeSpy = vi.spyOn(doc, 'removeEventListener');
      await harness.hoverRow('#open');
      const [registeredListener] = keydownListeners(addSpy);

      fixture.destroy();

      expect(registeredListener).toBeDefined();
      expect(keydownListeners(removeSpy)).toEqual([registeredListener]);
    });

    it('does not attach a document keydown listener when highlightSession is null', async () => {
      const doc = TestBed.inject(DOCUMENT);
      highlightSession.set(null);
      fixture.detectChanges();
      const addSpy = vi.spyOn(doc, 'addEventListener');

      await harness.hoverRow('#open');

      expect(addSpy.mock.calls.some(([type]) => type === 'keydown')).toBe(false);
    });

    it('ignores mouseenter at the last mousemove position while a row is focused', async () => {
      await harness.movePointer({x: 45, y: 82});
      await harness.focusRow('#open');
      sendMessageSpy.mockClear();

      await harness.hoverRow('#body', 0, {x: 45, y: 82});

      expect(sendMessageSpy).not.toHaveBeenCalled();
    });

    it('highlights a row on re-entry at the previous coordinates after leaving the panel', async () => {
      await harness.movePointer({x: 45, y: 82});
      await harness.focusRow('#open');
      await harness.leavePanel();
      sendMessageSpy.mockClear();

      await harness.hoverRow('#body', 0, {x: 45, y: 82});

      expect(sendMessageSpy).toHaveBeenCalledWith(
        highlightMessage({surfaceId: 's', componentId: 'body', label: 'Text #body'}),
      );
    });

    it('highlights a hovered row when the pointer moves across rows while a row is focused', async () => {
      await harness.hoverRow('#root', 0, {x: 40, y: 80});
      await harness.movePointer({x: 40, y: 80});
      await harness.focusRow('#open');
      sendMessageSpy.mockClear();

      // Moving from one row to the next emits mouseleave and mouseenter at the same new coordinates.
      await harness.unhoverRow('#root', 0, {x: 45, y: 82});
      await harness.hoverRow('#body', 0, {x: 45, y: 82});

      expect(sendMessageSpy).toHaveBeenCalledWith(
        highlightMessage({surfaceId: 's', componentId: 'body', label: 'Text #body'}),
      );
    });

    it('highlights a row at an unchanged pointer position when no row is focused', async () => {
      await harness.movePointer({x: 40, y: 80});
      sendMessageSpy.mockClear();

      await harness.hoverRow('#body', 0, {x: 40, y: 80});

      expect(sendMessageSpy).toHaveBeenCalledWith(
        highlightMessage({surfaceId: 's', componentId: 'body', label: 'Text #body'}),
      );
    });

    it('removes the host mousemove and mouseleave listeners on destroy', () => {
      const addSpy = vi.spyOn(HTMLElement.prototype, 'addEventListener');
      const localFixture = TestBed.createComponent(ComponentTree);
      const hostEl = localFixture.nativeElement as HTMLElement;
      const removeSpy = vi.spyOn(hostEl, 'removeEventListener');
      const registeredListener = (eventType: string) =>
        addSpy.mock.calls.find(
          ([type], index) => type === eventType && addSpy.mock.contexts[index] === hostEl,
        )?.[1];
      const mouseMoveListener = registeredListener('mousemove');
      const mouseLeaveListener = registeredListener('mouseleave');

      localFixture.destroy();

      expect(mouseMoveListener).toBeTypeOf('function');
      expect(mouseLeaveListener).toBeTypeOf('function');
      expect(removeSpy).toHaveBeenCalledWith('mousemove', mouseMoveListener);
      expect(removeSpy).toHaveBeenCalledWith('mouseleave', mouseLeaveListener);
    });
  });

  describe('component comments', () => {
    let componentComments: ComponentComments;
    let chatState: ChatState;

    beforeEach(() => {
      mergedActiveCatalog.set(MERGED_CATALOG);
      fixture.detectChanges();
      componentComments = TestBed.inject(ComponentComments);
      chatState = TestBed.inject(ChatState);
    });

    it('does not open a comment dialog when selecting a component row', async () => {
      const rootLoader = TestbedHarnessEnvironment.documentRootLoader(fixture);

      await harness.selectRow('#open');
      fixture.detectChanges();

      expect(await rootLoader.getAllHarnesses(ComponentCommentDialogHarness)).toEqual([]);
      expect(await harness.getEditCommentAriaLabelForRow('#open')).toBe('Add comment on #open');
    });

    it('opens the comment dialog from the edit icon button without selecting the row', async () => {
      const rootLoader = TestbedHarnessEnvironment.documentRootLoader(fixture);
      const dispatchSpy = vi.spyOn(window, 'dispatchEvent');

      await harness.clickEditCommentForRow('#open');
      fixture.detectChanges();

      const dialog = await rootLoader.getHarness(ComponentCommentDialogHarness);
      expect(component.selected()).toBeNull();
      expect(dispatchSpy).not.toHaveBeenCalled();
      expect(await dialog.getTitleText()).toBe('Comment on Text #open');
      expect(await dialog.hasDeleteButton()).toBe(false);
      expect(await dialog.isSaveDisabled()).toBe(true);
    });

    it('saves a new comment from the dialog and updates the row indicator, label, and tooltip', async () => {
      const rootLoader = TestbedHarnessEnvironment.documentRootLoader(fixture);
      await harness.clickEditCommentForRow('#open');
      fixture.detectChanges();
      const dialog = await rootLoader.getHarness(ComponentCommentDialogHarness);

      await dialog.setCommentText('Change text to Launch Modal');
      fixture.detectChanges();
      await dialog.clickSave();
      fixture.detectChanges();

      expect(await rootLoader.getAllHarnesses(ComponentCommentDialogHarness)).toEqual([]);
      expect(componentComments.comments()).toEqual([
        {
          surfaceId: 's',
          componentId: 'open',
          componentType: 'Text',
          text: 'Change text to Launch Modal',
        },
      ]);
      expect(await harness.getEditCommentAriaLabelForRow('#open')).toBe('Edit comment on #open');
      expect(await harness.getEditCommentIconForRow('#open')).toBe('comment');
      expect(await harness.getEditCommentIconForRow('#root')).toBe('edit');
      expect(
        (await harness.getRows()).map(row => ({id: row.id, hasComment: row.hasComment})),
      ).toEqual([
        {id: '#root', hasComment: false},
        {id: '#modal', hasComment: false},
        {id: '#open', hasComment: true},
        {id: '#body', hasComment: false},
      ]);
      expect(await harness.getTooltipText('#open')).toBe('Comment: Change text to Launch Modal');
    });

    it('does not select the row when pressing Enter or Space on the edit icon button', async () => {
      const dispatchSpy = vi.spyOn(window, 'dispatchEvent');

      await harness.pressKeyOnEditCommentForRow('#open', TestKey.ENTER);
      await harness.pressKeyOnEditCommentForRow('#open', ' ');
      fixture.detectChanges();

      expect(component.selected()).toBeNull();
      expect(dispatchSpy).not.toHaveBeenCalled();
    });

    it('returns focus to the current row on ArrowLeft from the edit icon button without collapsing or jumping to the parent', async () => {
      await harness.pressKeyOnEditCommentForRow('#modal', TestKey.LEFT_ARROW);
      const focusedAfterParent = await harness.getFocusedRowId();
      const modalExpanded = (await harness.getRows()).find(row => row.id === '#modal')?.expanded;

      await harness.pressKeyOnEditCommentForRow('#open', TestKey.LEFT_ARROW);
      const focusedAfterLeaf = await harness.getFocusedRowId();

      expect(focusedAfterParent).toBe('#modal');
      expect(modalExpanded).toBe(true);
      expect(focusedAfterLeaf).toBe('#open');
    });

    it('does not expand a node or move focus on ArrowRight from the edit icon button', async () => {
      await harness.pressKeyOnEditCommentForRow('#modal', TestKey.RIGHT_ARROW);
      const focusedAfterExpanded = await harness.getFocusedRowId();

      await harness.toggleRow('#modal');
      await harness.pressKeyOnEditCommentForRow('#modal', TestKey.RIGHT_ARROW);
      const focusedAfterCollapsed = await harness.getFocusedRowId();
      const modalExpanded = (await harness.getRows()).find(row => row.id === '#modal')?.expanded;

      expect(focusedAfterExpanded).toBeNull();
      expect(focusedAfterCollapsed).toBeNull();
      expect(modalExpanded).toBe(false);
    });

    it('pre-fills an existing comment in edit mode and discards edits on Cancel', async () => {
      const rootLoader = TestbedHarnessEnvironment.documentRootLoader(fixture);
      componentComments.setComment({
        surfaceId: 's',
        componentId: 'open',
        componentType: 'Text',
        text: 'Original note',
      });
      fixture.detectChanges();
      await harness.clickEditCommentForRow('#open');
      fixture.detectChanges();
      const dialog = await rootLoader.getHarness(ComponentCommentDialogHarness);
      const initialText = await dialog.getCommentText();
      const hasDeleteButton = await dialog.hasDeleteButton();

      await dialog.setCommentText('Discarded edit');
      await dialog.clickCancel();
      fixture.detectChanges();

      expect(initialText).toBe('Original note');
      expect(hasDeleteButton).toBe(true);
      expect(componentComments.getComment('s', 'open')?.text).toBe('Original note');
    });

    it('updates an existing comment when Save is clicked in edit mode', async () => {
      const rootLoader = TestbedHarnessEnvironment.documentRootLoader(fixture);
      componentComments.setComment({
        surfaceId: 's',
        componentId: 'open',
        componentType: 'Text',
        text: 'Original note',
      });
      fixture.detectChanges();
      await harness.clickEditCommentForRow('#open');
      fixture.detectChanges();
      const dialog = await rootLoader.getHarness(ComponentCommentDialogHarness);

      await dialog.setCommentText('Updated note');
      fixture.detectChanges();
      await dialog.clickSave();
      fixture.detectChanges();

      expect(componentComments.comments()).toEqual([
        {surfaceId: 's', componentId: 'open', componentType: 'Text', text: 'Updated note'},
      ]);
    });

    it('removes an existing comment and clears the row indicator when Remove is clicked', async () => {
      const rootLoader = TestbedHarnessEnvironment.documentRootLoader(fixture);
      componentComments.setComment({
        surfaceId: 's',
        componentId: 'open',
        componentType: 'Text',
        text: 'Original note',
      });
      fixture.detectChanges();
      await harness.clickEditCommentForRow('#open');
      fixture.detectChanges();
      const dialog = await rootLoader.getHarness(ComponentCommentDialogHarness);

      await dialog.clickDelete();
      fixture.detectChanges();

      expect(componentComments.count()).toBe(0);
      expect((await harness.getRows()).find(row => row.id === '#open')?.hasComment).toBe(false);
      expect(await harness.getEditCommentIconForRow('#open')).toBe('edit');
    });

    it('shares one comment across occurrences of a shared component', async () => {
      const rootLoader = TestbedHarnessEnvironment.documentRootLoader(fixture);
      activeDraft.set(
        formatJson([
          {
            version: '1.0',
            createSurface: {
              surfaceId: 's',
              catalogId: 'test-catalog',
              components: [
                {id: 'root', component: 'Column', children: ['shared', 'shared']},
                {id: 'shared', component: 'Text', text: 'Shared'},
              ],
            },
          },
        ]),
      );
      fixture.detectChanges();

      await harness.clickEditCommentForRow('#shared', 0);
      fixture.detectChanges();
      const firstDialog = await rootLoader.getHarness(ComponentCommentDialogHarness);
      await firstDialog.setCommentText('Style both uses');
      fixture.detectChanges();
      await firstDialog.clickSave();
      fixture.detectChanges();

      const rows = await harness.getRows();
      await harness.clickEditCommentForRow('#shared', 1);
      fixture.detectChanges();
      const secondDialog = await rootLoader.getHarness(ComponentCommentDialogHarness);

      expect(componentComments.count()).toBe(1);
      expect(rows.map(row => ({id: row.id, hasComment: row.hasComment}))).toEqual([
        {id: '#root', hasComment: false},
        {id: '#shared', hasComment: true},
        {id: '#shared', hasComment: true},
      ]);
      expect(await secondDialog.getCommentText()).toBe('Style both uses');
    });

    it('disables edit comment buttons while a programmatic chat stream is active', async () => {
      chatState.setProgrammaticStreamActive(true);
      fixture.detectChanges();

      expect(await harness.isEditCommentDisabledForRow('#open')).toBe(true);
    });

    it('ignores a dialog save if the session resets while the dialog is open', async () => {
      const rootLoader = TestbedHarnessEnvironment.documentRootLoader(fixture);
      await harness.clickEditCommentForRow('#open');
      fixture.detectChanges();
      const dialog = await rootLoader.getHarness(ComponentCommentDialogHarness);
      await dialog.setCommentText('Stale session comment');
      sessionResetNonce.update(count => count + 1);
      fixture.detectChanges();

      await dialog.clickSave();
      fixture.detectChanges();

      expect(await rootLoader.getAllHarnesses(ComponentCommentDialogHarness)).toEqual([]);
      expect(componentComments.count()).toBe(0);
    });

    it('ignores a dialog save if a chat stream becomes active while the dialog is open', async () => {
      const rootLoader = TestbedHarnessEnvironment.documentRootLoader(fixture);
      await harness.clickEditCommentForRow('#open');
      fixture.detectChanges();
      const dialog = await rootLoader.getHarness(ComponentCommentDialogHarness);
      await dialog.setCommentText('Locked stream comment');
      chatState.setProgrammaticStreamActive(true);
      fixture.detectChanges();

      await dialog.clickSave();
      fixture.detectChanges();

      expect(await rootLoader.getAllHarnesses(ComponentCommentDialogHarness)).toEqual([]);
      expect(componentComments.count()).toBe(0);
    });

    it('ignores a dialog save if comments are cleared while the dialog is open', async () => {
      const rootLoader = TestbedHarnessEnvironment.documentRootLoader(fixture);
      await harness.clickEditCommentForRow('#open');
      fixture.detectChanges();
      const dialog = await rootLoader.getHarness(ComponentCommentDialogHarness);
      await dialog.setCommentText('Stale renderer comment');
      componentComments.clearComments();
      fixture.detectChanges();

      await dialog.clickSave();
      fixture.detectChanges();

      expect(await rootLoader.getAllHarnesses(ComponentCommentDialogHarness)).toEqual([]);
      expect(componentComments.count()).toBe(0);
    });

    it('closes an open comment dialog when the component tree is destroyed', async () => {
      const dialogService = TestBed.inject(MatDialog);
      await harness.clickEditCommentForRow('#open');
      fixture.detectChanges();
      const [dialogRef] = dialogService.openDialogs;
      const closed = firstValueFrom(dialogRef.afterClosed());

      fixture.destroy();
      const result = await closed;

      expect(result).toBeUndefined();
      expect(dialogService.openDialogs).toEqual([]);
      expect(componentComments.count()).toBe(0);
    });

    it('does not open a second comment dialog while one is already open', async () => {
      const rootLoader = TestbedHarnessEnvironment.documentRootLoader(fixture);
      await harness.clickEditCommentForRow('#open');
      fixture.detectChanges();

      await harness.clickEditCommentForRow('#body');
      fixture.detectChanges();

      const dialogs = await rootLoader.getAllHarnesses(ComponentCommentDialogHarness);
      expect(dialogs.length).toBe(1);
      expect(await dialogs[0].getTitleText()).toBe('Comment on Text #open');
    });

    it('keeps edit comment buttons in roving tabindex and updates the tab stop when an edit button is focused', async () => {
      expect(await harness.getEditCommentTabIndexForRow('#root')).toBe(0);
      expect(await harness.getEditCommentTabIndexForRow('#open')).toBe(-1);

      await harness.focusEditCommentForRow('#open');
      fixture.detectChanges();

      expect(await harness.getTrees()).toEqual([
        {
          label: 'Surface s',
          rowIds: ['#root', '#modal', '#open', '#body'],
          tabStops: ['#open'],
        },
      ]);
      expect(await harness.getEditCommentTabIndexForRow('#root')).toBe(-1);
      expect(await harness.getEditCommentTabIndexForRow('#open')).toBe(0);
    });

    it('expands collapsed ancestors, selects, focuses, and scrolls the target component into view on selectionRequests$ without opening the dialog', async () => {
      const rootLoader = TestbedHarnessEnvironment.documentRootLoader(fixture);
      const scrollSpy = vi.fn();
      const originalDescriptor = Object.getOwnPropertyDescriptor(
        HTMLElement.prototype,
        'scrollIntoView',
      );
      Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
        configurable: true,
        writable: true,
        value: scrollSpy,
      });

      try {
        await harness.toggleRow('#modal');
        fixture.detectChanges();

        componentComments.requestSelectComponent('s', 'open');
        fixture.detectChanges();

        expect(await harness.getRowIds()).toEqual(['#root', '#modal', '#open', '#body']);
        expect(component.selected()?.id).toBe('open');
        expect((await harness.getRows()).find(row => row.id === '#open')?.selected).toBe(true);
        expect(await harness.getFocusedRowId()).toBe('#open');
        expect(scrollSpy).toHaveBeenCalledWith({block: 'nearest'});
        expect(await rootLoader.getAllHarnesses(ComponentCommentDialogHarness)).toEqual([]);
      } finally {
        if (originalDescriptor) {
          Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalDescriptor);
        } else {
          delete (HTMLElement.prototype as {scrollIntoView?: unknown}).scrollIntoView;
        }
      }
    });

    function stubAnimationFrames(view: Window): () => void {
      const pendingFrames = new Map<number, FrameRequestCallback>();
      let nextFrameId = 1;
      vi.spyOn(view, 'requestAnimationFrame').mockImplementation(callback => {
        const id = nextFrameId++;
        pendingFrames.set(id, callback);
        return id;
      });
      vi.spyOn(view, 'cancelAnimationFrame').mockImplementation(id => {
        pendingFrames.delete(id);
      });
      return () => {
        const callbacks = Array.from(pendingFrames.values());
        pendingFrames.clear();
        for (const callback of callbacks) {
          callback(0);
        }
      };
    }

    it('retries focusing the selected row on the next animation frame when initial focus is blocked', async () => {
      const originalFocus = HTMLElement.prototype.focus;
      let blockedAttempts = 1;
      vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (
        this: HTMLElement,
        options?: FocusOptions,
      ) {
        if (blockedAttempts > 0) {
          blockedAttempts--;
          return;
        }
        originalFocus.call(this, options);
      });
      const flushAnimationFrame = stubAnimationFrames(TestBed.inject(DOCUMENT).defaultView!);

      componentComments.requestSelectComponent('s', 'open');
      fixture.detectChanges();

      expect(await harness.getFocusedRowId()).toBeNull();

      flushAnimationFrame();

      expect(await harness.getFocusedRowId()).toBe('#open');
    });

    it('cancels a pending focus retry frame when the component is destroyed', () => {
      const focusSpy = vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(() => {});
      const flushAnimationFrame = stubAnimationFrames(TestBed.inject(DOCUMENT).defaultView!);

      componentComments.requestSelectComponent('s', 'open');
      fixture.detectChanges();
      fixture.destroy();
      flushAnimationFrame();

      expect(focusSpy).toHaveBeenCalledTimes(1);
    });

    it('combines node status text with comment text in the row tooltip', async () => {
      activeDraft.set(
        formatJson([
          {
            version: '1.0',
            createSurface: {
              surfaceId: 's',
              catalogId: 'primary-catalog',
              components: [
                {id: 'root', component: 'Column', children: ['ghost', 'shared', 'shared']},
                {id: 'shared', component: 'Text', text: 'Shared'},
              ],
            },
          },
        ]),
      );
      componentComments.setComment({
        surfaceId: 's',
        componentId: 'ghost',
        componentType: null,
        text: 'Define missing ghost component',
      });
      componentComments.setComment({
        surfaceId: 's',
        componentId: 'shared',
        componentType: 'Text',
        text: 'Highlight shared label',
      });
      fixture.detectChanges();

      expect(await harness.getTooltipText('#ghost')).toBe(
        'Component "ghost" is not defined in this surface.\nComment: Define missing ghost component',
      );
      expect(await harness.getTooltipText('#shared')).toBe(
        '"shared" is referenced from more than one place.\nComment: Highlight shared label',
      );
    });

    it('leaves selection unchanged when a selection request targets a removed component', () => {
      componentComments.requestSelectComponent('s', 'removed_component');
      fixture.detectChanges();

      expect(component.selected()).toBeNull();
    });
  });
});
