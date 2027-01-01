import { DeepSeekRequestError } from '../core/deepseek/client';

export function errorText(error: unknown): string {
  if (error instanceof DeepSeekRequestError) {
    return error.message;
  }
  return error instanceof Error ? error.message : String(error);
}

export function errorCode(error: unknown): string | number | undefined {
  return error instanceof DeepSeekRequestError ? error.kind : undefined;
}
