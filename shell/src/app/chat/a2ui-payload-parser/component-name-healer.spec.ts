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
  SYNONYM_MAP,
  buildComponentHealMap,
  healComponentInstance,
  healComponentList,
} from './component-name-healer';

describe('component-name-healer', () => {
  const catalogComponents: Record<string, unknown> = {
    Text: {},
    Button: {},
    TextField: {},
    Row: {},
    Column: {},
    ChoicePicker: {},
    DateTimeInput: {},
  };

  describe('SYNONYM_MAP & buildComponentHealMap', () => {
    it('backs SYNONYM_MAP with a null-prototype object', () => {
      expect(Object.getPrototypeOf(SYNONYM_MAP)).toBeNull();
    });

    it('builds a null-prototype normalized lookup map', () => {
      const healMap = buildComponentHealMap({
        TextField: {},
        'Date-Picker': {},
      });
      expect(Object.getPrototypeOf(healMap)).toBeNull();
      expect(healMap['textfield']).toBe('TextField');
      expect(healMap['datepicker']).toBe('Date-Picker');
    });
  });

  describe('healComponentInstance', () => {
    it('returns non-object or array values unchanged', () => {
      expect(healComponentInstance(null, catalogComponents)).toEqual({
        healed: false,
        component: null,
      });
      expect(healComponentInstance('Text', catalogComponents)).toEqual({
        healed: false,
        component: 'Text',
      });
      expect(healComponentInstance([1, 2], catalogComponents)).toEqual({
        healed: false,
        component: [1, 2],
      });
    });

    it('throws when component declaration is missing a string type', () => {
      expect(() => healComponentInstance({id: 'c1'}, catalogComponents)).toThrow(
        'Component declaration is missing component type name string.',
      );
      expect(() => healComponentInstance({component: 123}, catalogComponents)).toThrow(
        'Component declaration is missing component type name string.',
      );
    });

    it('promotes legacy name property to component and strips prototype-pollution keys', () => {
      const raw = JSON.parse(
        '{"id":"c1","name":"Text","__proto__":{"polluted":true},"constructor":{"bad":1}}',
      );
      const result = healComponentInstance(raw, catalogComponents);
      expect(result.healed).toBe(true);
      expect(result.component).toEqual({id: 'c1', component: 'Text'});
      expect(Object.hasOwn(result.component as object, 'name')).toBe(false);
      expect(Object.hasOwn(result.component as object, '__proto__')).toBe(false);
      expect(Object.hasOwn(result.component as object, 'constructor')).toBe(false);
    });

    it('heals casing, punctuation, synonyms, and fuzzy matches', () => {
      expect(healComponentInstance({component: 'text_field'}, catalogComponents)).toEqual({
        healed: true,
        component: {component: 'TextField'},
      });
      expect(healComponentInstance({component: 'textbox'}, catalogComponents)).toEqual({
        healed: true,
        component: {component: 'TextField'},
      });
      expect(healComponentInstance({component: 'rowLayout'}, catalogComponents)).toEqual({
        healed: true,
        component: {component: 'Row'},
      });
      expect(healComponentInstance({component: 'MyButton'}, catalogComponents)).toEqual({
        healed: true,
        component: {component: 'Button'},
      });
    });

    it.each(['toString', 'valueOf', 'hasOwnProperty', 'constructor', 'Constructor', '__proto__'])(
      'rejects Object.prototype property "%s" when componentsObj and componentHealMap are plain objects',
      protoName => {
        const plainHealMap: Record<string, string> = {
          text: 'Text',
          button: 'Button',
          textfield: 'TextField',
          row: 'Row',
        };

        expect(() => healComponentInstance({component: protoName}, catalogComponents)).toThrow(
          `Validation failure: Component type "${protoName}" is not registered in the active custom catalog.`,
        );

        expect(() =>
          healComponentInstance({component: protoName}, catalogComponents, plainHealMap),
        ).toThrow(
          `Validation failure: Component type "${protoName}" is not registered in the active custom catalog.`,
        );
      },
    );
  });

  describe('healComponentList', () => {
    it('heals valid components and rejects unregistered or prototype property names', () => {
      expect(
        healComponentList([{component: 'Text'}, {component: 'textinput'}], catalogComponents),
      ).toEqual({
        healed: true,
        components: [{component: 'Text'}, {component: 'TextField'}],
      });

      const plainHealMap: Record<string, string> = {
        text: 'Text',
        textfield: 'TextField',
      };
      expect(() =>
        healComponentList([{component: 'toString'}], catalogComponents, plainHealMap),
      ).toThrow(/not registered/);
      expect(() =>
        healComponentList([{component: 'Constructor'}], catalogComponents, plainHealMap),
      ).toThrow(/not registered/);
    });
  });
});
