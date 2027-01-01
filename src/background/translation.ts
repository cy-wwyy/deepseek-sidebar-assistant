import {
  DeepSeekRequestError,
  streamDeepSeekResponse,
} from '../core/deepseek/client';
import {
  buildTranslationPrompt,
  buildTranslationSystemPrompt,
  MAX_TRANSLATION_CHARS,
} from '../core/deepseek/request';
import { createId } from '../core/id';
import { getSettings } from '../core/settings';
import type {
  AppMessage,
  TranslatePortEvent,
  TranslatePortMessage,
  TranslatePortStartMessage,
} from '../core/types';
import { getUiSettings } from '../core/uiSettings';
import { errorText } from './errors';
import { requirePageAccess } from './pageTools';

function clipTranslationContext(
  value: unknown,
  side: 'before' | 'after',
  maxChars: number
): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.length <= maxChars) return trimmed;
  return side === 'before'
    ? trimmed.slice(-maxChars)
    : trimmed.slice(0, maxChars);
}

async function translateSelection(
  text: string,
  context: {
    before?: unknown;
    after?: unknown;
    isCodeBlock?: unknown;
  } = {},
  options: {
    signal?: AbortSignal;
    onDelta?: (chunk: string) => void;
  } = {}
): Promise<{
  text: string;
  target: string;
  codeDirect: boolean;
  usedContext: boolean;
}> {
  const source = text.trim();
  if (!source) {
    throw new Error('缺少要翻译的文字');
  }
  if (source.length > MAX_TRANSLATION_CHARS) {
    throw new Error(
      `选中的文字过长（最多 ${MAX_TRANSLATION_CHARS} 字），请分段后重试`
    );
  }
  const settings = await getSettings();
  if (!settings.apiKey) {
    throw new DeepSeekRequestError('请先配置 DeepSeek API Key', 'no-key');
  }
  const ui = await getUiSettings();
  const target = settings.translateTarget.trim() || '简体中文';
  const codeDirect = ui.translateCode;
  const contextEnabled = ui.translateContext && ui.translateContextChars > 0;
  const before = contextEnabled
    ? clipTranslationContext(context.before, 'before', ui.translateContextChars)
    : '';
  const after = contextEnabled
    ? clipTranslationContext(context.after, 'after', ui.translateContextChars)
    : '';
  const message: AppMessage = {
    id: createId('msg'),
    role: 'user',
    content: buildTranslationPrompt(source, target, { before, after }),
    blocks: [],
    createdAt: Date.now(),
  };

  const controller = new AbortController();
  let timedOut = false;
  let externallyAborted = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 60000);
  const onExternalAbort = () => {
    externallyAborted = true;
    controller.abort();
  };
  if (options.signal) {
    if (options.signal.aborted) {
      externallyAborted = true;
      controller.abort();
    } else {
      options.signal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  let translated = '';
  try {
    for await (const event of streamDeepSeekResponse(
      [message],
      {
        thinking: false,
        search: false,
        system: buildTranslationSystemPrompt(
          codeDirect,
          context.isCodeBlock === true
        ),
        includeTools: false,
      },
      controller.signal,
      settings.apiKey
    )) {
      if (event.type === 'block_delta' && event.delta.type === 'text_delta') {
        translated += event.delta.text;
        options.onDelta?.(event.delta.text);
      } else if (event.type === 'error') {
        throw new DeepSeekRequestError(event.message, 'stream');
      }
    }
  } catch (error) {
    if (timedOut) {
      throw new Error('翻译超时，请重试');
    }
    if (externallyAborted) {
      throw new Error('翻译已取消');
    }
    throw error;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onExternalAbort);
  }

  const result = translated.trim();
  if (!result) {
    throw new Error('模型没有返回译文，请重试');
  }
  return {
    text: result,
    target,
    codeDirect,
    usedContext: Boolean(before || after),
  };
}

async function handleTranslateStart(
  port: chrome.runtime.Port,
  message: TranslatePortStartMessage,
  controller: AbortController
): Promise<void> {
  const send = (event: TranslatePortEvent) => {
    try {
      port.postMessage({
        type: 'translate:event',
        requestId: message.requestId,
        event,
      });
    } catch {
      // 内容脚本已关闭翻译卡片或页面已卸载
    }
  };

  try {
    await requirePageAccess();
    const result = await translateSelection(
      message.text,
      {
        before: message.contextBefore,
        after: message.contextAfter,
        isCodeBlock: message.selectionInCodeBlock === true,
      },
      {
        signal: controller.signal,
        onDelta: (chunk) => send({ type: 'delta', text: chunk }),
      }
    );
    send({
      type: 'done',
      text: result.text,
      target: result.target,
      codeDirect: result.codeDirect,
      usedContext: result.usedContext,
    });
  } catch (error) {
    if (controller.signal.aborted) return;
    send({ type: 'error', message: errorText(error) });
  }
}

/** 处理划词翻译 Port 的启动/中止/断开与控制器生命周期。 */
export function attachTranslatePort(port: chrome.runtime.Port): void {
  const controllers = new Map<string, AbortController>();
  port.onMessage.addListener((raw: TranslatePortMessage) => {
    if (
      raw?.type === 'translate:start' &&
      typeof raw.requestId === 'string' &&
      typeof raw.text === 'string'
    ) {
      const controller = new AbortController();
      controllers.set(raw.requestId, controller);
      const start: TranslatePortStartMessage = {
        type: 'translate:start',
        requestId: raw.requestId,
        text: raw.text,
        contextBefore:
          typeof raw.contextBefore === 'string' ? raw.contextBefore : undefined,
        contextAfter:
          typeof raw.contextAfter === 'string' ? raw.contextAfter : undefined,
        selectionInCodeBlock: raw.selectionInCodeBlock === true,
      };
      void handleTranslateStart(port, start, controller).finally(() => {
        controllers.delete(start.requestId);
      });
      return;
    }
    if (raw?.type === 'translate:abort' && typeof raw.requestId === 'string') {
      controllers.get(raw.requestId)?.abort();
    }
  });
  port.onDisconnect.addListener(() => {
    for (const controller of controllers.values()) {
      controller.abort();
    }
    controllers.clear();
  });
}
