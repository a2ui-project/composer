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
});
