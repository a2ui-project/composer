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

import {describe, it, expect} from 'vitest';
import {Catalog} from '../../storage/models/catalog-storage.model';
import {
  ComponentTreeNode,
  buildComponentTrees,
  createSurfaceComponentIndex,
  getSurfaceComponent,
  updateSurfaceComponent,
} from './component-tree-builder';

const COMMON = 'https://a2ui.org/specification/v0_9/common_types.json#/$defs';

const CATALOG: Catalog = {
  catalogId: 'test',
  components: {
    Column: {
      allOf: [
        {$ref: `${COMMON}/ComponentCommon`},
        {properties: {children: {$ref: `${COMMON}/ChildList`}}},
      ],
    },
    Card: {properties: {child: {$ref: `${COMMON}/ComponentId`}}},
    Tabs: {
      properties: {
        tabs: {
          type: 'array',
          items: {properties: {title: {type: 'string'}, child: {$ref: `${COMMON}/ComponentId`}}},
        },
      },
    },
    Modal: {$ref: '#/$defs/ModalProps'},
    Text: {properties: {text: {type: 'string'}}},
  },
  $defs: {
    ModalProps: {
      properties: {
        trigger: {$ref: `${COMMON}/ComponentId`},
        content: {$ref: `${COMMON}/ComponentId`},
      },
    },
  },
};

function surface(components: Array<Record<string, unknown>>) {
  return [
    {version: 'v0.9', createSurface: {surfaceId: 's', catalogId: 'test'}},
    {version: 'v0.9', updateComponents: {surfaceId: 's', components}},
  ];
}

/** Renders a tree as indented `via:type#id [flags]` lines. */
function outline(node: ComponentTreeNode | null, depth = 0): string[] {
  if (!node) return [];
  const flags = [
    node.status !== 'ok' ? node.status : '',
    node.shared ? 'shared' : '',
    node.template !== null ? `each ${node.template}` : '',
  ].filter(Boolean);
  const line =
    '  '.repeat(depth) +
    `${node.via ? node.via + ':' : ''}${node.type ?? '?'}#${node.id}` +
    (flags.length ? ` [${flags.join(', ')}]` : '');
  return [line, ...node.children.flatMap(c => outline(c, depth + 1))];
}

describe('buildComponentTrees', () => {
  it('follows ComponentId and ChildList references found in the catalog schema', () => {
    const [tree] = buildComponentTrees(
      surface([
        {id: 'root', component: 'Column', children: ['card', 'tabs', 'modal']},
        {id: 'card', component: 'Card', child: 'title'},
        {id: 'title', component: 'Text', text: 'Hi'},
        {
          id: 'tabs',
          component: 'Tabs',
          tabs: [
            {title: 'A', child: 'a'},
            {title: 'B', child: 'b'},
          ],
        },
        {id: 'a', component: 'Text'},
        {id: 'b', component: 'Text'},
        {id: 'modal', component: 'Modal', trigger: 'open', content: 'body'},
        {id: 'open', component: 'Text'},
        {id: 'body', component: 'Text'},
      ]),
      CATALOG,
    );
    expect(outline(tree.root)).toEqual([
      'Column#root',
      '  children:Card#card',
      '    child:Text#title',
      '  children:Tabs#tabs',
      '    tabs[0].child:Text#a',
      '    tabs[1].child:Text#b',
      '  children:Modal#modal',
      '    trigger:Text#open',
      '    content:Text#body',
    ]);
    expect(tree.unreachable).toEqual([]);
    expect(tree.componentCount).toBe(9);
  });

  it('reports missing, cyclic, shared, template and unreachable components', () => {
    const [tree] = buildComponentTrees(
      surface([
        {id: 'root', component: 'Column', children: ['loop', 'shared', 'shared', 'ghost']},
        {id: 'loop', component: 'Card', child: 'root'},
        {id: 'shared', component: 'Column', children: {componentId: 'item', path: '/items'}},
        {id: 'item', component: 'Text'},
        {id: 'orphan', component: 'Card', child: 'orphanChild'},
        {id: 'orphanChild', component: 'Text'},
      ]),
      CATALOG,
    );
    expect(outline(tree.root)).toEqual([
      'Column#root',
      '  children:Card#loop',
      '    child:Column#root [cycle]',
      '  children:Column#shared [shared]',
      '    children:Text#item [each /items]',
      '  children:Column#shared [shared]',
      '    children:Text#item [each /items]',
      '  children:?#ghost [missing]',
    ]);
    expect(tree.unreachable.map(n => outline(n))).toEqual([
      ['Card#orphan', '  child:Text#orphanChild'],
    ]);
  });

  it('falls back to child/children without a catalog and tracks surface lifecycle', () => {
    const trees = buildComponentTrees(
      [
        ...surface([
          {id: 'root', component: 'Box', children: ['x']},
          {id: 'x', component: 'Thing', child: 'y'},
          {id: 'y', component: 'Thing'},
        ]),
        {version: 'v0.9', createSurface: {surfaceId: 'gone', catalogId: 'test'}},
        {version: 'v0.9', deleteSurface: {surfaceId: 'gone'}},
      ],
      null,
    );
    expect(trees.map(t => t.surfaceId)).toEqual(['s']);
    expect(outline(trees[0].root)).toEqual(['Box#root', '  children:Thing#x', '    child:Thing#y']);
  });

  it('has no root until the root component is defined', () => {
    const [tree] = buildComponentTrees(surface([{id: 'x', component: 'Text'}]), CATALOG);
    expect(tree.root).toBeNull();
    expect(tree.unreachable.map(n => n.id)).toEqual(['x']);
  });

  it('follows references in bundled catalogs with namespaced $defs', () => {
    const bundled: Catalog = {
      catalogId: 'bundled',
      components: {
        Row: {
          allOf: [
            {$ref: '#/$defs/common_types_ComponentCommon'},
            {properties: {children: {$ref: '#/$defs/common_types_ChildList'}}},
          ],
        },
        Button: {properties: {child: {$ref: '#/$defs/common_types_ComponentId'}}},
        Text: {properties: {text: {type: 'string'}}},
      },
      $defs: {
        common_types_ComponentCommon: {
          properties: {id: {$ref: '#/$defs/common_types_ComponentId'}},
        },
        common_types_ComponentId: {type: 'string'},
        common_types_ChildList: {},
      },
    };
    const [tree] = buildComponentTrees(
      surface([
        {id: 'root', component: 'Row', children: ['btn']},
        {id: 'btn', component: 'Button', child: 'label'},
        {id: 'label', component: 'Text', text: 'Go'},
      ]),
      bundled,
    );
    expect(outline(tree.root)).toEqual([
      'Row#root',
      '  children:Button#btn',
      '    child:Text#label',
    ]);
    expect(tree.unreachable).toEqual([]);
  });

  it('assigns distinct node keys across surfaces with identical component ids', () => {
    const components = [
      {id: 'root', component: 'Card', child: 'title'},
      {id: 'title', component: 'Text', text: 'Hi'},
      {id: 'orphan', component: 'Text', text: 'Unused'},
    ];
    const [first, second] = buildComponentTrees(
      [
        {version: 'v0.9', createSurface: {surfaceId: 's1', catalogId: 'test'}},
        {version: 'v0.9', updateComponents: {surfaceId: 's1', components}},
        {version: 'v0.9', createSurface: {surfaceId: 's2', catalogId: 'test'}},
        {version: 'v0.9', updateComponents: {surfaceId: 's2', components}},
      ],
      CATALOG,
    );
    expect(first.root!.key).not.toBe(second.root!.key);
    expect(first.root!.children[0].key).not.toBe(second.root!.children[0].key);
    expect(first.unreachable[0].key).not.toBe(second.unreachable[0].key);
  });

  it('builds a tree from inline v1.0 createSurface components', () => {
    const messages = [
      {
        version: '1.0',
        createSurface: {
          surfaceId: 's',
          components: [
            {id: 'root', component: 'Card', child: 'title'},
            {id: 'title', component: 'Text'},
          ],
        },
      },
    ];

    const [tree] = buildComponentTrees(messages, CATALOG);

    expect(outline(tree.root)).toEqual(['Card#root', '  child:Text#title']);
    expect(tree.componentCount).toBe(2);
  });

  it('merges subsequent updateComponents onto inline createSurface components', () => {
    const messages = [
      {
        version: '1.0',
        createSurface: {
          surfaceId: 's',
          components: [
            {id: 'root', component: 'Card', child: 'title'},
            {id: 'title', component: 'Text'},
          ],
        },
      },
      {
        version: '1.0',
        updateComponents: {
          surfaceId: 's',
          components: [
            {id: 'root', component: 'Column', children: ['title', 'extra']},
            {id: 'extra', component: 'Text'},
          ],
        },
      },
    ];

    const [tree] = buildComponentTrees(messages, CATALOG);

    expect(outline(tree.root)).toEqual([
      'Column#root',
      '  children:Text#title',
      '  children:Text#extra',
    ]);
    expect(tree.componentCount).toBe(3);
  });

  it('follows v1.0 Child references in unbundled catalogs', () => {
    const v1Catalog: Catalog = {
      catalogId: 'v1-basic',
      components: {
        Column: {properties: {children: {$ref: 'common_types.json#/$defs/ChildList'}}},
        Card: {properties: {child: {$ref: 'common_types.json#/$defs/Child'}}},
        Modal: {
          properties: {
            trigger: {$ref: 'common_types.json#/$defs/Child'},
            content: {$ref: 'common_types.json#/$defs/Child'},
          },
        },
        Text: {properties: {text: {type: 'string'}}},
      },
    };
    const messages = surface([
      {id: 'root', component: 'Column', children: ['card', 'modal']},
      {id: 'card', component: 'Card', child: 'title'},
      {id: 'title', component: 'Text'},
      {id: 'modal', component: 'Modal', trigger: 'open', content: 'body'},
      {id: 'open', component: 'Text'},
      {id: 'body', component: 'Text'},
    ]);

    const [tree] = buildComponentTrees(messages, v1Catalog);

    expect(outline(tree.root)).toEqual([
      'Column#root',
      '  children:Card#card',
      '    child:Text#title',
      '  children:Modal#modal',
      '    trigger:Text#open',
      '    content:Text#body',
    ]);
    expect(tree.unreachable).toEqual([]);
  });

  it('resolves Draft-07 #/definitions/ references in custom catalogs', () => {
    const draft07Catalog = {
      catalogId: 'draft-07',
      components: {
        Modal: {$ref: '#/definitions/ModalProps'},
        Text: {properties: {text: {type: 'string'}}},
      },
      definitions: {
        ModalProps: {
          properties: {
            trigger: {$ref: `${COMMON}/ComponentId`},
            content: {$ref: `${COMMON}/ComponentId`},
          },
        },
      },
    };
    const messages = surface([
      {id: 'root', component: 'Modal', trigger: 'open', content: 'body'},
      {id: 'open', component: 'Text'},
      {id: 'body', component: 'Text'},
    ]);

    const [tree] = buildComponentTrees(messages, draft07Catalog);

    expect(outline(tree.root)).toEqual([
      'Modal#root',
      '  trigger:Text#open',
      '  content:Text#body',
    ]);
    expect(tree.unreachable).toEqual([]);
  });

  it('ignores inherited prototype properties on catalog schemas and component records', () => {
    const inheritedDefs = Object.create({
      InheritedSlot: {properties: {secret: {$ref: `${COMMON}/ComponentId`}}},
    }) as Record<string, Record<string, unknown>>;
    const catalog = {
      catalogId: 'proto-guard',
      components: {
        Column: {properties: {children: {$ref: `${COMMON}/ChildList`}}},
        Card: {properties: {child: {$ref: `${COMMON}/ComponentId`}}},
        UsesDefsProto: {$ref: '#/$defs/InheritedSlot'},
        UsesDefinitionsProto: {$ref: '#/definitions/InheritedSlot'},
        Text: {properties: {text: {type: 'string'}}},
      },
      $defs: inheritedDefs,
      definitions: inheritedDefs,
    };
    const protoChildComp = Object.assign(Object.create({child: 'hiddenC'}), {
      id: 'protoChildComp',
      component: 'Card',
    }) as Record<string, unknown>;
    const protoTemplateComp = {
      id: 'protoTemplateComp',
      component: 'Column',
      children: Object.create({componentId: 'hiddenD', path: '/items'}),
    };
    const protoTemplatePathComp = {
      id: 'protoTemplatePathComp',
      component: 'Column',
      children: Object.assign(Object.create({path: '/inherited'}), {componentId: 'templateLeaf'}),
    };
    const messages = surface([
      {
        id: 'root',
        component: 'Column',
        children: [
          'constructorComp',
          'defsComp',
          'definitionsComp',
          'protoChildComp',
          'protoTemplateComp',
          'protoTemplatePathComp',
        ],
      },
      {id: 'constructorComp', component: 'constructor', child: 'fallbackLeaf'},
      {id: 'fallbackLeaf', component: 'Text'},
      {id: 'defsComp', component: 'UsesDefsProto', secret: 'hiddenA'},
      {id: 'definitionsComp', component: 'UsesDefinitionsProto', secret: 'hiddenB'},
      protoChildComp,
      protoTemplateComp,
      protoTemplatePathComp,
      {id: 'templateLeaf', component: 'Text'},
      {id: 'hiddenA', component: 'Text'},
      {id: 'hiddenB', component: 'Text'},
      {id: 'hiddenC', component: 'Text'},
      {id: 'hiddenD', component: 'Text'},
    ]);

    const [tree] = buildComponentTrees(messages, catalog);

    expect(outline(tree.root)).toEqual([
      'Column#root',
      '  children:constructor#constructorComp',
      '    child:Text#fallbackLeaf',
      '  children:UsesDefsProto#defsComp',
      '  children:UsesDefinitionsProto#definitionsComp',
      '  children:Card#protoChildComp',
      '  children:Column#protoTemplateComp',
      '  children:Column#protoTemplatePathComp',
      '    children:Text#templateLeaf [each ]',
    ]);
    expect(tree.unreachable.map(node => node.id)).toEqual([
      'hiddenA',
      'hiddenB',
      'hiddenC',
      'hiddenD',
    ]);
  });

  it('memoizes discovered reference slots across repeated calls with the same catalog', () => {
    let schemaReads = 0;
    const catalog: Catalog = {
      catalogId: 'memoized',
      components: {
        Card: {
          get properties() {
            schemaReads++;
            return {child: {$ref: `${COMMON}/ComponentId`}};
          },
        },
        Text: {properties: {text: {type: 'string'}}},
      },
    };
    const messages = surface([
      {id: 'root', component: 'Card', child: 'title'},
      {id: 'title', component: 'Text'},
    ]);

    buildComponentTrees(messages, catalog);
    const [secondTree] = buildComponentTrees(messages, catalog);

    expect(schemaReads).toBe(1);
    expect(outline(secondTree.root)).toEqual(['Card#root', '  child:Text#title']);
  });

  it('truncates expansion at MAX_NODES when shared references multiply nodes', () => {
    const levels = Array.from({length: 12}, (_, index) => ({
      id: `n${index}`,
      component: 'Column',
      children: [`n${index + 1}`, `n${index + 1}`],
    }));
    const messages = surface([
      {id: 'root', component: 'Column', children: ['n0', 'n0']},
      ...levels,
      {id: 'n12', component: 'Text'},
      {id: 'orphan', component: 'Text'},
    ]);

    const [tree] = buildComponentTrees(messages, CATALOG);

    expect(tree.truncated).toBe(true);
    expect(tree.unreachable).toEqual([]);
  });

  it('falls back to child/children for stub component entries without schema keywords', () => {
    const stubCatalog: Catalog = {
      catalogId: 'stub-catalog',
      components: {
        Column: {name: 'Column'},
        Card: {name: 'Card'},
        Text: {name: 'Text'},
      },
    };
    const messages = surface([
      {id: 'root', component: 'Column', children: ['card']},
      {id: 'card', component: 'Card', child: 'title'},
      {id: 'title', component: 'Text'},
    ]);

    const [tree] = buildComponentTrees(messages, stubCatalog);

    expect(outline(tree.root)).toEqual([
      'Column#root',
      '  children:Card#card',
      '    child:Text#title',
    ]);
    expect(tree.unreachable).toEqual([]);
  });

  it('bounds per-type and catalog-wide schema traversal when local $defs form a diamond DAG', () => {
    let leafVisits = 0;
    const defs: Record<string, Record<string, unknown>> = {
      d20: {
        get properties() {
          leafVisits++;
          return {label: {type: 'string'}};
        },
      },
    };
    for (let level = 19; level >= 0; level--) {
      const nextRef = `#/$defs/d${level + 1}`;
      defs[`d${level}`] = {
        properties: {
          left: {$ref: nextRef},
          right: {$ref: nextRef},
        },
      };
    }

    let walkedDagTypes = 0;
    const components: Record<string, Record<string, unknown>> = {
      Diamond: {properties: {child: {$ref: `${COMMON}/ComponentId`}, dag: {$ref: '#/$defs/d0'}}},
      Text: {properties: {text: {type: 'string'}}},
    };
    const surfaceComponents: Array<Record<string, unknown>> = [
      {id: 'root', component: 'Diamond', child: 'title'},
      {id: 'title', component: 'Text'},
    ];
    for (let i = 0; i < 20; i++) {
      const typeName = `DagType${i}`;
      components[typeName] = {
        get $ref() {
          walkedDagTypes++;
          return '#/$defs/d0';
        },
      };
      surfaceComponents.push({id: `d${i}`, component: typeName});
    }
    const catalog: Catalog = {
      catalogId: 'diamond-defs',
      components,
      $defs: defs,
    };

    const [tree] = buildComponentTrees(surface(surfaceComponents), catalog);

    expect(leafVisits).toBeGreaterThan(0);
    expect(leafVisits).toBeLessThanOrEqual(50_000);
    expect(walkedDagTypes).toBeGreaterThan(0);
    expect(walkedDagTypes).toBeLessThan(20);
    expect(outline(tree.root)).toEqual(['Diamond#root', '  child:Text#title']);
  });

  it('counts non-record child schemas toward the budget without reading properties or items past the cap', () => {
    let trailingReads = 0;
    let itemsReads = 0;
    const wideProperties: Record<string, unknown> = {
      child: {$ref: `${COMMON}/ComponentId`},
    };
    const nonRecordValues = [true, false, null];
    for (let i = 0; i < 12_000; i++) {
      wideProperties[`p${i}`] = nonRecordValues[i % nonRecordValues.length];
    }
    Object.defineProperty(wideProperties, 'trailing', {
      enumerable: true,
      get() {
        trailingReads++;
        return {$ref: `${COMMON}/ComponentId`};
      },
    });
    const wideSchema: Record<string, unknown> = {
      properties: wideProperties,
      get items() {
        itemsReads++;
        return {$ref: `${COMMON}/ComponentId`};
      },
    };
    const catalog: Catalog = {
      catalogId: 'wide-non-record',
      components: {
        Wide: wideSchema,
        Text: {properties: {text: {type: 'string'}}},
      },
    };
    const messages = surface([
      {id: 'root', component: 'Wide', child: 'title'},
      {id: 'title', component: 'Text'},
    ]);

    const [tree] = buildComponentTrees(messages, catalog);

    expect(trailingReads).toBe(0);
    expect(itemsReads).toBe(0);
    expect(outline(tree.root)).toEqual(['Wide#root', '  child:Text#title']);
  });

  it('deduplicates reference slots, caps slots per type, and skips oversized paths and $refs', () => {
    const manyProperties: Record<string, unknown> = {};
    const manyValues: Record<string, unknown> = {id: 'many', component: 'ManySlots'};
    for (let i = 0; i < 300; i++) {
      manyProperties[`p${i}`] = {$ref: `${COMMON}/ComponentId`};
    }
    manyValues['p0'] = 'first';
    manyValues['p299'] = 'capped';

    const oversizedKey = 'k'.repeat(600);
    const oversizedDefName = 'd'.repeat(600);
    const catalog: Catalog = {
      catalogId: 'slot-dedup-and-caps',
      components: {
        Dup: {
          allOf: [
            ...Array.from({length: 300}, () => ({
              properties: {child: {$ref: `${COMMON}/ComponentId`}},
            })),
            {properties: {extra: {$ref: `${COMMON}/ComponentId`}}},
          ],
        },
        ManySlots: {properties: manyProperties},
        LongPath: {
          $ref: `#/$defs/${oversizedDefName}`,
          properties: {
            [oversizedKey]: {$ref: `${COMMON}/ComponentId`},
            longRef: {$ref: `${'x'.repeat(600)}/ComponentId`},
            child: {$ref: `${COMMON}/ComponentId`},
          },
        },
        Text: {properties: {text: {type: 'string'}}},
      },
      $defs: {
        [oversizedDefName]: {properties: {viaLongDef: {$ref: `${COMMON}/ComponentId`}}},
      },
    };
    const messages = surface([
      {id: 'root', component: 'Dup', child: 'many', extra: 'extraText'},
      manyValues,
      {
        id: 'first',
        component: 'LongPath',
        [oversizedKey]: 'skipped',
        longRef: 'skippedRef',
        viaLongDef: 'skippedDef',
        child: 'kept',
      },
      {id: 'extraText', component: 'Text'},
      {id: 'kept', component: 'Text'},
      {id: 'capped', component: 'Text'},
      {id: 'skipped', component: 'Text'},
      {id: 'skippedRef', component: 'Text'},
      {id: 'skippedDef', component: 'Text'},
    ]);

    const [tree] = buildComponentTrees(messages, catalog);

    expect(outline(tree.root)).toEqual([
      'Dup#root',
      '  child:ManySlots#many',
      '    p0:LongPath#first',
      '      child:Text#kept',
      '  extra:Text#extraText',
    ]);
    expect(tree.unreachable.map(n => n.id)).toEqual([
      'capped',
      'skipped',
      'skippedRef',
      'skippedDef',
    ]);
  });

  it('caps total cached reference slots across a catalog and skips walking subsequent types', () => {
    // 8 * 255 = 2,040 slots leaves 8 slots before the 2,048 catalog cap so Boundary crosses it mid-walk.
    const slotsPerWideType = 255;
    const wideTypeCount = 8;
    const wideProperties: Record<string, unknown> = {};
    for (let i = 0; i < slotsPerWideType; i++) {
      wideProperties[`p${i}`] = {$ref: `${COMMON}/ComponentId`};
    }
    const boundaryProperties: Record<string, unknown> = {};
    for (let i = 0; i < 20; i++) {
      boundaryProperties[`b${i}`] = {$ref: `${COMMON}/ComponentId`};
    }

    let afterCapReads = 0;
    const components: Record<string, Record<string, unknown>> = {
      Boundary: {properties: boundaryProperties},
      AfterCap: {
        get properties() {
          afterCapReads++;
          return {child: {$ref: `${COMMON}/ComponentId`}};
        },
      },
      Text: {properties: {text: {type: 'string'}}},
    };
    const surfaceComponents: Array<Record<string, unknown>> = [];
    for (let i = 0; i < wideTypeCount; i++) {
      const typeName = `Wide${i}`;
      components[typeName] = {properties: wideProperties};
      surfaceComponents.push({id: `w${i}`, component: typeName});
    }
    surfaceComponents.push(
      {id: 'root', component: 'Boundary', b0: 'kept', b19: 'omitted'},
      {id: 'after', component: 'AfterCap', child: 'kept'},
      {id: 'kept', component: 'Text'},
      {id: 'omitted', component: 'Text'},
    );

    const catalog: Catalog = {
      catalogId: 'catalog-slot-cap',
      components,
    };

    const [tree] = buildComponentTrees(surface(surfaceComponents), catalog);

    expect(afterCapReads).toBe(0);
    expect(outline(tree.root)).toEqual(['Boundary#root', '  b0:Text#kept']);
    expect(tree.unreachable.map(n => n.id)).toContain('omitted');
  });

  it('bounds schema traversal on cyclic and deeply nested inline schemas without stack overflow', () => {
    let cyclicVisits = 0;
    const cyclicSchema: Record<string, unknown> = {
      get $ref() {
        cyclicVisits++;
        return undefined;
      },
    };
    cyclicSchema['properties'] = {
      left: cyclicSchema,
      right: cyclicSchema,
      child: {$ref: `${COMMON}/ComponentId`},
    };

    const sharedBox: Record<string, unknown> = {
      properties: {
        child: {$ref: `${COMMON}/ComponentId`},
      },
    };

    let deepLeafVisits = 0;
    let deepNested: Record<string, unknown> = {
      get $ref() {
        deepLeafVisits++;
        return `${COMMON}/ComponentId`;
      },
    };
    for (let depth = 0; depth < 120; depth++) {
      deepNested = {properties: {next: deepNested}};
    }

    const catalog: Catalog = {
      catalogId: 'deep-and-cyclic',
      components: {
        Cyclic: cyclicSchema,
        Deep: {properties: {nested: deepNested, child: {$ref: `${COMMON}/ComponentId`}}},
        Shared: {properties: {first: sharedBox, second: sharedBox}},
        Text: {properties: {text: {type: 'string'}}},
      },
    };
    const messages = surface([
      {id: 'root', component: 'Cyclic', child: 'deep'},
      {id: 'deep', component: 'Deep', child: 'shared'},
      {id: 'shared', component: 'Shared', first: {child: 'a'}, second: {child: 'b'}},
      {id: 'a', component: 'Text'},
      {id: 'b', component: 'Text'},
    ]);

    const [tree] = buildComponentTrees(messages, catalog);

    expect(cyclicVisits).toBe(1);
    expect(deepLeafVisits).toBe(0);
    expect(outline(tree.root)).toEqual([
      'Cyclic#root',
      '  child:Deep#deep',
      '    child:Shared#shared',
      '      first.child:Text#a',
      '      second.child:Text#b',
    ]);
  });
});

describe('getSurfaceComponent', () => {
  it('returns the target component from the latest updateComponents message for the surface', () => {
    const messages = [
      {version: 'v0.9', createSurface: {surfaceId: 's', catalogId: 'test'}},
      {
        version: 'v0.9',
        updateComponents: {
          surfaceId: 's',
          components: [{id: 'title', component: 'Text', text: 'Old'}],
        },
      },
      {
        version: 'v0.9',
        updateComponents: {
          surfaceId: 's',
          components: [{id: 'title', component: 'Text', text: 'Latest'}],
        },
      },
    ];

    expect(getSurfaceComponent(messages, 's', 'title')).toEqual({
      id: 'title',
      component: 'Text',
      text: 'Latest',
    });
  });

  it('returns a component defined inline in v1.0 createSurface.components', () => {
    const messages = [
      {
        version: '1.0',
        createSurface: {
          surfaceId: 's',
          components: [
            {id: 'root', component: 'Card', child: 'title'},
            {id: 'title', component: 'Text', text: 'Inline'},
          ],
        },
      },
    ];

    expect(getSurfaceComponent(messages, 's', 'title')).toEqual({
      id: 'title',
      component: 'Text',
      text: 'Inline',
    });
  });

  it('returns null when the surface or component does not exist', () => {
    const messages = surface([{id: 'root', component: 'Column', children: []}]);

    expect(getSurfaceComponent(messages, 'missing-surface', 'root')).toBeNull();
    expect(getSurfaceComponent(messages, 's', 'missing-component')).toBeNull();
  });
});

describe('updateSurfaceComponent', () => {
  it('replaces the target component in the latest updateComponents message for the surface', () => {
    const messages = surface([
      {id: 'root', component: 'Column', children: ['title']},
      {id: 'title', component: 'Text', text: 'Hi'},
    ]);

    const updatedMessages = updateSurfaceComponent(messages, 's', 'title', {
      id: 'title',
      component: 'Text',
      text: 'Hello',
    });

    expect(updatedMessages).toEqual(
      surface([
        {id: 'root', component: 'Column', children: ['title']},
        {id: 'title', component: 'Text', text: 'Hello'},
      ]),
    );
  });

  it('replaces the target component in inline v1.0 createSurface components when not overridden', () => {
    const messages = [
      {
        version: '1.0',
        createSurface: {
          surfaceId: 's',
          components: [
            {id: 'root', component: 'Card', child: 'title'},
            {id: 'title', component: 'Text', text: 'Hi'},
          ],
        },
      },
    ];

    const updatedMessages = updateSurfaceComponent(messages, 's', 'title', {
      id: 'title',
      component: 'Text',
      text: 'Hello',
    });

    expect(updatedMessages).toEqual([
      {
        version: '1.0',
        createSurface: {
          surfaceId: 's',
          components: [
            {id: 'root', component: 'Card', child: 'title'},
            {id: 'title', component: 'Text', text: 'Hello'},
          ],
        },
      },
    ]);
  });

  it('updates the latest updateComponents override rather than an earlier inline createSurface component', () => {
    const messages = [
      {
        version: '1.0',
        createSurface: {
          surfaceId: 's',
          components: [
            {id: 'root', component: 'Card', child: 'title'},
            {id: 'title', component: 'Text', text: 'Initial'},
          ],
        },
      },
      {
        version: '1.0',
        updateComponents: {
          surfaceId: 's',
          components: [{id: 'title', component: 'Text', text: 'Overridden'}],
        },
      },
    ];

    const updatedMessages = updateSurfaceComponent(messages, 's', 'title', {
      id: 'title',
      component: 'Text',
      text: 'Edited',
    });

    expect(updatedMessages).toEqual([
      messages[0],
      {
        version: '1.0',
        updateComponents: {
          surfaceId: 's',
          components: [{id: 'title', component: 'Text', text: 'Edited'}],
        },
      },
    ]);
  });

  it('does not mutate components from before a surface was recreated', () => {
    const messages = [
      {
        version: '1.0',
        createSurface: {
          surfaceId: 's',
          components: [{id: 'title', component: 'Text', text: 'Stale'}],
        },
      },
      {
        version: '1.0',
        createSurface: {
          surfaceId: 's',
          components: [{id: 'root', component: 'Column', children: []}],
        },
      },
    ];
    const snapshot = structuredClone(messages);

    const updatedMessages = updateSurfaceComponent(messages, 's', 'title', {
      id: 'title',
      component: 'Text',
      text: 'Edited',
    });

    expect(updatedMessages).toBe(messages);
    expect(messages).toEqual(snapshot);
  });

  it('does not mutate components after a surface was deleted', () => {
    const messages = [
      ...surface([{id: 'title', component: 'Text', text: 'Hi'}]),
      {version: 'v0.9', deleteSurface: {surfaceId: 's'}},
    ];
    const snapshot = structuredClone(messages);

    const updatedMessages = updateSurfaceComponent(messages, 's', 'title', {
      id: 'title',
      component: 'Text',
      text: 'Edited',
    });

    expect(updatedMessages).toBe(messages);
    expect(messages).toEqual(snapshot);
  });

  it('returns the original messages reference when the component is not found', () => {
    const messages = surface([{id: 'root', component: 'Column', children: []}]);
    const snapshot = structuredClone(messages);

    const updatedMessages = updateSurfaceComponent(messages, 's', 'missing', {
      id: 'missing',
      component: 'Text',
      text: 'No-op',
    });

    expect(updatedMessages).toBe(messages);
    expect(messages).toEqual(snapshot);
  });
});

describe('createSurfaceComponentIndex', () => {
  it('returns the component and unique reachable descendants in pre-order using catalog slots', () => {
    const messages = surface([
      {id: 'root', component: 'Column', children: ['modal', 'sibling']},
      {id: 'modal', component: 'Modal', trigger: 'open', content: 'card'},
      {id: 'open', component: 'Text', text: 'Open'},
      {id: 'card', component: 'Card', child: 'body'},
      {id: 'body', component: 'Text', text: 'Details'},
      {id: 'sibling', component: 'Text', text: 'Outside'},
    ]);

    const subtree = createSurfaceComponentIndex(messages, CATALOG).getSubtree('s', 'modal');

    expect(subtree).toEqual({
      component: {id: 'modal', component: 'Modal', trigger: 'open', content: 'card'},
      descendants: [
        {id: 'open', component: 'Text', text: 'Open'},
        {id: 'card', component: 'Card', child: 'body'},
        {id: 'body', component: 'Text', text: 'Details'},
      ],
      truncated: false,
    });
  });

  it('deduplicates shared descendants, skips missing children, and terminates on cycles', () => {
    const messages = surface([
      {id: 'root', component: 'Column', children: ['cardA', 'cardB', 'missingChild', 'root']},
      {id: 'cardA', component: 'Card', child: 'sharedLeaf'},
      {id: 'cardB', component: 'Card', child: 'sharedLeaf'},
      {id: 'sharedLeaf', component: 'Text', text: 'Shared'},
    ]);

    const subtree = createSurfaceComponentIndex(messages, CATALOG).getSubtree('s', 'root');

    expect(subtree.component?.['id']).toBe('root');
    expect(subtree.descendants.map(component => component['id'])).toEqual([
      'cardA',
      'sharedLeaf',
      'cardB',
    ]);
    expect(subtree.truncated).toBe(false);
  });

  it('returns an empty subtree when the surface or target component does not exist', () => {
    const messages = surface([{id: 'root', component: 'Column', children: []}]);
    const index = createSurfaceComponentIndex(messages, CATALOG);

    expect(index.getSubtree('unknown', 'root')).toEqual({
      component: null,
      descendants: [],
      truncated: false,
    });
    expect(index.getSubtree('s', 'missing')).toEqual({
      component: null,
      descendants: [],
      truncated: false,
    });
  });

  it('does not truncate when a subtree matches the exact descendant context cap', () => {
    const capChildren = 25;
    const childIds = Array.from({length: capChildren}, (_, index) => `child_${index}`);
    const messages = surface([
      {id: 'root', component: 'Column', children: childIds},
      ...childIds.map(id => ({id, component: 'Text', text: id})),
    ]);

    const subtree = createSurfaceComponentIndex(messages, CATALOG).getSubtree('s', 'root');

    expect(subtree.descendants.length).toBe(25);
    expect(subtree.truncated).toBe(false);
  });

  it('truncates descendants when a subtree exceeds the context cap across nested branches', () => {
    const nestedIds = Array.from({length: 25}, (_, index) => `nested_${index}`);
    const messages = surface([
      {id: 'root', component: 'Column', children: ['branchA', 'branchB']},
      {id: 'branchA', component: 'Column', children: nestedIds},
      ...nestedIds.map(id => ({id, component: 'Text', text: id})),
      {id: 'branchB', component: 'Text', text: 'Should be omitted'},
    ]);

    const subtree = createSurfaceComponentIndex(messages, CATALOG).getSubtree('s', 'root');

    expect(subtree.component?.['id']).toBe('root');
    // MAX_SUBTREE_DESCENDANTS caps prompt context at 25 descendants (branchA + 24 nested items).
    expect(subtree.descendants.length).toBe(25);
    expect(subtree.descendants.some(component => component['id'] === 'branchB')).toBe(false);
    expect(subtree.truncated).toBe(true);
  });

  it('reuses a single surface index across multiple subtree lookups', () => {
    const messages = [
      {version: 'v0.9', createSurface: {surfaceId: 'first', catalogId: 'test'}},
      {
        version: 'v0.9',
        updateComponents: {
          surfaceId: 'first',
          components: [
            {id: 'root', component: 'Column', children: ['card']},
            {id: 'card', component: 'Card', child: 'label'},
            {id: 'label', component: 'Text', text: 'First'},
          ],
        },
      },
      {version: 'v0.9', createSurface: {surfaceId: 'second', catalogId: 'test'}},
      {
        version: 'v0.9',
        updateComponents: {
          surfaceId: 'second',
          components: [{id: 'label', component: 'Text', text: 'Second'}],
        },
      },
    ];

    const index = createSurfaceComponentIndex(messages, CATALOG);
    const firstCard = index.getSubtree('first', 'card');
    const secondLabel = index.getSubtree('second', 'label');

    expect(firstCard).toEqual({
      component: {id: 'card', component: 'Card', child: 'label'},
      descendants: [{id: 'label', component: 'Text', text: 'First'}],
      truncated: false,
    });
    expect(secondLabel).toEqual({
      component: {id: 'label', component: 'Text', text: 'Second'},
      descendants: [],
      truncated: false,
    });
  });
});
