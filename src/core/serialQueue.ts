export type SerialQueue = {
  /** 按调用顺序串行执行操作；某个操作失败不会阻塞后续操作。 */
  enqueue: <T>(operation: () => Promise<T>) => Promise<T>;
  /** 等待当前队列中的所有操作完成。 */
  idle: () => Promise<void>;
};

export function createSerialQueue(): SerialQueue {
  let tail: Promise<unknown> = Promise.resolve();

  return {
    enqueue<T>(operation: () => Promise<T>): Promise<T> {
      const run = tail.then(operation, operation);
      tail = run.then(
        () => undefined,
        () => undefined
      );
      return run;
    },
    async idle(): Promise<void> {
      await tail;
    },
  };
}
