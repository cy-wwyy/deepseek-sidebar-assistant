import { describe, expect, it, vi } from 'vitest';
import { connectChatPort } from '../src/core/rpc';
import type { ChatPortResponse } from '../src/core/types';

class FakePort {
  failPost = false;
  posted: unknown[] = [];
  disconnected = false;
  private messageListeners: Array<(message: ChatPortResponse) => void> = [];
  private disconnectListeners: Array<() => void> = [];

  onMessage = {
    addListener: (listener: (message: ChatPortResponse) => void) => {
      this.messageListeners.push(listener);
    },
  };

  onDisconnect = {
    addListener: (listener: () => void) => {
      this.disconnectListeners.push(listener);
    },
  };

  postMessage = vi.fn((message: unknown) => {
    if (this.failPost) {
      throw new Error('Attempting to use a disconnected port object');
    }
    this.posted.push(message);
  });

  disconnect = vi.fn(() => {
    this.disconnected = true;
    this.emitDisconnect();
  });

  emitDisconnect(): void {
    for (const listener of this.disconnectListeners) {
      listener();
    }
  }

  emitMessage(message: ChatPortResponse): void {
    for (const listener of this.messageListeners) {
      listener(message);
    }
  }
}

function setupPorts(): { ports: FakePort[]; connect: ReturnType<typeof vi.fn> } {
  const ports: FakePort[] = [];
  const connect = vi.fn(() => {
    const port = new FakePort();
    ports.push(port);
    return port;
  });
  vi.stubGlobal('chrome', { runtime: { connect } });
  return { ports, connect };
}

describe('connectChatPort', () => {
  it('forwards messages over the current port', () => {
    const { ports } = setupPorts();
    const messages: ChatPortResponse[] = [];
    const client = connectChatPort((message) => messages.push(message));
    client.post({ type: 'chat:abort', requestId: 'r1' });

    expect(ports).toHaveLength(1);
    expect(ports[0]?.posted).toEqual([{ type: 'chat:abort', requestId: 'r1' }]);
    ports[0]?.emitMessage({ type: 'chat:event', requestId: 'r1', event: { type: 'done' } });
    expect(messages).toHaveLength(1);
    vi.unstubAllGlobals();
  });

  it('notifies disconnect once and reconnects when postMessage throws', () => {
    const { ports } = setupPorts();
    const onDisconnect = vi.fn();
    const client = connectChatPort(() => undefined, onDisconnect);
    ports[0]!.failPost = true;

    client.post({ type: 'chat:abort', requestId: 'r1' });

    expect(onDisconnect).toHaveBeenCalledTimes(1);
    expect(ports).toHaveLength(2);
    expect(ports[1]?.posted).toEqual([{ type: 'chat:abort', requestId: 'r1' }]);

    // 旧端口稍后才派发 onDisconnect，不应重复通知。
    ports[0]?.emitDisconnect();
    expect(onDisconnect).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it('does not notify disconnect when closed intentionally', () => {
    const { ports } = setupPorts();
    const onDisconnect = vi.fn();
    const client = connectChatPort(() => undefined, onDisconnect);
    client.close();

    expect(ports[0]?.disconnect).toHaveBeenCalledTimes(1);
    expect(onDisconnect).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
