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

import {describe, it, expect, vi} from 'vitest';
import {DataContext, DataModel, Catalog, createFunctionImplementation} from '@a2ui/web_core/v1_0';
import {z} from 'zod/v3';
import {V10DynamicValueStrategy, v10DynamicValueStrategy} from './v1-0-dynamic-value-strategy.js';
import {hasPrototypePollution} from '../prototype-pollution.js';
import {MAX_RESOLUTION_DEPTH, type DynamicValueContext} from './dynamic-value-strategy.js';

describe('V10DynamicValueStrategy', () => {
  const strategy = new V10DynamicValueStrategy();

  it('exposes version v1.0', () => {
    expect(strategy.version).toBe('v1.0');
    expect(v10DynamicValueStrategy.version).toBe('v1.0');
  });

  describe('isDataBinding', () => {
    it('identifies valid v1.0 data bindings with @path property', () => {
      expect(strategy.isDataBinding({['@path']: '/user/name'})).toBe(true);
      expect(strategy.isDataBinding({['@path']: 'relative/path'})).toBe(true);
    });

    it('rejects bindings with extra properties or incorrect path types', () => {
      expect(strategy.isDataBinding({['@path']: '/user', extra: true})).toBe(false);
      expect(strategy.isDataBinding({['@path']: 123})).toBe(false);
      expect(strategy.isDataBinding({path: '/user'})).toBe(false);
      expect(strategy.isDataBinding(null)).toBe(false);
      expect(strategy.isDataBinding([])).toBe(false);
    });
  });

  describe('isFunctionCall', () => {
    it('identifies valid v1.0 function calls with @call and args and catalogId', () => {
      expect(strategy.isFunctionCall({['@call']: 'formatString'})).toBe(true);
      expect(
        strategy.isFunctionCall({
          ['@call']: 'formatString',
          ['args']: {value: 'hi'},
        }),
      ).toBe(true);
      expect(
        strategy.isFunctionCall({
          ['@call']: 'customFn',
          ['args']: {x: 1},
          ['catalogId']: 'https://example.com/catalog.json',
        }),
      ).toBe(true);
      // Rejects legacy @args prefix in v1.0
      expect(
        strategy.isFunctionCall({
          ['@call']: 'formatString',
          ['@args']: {value: 'hi'},
        }),
      ).toBe(false);
    });

    it('strictly rejects function calls containing returnType per v1.0 specification', () => {
      expect(
        strategy.isFunctionCall({
          ['@call']: 'formatString',
          ['args']: {value: 'hi'},
          returnType: 'string',
        }),
      ).toBe(false);
      expect(
        strategy.isFunctionCall({
          ['@call']: 'fn',
          ['returnType']: 'any',
        }),
      ).toBe(false);
    });

    it('rejects invalid function calls', () => {
      expect(strategy.isFunctionCall({call: 'formatString'})).toBe(false);
      expect(strategy.isFunctionCall({['@call']: 123})).toBe(false);
      expect(strategy.isFunctionCall({['@call']: 'fn', ['args']: 'invalid'})).toBe(false);
      expect(strategy.isFunctionCall({['@call']: 'fn', ['@args']: {x: 1}})).toBe(false);
      expect(strategy.isFunctionCall({['@call']: 'fn', ['catalogId']: 123})).toBe(false);
      expect(strategy.isFunctionCall(null)).toBe(false);
    });
  });

  describe('normalizeFunctionCall', () => {
    it('normalizes function call strictly omitting returnType and emitting args', () => {
      const bareCall = {['@call']: 'now'};
      const normalized = strategy.normalizeFunctionCall(bareCall);
      expect(normalized).toEqual({
        ['@call']: 'now',
        ['args']: {},
      });
      expect('returnType' in (normalized as Record<string, unknown>)).toBe(false);
      expect('@args' in (normalized as Record<string, unknown>)).toBe(false);
    });

    it('normalizes function call preserving catalogId and arguments without returnType', () => {
      const call = {
        ['@call']: 'calc',
        ['args']: {factor: 2},
        ['catalogId']: 'math-catalog',
      };
      const normalized = strategy.normalizeFunctionCall(call);
      expect(normalized).toEqual({
        ['@call']: 'calc',
        ['args']: {factor: 2},
        ['catalogId']: 'math-catalog',
      });
      expect('returnType' in (normalized as Record<string, unknown>)).toBe(false);
    });
  });

  describe('resolveDynamicValueDeep & resolveDynamicRecord', () => {
    const mockContext: DynamicValueContext = {
      resolveDynamicValue: (v: unknown) => {
        if (typeof v === 'object' && v !== null && '@path' in v) {
          return `resolved:${(v as {['@path']: string})['@path']}`;
        }
        if (typeof v === 'object' && v !== null && '@call' in v) {
          return `called:${(v as {['@call']: string})['@call']}`;
        }
        return v;
      },
    };

    it('deeply resolves bindings and calls within objects and arrays', () => {
      const input = {
        title: {['@path']: '/title'},
        list: [{['@call']: 'fn1'}, {['@path']: '/item'}],
        nested: {
          inner: {['@call']: 'fn2', ['args']: {x: 1}},
        },
      };

      const resolved = strategy.resolveDynamicValueDeep(input, mockContext);
      expect(resolved).toEqual({
        title: 'resolved:/title',
        list: ['called:fn1', 'resolved:/item'],
        nested: {
          inner: 'called:fn2',
        },
      });
    });

    it('sanitizes prototype pollution keys during record resolution', () => {
      const dangerousObj = JSON.parse(
        '{"__proto__": {"polluted": true}, "constructor": "bad", "prototype": "bad", "safe": 456}',
      );
      const resolved = strategy.resolveDynamicRecord(dangerousObj, mockContext);
      expect(resolved).toEqual({safe: 456});
      expect(Object.prototype.hasOwnProperty.call(resolved, '__proto__')).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(resolved, 'constructor')).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(resolved, 'prototype')).toBe(false);
    });

    it('enforces maximum recursion depth', () => {
      let obj: unknown = {['@path']: '/deep'};
      for (let i = 0; i < 110; i++) {
        obj = {child: obj};
      }
      const resolved = strategy.resolveDynamicValueDeep(obj, mockContext);
      expect(resolved).toBeDefined();
    });

    it('fails closed on structures at or exceeding maximum recursion depth with prototype pollution keys', () => {
      const pollutedLeaf = JSON.parse(
        '{"__proto__":{"polluted":true},"constructor":{"x":1},"prototype":{"y":1},"safe":1}',
      );
      let deepObj: unknown = pollutedLeaf;
      for (let i = 0; i < MAX_RESOLUTION_DEPTH + 5; i++) {
        deepObj = {child: deepObj};
      }
      const resolvedObj = strategy.resolveDynamicValueDeep(deepObj, mockContext);
      expect(hasPrototypePollution(resolvedObj, 200)).toBe(false);

      let cursor = resolvedObj as Record<string, unknown>;
      for (let i = 0; i < MAX_RESOLUTION_DEPTH; i++) {
        cursor = cursor['child'] as Record<string, unknown>;
      }
      expect(cursor).toEqual({});

      let deepArr: unknown = [pollutedLeaf];
      for (let i = 0; i < MAX_RESOLUTION_DEPTH; i++) {
        deepArr = {child: deepArr};
      }
      const resolvedArr = strategy.resolveDynamicValueDeep(deepArr, mockContext);
      expect(hasPrototypePollution(resolvedArr, 200)).toBe(false);

      let arrCursor = resolvedArr as Record<string, unknown>;
      for (let i = 0; i < MAX_RESOLUTION_DEPTH; i++) {
        arrCursor = arrCursor['child'] as Record<string, unknown>;
      }
      expect(arrCursor).toEqual([]);

      expect(
        strategy.resolveDynamicValueDeep(pollutedLeaf, mockContext, MAX_RESOLUTION_DEPTH),
      ).toEqual({});
      expect(
        strategy.resolveDynamicValueDeep([pollutedLeaf], mockContext, MAX_RESOLUTION_DEPTH),
      ).toEqual([]);
    });

    it('passes through Promises without blocking', () => {
      const promise = Promise.resolve('v1.0 async');
      expect(strategy.resolveDynamicValueDeep(promise, mockContext)).toBe(promise);
    });

    it('evaluates dynamic values against a real @a2ui/web_core/v1_0 DataContext', () => {
      const dataModel = new DataModel();
      dataModel.set('/user/name', 'Alice');
      dataModel.set('/user/count', 42);

      const catalog = new Catalog(
        'test-catalog',
        '1.0',
        [],
        [
          createFunctionImplementation(
            {
              name: 'double',
              returnType: 'any',
              schema: z.object({value: z.number()}),
            },
            args => (args.value as number) * 2,
          ),
        ],
      );

      const surface = {
        protocolVersion: '1.0',
        dataModel,
        defaultCatalog: catalog,
      };
      const context = new DataContext(surface);

      const input = {
        name: {['@path']: '/user/name'},
        doubled: {['@call']: 'double', args: {value: 21}},
      };

      const resolved = strategy.resolveDynamicValueDeep(input, context);
      expect(resolved).toEqual({
        name: 'Alice',
        doubled: 42,
      });
    });

    it('stops immediately when resolveDynamicValue returns the normalized v1.0 function call unchanged', () => {
      const resolveSpy = vi.fn((v: unknown) => v);
      const result = strategy.resolveDynamicValueDeep(
        {['@call']: 'passthroughFn'},
        {resolveDynamicValue: resolveSpy},
      );
      expect(result).toEqual({['@call']: 'passthroughFn', ['args']: {}});
      expect(resolveSpy).toHaveBeenCalledTimes(1);
    });

    it('strips prototype pollution keys from unchanged passthrough v1.0 calls while invoking resolveDynamicValue once', () => {
      const resolveSpy = vi.fn((v: unknown) => v);
      const input = JSON.parse(
        '{"@call":"passthroughFn","args":{"__proto__":{"polluted":true},"constructor":{"x":1},"prototype":"bad","nested":[{"__proto__":{"bad":true},"ok":2}],"ok":1}}',
      );
      const result = strategy.resolveDynamicValueDeep(input, {resolveDynamicValue: resolveSpy});
      expect(resolveSpy).toHaveBeenCalledTimes(1);
      expect(hasPrototypePollution(result)).toBe(false);
      expect(result).toEqual({
        ['@call']: 'passthroughFn',
        ['args']: {nested: [{ok: 2}], ok: 1},
      });
      const argsRecord = (result as Record<string, unknown>)['args'] as Record<string, unknown>;
      expect(Object.prototype.hasOwnProperty.call(argsRecord, '__proto__')).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(argsRecord, 'constructor')).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(argsRecord, 'prototype')).toBe(false);

      const nearLimit = strategy.resolveDynamicValueDeep(
        input,
        {resolveDynamicValue: resolveSpy},
        MAX_RESOLUTION_DEPTH - 1,
      );
      expect(resolveSpy).toHaveBeenCalledTimes(2);
      expect(hasPrototypePollution(nearLimit)).toBe(false);
      expect(nearLimit).toEqual({
        ['@call']: 'passthroughFn',
        ['args']: {},
      });
    });

    it('bounds cyclic objects, fan-out data-binding DAGs, and preserves shared non-cyclic references', () => {
      const cyclic: Record<string, unknown> = {ok: 1};
      cyclic['self'] = cyclic;
      expect(strategy.resolveDynamicValueDeep(cyclic, {resolveDynamicValue: v => v})).toEqual({
        ok: 1,
        self: {},
      });

      // Fan-out data bindings that double per level while staying well under MAX_RESOLUTION_DEPTH.
      const dataModel: Record<string, unknown> = {'/d0': 'leaf'};
      for (let i = 1; i <= 25; i++) {
        const prev = `/d${i - 1}`;
        dataModel[`/d${i}`] = [{['@path']: prev}, {['@path']: prev}];
      }
      const start = performance.now();
      const fanOut = strategy.resolveDynamicValueDeep(
        {['@path']: '/d25'},
        {
          resolveDynamicValue: node => {
            if (node && typeof node === 'object' && '@path' in node) {
              return dataModel[(node as {'@path': string})['@path']];
            }
            return node;
          },
        },
      );
      expect(performance.now() - start).toBeLessThan(1000);
      expect(Array.isArray(fanOut)).toBe(true);

      // Legitimate shared non-cyclic object resolves in both branches.
      const shared = {label: {['@path']: '/name'}};
      const resolvedShared = strategy.resolveDynamicValueDeep(
        {a: shared, b: shared},
        {
          resolveDynamicValue: node =>
            node && typeof node === 'object' && '@path' in node ? 'Ada' : node,
        },
      );
      expect(resolvedShared).toEqual({a: {label: 'Ada'}, b: {label: 'Ada'}});
    });
  });

  describe('hasPrototypePollution', () => {
    it('returns false for primitives, null, undefined, plain objects, plain arrays, and null-prototype containers', () => {
      expect(hasPrototypePollution(null)).toBe(false);
      expect(hasPrototypePollution(undefined)).toBe(false);
      expect(hasPrototypePollution('hello')).toBe(false);
      expect(hasPrototypePollution(42)).toBe(false);
      expect(hasPrototypePollution(true)).toBe(false);
      expect(hasPrototypePollution({a: 1, nested: {b: [1, 'two', {c: true}]}})).toBe(false);
      expect(hasPrototypePollution([1, 'two', {c: true}])).toBe(false);

      const nullProto = Object.create(null) as Record<string, unknown>;
      nullProto['safe'] = 'value';
      expect(hasPrototypePollution(nullProto)).toBe(false);

      const nullProtoArr = Object.setPrototypeOf([1, {safe: true}], null) as unknown[];
      expect(Array.isArray(nullProtoArr)).toBe(true);
      expect(hasPrototypePollution(nullProtoArr)).toBe(false);
    });

    it('detects top-level own __proto__, constructor, and prototype keys', () => {
      const protoPayload = JSON.parse('{"__proto__": {"isAdmin": true}}');
      expect(hasPrototypePollution(protoPayload)).toBe(true);
      expect(hasPrototypePollution({['constructor']: {prototype: {}}})).toBe(true);
      expect(hasPrototypePollution({['prototype']: {}})).toBe(true);
    });

    it('detects non-enumerable own prototype pollution properties and nested pollution inside non-enumerable properties', () => {
      const hidden = {};
      Object.defineProperty(hidden, 'constructor', {
        value: 'tampered',
        enumerable: false,
      });
      expect(hasPrototypePollution(hidden)).toBe(true);

      const hiddenNestedObj = {};
      Object.defineProperty(hiddenNestedObj, 'hidden', {
        value: JSON.parse('{"__proto__":{"a":1}}'),
        enumerable: false,
      });
      expect(hasPrototypePollution(hiddenNestedObj)).toBe(true);

      const hiddenNestedArr: unknown[] = [1];
      Object.defineProperty(hiddenNestedArr, 'hidden', {
        value: JSON.parse('{"__proto__":{"a":1}}'),
        enumerable: false,
      });
      expect(hasPrototypePollution(hiddenNestedArr)).toBe(true);
    });

    it('detects nested prototype pollution inside objects and arrays', () => {
      const nestedObj = JSON.parse('{"updateDataModel": {"value": {"__proto__": {"x": 1}}}}');
      expect(hasPrototypePollution(nestedObj)).toBe(true);

      const nestedArr = {items: [{safe: 1}, JSON.parse('{"__proto__": {"polluted": true}}')]};
      expect(hasPrototypePollution(nestedArr)).toBe(true);

      const arrayWithPollutedConstructor = [{nested: [{['prototype']: 'bad'}]}];
      expect(hasPrototypePollution(arrayWithPollutedConstructor)).toBe(true);
    });

    it('detects array subclasses, custom array prototypes, and own prototype-pollution keys on arrays', () => {
      class MyArray extends Array {}
      expect(hasPrototypePollution(new MyArray(1, 2, 3))).toBe(true);

      expect(hasPrototypePollution(Object.create(Array.prototype))).toBe(true);

      const arrWithOwnProto: unknown[] = [];
      Object.defineProperty(arrWithOwnProto, '__proto__', {
        value: {polluted: true},
        configurable: true,
      });
      expect(hasPrototypePollution(arrWithOwnProto)).toBe(true);

      const arrWithOwnConstructor: unknown[] = [];
      Object.defineProperty(arrWithOwnConstructor, 'constructor', {
        value: 'tampered',
        configurable: true,
      });
      expect(hasPrototypePollution(arrWithOwnConstructor)).toBe(true);
    });

    it('detects non-plain object prototypes', () => {
      const customProto = Object.create({inherited: 1});
      expect(hasPrototypePollution(customProto)).toBe(true);
      expect(hasPrototypePollution(new Date())).toBe(true);
    });

    it('rejects structures exceeding maxDepth = 64', () => {
      let deepObj: Record<string, unknown> = {leaf: 'ok'};
      for (let i = 0; i < 65; i++) {
        deepObj = {child: deepObj};
      }
      expect(hasPrototypePollution(deepObj)).toBe(true);

      let safeDeepObj: Record<string, unknown> = {leaf: 'ok'};
      for (let i = 0; i < 62; i++) {
        safeDeepObj = {child: safeDeepObj};
      }
      expect(hasPrototypePollution(safeDeepObj)).toBe(false);
    });

    it('fails closed on cyclic objects and cyclic arrays', () => {
      const cyclicObj: Record<string, unknown> = {ok: 1};
      cyclicObj['self'] = cyclicObj;
      expect(hasPrototypePollution(cyclicObj)).toBe(true);

      const cyclicArr: unknown[] = [1];
      cyclicArr.push(cyclicArr);
      expect(hasPrototypePollution(cyclicArr)).toBe(true);
    });

    it('allows small legitimate shared-reference objects within node budget', () => {
      const shared = {label: 'ok', nested: [1, 2]};
      const payload = {first: shared, second: shared, list: [shared, shared]};
      expect(hasPrototypePollution(payload)).toBe(false);
    });

    it('fails closed immediately on compact depth-40 binary DAG when node budget is exhausted', () => {
      let x: unknown = {ok: 1};
      for (let i = 0; i < 40; i++) {
        x = [x, x];
      }
      expect(hasPrototypePollution(x)).toBe(true);
    });
  });
});
