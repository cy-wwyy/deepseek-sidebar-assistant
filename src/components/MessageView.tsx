import { useEffect, useState } from 'react';
import {
  LOCATE_PAGE_TOOL_NAME,
  PAGE_IMAGE_TOOL_NAME,
  PAGE_IMAGES_TOOL_NAME,
  PAGE_OUTLINE_TOOL_NAME,
  PAGE_SEARCH_TOOL_NAME,
  VISIBLE_PAGE_TOOL_NAME,
} from '../core/deepseek/request';
import { clampHeadingLevel } from '../core/page';
import * as rpc from '../core/rpc';
import { formatTokenUsage, formatUsageDetails } from '../core/usage';
import type {
  AppMessage,
  Citation,
  LocalToolUseBlock,
  QuoteAttachment,
  ReplyBlock,
  ServerToolUseBlock,
  TextBlock,
  WebFetchToolResultBlock,
  WebSearchResult,
  WebSearchToolResultBlock,
} from '../core/types';
import { copyText } from '../lib/clipboard';
import { safeHostname, safeHttpUrl } from '../lib/url';
import { Markdown } from './Markdown';
import {
  IconCheck,
  IconChevronDown,
  IconCopy,
  IconGlobe,
  IconPage,
  IconQuote,
  IconSearch,
  IconSparkle,
  IconWarning,
} from './icons';

function getToolUseLabel(block: ServerToolUseBlock): string {
  const input = (block.input ?? {}) as Record<string, unknown>;
  if (block.name === 'deepseek_web_search' || block.kind?.includes('search')) {
    const queries = Array.isArray(input.queries)
      ? input.queries.filter((query): query is string => typeof query === 'string')
      : [];
    return queries.length ? `联网搜索：${queries.join(' / ')}` : '联网搜索';
  }
  if (block.name === 'deepseek_read_url' || block.kind === 'read_link') {
    const url = typeof input.url === 'string' ? input.url : '';
    return url ? `阅读链接：${url}` : '阅读链接';
  }
  return block.name || '调用工具';
}

function getFetchInfo(block: WebFetchToolResultBlock): {
  error?: string;
  url?: string;
  title?: string;
} {
  const content = block.content as Record<string, unknown>;
  if (content?.type === 'web_fetch_result') {
    const body = content.content as Record<string, unknown> | undefined;
    return {
      url: typeof content.url === 'string' ? content.url : undefined,
      title: typeof body?.title === 'string' ? body.title : undefined,
    };
  }
  const errorCode = typeof content?.error_code === 'string' ? content.error_code : undefined;
  return { error: errorCode ?? '页面读取失败' };
}

function getSearchResults(block: WebSearchToolResultBlock): WebSearchResult[] {
  return (block.content ?? []).filter(
    (item): item is WebSearchResult =>
      typeof item === 'object' && item !== null && 'type' in item && item.type === 'web_search_result'
  );
}

function ToolUsePill({ block }: { block: ServerToolUseBlock }) {
  const isSearch = block.name === 'deepseek_web_search' || block.kind?.includes('search');
  return (
    <div className="ds-tool-pill">
      {isSearch ? <IconGlobe size={12} /> : <IconPage size={12} />}
      <span>{getToolUseLabel(block)}</span>
    </div>
  );
}

type LocateStatus = { ok: boolean; text: string };

function usePageLocate() {
  const [locating, setLocating] = useState<number | null>(null);
  const [statuses, setStatuses] = useState<Record<number, LocateStatus>>({});
  const runLocate = async (
    index: number,
    action: () => Promise<{ found: boolean }>,
    successText: string,
    notFoundText: string
  ) => {
    setLocating(index);
    try {
      const result = await action();
      setStatuses((current) => ({
        ...current,
        [index]: result.found
          ? { ok: true, text: successText }
          : { ok: false, text: notFoundText },
      }));
    } catch (error) {
      setStatuses((current) => ({
        ...current,
        [index]: { ok: false, text: rpc.friendlyRpcError(error) },
      }));
    } finally {
      setLocating((current) => (current === index ? null : current));
    }
  };
  return { locating, statuses, runLocate };
}

function PageOutlineToolBlock({
  block,
  streaming,
}: {
  block: LocalToolUseBlock;
  streaming: boolean;
}) {
  const { locating, statuses, runLocate } = usePageLocate();
  const pending =
    streaming && block.result === undefined && block.error === undefined;
  const meta =
    block.resultMeta?.kind === 'page_outline' ? block.resultMeta : undefined;
  const headings = Array.isArray(meta?.headings) ? meta.headings : [];
  let label: string;
  if (block.error) {
    label = `读取页面结构失败：${block.error}`;
  } else if (pending) {
    label = '正在读取页面结构…';
  } else if (meta) {
    label = `已读取页面结构${meta.title ? `：${meta.title}` : ''}（${meta.headingCount} 个标题${
      meta.truncated ? '，已截断' : ''
    }）`;
  } else {
    label = '读取页面结构未完成';
  }
  const locate = (index: number, text: string) => {
    void runLocate(
      index,
      () => rpc.scrollToPageSection(index, text, meta?.url),
      '已定位到该章节',
      '当前页面未找到该标题，页面可能已变化'
    );
  };
  return (
    <div className="ds-local-search">
      <div
        className={`ds-tool-pill ds-local-tool${block.error ? ' is-error' : ''}`}
        title={block.error || meta?.url || undefined}
      >
        {block.error ? <IconWarning size={12} /> : <IconPage size={12} />}
        <span>{label}</span>
      </div>
      {!pending && !block.error && headings.length > 0 ? (
        <details className="ds-local-search-matches">
          <summary>查看目录（{headings.length} 个标题）</summary>
          <div className="ds-local-search-list">
            {headings.map((heading) => {
              const status = statuses[heading.index];
              const level = clampHeadingLevel(heading.level);
              return (
                <div key={heading.index} className="ds-local-search-item">
                  <div className="ds-outline-row">
                    <span
                      className="ds-outline-title"
                      style={{
                        paddingLeft: `${(level - 1) * 10}px`,
                      }}
                    >
                      {heading.index}. {'#'.repeat(level)} {heading.text}
                    </span>
                    <button
                      type="button"
                      className="ds-button ds-button-small"
                      disabled={locating !== null}
                      onClick={() => locate(heading.index, heading.text)}
                    >
                      {locating === heading.index ? '定位中…' : '定位'}
                    </button>
                  </div>
                  {status ? (
                    <span
                      className={`ds-locate-status ${status.ok ? '' : 'is-error'}`}
                    >
                      {status.text}
                    </span>
                  ) : null}
                </div>
              );
            })}
          </div>
        </details>
      ) : null}
    </div>
  );
}

function VisiblePageToolBlock({
  block,
  streaming,
}: {
  block: LocalToolUseBlock;
  streaming: boolean;
}) {
  const pending =
    streaming && block.result === undefined && block.error === undefined;
  const meta =
    block.resultMeta?.kind === 'page_visible' ? block.resultMeta : undefined;
  let label: string;
  if (block.error) {
    label = `读取当前阅读位置失败：${block.error}`;
  } else if (pending) {
    label = '正在读取当前阅读位置…';
  } else if (meta) {
    label = `已读取当前阅读位置${
      meta.section ? `：${meta.section}` : ''
    }（${meta.progress}%${meta.truncated ? '，部分内容' : ''}）`;
  } else {
    label = '读取当前阅读位置未完成';
  }
  return (
    <div
      className={`ds-tool-pill ds-local-tool${block.error ? ' is-error' : ''}`}
      title={block.error || meta?.url || undefined}
    >
      {block.error ? <IconWarning size={12} /> : <IconPage size={12} />}
      <span>{label}</span>
    </div>
  );
}

function LocatePageToolBlock({
  block,
  streaming,
}: {
  block: LocalToolUseBlock;
  streaming: boolean;
}) {
  const pending =
    streaming && block.result === undefined && block.error === undefined;
  const meta =
    block.resultMeta?.kind === 'page_locate' ? block.resultMeta : undefined;
  let label: string;
  if (block.error) {
    label = `定位页面文字失败：${block.error}`;
  } else if (pending) {
    label = '正在定位页面文字…';
  } else if (meta) {
    label = meta.found
      ? `已在页面定位并高亮：${meta.query ?? ''}`
      : `页面中未找到：${meta.query ?? ''}`;
  } else {
    label = '定位页面文字未完成';
  }
  const warning = Boolean(block.error) || meta?.found === false;
  return (
    <div
      className={`ds-tool-pill ds-local-tool${block.error ? ' is-error' : ''}`}
      title={block.error || meta?.url || undefined}
    >
      {warning ? <IconWarning size={12} /> : <IconSearch size={12} />}
      <span>{label}</span>
    </div>
  );
}

function PageImagesToolBlock({
  block,
  streaming,
}: {
  block: LocalToolUseBlock;
  streaming: boolean;
}) {
  const pending =
    streaming && block.result === undefined && block.error === undefined;
  const meta =
    block.resultMeta?.kind === 'page_images' ? block.resultMeta : undefined;
  let label: string;
  if (block.error) {
    label = `扫描页面图片失败：${block.error}`;
  } else if (pending) {
    label = '正在扫描页面图片…';
  } else if (meta) {
    label = `已扫描当前页面图片：找到 ${meta.imageCount} 张图片${
      meta.totalImages > meta.imageCount
        ? `（共 ${meta.totalImages} 张）`
        : ''
    }`;
  } else {
    label = '扫描页面图片未完成';
  }
  return (
    <div className="ds-local-search">
      <div
        className={`ds-tool-pill ds-local-tool${block.error ? ' is-error' : ''}`}
        title={block.error || meta?.url || undefined}
      >
        {block.error ? <IconWarning size={12} /> : <IconPage size={12} />}
        <span>{label}</span>
      </div>
      {!pending && !block.error && meta?.images?.length ? (
        <details className="ds-local-search-matches">
          <summary>查看图片列表</summary>
          <div className="ds-local-search-list">
            {meta.images.map((image) => (
              <div key={image.index} className="ds-local-search-item">
                <div className="ds-local-search-snippet">
                  #{image.index} · {image.width}×{image.height}
                  {image.alt ? ` · ${image.alt}` : ''}
                  {image.caption ? ` · 图注：${image.caption}` : ''}
                </div>
              </div>
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}

function PageImageToolBlock({
  block,
  streaming,
}: {
  block: LocalToolUseBlock;
  streaming: boolean;
}) {
  const pending =
    streaming && block.result === undefined && block.error === undefined;
  const meta =
    block.resultMeta?.kind === 'page_image' ? block.resultMeta : undefined;
  let label: string;
  if (block.error) {
    label = `读取页面图片失败：${block.error}`;
  } else if (pending) {
    label = '正在读取页面图片…';
  } else if (meta) {
    const name = meta.alt || meta.caption;
    const size =
      typeof meta.width === 'number' && typeof meta.height === 'number'
        ? `（${meta.width}×${meta.height}）`
        : '';
    label = `已读取页面图片${meta.index ? ` #${meta.index}` : ''}${
      name ? `：${name}` : ''
    }${size}`;
  } else {
    label = '读取页面图片未完成';
  }
  return (
    <div
      className={`ds-tool-pill ds-local-tool${block.error ? ' is-error' : ''}`}
      title={block.error || meta?.url || undefined}
    >
      {block.error ? <IconWarning size={12} /> : <IconPage size={12} />}
      <span>{label}</span>
    </div>
  );
}

function LocalToolBlock({
  block,
  streaming,
}: {
  block: LocalToolUseBlock;
  streaming: boolean;
}) {
  if (
    block.name === PAGE_SEARCH_TOOL_NAME ||
    block.resultMeta?.kind === 'page_search'
  ) {
    return <PageSearchToolBlock block={block} streaming={streaming} />;
  }
  if (
    block.name === PAGE_OUTLINE_TOOL_NAME ||
    block.resultMeta?.kind === 'page_outline'
  ) {
    return <PageOutlineToolBlock block={block} streaming={streaming} />;
  }
  if (
    block.name === VISIBLE_PAGE_TOOL_NAME ||
    block.resultMeta?.kind === 'page_visible'
  ) {
    return <VisiblePageToolBlock block={block} streaming={streaming} />;
  }
  if (
    block.name === LOCATE_PAGE_TOOL_NAME ||
    block.resultMeta?.kind === 'page_locate'
  ) {
    return <LocatePageToolBlock block={block} streaming={streaming} />;
  }
  if (
    block.name === PAGE_IMAGES_TOOL_NAME ||
    block.resultMeta?.kind === 'page_images'
  ) {
    return <PageImagesToolBlock block={block} streaming={streaming} />;
  }
  if (
    block.name === PAGE_IMAGE_TOOL_NAME ||
    block.resultMeta?.kind === 'page_image'
  ) {
    return <PageImageToolBlock block={block} streaming={streaming} />;
  }

  const pending =
    streaming && block.result === undefined && block.error === undefined;
  const meta = block.resultMeta;
  let label: string;
  if (block.error) {
    label = `读取当前页面失败：${block.error}`;
  } else if (pending) {
    label = '正在读取当前页面…';
  } else if (block.result !== undefined) {
    const section = meta && 'section' in meta ? meta.section : undefined;
    const title =
      !section && meta?.title ? `：${meta.title}` : '';
    let count = '';
    if (meta && typeof meta.charCount === 'number') {
      if (
        typeof meta.offset === 'number' &&
        typeof meta.returnedChars === 'number'
      ) {
        const range =
          meta.returnedChars > 0
            ? `，第 ${meta.offset + 1}–${meta.offset + meta.returnedChars} 字符`
            : '，本次未返回内容';
        count = `（${section ? '本节' : '共'} ${meta.charCount} 字符${range}${
          meta.truncated ? '，可继续读取' : ''
        }）`;
      } else {
        count = `（${meta.charCount} 字符${meta.truncated ? '，已截断' : ''}）`;
      }
    }
    if (section) {
      const sectionTitle = section.title ? `：${section.title}` : '';
      label = `已读取第 ${section.index} 节${sectionTitle}${count}`;
    } else {
      label = `已读取当前页面${title}${count}`;
    }
  } else {
    label = '读取当前页面未完成';
  }

  return (
    <div
      className={`ds-tool-pill ds-local-tool${block.error ? ' is-error' : ''}`}
      title={meta?.url || block.error || undefined}
    >
      {block.error ? <IconWarning size={12} /> : <IconPage size={12} />}
      <span>{label}</span>
    </div>
  );
}

function PageSearchToolBlock({
  block,
  streaming,
}: {
  block: LocalToolUseBlock;
  streaming: boolean;
}) {
  const { locating, statuses, runLocate } = usePageLocate();
  const pending =
    streaming && block.result === undefined && block.error === undefined;
  const meta =
    block.resultMeta?.kind === 'page_search' ? block.resultMeta : undefined;
  const matches = meta?.matches ?? [];
  let label: string;
  if (block.error) {
    label = `搜索当前页面失败：${block.error}`;
  } else if (pending) {
    label = '正在搜索当前页面…';
  } else if (meta) {
    label =
      meta.totalMatches > 0
        ? `已搜索当前页面：${meta.query}（找到 ${meta.totalMatches} 段${
            meta.hasMore ? '，仅返回部分' : ''
          }）`
        : `已搜索当前页面：${meta.query}（未找到匹配段落）`;
  } else {
    label = '搜索当前页面未完成';
  }
  const locate = (index: number, snippet: string) => {
    void runLocate(
      index,
      () => rpc.locatePageText(snippet),
      '已定位',
      '页面中未找到'
    );
  };
  return (
    <div className="ds-local-search">
      <div
        className={`ds-tool-pill ds-local-tool${block.error ? ' is-error' : ''}`}
        title={block.error || meta?.url || undefined}
      >
        {block.error ? <IconWarning size={12} /> : <IconSearch size={12} />}
        <span>{label}</span>
      </div>
      {!pending && !block.error && matches.length > 0 ? (
        <details className="ds-local-search-matches">
          <summary>查看匹配段落并定位</summary>
          <div className="ds-local-search-list">
            {matches.map((match, index) => {
              const status = statuses[index];
              return (
                <div
                  key={`${match.paragraphOffset}-${index}`}
                  className="ds-local-search-item"
                >
                  <div className="ds-local-search-snippet">{match.snippet}</div>
                  <div className="ds-local-search-actions">
                    <button
                      type="button"
                      className="ds-retry-button"
                      disabled={locating !== null}
                      onClick={() => locate(index, match.snippet)}
                    >
                      {locating === index ? '定位中…' : '定位到页面'}
                    </button>
                    {status ? (
                      <span
                        className={`ds-locate-status${status.ok ? '' : ' is-error'}`}
                      >
                        {status.text}
                      </span>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </details>
      ) : null}
    </div>
  );
}

function SearchResultBlock({ block }: { block: WebSearchToolResultBlock }) {
  const results = getSearchResults(block);
  if (results.length === 0) {
    return (
      <div className="ds-tool-result">
        <div className="ds-tool-result-head">
          <IconSearch size={12} />
          {block.content?.some((item) => 'error_code' in item)
            ? '联网搜索暂不可用'
            : '未搜索到相关内容'}
        </div>
      </div>
    );
  }

  return (
    <details className="ds-tool-result">
      <summary>
        <IconSearch size={12} />
        搜索到 {results.length} 个网页
        <IconChevronDown size={12} className="ds-summary-chevron" />
      </summary>
      <div className="ds-web-results">
        {results.map((result, index) => {
          const href = safeHttpUrl(result.url);
          const key = `${result.url}-${index}`;
          const content = (
            <>
              <span className="ds-web-result-site">
                {result.site_name ||
                  result.title ||
                  safeHostname(result.url) ||
                  result.url}
              </span>
              <span className="ds-web-result-title">{result.title}</span>
              {result.snippet ? (
                <span className="ds-web-result-snippet">{result.snippet}</span>
              ) : null}
            </>
          );
          return href ? (
            <a
              key={key}
              className="ds-web-result"
              href={href}
              target="_blank"
              rel="noreferrer"
            >
              {content}
            </a>
          ) : (
            <div key={key} className="ds-web-result">
              {content}
            </div>
          );
        })}
      </div>
    </details>
  );
}

function FetchResultBlock({ block }: { block: WebFetchToolResultBlock }) {
  const info = getFetchInfo(block);
  const href = safeHttpUrl(info.url);
  return (
    <div className="ds-tool-result">
      <div className="ds-tool-result-head">
        {info.error ? <IconWarning size={12} /> : <IconPage size={12} />}
        {info.error ? (
          <span>阅读页面失败：{info.error}</span>
        ) : (
          <>
            <span>已阅读</span>
            {href ? (
              <a href={href} target="_blank" rel="noreferrer">
                {info.title || info.url}
              </a>
            ) : (
              <span>{info.title || info.url || '网页'}</span>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function ThinkingBlock({
  thinking,
  streaming,
  autoCollapse,
}: {
  thinking: string;
  streaming: boolean;
  autoCollapse: boolean;
}) {
  const [open, setOpen] = useState(streaming);

  useEffect(() => {
    if (streaming) {
      setOpen(true);
    }
  }, [streaming]);

  useEffect(() => {
    if (autoCollapse) {
      setOpen(false);
    }
  }, [autoCollapse]);

  return (
    <div className={`ds-thinking ${open ? 'is-open' : ''}`}>
      <button
        type="button"
        className="ds-thinking-toggle"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
      >
        <IconSparkle size={12} />
        <span>{streaming ? '深度思考中…' : '已思考'}</span>
          <IconChevronDown size={12} className="ds-thinking-chevron" />
      </button>
      {open ? (
        <div className="ds-thinking-body">
          {thinking || (streaming ? '思考中…' : '本次未返回可显示的思考内容')}
        </div>
      ) : null}
    </div>
  );
}

function collectCitations(blocks: ReplyBlock[]): Citation[] {
  const seen = new Set<string>();
  const citations: Citation[] = [];
  for (const block of blocks) {
    if (block.type !== 'text') continue;
    for (const citation of (block as TextBlock).citations ?? []) {
      if (citation.url && !seen.has(citation.url)) {
        seen.add(citation.url);
        citations.push(citation);
      }
    }
  }
  return citations;
}

function SourceList({ citations }: { citations: Citation[] }) {
  if (citations.length === 0) return null;
  return (
    <div className="ds-citations">
      <div className="ds-citations-title">来源</div>
      <div className="ds-citations-list">
        {citations.map((citation, index) => {
          const hostname = safeHostname(citation.url) || citation.url;
          const href = safeHttpUrl(citation.url);
          const content = (
            <>
              <span className="ds-citation-index">{index + 1}</span>
              <span className="ds-citation-text">
                <span className="ds-citation-title">
                  {citation.title || hostname}
                </span>
                <span className="ds-citation-host">{hostname}</span>
              </span>
            </>
          );
          return href ? (
            <a
              key={`${citation.url}-${index}`}
              className="ds-citation"
              href={href}
              target="_blank"
              rel="noreferrer"
            >
              {content}
            </a>
          ) : (
            <div key={`${citation.url}-${index}`} className="ds-citation">
              {content}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function AssistantActions({
  message,
  canRegenerate = false,
  canRollback = false,
  onRegenerate,
  onRollback,
  onCreateCard,
}: {
  message: AppMessage;
  canRegenerate?: boolean;
  canRollback?: boolean;
  onRegenerate?: () => void;
  onRollback?: () => void;
  onCreateCard?: () => Promise<boolean>;
}) {
  const [copied, setCopied] = useState(false);
  const [cardBusy, setCardBusy] = useState(false);
  const text = message.content;

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const showRegenerate = Boolean(canRegenerate && onRegenerate);
  const showRollback = Boolean(canRollback && onRollback);
  const showCreateCard = Boolean(text && onCreateCard);
  if (!text && !showRegenerate && !showRollback) return null;
  return (
    <div className="ds-message-actions">
      {text ? (
        <button
          type="button"
          className="ds-icon-button ds-copy-button"
          title={copied ? '已复制' : '复制'}
          onClick={() => {
            void copyText(text).then((ok) => {
              if (ok) setCopied(true);
            });
          }}
        >
          {copied ? <IconCheck size={13} /> : <IconCopy size={13} />}
          <span>{copied ? '已复制' : '复制'}</span>
        </button>
      ) : null}
      {showCreateCard && onCreateCard ? (
        <button
          type="button"
          className="ds-icon-button ds-message-text-action"
          title="从这条回复提炼知识卡片"
          disabled={cardBusy}
          onClick={() => {
            if (cardBusy) return;
            setCardBusy(true);
            void onCreateCard().finally(() => setCardBusy(false));
          }}
        >
          {cardBusy ? '生成中…' : '生成卡片'}
        </button>
      ) : null}
      {showRegenerate ? (
        <button
          type="button"
          className="ds-icon-button ds-message-text-action"
          title="重新生成回复"
          onClick={onRegenerate}
        >
          重新生成
        </button>
      ) : null}
      {showRollback ? (
        <button
          type="button"
          className="ds-icon-button ds-message-text-action"
          title="回退到这条消息，删除其后的消息"
          onClick={onRollback}
        >
          回退到此处
        </button>
      ) : null}
    </div>
  );
}

function AssistantStats({ message }: { message: AppMessage }) {
  const meta = message.meta;
  const usageText = formatTokenUsage(meta?.usage);
  const toolRounds = meta?.toolRounds ?? 0;
  const toolCalls = meta?.toolCalls ?? 0;
  const parts: string[] = [];
  if (usageText) parts.push(usageText);
  if (toolRounds > 0) {
    parts.push(`工具 ${toolRounds} 轮`);
  } else if (toolCalls > 0) {
    parts.push(`工具 ${toolCalls} 次`);
  }
  if (parts.length === 0) return null;
  const toolDetail =
    toolRounds > 0
      ? `工具调用 ${toolRounds} 轮${toolCalls > 0 ? `，共 ${toolCalls} 次` : ''}`
      : toolCalls > 0
        ? `工具调用 ${toolCalls} 次`
        : null;
  const details = [formatUsageDetails(meta?.usage), toolDetail]
    .filter((item): item is string => Boolean(item))
    .join('\n');
  return (
    <div className="ds-message-stats" title={details || undefined}>
      {parts.join(' · ')}
    </div>
  );
}

function UserQuoteBlock({ quote }: { quote: QuoteAttachment }) {
  const [expanded, setExpanded] = useState(false);
  const text = quote.text.trim();
  const collapsible = text.length > 120 || text.includes('\n');

  return (
    <div className={`ds-user-quote${expanded ? ' is-expanded' : ''}`}>
      <span className="ds-user-quote-mark" aria-hidden="true">
        <IconQuote size={13} />
      </span>
      <div className="ds-user-quote-text">{text}</div>
      {collapsible ? (
        <button
          type="button"
          className="ds-user-quote-toggle"
          title={expanded ? '收起引用' : '展开引用'}
          aria-label={expanded ? '收起引用' : '展开引用'}
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          <IconChevronDown size={13} />
        </button>
      ) : null}
    </div>
  );
}

export function MessageView({
  message,
  streaming,
  onRetry,
  searchHighlighted = false,
  canRollback = false,
  canRegenerate = false,
  onEditMessage,
  onRegenerate,
  onRollback,
  onCreateCard,
}: {
  message: AppMessage;
  streaming: boolean;
  onRetry?: () => void;
  searchHighlighted?: boolean;
  canRollback?: boolean;
  canRegenerate?: boolean;
  onEditMessage?: (content: string) => Promise<boolean>;
  onRegenerate?: () => void;
  onRollback?: () => void;
  onCreateCard?: () => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const searchClass = searchHighlighted ? ' is-search-hit' : '';

  useEffect(() => {
    setEditing(false);
    setEditDraft('');
    setEditSaving(false);
  }, [message.id]);

  if (message.role === 'user') {
    const startEdit = () => {
      setEditDraft(message.content);
      setEditing(true);
    };
    const cancelEdit = () => {
      setEditing(false);
      setEditDraft('');
      setEditSaving(false);
    };
    const saveEdit = async () => {
      if (!onEditMessage || editSaving) return;
      const text = editDraft.trim();
      if (!text) return;
      setEditSaving(true);
      try {
        const ok = await onEditMessage(text);
        if (ok) {
          setEditing(false);
          setEditDraft('');
        }
      } finally {
        setEditSaving(false);
      }
    };
    return (
      <div
        className={`ds-message ds-message-user${searchClass}`}
        data-message-id={message.id}
      >
        <div className="ds-user-content">
          {message.images && message.images.length > 0 ? (
            <div className="ds-user-images">
              {message.images.map((image) => (
                <img
                  key={image.id}
                  className="ds-user-image"
                  src={image.dataUrl}
                  alt="用户截图"
                />
              ))}
            </div>
          ) : null}
          {editing ? (
            <div className="ds-user-edit">
              <textarea
                className="ds-textarea ds-user-edit-input"
                rows={3}
                value={editDraft}
                autoFocus
                aria-label="编辑消息"
                onChange={(event) => setEditDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return;
                  if (
                    event.key === 'Enter' &&
                    (event.metaKey || event.ctrlKey)
                  ) {
                    event.preventDefault();
                    void saveEdit();
                  } else if (event.key === 'Escape') {
                    event.preventDefault();
                    cancelEdit();
                  }
                }}
              />
              <div className="ds-user-edit-actions">
                <button
                  type="button"
                  className="ds-button ds-button-small"
                  disabled={editSaving}
                  onClick={cancelEdit}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="ds-button ds-button-small ds-button-primary"
                  disabled={editSaving || !editDraft.trim()}
                  onClick={() => void saveEdit()}
                >
                  {editSaving ? '发送中…' : '保存并重新发送'}
                </button>
              </div>
            </div>
          ) : message.content ? (
            <div className="ds-bubble">{message.content}</div>
          ) : null}
        </div>
        {message.quote ? <UserQuoteBlock quote={message.quote} /> : null}
        {!streaming &&
        !editing &&
        (onEditMessage || (canRollback && onRollback)) ? (
          <div className="ds-message-actions ds-user-actions">
            {onEditMessage ? (
              <button
                type="button"
                className="ds-icon-button ds-message-text-action"
                title="编辑后重新发送"
                onClick={startEdit}
              >
                编辑
              </button>
            ) : null}
            {canRollback && onRollback ? (
              <button
                type="button"
                className="ds-icon-button ds-message-text-action"
                title="回退到这条消息，删除其后的消息"
                onClick={onRollback}
              >
                回退到此处
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

  const isStreaming = streaming && message.status === 'streaming';
  const blocks = message.blocks ?? [];
  const waiting = isStreaming && blocks.length === 0;
  const citations = collectCitations(blocks);

  return (
    <div
      className={`ds-message ds-message-assistant${searchClass}`}
      data-message-id={message.id}
    >
      {blocks.map((block, index) => {
        switch (block.type) {
          case 'thinking':
            return (
              <ThinkingBlock
                key={index}
                thinking={block.thinking}
                streaming={isStreaming && index === blocks.length - 1}
                autoCollapse={blocks
                  .slice(index + 1)
                  .some(
                    (nextBlock) =>
                      nextBlock.type === 'text' &&
                      nextBlock.text.trim().length > 0
                  )}
              />
            );
          case 'text':
            return block.text ? (
              <Markdown key={index} text={block.text} />
            ) : null;
          case 'server_tool_use':
            return <ToolUsePill key={index} block={block} />;
          case 'tool_use':
            return (
              <LocalToolBlock
                key={index}
                block={block}
                streaming={isStreaming}
              />
            );
          case 'web_search_tool_result':
            return <SearchResultBlock key={index} block={block} />;
          case 'web_fetch_tool_result':
            return <FetchResultBlock key={index} block={block} />;
          default:
            return null;
        }
      })}

      {waiting ? (
        <div className="ds-waiting" aria-label="正在思考">
          <span />
          <span />
          <span />
        </div>
      ) : null}

      {citations.length > 0 ? <SourceList citations={citations} /> : null}

      {message.status === 'error' && message.error ? (
        <div className="ds-message-error" role="alert">
          <IconWarning size={13} />
          <span className="ds-message-error-text">{message.error}</span>
          {onRetry ? (
            <button
              type="button"
              className="ds-retry-button"
              onClick={onRetry}
            >
              重试
            </button>
          ) : null}
        </div>
      ) : null}
      {message.status === 'stopped' ? (
        <div className="ds-message-note">已停止生成</div>
      ) : null}
      {message.status === 'done' && message.meta?.stopReason === 'refusal' ? (
        <div className="ds-message-error">
          <IconWarning size={13} />
          <span>该回答被模型拒绝生成。</span>
        </div>
      ) : null}

      {!isStreaming &&
      (Boolean(message.content) ||
        Boolean(message.meta?.usage) ||
        (message.meta?.toolRounds ?? 0) > 0 ||
        (message.meta?.toolCalls ?? 0) > 0 ||
        Boolean(canRegenerate && onRegenerate) ||
        Boolean(canRollback && onRollback) ||
        Boolean(onCreateCard)) ? (
        <div className="ds-message-footer">
          <AssistantStats message={message} />
          <AssistantActions
            message={message}
            canRegenerate={canRegenerate}
            canRollback={canRollback}
            onRegenerate={onRegenerate}
            onRollback={onRollback}
            onCreateCard={onCreateCard}
          />
        </div>
      ) : null}
    </div>
  );
}
