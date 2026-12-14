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
import {
  hasPrototypePollution,
  isPrototypePollutionKey,
  stripPrototypePollutionKeys,
} from './prototype-pollution.js';

describe('prototype-pollution', () => {
  it('identifies prototype pollution keys', () => {
    expect(isPrototypePollutionKey('__proto__')).toBe(true);
    expect(isPrototypePollutionKey('constructor')).toBe(true);
    expect(isPrototypePollutionKey('prototype')).toBe(true);
    expect(isPrototypePollutionKey('safeKey')).toBe(false);
  });

  it('strips prototype pollution keys recursively while preserving safe values', () => {
    expect(stripPrototypePollutionKeys(null)).toBeNull();
    expect(stripPrototypePollutionKeys('ok')).toBe('ok');

    const input = JSON.parse(
      '{"safe":1,"__proto__":{"polluted":true},"nested":{"constructor":"evil","arr":[{"prototype":"bad","ok":2}]}}',
    );
    const sanitized = stripPrototypePollutionKeys(input);
    expect(sanitized).toEqual({safe: 1, nested: {arr: [{ok: 2}]}});
    expect(hasPrototypePollution(sanitized)).toBe(false);
  });

  it('bounds depth, cycles, and DAG visit budgets in stripPrototypePollutionKeys', () => {
    let deep: Record<string, unknown> = {leaf: 'ok'};
    for (let i = 0; i < 80; i++) {
      deep = {child: deep};
    }
    expect(JSON.stringify(stripPrototypePollutionKeys(deep))).not.toContain('leaf');
    expect(stripPrototypePollutionKeys({a: 1}, 0)).toEqual({});
    expect(stripPrototypePollutionKeys([1], 0)).toEqual([]);

    const cyclic: Record<string, unknown> = {ok: 1};
    cyclic['self'] = cyclic;
    expect(stripPrototypePollutionKeys(cyclic)).toEqual({ok: 1, self: {}});

    const shared = JSON.parse('{"ok":1,"__proto__":{"bad":true}}');
    expect(stripPrototypePollutionKeys({a: shared, b: shared})).toEqual({a: {ok: 1}, b: {ok: 1}});

    let dag: unknown = {ok: 1};
    for (let i = 0; i < 40; i++) {
      dag = [dag, dag];
    }
    expect(Array.isArray(stripPrototypePollutionKeys(dag))).toBe(true);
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
