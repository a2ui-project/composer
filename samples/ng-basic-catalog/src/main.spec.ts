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

// @vitest-environment jsdom
import {describe, it, expect, vi, beforeEach, afterEach, onTestFinished} from 'vitest';
import {AppComponent} from './app/app.component';
import {SampleBasicCatalog} from './app/sample-basic.catalog';
import {A2uiSandboxConnection, provideA2uiSandbox} from 'a2ui-bridge/angular';
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {A2uiRendererService, A2UI_RENDERER_CONFIG, BasicCatalog} from '@a2ui/angular';
import {
  provideZonelessChangeDetection,
  createEnvironmentInjector,
  EnvironmentInjector,
  type ApplicationConfig,
} from '@angular/core';
import {a2uiBridge, createMcpFunctionsCatalog, MCP_FUNCTIONS_CATALOG_ID} from 'a2ui-bridge';
import {assertValidV10Demos} from '../../shared/usages-test-helper.js';

// Mocks core bridge singleton variables for clean telemetry spy verification
vi.mock('a2ui-bridge', () => ({
  a2uiBridge: {
    attachRenderer: vi.fn().mockReturnValue({unsubscribe: vi.fn()}),
    sendMessage: vi.fn(),
    sendAction: vi.fn(),
    getMcpClient: vi.fn(),
    getActiveProcessor: vi.fn(),
  },
  ERROR_OVERLAY_DEBOUNCE_MS: 350,
  MCP_FUNCTIONS_CATALOG_ID: 'https://a2ui.org/composer/v1_0/catalogs/mcp-functions/catalog.json',
  isV1ProtocolVersion: (v: unknown) =>
    typeof v === 'string' && (v.trim().startsWith('1.') || v.trim().startsWith('v1.')),
  createMcpFunctionsCatalog: () => ({
    id: 'https://a2ui.org/composer/v1_0/catalogs/mcp-functions/catalog.json',
    protocolVersion: '1.0',
    components: new Map(),
    functions: [],
  }),
  createFilteredMcpProcessor: <T>(processor: T) => processor,
  createMcpCatalogFunctions: () => [],
}));

describe('A2uiSandbox', () => {
  let fixture: ComponentFixture<AppComponent>;
  let component: AppComponent;
  let sandbox: A2uiSandboxConnection;

  beforeEach(async () => {
    vi.restoreAllMocks();

    // Injects dynamic host element to JSDOM body to prevent bootloader selector crashes
    const host = document.createElement('app-root');
    document.body.appendChild(host);

    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [AppComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideA2uiSandbox([SampleBasicCatalog, createMcpFunctionsCatalog()]),
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AppComponent);
    component = fixture.componentInstance;
    sandbox = fixture.debugElement.injector.get(A2uiSandboxConnection);
    fixture.detectChanges();
  });

  afterEach(() => {
    vi.clearAllMocks();
    document.querySelector('app-root')?.remove();
  });

  it('creates the sandbox component successfully', () => {
    expect(component).toBeTruthy();
    expect(sandbox).toBeTruthy();
  });

  it('attaches renderer upon service/manager construction', () => {
    expect(a2uiBridge.attachRenderer).toHaveBeenCalledWith(
      expect.any(Object), // resolves to dynamic rendererService
      expect.objectContaining({
        surfaceGroup: expect.any(Object),
        onSurfaceReady: expect.any(Function),
        onSurfaceCleared: expect.any(Function),
      }),
    );
  });

  it('unsubscribes and detaches renderer upon ngOnDestroy', () => {
    const mockUnsubscribe = vi.mocked(a2uiBridge.attachRenderer).mock.results[0].value.unsubscribe;
    fixture.destroy();
    expect(mockUnsubscribe).toHaveBeenCalled();
  });

  it('sets surfaceId signal when onSurfaceReady is called', () => {
    const attachCall = vi.mocked(a2uiBridge.attachRenderer).mock.calls[0];
    const {onSurfaceReady} = attachCall[1];

    // Check initial signal states
    expect(sandbox.surfaceId()).toBe('');

    onSurfaceReady('test-surface-angular-id');

    expect(sandbox.surfaceId()).toBe('test-surface-angular-id');
  });

  it('resets surfaceId when onSurfaceCleared is called', () => {
    const attachCall = vi.mocked(a2uiBridge.attachRenderer).mock.calls[0];
    const {onSurfaceReady, onSurfaceCleared} = attachCall[1];

    onSurfaceReady('test-surface-angular-id');
    expect(sandbox.surfaceId()).toBe('test-surface-angular-id');

    onSurfaceCleared?.();

    expect(sandbox.surfaceId()).toBe('');
  });

  it('dispatches actions wrapped in version 1.0 envelope to SEND_TO_SERVER', () => {
    const config = TestBed.inject(A2UI_RENDERER_CONFIG);
    const dummyAction = {
      name: 'CLICK',
      surfaceId: 'surface-1',
      sourceComponentId: 'button-1',
      timestamp: '2026-05-15T00:00:00Z',
      context: {},
    };

    config.actionHandler?.(dummyAction);
    expect(a2uiBridge.sendAction).toHaveBeenCalledWith(dummyAction);
  });

  it('provides and registers correct DI providers list with v1.0 catalogs', () => {
    const parentInjector = TestBed.inject(EnvironmentInjector);
    const environmentInjector = createEnvironmentInjector(
      [provideA2uiSandbox([BasicCatalog, createMcpFunctionsCatalog()])],
      parentInjector,
    );

    expect(environmentInjector.get(A2uiRendererService)).toBeDefined();
    expect(environmentInjector.get(A2uiSandboxConnection)).toBeDefined();
    expect(environmentInjector.get(BasicCatalog)).toBeDefined();
    const config = environmentInjector.get(A2UI_RENDERER_CONFIG);
    expect(config).toBeDefined();
    expect(config.catalogs).toHaveLength(2);
    const [basic, mcp] = config.catalogs as Array<{id?: string; protocolVersion?: string}>;
    expect(basic?.id).toBe('https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json');
    expect(basic?.protocolVersion).toBe('1.0');
    expect(mcp?.id).toBe(MCP_FUNCTIONS_CATALOG_ID);
    expect(mcp?.protocolVersion).toBe('1.0');
  });

  it('serves the full basic-catalog demo set', async () => {
    const {DEMOS} = await import('../../shared/demos');
    assertValidV10Demos(DEMOS);
  });

  it('wires getDemos from the bootstrap providers through to the bridge', async () => {
    // Intercept the real bootstrap so the sandbox options main.ts actually
    // passes can be inspected without standing up a second application.
    // Reading getDemos back out of those providers (rather than out of a
    // locally built options object) is what makes deleting getDemos from
    // main.ts fail this test.
    const bootstrapConfigs: ApplicationConfig[] = [];
    vi.doMock('@angular/platform-browser', async () => {
      const actual = await vi.importActual<typeof import('@angular/platform-browser')>(
        '@angular/platform-browser',
      );
      return {
        ...actual,
        bootstrapApplication: (component: unknown, config: ApplicationConfig) => {
          bootstrapConfigs.push(config);
          return Promise.resolve();
        },
      };
    });

    onTestFinished(() => {
      vi.doUnmock('@angular/platform-browser');
    });

    await import('./main.js');
    expect(bootstrapConfigs).toHaveLength(1);

    const attachRenderer = vi.mocked(a2uiBridge.attachRenderer);
    const callsBefore = attachRenderer.mock.calls.length;
    const environmentInjector = createEnvironmentInjector(
      bootstrapConfigs[0].providers,
      TestBed.inject(EnvironmentInjector),
    );
    onTestFinished(() => {
      environmentInjector.destroy();
    });

    // Resolving the connection is what forwards the bootstrap options to the bridge.
    expect(environmentInjector.get(A2uiSandboxConnection)).toBeTruthy();
    expect(attachRenderer.mock.calls).toHaveLength(callsBefore + 1);

    const rendererConfig = attachRenderer.mock.calls[callsBefore][1];
    expect(rendererConfig.getDemos).toBeTypeOf('function');
    const bootstrappedCatalogs = rendererConfig.catalogs as Array<{
      id?: string;
      protocolVersion?: string;
    }>;
    expect(bootstrappedCatalogs).toHaveLength(4);
    expect(bootstrappedCatalogs.map(c => c.protocolVersion)).toEqual(['1.0', '1.0', '0.9', '0.9']);

    const {DEMOS} = await import('../../shared/demos');
    const served = await rendererConfig.getDemos!();
    expect(served).toHaveLength(46);
    expect(served).toBe(DEMOS);
  });
});
