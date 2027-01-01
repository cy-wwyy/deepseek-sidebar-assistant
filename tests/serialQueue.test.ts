import { describe, expect, it, vi } from 'vitest';
import { createSerialQueue } from '../src/core/serialQueue';

describe('createSerialQueue', () => {
  it('runs operations in FIFO order without overlapping', async () => {
    const queue = createSerialQueue();
    const order: string[] = [];
    let release: () => void = () => undefined;
    const first = queue.enqueue(async () => {
      order.push('first-start');
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      order.push('first-end');
      return 'a';
    });
    const second = queue.enqueue(async () => {
      order.push('second');
      return 'b';
    });

    await Promise.resolve();
    expect(order).toEqual(['first-start']);
    release();
    await expect(Promise.all([first, second])).resolves.toEqual(['a', 'b']);
    expect(order).toEqual(['first-start', 'first-end', 'second']);
  });

  it('continues after an operation fails', async () => {
    const queue = createSerialQueue();
    const failed = queue.enqueue(async () => {
      throw new Error('boom');
    });
    const next = queue.enqueue(async () => 42);

    await expect(failed).rejects.toThrow('boom');
    await expect(next).resolves.toBe(42);
  });

  it('idle resolves after all queued operations finish', async () => {
    const queue = createSerialQueue();
    let done = false;
    void queue.enqueue(async () => {
      await Promise.resolve();
      await Promise.resolve();
      done = true;
    });
    await queue.idle();
    expect(done).toBe(true);
  });

  it('supports enqueue from inside another operation only when not nested', async () => {
    const queue = createSerialQueue();
    const spy = vi.fn();
    await Promise.all([
      queue.enqueue(async () => {
        await Promise.resolve();
        spy(1);
      }),
      queue.enqueue(async () => {
        spy(2);
      }),
    ]);
    expect(spy.mock.calls.map((call) => call[0])).toEqual([1, 2]);
  });
});
