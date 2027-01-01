import { useEffect, useState } from 'react';
import { PAGE_SEARCH_TOOL_NAME } from '../core/deepseek/request';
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

  const pending =
    streaming && block.result === undefined && block.error === undefined;
  const meta = block.resultMeta;
  let label: string;
  if (block.error) {
    label = `读取当前页面失败：${block.error}`;
  } else if (pending) {
    label = '正在读取当前页面…';
  } else if (block.result !== undefined) {
    const title = meta?.title ? `：${meta.title}` : '';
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
        count = `（共 ${meta.charCount} 字符${range}${
          meta.truncated ? '，可继续读取' : ''
        }）`;
      } else {
        count = `（${meta.charCount} 字符${meta.truncated ? '，已截断' : ''}）`;
      }
    }
    label = `已读取当前页面${title}${count}`;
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
  const pending =
    streaming && block.result === undefined && block.error === undefined;
  const meta =
    block.resultMeta?.kind === 'page_search' ? block.resultMeta : undefined;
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
  return (
    <div
      className={`ds-tool-pill ds-local-tool${block.error ? ' is-error' : ''}`}
      title={block.error || meta?.url || undefined}
    >
      {block.error ? <IconWarning size={12} /> : <IconSearch size={12} />}
      <span>{label}</span>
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

function AssistantActions({ message }: { message: AppMessage }) {
  const [copied, setCopied] = useState(false);
  const text = message.content;

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  if (!text) return null;
  return (
    <div className="ds-message-actions">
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
}: {
  message: AppMessage;
  streaming: boolean;
  onRetry?: () => void;
}) {
  if (message.role === 'user') {
    return (
      <div className="ds-message ds-message-user">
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
          {message.content ? <div className="ds-bubble">{message.content}</div> : null}
        </div>
        {message.quote ? <UserQuoteBlock quote={message.quote} /> : null}
      </div>
    );
  }

  const isStreaming = streaming && message.status === 'streaming';
  const blocks = message.blocks ?? [];
  const waiting = isStreaming && blocks.length === 0;
  const citations = collectCitations(blocks);

  return (
    <div className="ds-message ds-message-assistant">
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

      {!isStreaming ? <AssistantActions message={message} /> : null}
    </div>
  );
}
