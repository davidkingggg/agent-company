import { describe, expect, it } from 'vitest';
import { Context, MissingDependencyError, Service } from '../src/core/index.js';

class SampleService extends Service<{ prefix?: string }> {
  public static readonly serviceName = 'sample';
  public started = false;
  public stopped = false;

  constructor(ctx: Context, config?: { prefix?: string }) {
    super(ctx, 'sample', config);
  }

  public greet(name: string): string {
    return `${this.config.prefix ?? 'Hello'}, ${name}!`;
  }

  public async start(): Promise<void> {
    this.started = true;
  }

  public async stop(): Promise<void> {
    this.stopped = true;
  }
}

describe('DSH Cordis Core Kernel (src/core/index.ts)', () => {
  it('registers Service plugins, resolves inject dependencies, and manages start/stop lifecycle', async () => {
    const ctx = new Context();
    const order: string[] = [];

    // Register consumer plugin BEFORE provider plugin to verify deferred inject resolution
    ctx.plugin({
      name: 'consumer-plugin',
      inject: ['sample'],
      apply(c) {
        order.push(`consumer:${c.sample.greet('张主管')}`);
      },
    });

    expect(order).toEqual([]);

    // Now mount SampleService; consumer-plugin should automatically activate
    ctx.plugin(SampleService, { prefix: '你好' });
    expect(order).toEqual(['consumer:你好, 张主管!']);

    await ctx.start();
    expect(ctx.sample.started).toBe(true);

    const ref = ctx.sample;
    await ctx.stop();
    expect(ref.stopped).toBe(true);
    expect(ctx.hasService('sample')).toBe(false);
  });

  it('throws MissingDependencyError when strictInject is enabled or start() has unsatisfied deps', async () => {
    const ctx = new Context();

    expect(() =>
      ctx.plugin(
        {
          name: 'strict-consumer',
          inject: ['nonExistentService'],
          apply() {},
        },
        {},
        { strictInject: true }
      )
    ).toThrow(MissingDependencyError);

    const ctx2 = new Context();
    ctx2.plugin({
      name: 'deferred-consumer',
      inject: ['missingDb'],
      apply() {},
    });

    await expect(ctx2.start()).rejects.toThrow(MissingDependencyError);
  });

  it('unwinds reversible ctx.effect() and ctx.on() registrations in strict LIFO order', async () => {
    const ctx = new Context();
    const trace: string[] = [];

    const scope = ctx.plugin((pluginCtx) => {
      pluginCtx.effect(() => {
        trace.push('init-1');
        return () => {
          trace.push('dispose-1');
        };
      });

      pluginCtx.effect(() => {
        trace.push('init-2');
        return () => {
          trace.push('dispose-2');
        };
      });

      pluginCtx.on('ping', () => {
        trace.push('on-ping');
      });
    });

    expect(trace).toEqual(['init-1', 'init-2']);
    ctx.emit('ping');
    expect(trace).toEqual(['init-1', 'init-2', 'on-ping']);

    await scope.dispose();
    // Listener and effects must be unwound in reverse (LIFO) order
    expect(trace).toEqual(['init-1', 'init-2', 'on-ping', 'dispose-2', 'dispose-1']);

    // Event listener should no longer fire after scope disposal
    ctx.emit('ping');
    expect(trace).toEqual(['init-1', 'init-2', 'on-ping', 'dispose-2', 'dispose-1']);
  });

  it('supports all 5 event dispatch modes: emit, parallel, serial, waterfall, and bail', async () => {
    const ctx = new Context();

    // 1. emit (synchronous broadcast)
    const syncReceived: number[] = [];
    ctx.on('sync:test', (val: number) => syncReceived.push(val * 2));
    ctx.on('sync:test', (val: number) => syncReceived.push(val * 3));
    ctx.emit('sync:test', 5);
    expect(syncReceived).toEqual([10, 15]);

    // 2. parallel (async fan-out)
    const parallelOrder: string[] = [];
    ctx.on('parallel:test', async () => {
      await new Promise((r) => setTimeout(r, 30));
      parallelOrder.push('slow');
    });
    ctx.on('parallel:test', async () => {
      await new Promise((r) => setTimeout(r, 5));
      parallelOrder.push('fast');
    });
    await ctx.parallel('parallel:test');
    expect(parallelOrder).toEqual(['fast', 'slow']);

    // 3. serial (sequential async execution)
    const serialOrder: string[] = [];
    ctx.on('serial:test', async () => {
      await new Promise((r) => setTimeout(r, 25));
      serialOrder.push('first');
    });
    ctx.on('serial:test', async () => {
      await new Promise((r) => setTimeout(r, 5));
      serialOrder.push('second');
    });
    await ctx.serial('serial:test');
    expect(serialOrder).toEqual(['first', 'second']);

    // 4. waterfall (middleware pipeline)
    ctx.on('waterfall:test', async (val: string) => `${val} -> step1`);
    ctx.on('waterfall:test', async (val: string, next: (v?: string) => Promise<string>) => {
      const downstream = await next(`${val} -> step2`);
      return `${downstream} -> after2`;
    });
    ctx.on('waterfall:test', (val: string) => `${val} -> step3`);

    const finalVal = await ctx.waterfall('waterfall:test', 'start');
    expect(finalVal).toBe('start -> step1 -> step2 -> step3 -> after2');

    // 5. bail & bailAsync (short-circuit on first non-undefined return)
    const bailCalls: number[] = [];
    ctx.on('bail:test', () => {
      bailCalls.push(1);
      return undefined;
    });
    ctx.on('bail:test', () => {
      bailCalls.push(2);
      return 'intercepted-by-2';
    });
    ctx.on('bail:test', () => {
      bailCalls.push(3);
      return 'intercepted-by-3';
    });

    const bailed = ctx.bail<string>('bail:test');
    expect(bailed).toBe('intercepted-by-2');
    expect(bailCalls).toEqual([1, 2]);

    const bailedAsync = await ctx.bailAsync<string>('bail:test');
    expect(bailedAsync).toBe('intercepted-by-2');
  });
});
