import { createSerialQueue } from './serialQueue';

/** 设置（含 UI 设置）的读-改-写统一串行执行，避免并发保存互相覆盖。 */
export const settingsWriteQueue = createSerialQueue();
