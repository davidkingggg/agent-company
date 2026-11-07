// ============================================================================
// DSH Runtime Engine — Cordis-Compatible Plugin Kernel (dsh-bundle/src/core/index.ts)
// ============================================================================

export type Disposer = () => void | Promise<void>;

export type EventListener = (...args: any[]) => any;

export interface ListenerOptions {
  prepend?: boolean;
}

export interface ObjectPlugin<C = any> {
  name?: string;
  inject?: string[];
  apply: (ctx: Context, config: C) => void | Promise<void>;
}

export type FunctionPlugin<C = any> = ((ctx: Context, config: C) => void | Promise<void>) & {
  inject?: string[];
  pluginName?: string;
};

export interface ServiceConstructor<C = any, S extends Service = Service> {
  new (ctx: Context, config?: C): S;
  inject?: string[];
  serviceName?: string;
}

export type Plugin<C = any> = ObjectPlugin<C> | FunctionPlugin<C> | ServiceConstructor<C>;

export class MissingDependencyError extends Error {
  public readonly pluginName: string;
  public readonly missingDeps: string[];

  constructor(pluginName: string, missingDeps: string[]) {
    super(`Plugin "${pluginName}" is missing required injected services: ${missingDeps.join(', ')}`);
    this.name = 'MissingDependencyError';
    this.pluginName = pluginName;
    this.missingDeps = missingDeps;
  }
}

/**
 * EffectScope (Fiber) manages reversible effects, event listeners, and child scopes
 * for a single plugin instance. Disposing unwinds all effects in LIFO order.
 */
export class EffectScope {
  public readonly name: string;
  public readonly ctx: Context;
  public readonly config: any;
  public isActive = true;
  private disposers: Disposer[] = [];
  private readyPromise: Promise<void> = Promise.resolve();

  constructor(ctx: Context, name: string, config?: any) {
    this.ctx = ctx;
    this.name = name;
    this.config = config;
  }

  /**
   * Registers a disposer or runs an effect callback that returns a disposer.
   */
  public addDisposer(disposer: Disposer): void {
    if (!this.isActive) {
      void disposer();
      return;
    }
    this.disposers.push(disposer);
  }

  public setReady(promise: Promise<void> | void): void {
    if (promise instanceof Promise) {
      this.readyPromise = promise;
    }
  }

  public ready(): Promise<void> {
    return this.readyPromise;
  }

  /**
   * Unwinds all registered effects and listeners in LIFO (reverse) order.
   */
  public async dispose(): Promise<void> {
    if (!this.isActive) return;
    this.isActive = false;
    const toRun = [...this.disposers].reverse();
    this.disposers.length = 0;
    for (const dispose of toRun) {
      await dispose();
    }
  }

  /**
   * Synchronous disposal helper for non-async contexts.
   */
  public disposeSync(): void {
    if (!this.isActive) return;
    this.isActive = false;
    const toRun = [...this.disposers].reverse();
    this.disposers.length = 0;
    for (const dispose of toRun) {
      dispose();
    }
  }
}

/**
 * Base class for Cordis-compatible Services mounted on Context.
 */
export abstract class Service<C = any> {
  public readonly ctx: Context;
  public readonly name: string;
  public readonly config: C;

  constructor(ctx: Context, name: string, config?: C, immediate = true) {
    this.ctx = ctx;
    this.name = name;
    this.config = (config ?? {}) as C;
    if (immediate) {
      this.ctx.registerService(name, this);
    }
  }

  public start?(): Promise<void> | void;
  public stop?(): Promise<void> | void;
}

interface ListenerRecord {
  callback: EventListener;
  scope: EffectScope;
}

interface PendingPluginEntry {
  plugin: Plugin<any>;
  config: any;
  scope: EffectScope;
  inject: string[];
  pluginName: string;
}

/**
 * Cordis-style Context: typed service registry, plugin loader, reversible effect manager,
 * and 5-mode event dispatcher (`emit`, `parallel`, `serial`, `waterfall`, `bail`).
 */
export class Context {
  [key: string]: any;

  public readonly services: Map<string, any> = new Map();
  public readonly scopes: EffectScope[] = [];
  public readonly rootScope: EffectScope;
  private readonly rootCtx: Context;
  private currentScope: EffectScope;
  private listeners: Map<string, ListenerRecord[]> = new Map();
  private pendingPlugins: PendingPluginEntry[] = [];
  private started = false;

  constructor(initialScope?: EffectScope) {
    this.rootCtx = this;
    this.rootScope = initialScope ?? new EffectScope(this, 'root');
    this.currentScope = this.rootScope;
  }

  /**
   * Creates a child Context bound to a specific plugin EffectScope so any `ctx.effect()`
   * or `ctx.on()` calls inside that plugin are tracked by its own scope.
   */
  public withScope(scope: EffectScope): Context {
    const child = Object.create(this.rootCtx) as Context;
    child.currentScope = scope;
    return child;
  }

  /**
   * Registers a service on `ctx[name]` and in `ctx.services`, automatically
   * unwinding when the owning scope disposes.
   */
  public registerService(name: string, instance: any): void {
    this.services.set(name, instance);
    (this.rootCtx as any)[name] = instance;

    const owningScope = this.currentScope;
    owningScope.addDisposer(async () => {
      if (instance && typeof instance.stop === 'function') {
        await instance.stop();
      }
      if (this.services.get(name) === instance) {
        this.services.delete(name);
        delete (this.rootCtx as any)[name];
      }
    });

    if (this.started && instance && typeof instance.start === 'function') {
      const res = instance.start();
      owningScope.setReady(res);
    }

    this.flushPendingPlugins();
  }

  public getService<T = any>(name: string): T | undefined {
    return (this.services.get(name) ?? (this as any)[name]) as T | undefined;
  }

  public hasService(name: string): boolean {
    return this.services.has(name) || (this as any)[name] !== undefined;
  }

  /**
   * Registers a reversible effect. Executes `fn()` immediately and registers its returned
   * cleanup function to be unwound in LIFO order when the scope disposes.
   */
  public effect(fn: () => Disposer | void): Disposer {
    const cleanup = fn();
    const scope = this.currentScope;
    let disposed = false;

    const disposer: Disposer = async () => {
      if (disposed) return;
      disposed = true;
      if (typeof cleanup === 'function') {
        await cleanup();
      }
    };

    scope.addDisposer(disposer);
    return disposer;
  }

  /**
   * Mounts a plugin (Function, Object `{ name, inject, apply }`, or `Service` class)
   * into its own isolated `EffectScope`.
   */
  public plugin<C = any>(
    plugin: Plugin<C>,
    config?: C,
    options?: { strictInject?: boolean }
  ): EffectScope {
    const pluginName = this.resolvePluginName(plugin);
    const inject = this.resolvePluginInject(plugin);
    const scope = new EffectScope(this, pluginName, config);
    this.scopes.push(scope);

    const missing = inject.filter((dep) => !this.hasService(dep));
    if (missing.length > 0) {
      if (options?.strictInject) {
        throw new MissingDependencyError(pluginName, missing);
      }
      this.pendingPlugins.push({
        plugin,
        config,
        scope,
        inject,
        pluginName,
      });
      return scope;
    }

    this.applyPlugin(plugin, config, scope);
    return scope;
  }

  private resolvePluginName(plugin: Plugin<any>): string {
    if (typeof plugin === 'function') {
      return (plugin as any).serviceName || (plugin as any).pluginName || plugin.name || 'anonymous-plugin';
    }
    return plugin.name || 'object-plugin';
  }

  private resolvePluginInject(plugin: Plugin<any>): string[] {
    if (Array.isArray((plugin as any).inject)) {
      return (plugin as any).inject;
    }
    return [];
  }

  private applyPlugin<C>(plugin: Plugin<C>, config: C | undefined, scope: EffectScope): void {
    const scopedCtx = this.withScope(scope);
    if (typeof plugin === 'function') {
      if (plugin.prototype instanceof Service) {
        const ServiceClass = plugin as ServiceConstructor<C>;
        new ServiceClass(scopedCtx, config);
      } else {
        const fnPlugin = plugin as FunctionPlugin<C>;
        const res = fnPlugin(scopedCtx, (config ?? {}) as C);
        scope.setReady(res);
      }
    } else if (plugin && typeof plugin.apply === 'function') {
      const res = plugin.apply(scopedCtx, (config ?? {}) as C);
      scope.setReady(res);
    }
  }

  private flushPendingPlugins(): void {
    let progressed = true;
    while (progressed && this.pendingPlugins.length > 0) {
      progressed = false;
      for (let i = 0; i < this.pendingPlugins.length; i++) {
        const entry = this.pendingPlugins[i];
        if (!entry.scope.isActive) {
          this.pendingPlugins.splice(i, 1);
          i--;
          continue;
        }
        const missing = entry.inject.filter((dep) => !this.hasService(dep));
        if (missing.length === 0) {
          this.pendingPlugins.splice(i, 1);
          i--;
          this.applyPlugin(entry.plugin, entry.config, entry.scope);
          progressed = true;
        }
      }
    }
  }

  /**
   * Starts all registered services and validates that no plugins remain blocked on missing dependencies.
   */
  public async start(): Promise<void> {
    this.flushPendingPlugins();
    if (this.pendingPlugins.length > 0) {
      const blocked = this.pendingPlugins[0];
      const missing = blocked.inject.filter((dep) => !this.hasService(dep));
      throw new MissingDependencyError(blocked.pluginName, missing);
    }

    this.started = true;
    for (const scope of this.scopes) {
      await scope.ready();
    }
    for (const service of this.services.values()) {
      if (service && typeof service.start === 'function') {
        await service.start();
      }
    }
  }

  /**
   * Stops the Context and unwinds all plugin scopes and root effects in LIFO order.
   */
  public async stop(): Promise<void> {
    this.started = false;
    const allScopes = [...this.scopes].reverse();
    this.scopes.length = 0;
    for (const scope of allScopes) {
      await scope.dispose();
    }
    await this.rootScope.dispose();
  }

  // ==========================================================================
  // Event Registration & 5 Dispatch Modes
  // ==========================================================================

  /**
   * Registers a reversible event listener tied to the current EffectScope.
   */
  public on(event: string, callback: EventListener, options?: ListenerOptions): () => void {
    let list = this.listeners.get(event);
    if (!list) {
      list = [];
      this.listeners.set(event, list);
    }

    const record: ListenerRecord = {
      callback,
      scope: this.currentScope,
    };

    if (options?.prepend) {
      list.unshift(record);
    } else {
      list.push(record);
    }

    let removed = false;
    const off = () => {
      if (removed) return;
      removed = true;
      const arr = this.listeners.get(event);
      if (!arr) return;
      const idx = arr.indexOf(record);
      if (idx !== -1) {
        arr.splice(idx, 1);
      }
    };

    this.currentScope.addDisposer(off);
    return off;
  }

  /**
   * Registers a one-time event listener.
   */
  public once(event: string, callback: EventListener, options?: ListenerOptions): () => void {
    const off = this.on(
      event,
      (...args: any[]) => {
        off();
        return callback(...args);
      },
      options
    );
    return off;
  }

  private getActiveListeners(event: string): ListenerRecord[] {
    const list = this.listeners.get(event);
    if (!list || list.length === 0) return [];
    return [...list].filter((r) => r.scope.isActive);
  }

  /**
   * Mode 1: `emit` — Synchronous broadcast to all listeners.
   */
  public emit(event: string, ...args: any[]): void {
    const records = this.getActiveListeners(event);
    for (const record of records) {
      record.callback(...args);
    }
  }

  /**
   * Mode 2: `parallel` — Concurrent async fan-out (`Promise.all`) to all listeners.
   */
  public async parallel(event: string, ...args: any[]): Promise<void> {
    const records = this.getActiveListeners(event);
    await Promise.all(records.map((record) => Promise.resolve(record.callback(...args))));
  }

  /**
   * Mode 3: `serial` — Sequential async execution of listeners in registration order.
   */
  public async serial(event: string, ...args: any[]): Promise<void> {
    const records = this.getActiveListeners(event);
    for (const record of records) {
      await record.callback(...args);
    }
  }

  /**
   * Mode 4: `waterfall` — Middleware pipeline where each listener receives the current value
   * (and optional extra args + `next` middleware callback) and returns the transformed value.
   */
  public async waterfall<T>(event: string, initialValue: T, ...args: any[]): Promise<T> {
    const records = this.getActiveListeners(event);
    let currentValue: T = initialValue;

    const dispatchIndex = async (index: number, val: T): Promise<T> => {
      currentValue = val;
      if (index >= records.length) {
        return currentValue;
      }
      const record = records[index];
      let nextCalled = false;
      let nextResult: T = currentValue;

      const next = async (overrideVal?: T): Promise<T> => {
        nextCalled = true;
        const inputVal = overrideVal !== undefined ? overrideVal : currentValue;
        nextResult = await dispatchIndex(index + 1, inputVal);
        return nextResult;
      };

      const returned = await record.callback(currentValue, ...args, next);
      if (nextCalled) {
        return returned !== undefined ? (returned as T) : nextResult;
      }
      const nextVal = returned !== undefined ? (returned as T) : currentValue;
      return dispatchIndex(index + 1, nextVal);
    };

    return dispatchIndex(0, initialValue);
  }

  /**
   * Mode 5a: `bail` — Synchronous short-circuiting dispatch. Stops at and returns
   * the first non-`undefined` return value from a listener.
   */
  public bail<R = any>(event: string, ...args: any[]): R | undefined {
    const records = this.getActiveListeners(event);
    for (const record of records) {
      const res = record.callback(...args);
      if (res !== undefined) {
        return res as R;
      }
    }
    return undefined;
  }

  /**
   * Mode 5b: `bailAsync` — Asynchronous short-circuiting dispatch. Stops at and returns
   * the first non-`undefined` resolved value from a listener.
   */
  public async bailAsync<R = any>(event: string, ...args: any[]): Promise<R | undefined> {
    const records = this.getActiveListeners(event);
    for (const record of records) {
      const res = await record.callback(...args);
      if (res !== undefined) {
        return res as R;
      }
    }
    return undefined;
  }
}

export default Context;
