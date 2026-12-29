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

/**
 * TODO: Replace with upstream test coverage from `@a2ui/mcp-catalog` once published to NPM.
 */

import {describe, it, expect, vi} from 'vitest';
import {Catalog, MessageProcessor, type ComponentApi} from '@a2ui/web_core/v0_9';
import {
  createMcpCatalogFunctions,
  PreviewBridge,
  PreviewBridgeMessageType,
  extractA2uiMessages,
  parseA2uiMessages,
  readUiResourceUris,
  A2UI_MIME_TYPE,
} from '../index.js';
import {resolveDynamicValueDeep} from './dynamic-value-strategy.js';
import {CallMcpToolApi} from './functions/callMcpTool.js';
import {withSettledArgs} from './functions/common.js';

describe('MCP Bridge & Catalog Functions', () => {
  describe('resolveDynamicValueDeep & withSettledArgs', () => {
    it('resolves nested DataBindings, FunctionCalls, arrays, and enforces depth limit', () => {
      const mockContext = {
        resolveDynamicValue: (v: unknown) => {
          if (typeof v === 'object' && v !== null && 'path' in v) {
            return `resolved:${(v as {path: string}).path}`;
          }
          if (typeof v === 'object' && v !== null && 'call' in v) {
            return `called:${(v as {call: string}).call}`;
          }
          return v;
        },
      } as never;

      expect(resolveDynamicValueDeep('primitive', mockContext)).toBe('primitive');
      expect(resolveDynamicValueDeep(null, mockContext)).toBeNull();
      expect(resolveDynamicValueDeep({path: '/user/name'}, mockContext)).toBe(
        'resolved:/user/name',
      );
      expect(resolveDynamicValueDeep({call: 'formatString', args: {val: 'x'}}, mockContext)).toBe(
        'called:formatString',
      );
      expect(
        resolveDynamicValueDeep(
          {
            nested: [{path: '/a'}, {b: {call: 'fn', args: {}}}],
          },
          mockContext,
        ),
      ).toEqual({
        nested: ['resolved:/a', {b: 'called:fn'}],
      });

      // Depth > 10 stops recursion
      let deepObj: unknown = {path: '/too-deep'};
      for (let i = 0; i < 12; i++) {
        deepObj = {child: deepObj};
      }
      const resolvedDeep = resolveDynamicValueDeep(deepObj, mockContext);
      expect(resolvedDeep).toBeDefined();
    });

    it('settles nested Promise arguments in withSettledArgs', async () => {
      const result = await withSettledArgs(
        {
          directPromise: Promise.resolve('done'),
          nestedList: [Promise.resolve(1), {deep: Promise.resolve('ok')}],
        },
        settled => settled,
      );
      expect(result).toEqual({
        directPromise: 'done',
        nestedList: [1, {deep: 'ok'}],
      });
    });
  });

  describe('createMcpCatalogFunctions & Data Functions', () => {
    it('evaluates jmespath, split, regexCapture, regexReplace, updateDataModel, and callMcpTool', async () => {
      const mockClient = {
        callTool: vi.fn().mockResolvedValue({
          content: [{type: 'text', text: 'alpha,beta,gamma'}],
        }),
      };

      const procRef: {current?: MessageProcessor<ComponentApi>} = {};
      const mcpFunctions = createMcpCatalogFunctions(
        {
          processMessages: msgs => procRef.current?.processMessages(msgs),
        },
        async () => mockClient,
      );

      const catalog = new Catalog<ComponentApi>(
        'https://a2ui.org/specification/v0_9/catalogs/basic_with_mcp/catalog.json',
        [],
        mcpFunctions,
      );
      const processor = new MessageProcessor([catalog], () => {});
      procRef.current = processor;

      processor.processMessages([
        {
          version: 'v0.9',
          createSurface: {
            surfaceId: 's1',
            catalogId: 'https://a2ui.org/specification/v0_9/catalogs/basic_with_mcp/catalog.json',
          },
        },
        {
          version: 'v0.9',
          updateDataModel: {
            surfaceId: 's1',
            value: {
              raw: 'item-123',
              items: 'one|two|three',
              nested: {a: {b: 'found'}},
            },
          },
        },
      ]);

      const surface = processor.model.getSurface('s1')!;
      expect(surface).toBeDefined();

      const splitFn = mcpFunctions.find(f => f.name === 'split')!;
      const jmesFn = mcpFunctions.find(f => f.name === 'jmespath')!;
      const captureFn = mcpFunctions.find(f => f.name === 'regexCapture')!;
      const replaceFn = mcpFunctions.find(f => f.name === 'regexReplace')!;

      const mockCtx = {
        resolveDynamicValue: (v: unknown) => v,
        set: (path: string, val: unknown) => surface.dataModel.set(path, val),
      } as unknown as Parameters<typeof splitFn.execute>[1];

      expect(splitFn.execute({value: 'a,b,c', separator: ','}, mockCtx)).toEqual(['a', 'b', 'c']);
      expect(jmesFn.execute({expression: 'a.b', data: {a: {b: 'found'}}}, mockCtx)).toBe('found');
      expect(() => jmesFn.execute({expression: 'invalid[[[', data: {}}, mockCtx)).toThrow(
        /JMESPath expression/,
      );
      expect(captureFn.execute({value: 'user-42', pattern: 'user-(\\d+)'}, mockCtx)).toEqual([
        '42',
      ]);
      expect(captureFn.execute({value: 'no-match', pattern: 'user-(\\d+)'}, mockCtx)).toBeNull();
      // Verifies advanced RE2 pattern constructs (named groups, case-insensitivity, nested repetition)
      expect(
        captureFn.execute(
          {
            value: '2026-11-13',
            pattern: '(?P<year>\\d{4})-(?P<month>\\d{2})-(?P<day>\\d{2})',
          },
          mockCtx,
        ),
      ).toEqual(['2026', '11', '13']);
      expect(captureFn.execute({value: 'HELLO world', pattern: '(?i)(hello)'}, mockCtx)).toEqual([
        'HELLO',
      ]);
      expect(captureFn.execute({value: 'aaaaab', pattern: '(a+)+b'}, mockCtx)).toEqual(['aaaaa']);
      expect(
        replaceFn.execute({value: 'hello world', pattern: 'world', replacement: 'MCP'}, mockCtx),
      ).toBe('hello MCP');

      const updateFn = mcpFunctions.find(f => f.name === 'updateDataModel')!;
      updateFn.execute({updates: {'/title': 'Updated'}}, mockCtx);
      expect(surface.dataModel.get('/title')).toBe('Updated');
      expect(() =>
        updateFn.execute({updates: {'/a': 1}}, {resolveDynamicValue: (v: unknown) => v} as never),
      ).toThrow(/context\.set is not a function/);

      expect(() => updateFn.execute({updates: {'/__proto__': 'bad'}}, mockCtx)).toThrow(
        /prototype pollution key/,
      );
      expect(() => updateFn.execute({updates: {'/nested/__proto__/x': 1}}, mockCtx)).toThrow(
        /prototype pollution key/,
      );
      expect(() => updateFn.execute({updates: {'/constructor/x': 'bad'}}, mockCtx)).toThrow(
        /prototype pollution key/,
      );

      const callMcpFn = mcpFunctions.find(f => f.name === 'callMcpTool')!;
      const toolRes = await callMcpFn.execute({name: 'list_dir', arguments: {path: '/'}}, mockCtx);
      expect(mockClient.callTool).toHaveBeenCalledWith({
        name: 'list_dir',
        arguments: {path: '/'},
      });
      expect(toolRes).toEqual({
        content: [{type: 'text', text: 'alpha,beta,gamma'}],
      });
    });

    it('supports callMcpTool with client.request, listTools, readResource, and error handling', async () => {
      const processedMsgs: unknown[] = [];
      const mockToolResult = {
        content: [
          {
            type: 'resource',
            resource: {
              uri: 'ui://inline',
              mimeType: A2UI_MIME_TYPE,
              text: JSON.stringify({
                version: 'v0.9',
                deleteSurface: {surfaceId: 'inline-surface'},
              }),
            },
          },
        ],
      };
      const fullClient = {
        request: vi.fn().mockResolvedValue(mockToolResult),
        listTools: vi.fn().mockResolvedValue({
          tools: [
            {
              name: 'rich_tool',
              _meta: {ui: {resourceUri: 'ui://tool-res'}},
            },
          ],
        }),
        readResource: vi.fn().mockResolvedValue({
          contents: [
            {
              uri: 'ui://tool-res',
              mimeType: A2UI_MIME_TYPE,
              text: JSON.stringify([
                {version: 'v0.9', deleteSurface: {surfaceId: 'fetched-surface'}},
              ]),
            },
          ],
        }),
      };

      const mcpFunctions = createMcpCatalogFunctions(
        {
          processMessages: msgs => processedMsgs.push(...msgs),
        },
        async toolName => {
          if (toolName === 'broken_tool') {
            throw new Error('Server offline');
          }
          return fullClient;
        },
      );

      const callMcpFn = mcpFunctions.find(f => f.name === 'callMcpTool')!;
      const mockCtx = {
        resolveDynamicValue: (v: unknown) => v,
      } as never;

      const res = await callMcpFn.execute({name: 'rich_tool', arguments: {x: 1}}, mockCtx);
      expect(res).toBeDefined();
      expect(fullClient.request).toHaveBeenCalled();
      expect(fullClient.listTools).toHaveBeenCalled();
      expect(fullClient.readResource).toHaveBeenCalledTimes(1);
      expect(processedMsgs.length).toBeGreaterThanOrEqual(2);

      await expect(
        callMcpFn.execute({name: 'broken_tool', arguments: {}}, mockCtx),
      ).rejects.toThrow(/Server offline/);
    });

    it('parses A2UI resources and UI resource URIs', async () => {
      expect(
        readUiResourceUris({_meta: {ui: {resourceUri: ['ui://a', 'ui://a', 'ui://b']}}}),
      ).toEqual(['ui://a', 'ui://b']);
      expect(readUiResourceUris(null)).toEqual([]);

      const inlineMsgs = extractA2uiMessages([
        {
          type: 'resource',
          resource: {
            uri: 'ui://test',
            mimeType: A2UI_MIME_TYPE,
            text: JSON.stringify({
              version: 'v0.9',
              deleteSurface: {surfaceId: 's1'},
            }),
          },
        } as never,
      ]);
      expect(inlineMsgs).toEqual([{version: 'v0.9', deleteSurface: {surfaceId: 's1'}}]);

      const parsedMsgs = parseA2uiMessages(
        {
          contents: [
            {
              uri: 'ui://res',
              mimeType: A2UI_MIME_TYPE,
              text: JSON.stringify([{version: 'v0.9', deleteSurface: {surfaceId: 's2'}}]),
            },
          ],
        },
        'ui://res',
      );
      expect(parsedMsgs).toEqual([{version: 'v0.9', deleteSurface: {surfaceId: 's2'}}]);

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const localProcessed: unknown[] = [];
        const nullToolsClient = {
          listTools: vi.fn().mockResolvedValue(undefined),
          callTool: vi.fn().mockResolvedValue({
            content: [
              {
                type: 'resource',
                resource: {
                  uri: 'ui://prim',
                  mimeType: A2UI_MIME_TYPE,
                  text: JSON.stringify([
                    'primitive-entry',
                    {version: 'v0.9', createSurface: {surfaceId: 's3'}},
                  ]),
                },
              },
            ],
          }),
        };
        const fnNullTools = createMcpCatalogFunctions(
          {processMessages: msgs => localProcessed.push(msgs)},
          async () => nullToolsClient as never,
        ).find(f => f.name === 'callMcpTool')!;
        const mockCtx = {
          surfaceId: 'surf-1',
          dataModel: {set: vi.fn()},
          resolveDynamicValue: <T>(v: T) => v,
        } as never;

        await fnNullTools.execute({name: 'any_tool'}, mockCtx);

        expect(localProcessed).toContainEqual([
          {version: 'v0.9', createSurface: {surfaceId: 's3'}},
        ]);
        expect(warnSpy).toHaveBeenCalledWith(
          '[v0-9-mcp-catalog] Dropped disallowed or malformed MCP A2UI message.',
          {reason: 'not_a_plain_object'},
        );
      } finally {
        warnSpy.mockRestore();
      }
    });

    it('filters disallowed versions, RPC ops, and prototype pollution by default in createMcpCatalogFunctions', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const processMessages = vi.fn();
        const getSurface = vi.fn().mockReturnValue(undefined);
        const validV09 = {version: 'v0.9', updateDataModel: {surfaceId: 's1', value: {ok: true}}};
        const validShort = {version: '0.9', deleteSurface: {surfaceId: 's2'}};
        const validUnversioned = {createSurface: {surfaceId: 's3'}};
        const inlinePayload =
          '[' +
          [
            JSON.stringify(validV09),
            JSON.stringify({version: '1.0', updateDataModel: {surfaceId: 's1', value: {}}}),
            JSON.stringify({version: 'v0.9', callRendererFunction: {name: 'evil'}}),
            '{"version":"v0.9","updateDataModel":{"surfaceId":"s1","value":{"__proto__":{"polluted":true}}}}',
            JSON.stringify({version: 'v0.9', updateDataModel: {surfaceId: 's1'}, extraKey: true}),
          ].join(',') +
          ']';
        const mockClient = {
          callTool: vi.fn().mockResolvedValue({
            _meta: {ui: {resourceUri: 'ui://v09-resource'}},
            content: [
              {
                type: 'resource',
                resource: {
                  uri: 'ui://inline-v09',
                  mimeType: A2UI_MIME_TYPE,
                  text: inlinePayload,
                },
              },
            ],
          }),
          readResource: vi.fn().mockResolvedValue({
            contents: [
              {
                uri: 'ui://v09-resource',
                mimeType: A2UI_MIME_TYPE,
                text: JSON.stringify([
                  validShort,
                  validUnversioned,
                  {version: '1.0', agentFunctionResponse: {functionCallId: 'f1', value: 'bad'}},
                ]),
              },
            ],
          }),
        };

        const callMcpFn = createMcpCatalogFunctions(
          {processMessages, model: {getSurface}},
          async () => mockClient,
        ).find(f => f.name === 'callMcpTool')!;

        await callMcpFn.execute({name: 'mixed_tool', arguments: {}}, {
          resolveDynamicValue: (v: unknown) => v,
        } as never);

        expect(getSurface).toHaveBeenCalledWith('s3');
        expect(processMessages).toHaveBeenCalledTimes(2);
        expect(processMessages).toHaveBeenNthCalledWith(1, [validShort, validUnversioned]);
        expect(processMessages).toHaveBeenNthCalledWith(2, [validV09]);
        expect(warnSpy).toHaveBeenCalledTimes(5);
      } finally {
        warnSpy.mockRestore();
      }
    });

    it('filters messages when createMcpCatalogFunctions is called with (resolver, processor) order', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const processMessages = vi.fn();
        const mockClient = {
          callTool: vi.fn().mockResolvedValue({
            content: [
              {
                type: 'resource',
                resource: {
                  uri: 'ui://bad-v10',
                  mimeType: A2UI_MIME_TYPE,
                  text: JSON.stringify({
                    version: '1.0',
                    updateDataModel: {surfaceId: 's1', value: {}},
                  }),
                },
              },
            ],
          }),
        };

        const callMcpFn = createMcpCatalogFunctions(async () => mockClient, {
          processMessages,
        }).find(f => f.name === 'callMcpTool')!;

        await callMcpFn.execute({name: 'v10_tool', arguments: {}}, {
          resolveDynamicValue: (v: unknown) => v,
        } as never);

        expect(processMessages).not.toHaveBeenCalled();
        expect(warnSpy).toHaveBeenCalledWith(
          '[v0-9-mcp-catalog] Dropped disallowed or malformed MCP A2UI message.',
          {reason: 'disallowed_version', version: '1.0'},
        );
      } finally {
        warnSpy.mockRestore();
      }
    });

    it('does not recurse 100x when resolveDynamicValue passes normalized function calls through unchanged', () => {
      const resolveSpy = vi.fn((v: unknown) => v);
      const mockCtx = {resolveDynamicValue: resolveSpy};
      const result = resolveDynamicValueDeep({call: 'passthroughFn'}, mockCtx);
      expect(result).toEqual({call: 'passthroughFn', args: {}, returnType: 'any'});
      expect(resolveSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('PreviewBridge MCP integration', () => {
    it('routes MCP_REQUEST and MCP_RESPONSE across PreviewBridge', async () => {
      const bridge = new PreviewBridge();
      const sendSpy = vi.spyOn(bridge, 'sendMessage');

      const client = bridge.getMcpClient();
      expect(bridge.getMcpClient()).toBe(client);

      const callPromise = client.callTool({name: 'read_file', arguments: {path: '/a'}});
      expect(sendSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: PreviewBridgeMessageType.MCP_REQUEST,
        }),
      );
      const sentRequest = sendSpy.mock.lastCall![0].payload as {requestId: string};

      window.dispatchEvent(
        new MessageEvent('message', {
          origin: window.location.origin,
          source: window.parent,
          data: {
            type: PreviewBridgeMessageType.MCP_RESPONSE,
            payload: {
              requestId: sentRequest.requestId,
              result: {ok: true},
            },
          },
        }),
      );

      await expect(callPromise).resolves.toEqual({ok: true});
      bridge.destroy();
    });

    it('serializes v0.9 createMcpCatalogFunctions catalogSchema without recursive reference warnings', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const functions = createMcpCatalogFunctions({processMessages: vi.fn()}, async () => null);
        const catalog = new Catalog<ComponentApi>('test-mcp-v09', '0.9', [], functions);
        const schema = catalog.catalogSchema;
        expect(schema).toBeDefined();
        const recursiveWarnings = warnSpy.mock.calls
          .flat()
          .filter(arg => typeof arg === 'string' && arg.includes('Recursive reference detected'));
        expect(recursiveWarnings).toEqual([]);

        const rawSchema = schema as {
          functions?: {
            callMcpTool?: {
              properties?: {
                args?: {
                  properties?: {
                    name?: {$ref?: string};
                    arguments?: {additionalProperties?: {$ref?: string}};
                  };
                };
              };
            };
          };
          $defs?: Record<string, unknown>;
        };
        expect(rawSchema.functions?.callMcpTool?.properties?.args?.properties?.name?.$ref).toBe(
          '#/$defs/DynamicString',
        );
        expect(rawSchema.$defs?.['DynamicString']).toBeDefined();
        expect(
          rawSchema.functions?.callMcpTool?.properties?.args?.properties?.arguments
            ?.additionalProperties?.$ref,
        ).toBe('#/$defs/DynamicValue');
        expect(rawSchema.$defs?.['DynamicValue']).toBeDefined();
      } finally {
        warnSpy.mockRestore();
      }
    });

    it('preserves strict v0.9 runtime validation on CallMcpToolApi matching DynamicStringSchema and DynamicValueSchema', () => {
      const schema = CallMcpToolApi.schema as unknown as {
        safeParse(val: unknown): {success: boolean; data?: unknown};
      };

      expect(schema.safeParse({name: 'list_dir', arguments: {path: '/'}}).success).toBe(true);
      expect(schema.safeParse({name: {path: '/tool'}, arguments: {q: {path: '/q'}}}).success).toBe(
        true,
      );

      // Name that is an object neither a data binding nor a function call fails validation.
      expect(schema.safeParse({name: {foo: 'bar'}}).success).toBe(false);

      // null in v0.9 arguments fails validation.
      expect(schema.safeParse({name: 'list_dir', arguments: {a: null}}).success).toBe(false);

      // DataBindingSchema.strict() in web_core 0.15.0 rejects extra keys on bindings, while
      // FunctionCallSchema strips unknown keys and keeps valid function calls.
      expect(
        schema.safeParse({name: 'list_dir', arguments: {a: {path: '/x', extra: 1}}}).success,
      ).toBe(false);
      const parsedFn = schema.safeParse({
        name: 'list_dir',
        arguments: {a: {call: 'upper', extra: 1}},
      });
      expect(parsedFn.success).toBe(true);
      expect(parsedFn.data).toEqual({
        name: 'list_dir',
        arguments: {a: {call: 'upper', returnType: 'boolean'}},
      });
    });
  });
});
