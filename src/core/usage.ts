/** 一轮或多轮模型请求累计的 token 用量。 */
export type TokenUsage = {
  inputTokens?: number;
  outputTokens?: number;
  cacheCreationInputTokens?: number;
  cacheReadInputTokens?: number;
};

function readNonNegativeNumber(
  raw: Record<string, unknown>,
  key: string
): number | undefined {
  const value = raw[key];
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return undefined;
  }
  return Math.round(value);
}

/**
 * 把 API 返回的 usage 对象归一化为 TokenUsage。
 * 兼容 Anthropic 风格（input_tokens/output_tokens/...）以及常见的 OpenAI 命名别名，
 * 也接受已经是 TokenUsage 形状的 camelCase 字段（用于读取备份）。
 */
export function normalizeUsage(raw: unknown): TokenUsage | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const inputTokens =
    readNonNegativeNumber(record, 'input_tokens') ??
    readNonNegativeNumber(record, 'inputTokens') ??
    readNonNegativeNumber(record, 'prompt_tokens');
  const outputTokens =
    readNonNegativeNumber(record, 'output_tokens') ??
    readNonNegativeNumber(record, 'outputTokens') ??
    readNonNegativeNumber(record, 'completion_tokens');
  const cacheCreationInputTokens =
    readNonNegativeNumber(record, 'cache_creation_input_tokens') ??
    readNonNegativeNumber(record, 'cacheCreationInputTokens');
  const cacheReadInputTokens =
    readNonNegativeNumber(record, 'cache_read_input_tokens') ??
    readNonNegativeNumber(record, 'cacheReadInputTokens') ??
    readNonNegativeNumber(record, 'prompt_cache_hit_tokens');
  const usage: TokenUsage = {};
  if (inputTokens !== undefined) usage.inputTokens = inputTokens;
  if (outputTokens !== undefined) usage.outputTokens = outputTokens;
  if (cacheCreationInputTokens !== undefined) {
    usage.cacheCreationInputTokens = cacheCreationInputTokens;
  }
  if (cacheReadInputTokens !== undefined) {
    usage.cacheReadInputTokens = cacheReadInputTokens;
  }
  return hasUsage(usage) ? usage : null;
}

export function hasUsage(
  usage: TokenUsage | undefined
): usage is TokenUsage {
  return (
    usage !== undefined &&
    (usage.inputTokens !== undefined ||
      usage.outputTokens !== undefined ||
      usage.cacheCreationInputTokens !== undefined ||
      usage.cacheReadInputTokens !== undefined)
  );
}

function maxDefined(
  left: number | undefined,
  right: number | undefined
): number | undefined {
  if (left === undefined) return right;
  if (right === undefined) return left;
  return Math.max(left, right);
}

function sumDefined(
  left: number | undefined,
  right: number | undefined
): number | undefined {
  if (left === undefined) return right;
  if (right === undefined) return left;
  return left + right;
}

/**
 * 同一轮流式响应内，message_start 与 message_delta 的 usage 是累计值，
 * 按字段取较大值合并，避免重复计数。
 */
export function mergeUsageSnapshot(
  base: TokenUsage | undefined,
  snapshot: TokenUsage | null | undefined
): TokenUsage | undefined {
  if (!snapshot) return base ? { ...base } : undefined;
  const result: TokenUsage = {};
  const inputTokens = maxDefined(base?.inputTokens, snapshot.inputTokens);
  const outputTokens = maxDefined(base?.outputTokens, snapshot.outputTokens);
  const cacheCreationInputTokens = maxDefined(
    base?.cacheCreationInputTokens,
    snapshot.cacheCreationInputTokens
  );
  const cacheReadInputTokens = maxDefined(
    base?.cacheReadInputTokens,
    snapshot.cacheReadInputTokens
  );
  if (inputTokens !== undefined) result.inputTokens = inputTokens;
  if (outputTokens !== undefined) result.outputTokens = outputTokens;
  if (cacheCreationInputTokens !== undefined) {
    result.cacheCreationInputTokens = cacheCreationInputTokens;
  }
  if (cacheReadInputTokens !== undefined) {
    result.cacheReadInputTokens = cacheReadInputTokens;
  }
  return hasUsage(result) ? result : undefined;
}

/** 多轮工具调用之间累加各轮用量。 */
export function addUsage(
  left: TokenUsage | undefined,
  right: TokenUsage | undefined
): TokenUsage | undefined {
  if (!left && !right) return undefined;
  const result: TokenUsage = {};
  const inputTokens = sumDefined(left?.inputTokens, right?.inputTokens);
  const outputTokens = sumDefined(left?.outputTokens, right?.outputTokens);
  const cacheCreationInputTokens = sumDefined(
    left?.cacheCreationInputTokens,
    right?.cacheCreationInputTokens
  );
  const cacheReadInputTokens = sumDefined(
    left?.cacheReadInputTokens,
    right?.cacheReadInputTokens
  );
  if (inputTokens !== undefined) result.inputTokens = inputTokens;
  if (outputTokens !== undefined) result.outputTokens = outputTokens;
  if (cacheCreationInputTokens !== undefined) {
    result.cacheCreationInputTokens = cacheCreationInputTokens;
  }
  if (cacheReadInputTokens !== undefined) {
    result.cacheReadInputTokens = cacheReadInputTokens;
  }
  return hasUsage(result) ? result : undefined;
}

export type UsageAccumulator = {
  /** 合并当前轮内 message_start / message_delta 的 usage，返回当前累计总量。 */
  merge: (raw: unknown) => TokenUsage | undefined;
  /** 一轮请求结束、进入下一轮前调用：把当前轮用量并入已完成总量。 */
  foldRound: () => void;
  /** 当前已完成轮次 + 当前轮的累计总量。 */
  total: () => TokenUsage | undefined;
  /** 结束整个回复，返回最终累计总量。 */
  finish: () => TokenUsage | undefined;
};

export function createUsageAccumulator(): UsageAccumulator {
  let completed: TokenUsage | undefined;
  let current: TokenUsage | undefined;
  const total = () => addUsage(completed, current);
  return {
    merge(raw) {
      const snapshot = normalizeUsage(raw);
      if (snapshot) {
        current = mergeUsageSnapshot(current, snapshot);
      }
      return total();
    },
    foldRound() {
      completed = addUsage(completed, current);
      current = undefined;
    },
    total,
    finish() {
      completed = addUsage(completed, current);
      current = undefined;
      return completed;
    },
  };
}

function formatCount(value: number): string {
  return String(Math.max(0, Math.round(value))).replace(
    /\B(?=(\d{3})+(?!\d))/g,
    ','
  );
}

function usageDetailParts(usage: TokenUsage | undefined): string[] {
  if (!usage) return [];
  const parts: string[] = [];
  if (usage.inputTokens !== undefined) {
    parts.push(`输入 ${formatCount(usage.inputTokens)} tokens`);
  }
  if (usage.outputTokens !== undefined) {
    parts.push(`输出 ${formatCount(usage.outputTokens)} tokens`);
  }
  if (usage.cacheCreationInputTokens !== undefined) {
    parts.push(`缓存写入 ${formatCount(usage.cacheCreationInputTokens)} tokens`);
  }
  if (usage.cacheReadInputTokens !== undefined) {
    parts.push(`缓存命中 ${formatCount(usage.cacheReadInputTokens)} tokens`);
  }
  return parts;
}

/** 完整的用量明细（用于悬浮提示）。 */
export function formatUsageDetails(
  usage: TokenUsage | undefined
): string | null {
  const parts = usageDetailParts(usage);
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** 消息底部展示的精简用量：优先展示输入/输出，没有时回退到缓存明细。 */
export function formatTokenUsage(
  usage: TokenUsage | undefined
): string | null {
  if (!usage) return null;
  const parts: string[] = [];
  if (usage.inputTokens !== undefined) {
    parts.push(`输入 ${formatCount(usage.inputTokens)}`);
  }
  if (usage.outputTokens !== undefined) {
    parts.push(`输出 ${formatCount(usage.outputTokens)}`);
  }
  if (parts.length === 0) {
    return formatUsageDetails(usage);
  }
  return `${parts.join(' · ')} tokens`;
}
