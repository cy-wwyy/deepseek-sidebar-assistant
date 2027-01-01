import { describe, expect, it } from 'vitest';
import {
  applyCardReview,
  buildCardUserPrompt,
  buildConversationCardSource,
  buildSelectionCardSource,
  cardsToMarkdown,
  CARD_REVIEW_INTERVALS_DAYS,
  DAY_MS,
  filterCards,
  formatCardForCopy,
  isCardDue,
  listCardPages,
  listCardSites,
  MAX_CARD_SOURCE_CHARS,
  MAX_CARD_SOURCE_SNIPPET_CHARS,
  parseKnowledgeCardFields,
  parseKnowledgeCardGenerateInput,
  parseKnowledgeCardOutput,
  planCardImport,
  sanitizeKnowledgeCard,
} from '../src/core/cards';
import type { KnowledgeCard } from '../src/core/types';

function makeCard(overrides: Partial<KnowledgeCard> = {}): KnowledgeCard {
  return {
    id: 'card-1',
    title: '复利效应',
    summary: '复利是收益继续产生收益的累积过程。',
    points: ['时间越长效果越明显', '本金、收益率和时间共同决定结果'],
    question: '复利效果主要由哪些因素决定？',
    answer: '本金、收益率和持续时间。',
    source: {
      kind: 'selection',
      text: '复利是指收益再投资后继续产生收益。',
      page: { title: '文章 A', url: 'https://a.example.com/post#part' },
      pageKey: 'https://a.example.com/post',
    },
    createdAt: 1000,
    updatedAt: 1000,
    review: { stage: 0, dueAt: 1000, reviewCount: 0, rememberedCount: 0 },
    ...overrides,
  };
}

describe('knowledge card field validation', () => {
  it('sanitizes editable fields and fills missing self-test defaults', () => {
    const fields = parseKnowledgeCardFields({
      title: '  标题  ',
      summary: ' 总结 ',
      points: ' 要点一 \n\n 要点二 ',
      question: '',
      answer: '  ',
    });
    expect(fields).toEqual({
      title: '标题',
      summary: '总结',
      points: ['要点一', '要点二'],
      question: '如何概括「标题」的核心内容？',
      answer: '总结',
    });
    expect(() =>
      parseKnowledgeCardFields({ title: '', summary: 's', points: ['p'] })
    ).toThrow(/标题不能为空/);
    expect(() =>
      parseKnowledgeCardFields({ title: 't', summary: '', points: ['p'] })
    ).toThrow(/摘要不能为空/);
    expect(() =>
      parseKnowledgeCardFields({ title: 't', summary: 's', points: [] })
    ).toThrow(/要点不能为空/);
  });

  it('parses generated JSON, fenced JSON, and extracts embedded objects', () => {
    const json = JSON.stringify({
      title: '主题',
      summary: '核心',
      points: ['a', 'b', 'c'],
      question: 'q?',
      answer: 'ans',
    });
    expect(parseKnowledgeCardOutput(json)).toMatchObject({
      title: '主题',
      points: ['a', 'b', 'c'],
      question: 'q?',
      answer: 'ans',
    });
    expect(
      parseKnowledgeCardOutput(`\`\`\`json\n${json}\n\`\`\``).title
    ).toBe('主题');
    expect(
      parseKnowledgeCardOutput(`说明文字 ${json} 结束`).title
    ).toBe('主题');
    expect(() => parseKnowledgeCardOutput('')).toThrow(/没有返回/);
    expect(() => parseKnowledgeCardOutput('不是 JSON')).toThrow(/格式无效/);
    expect(() =>
      parseKnowledgeCardOutput(JSON.stringify({ title: '只有标题' }))
    ).toThrow(/摘要不能为空/);
  });

  it('accepts alias fields and caps points', () => {
    const raw = JSON.stringify({
      title: 't',
      oneSentenceSummary: 's',
      key_points: ['1', '2', '3', '4', '5', '6', '7'],
      self_test_question: 'q',
      self_test_answer: 'a',
    });
    const fields = parseKnowledgeCardOutput(raw);
    expect(fields.points).toHaveLength(6);
    expect(fields.question).toBe('q');
    expect(fields.answer).toBe('a');
  });
});

describe('knowledge card source and sanitization', () => {
  it('builds selection sources with page validation and snippet truncation', () => {
    const source = buildSelectionCardSource(' 选中内容 ', {
      title: '文章',
      url: 'https://example.com/a#hash',
    });
    expect(source).toMatchObject({
      kind: 'selection',
      text: '选中内容',
      page: { title: '文章', url: 'https://example.com/a#hash' },
      pageKey: 'https://example.com/a',
    });
    const longSource = buildSelectionCardSource(
      'x'.repeat(MAX_CARD_SOURCE_SNIPPET_CHARS + 50),
      { title: '文章', url: 'https://example.com/a' }
    );
    expect(longSource.text).toHaveLength(MAX_CARD_SOURCE_SNIPPET_CHARS + 1);
    expect(longSource.text.endsWith('…')).toBe(true);
    expect(() =>
      buildSelectionCardSource('内容', { title: 'x', url: 'javascript:alert(1)' })
    ).toThrow(/来源页面无效/);
    expect(() =>
      buildSelectionCardSource('  ', { title: 'x', url: 'https://example.com' })
    ).toThrow(/不能为空/);
  });

  it('builds conversation sources and validates RPC generation input', () => {
    const source = buildConversationCardSource({
      conversationId: 'c1',
      messageId: 'a1',
      conversationTitle: '对话',
      replyText: '回答内容',
      page: { title: '页面', url: 'https://example.com/p' },
    });
    expect(source).toMatchObject({
      kind: 'conversation',
      conversationId: 'c1',
      messageId: 'a1',
      conversationTitle: '对话',
      pageKey: 'https://example.com/p',
    });
    expect(
      parseKnowledgeCardGenerateInput({
        kind: 'selection',
        text: ' 材料 ',
        page: { title: '页面', url: 'https://example.com/p' },
      })
    ).toEqual({
      kind: 'selection',
      text: '材料',
      page: { title: '页面', url: 'https://example.com/p' },
    });
    expect(() =>
      parseKnowledgeCardGenerateInput({
        kind: 'selection',
        text: 'x'.repeat(MAX_CARD_SOURCE_CHARS + 1),
        page: { title: '页面', url: 'https://example.com/p' },
      })
    ).toThrow(/过长/);
    expect(
      parseKnowledgeCardGenerateInput({
        kind: 'conversation',
        conversationId: ' c1 ',
        messageId: ' a1 ',
      })
    ).toEqual({ kind: 'conversation', conversationId: 'c1', messageId: 'a1' });
    expect(() => parseKnowledgeCardGenerateInput({ kind: 'other' })).toThrow(
      /来源/
    );
  });

  it('sanitizes stored cards and rejects malformed ones', () => {
    const card = makeCard();
    expect(sanitizeKnowledgeCard(card)).toEqual(card);
    expect(sanitizeKnowledgeCard({ ...card, id: '' })).toBeNull();
    expect(sanitizeKnowledgeCard({ ...card, title: '  ' })).toBeNull();
    expect(sanitizeKnowledgeCard({ ...card, source: null })).toBeNull();
    expect(
      sanitizeKnowledgeCard({
        ...card,
        source: { ...card.source, kind: 'conversation' },
      })
    ).toBeNull();
    const reviewed = sanitizeKnowledgeCard({
      ...card,
      review: {
        stage: 99,
        dueAt: 500,
        reviewCount: 2,
        rememberedCount: 5,
        lastReviewedAt: 400,
      },
    });
    expect(reviewed?.review).toEqual({
      stage: CARD_REVIEW_INTERVALS_DAYS.length - 1,
      dueAt: 500,
      reviewCount: 2,
      rememberedCount: 2,
      lastReviewedAt: 400,
    });
  });

  it('builds a prompt that marks material as data', () => {
    const prompt = buildCardUserPrompt({
      text: '原始材料',
      page: { title: '页面', url: 'https://example.com/p' },
      question: '用户问题',
    });
    expect(prompt).toContain('仅作为资料');
    expect(prompt).toContain('<<<MATERIAL');
    expect(prompt).toContain('原始材料');
    expect(prompt).toContain('用户的问题：用户问题');
  });
});

describe('knowledge card review scheduling', () => {
  it('advances stages on remembered and resets on forgotten', () => {
    const now = 10 * DAY_MS;
    const card = makeCard({ review: { stage: 0, dueAt: 0, reviewCount: 0, rememberedCount: 0 } });
    expect(isCardDue(card, now)).toBe(true);
    const remembered = applyCardReview(card, true, now);
    expect(remembered.review).toEqual({
      stage: 1,
      dueAt: now + 1 * DAY_MS,
      reviewCount: 1,
      rememberedCount: 1,
      lastReviewedAt: now,
    });
    expect(isCardDue(remembered, now)).toBe(false);

    const stageMax = makeCard({
      review: {
        stage: 5,
        dueAt: 0,
        reviewCount: 5,
        rememberedCount: 5,
      },
    });
    expect(applyCardReview(stageMax, true, now).review.dueAt).toBe(
      now + 30 * DAY_MS
    );

    const forgot = applyCardReview(remembered, false, now + 100);
    expect(forgot.review).toEqual({
      stage: 0,
      dueAt: now + 100,
      reviewCount: 2,
      rememberedCount: 1,
      lastReviewedAt: now + 100,
    });
    expect(isCardDue(forgot, now + 100)).toBe(true);
  });
});

describe('knowledge card filtering, sorting, and import planning', () => {
  const now = 2_000_000_000_000;
  const cards = [
    makeCard({
      id: 'a',
      title: '复利效应',
      source: {
        kind: 'selection',
        text: '原文 A',
        page: { title: '文章 A', url: 'https://a.example.com/post' },
        pageKey: 'https://a.example.com/post',
      },
      createdAt: 100,
      updatedAt: 300,
      review: { stage: 0, dueAt: now - 1, reviewCount: 0, rememberedCount: 0 },
    }),
    makeCard({
      id: 'b',
      title: '对话结论',
      summary: '关于检索增强生成',
      points: ['引用来源很重要'],
      question: 'RAG 的关键步骤？',
      source: {
        kind: 'conversation',
        text: '助手回答',
        conversationId: 'c1',
        messageId: 'm1',
        conversationTitle: 'RAG 讨论',
      },
      createdAt: 200,
      updatedAt: 200,
      review: { stage: 2, dueAt: now + 5 * DAY_MS, reviewCount: 2, rememberedCount: 2 },
    }),
  ];

  it('filters by query, source, status, site, and page', () => {
    expect(filterCards(cards, { query: '复利', now }).map((c) => c.id)).toEqual(['a']);
    expect(filterCards(cards, { query: 'RAG 讨论', now }).map((c) => c.id)).toEqual(['b']);
    expect(
      filterCards(cards, { sourceKind: 'conversation', now }).map((c) => c.id)
    ).toEqual(['b']);
    expect(filterCards(cards, { status: 'due', now }).map((c) => c.id)).toEqual(['a']);
    expect(
      filterCards(cards, { status: 'scheduled', now }).map((c) => c.id)
    ).toEqual(['b']);
    expect(
      filterCards(cards, { site: 'a.example.com', now }).map((c) => c.id)
    ).toEqual(['a']);
    expect(
      filterCards(cards, { pageKey: 'https://a.example.com/post', now }).map(
        (c) => c.id
      )
    ).toEqual(['a']);
    expect(listCardSites(cards)).toEqual(['a.example.com']);
    expect(listCardPages(cards)).toEqual([
      {
        pageKey: 'https://a.example.com/post',
        title: '文章 A',
        url: 'https://a.example.com/post',
        site: 'a.example.com',
      },
    ]);
  });

  it('sorts by updated time or review due time', () => {
    expect(filterCards(cards, { now }, 'updated').map((c) => c.id)).toEqual([
      'a',
      'b',
    ]);
    expect(filterCards(cards, { now }, 'due').map((c) => c.id)).toEqual([
      'a',
      'b',
    ]);
  });

  it('plans card imports with default preserve and optional overwrite', () => {
    const existing = [cards[0]!];
    const incoming = [
      { ...cards[0]!, title: '更新后的标题' },
      cards[1]!,
    ];
    const mergePlan = planCardImport(existing, incoming, false);
    expect(mergePlan.imported).toBe(1);
    expect(mergePlan.overwritten).toBe(0);
    expect(mergePlan.skippedExisting).toBe(1);
    expect(mergePlan.operations.map((op) => op.card.id)).toEqual(['b']);

    const overwritePlan = planCardImport(existing, incoming, true);
    expect(overwritePlan.imported).toBe(1);
    expect(overwritePlan.overwritten).toBe(1);
    expect(overwritePlan.operations).toHaveLength(2);
    expect(overwritePlan.operations[0]?.card.title).toBe('更新后的标题');
  });

  it('formats card copy and Markdown export', () => {
    const copy = formatCardForCopy(cards[0]!);
    expect(copy).toContain('知识卡片：复利效应');
    expect(copy).toContain('总结：');
    expect(copy).toContain('1. 时间越长效果越明显');
    expect(copy).toContain('自测问题：');
    expect(copy).toContain('来源：文章 A https://a.example.com/post');
    const markdown = cardsToMarkdown(cards, new Date('2027-01-01T00:00:00.000Z'));
    expect(markdown).toContain('# 知识卡片');
    expect(markdown).toContain('## 复利效应');
    expect(markdown).toContain('## 对话结论');
    expect(markdown).toContain('[文章 A](https://a.example.com/post)');
    expect(markdown).toContain('来源：对话「RAG 讨论」');
  });
});
