import { describe, expect, it } from 'vitest';
import {
  applyPromptTemplate,
  buildCustomInstructionSection,
  createPresetPromptTemplates,
  filterPromptTemplates,
  filterSlashCommands,
  findSlashTrigger,
  PRESET_PROMPT_TEMPLATES,
  SLASH_COMMANDS,
  sanitizeCustomInstructions,
  sanitizePromptTemplates,
  MAX_CUSTOM_INSTRUCTIONS_CHARS,
  MAX_PROMPT_TEMPLATES,
  type PromptTemplate,
} from '../src/core/prompts';

const templates: PromptTemplate[] = [
  { id: '1', name: '总结', content: '请总结要点' },
  { id: '2', name: '翻译', content: '翻译并保留格式' },
  { id: '3', name: '总结表格', content: '输出表格' },
];

describe('prompt sanitization', () => {
  it('trims and limits custom instructions', () => {
    expect(sanitizeCustomInstructions('  请简洁  ')).toBe('请简洁');
    expect(sanitizeCustomInstructions(123)).toBe('');
    expect(sanitizeCustomInstructions('x'.repeat(5000))).toHaveLength(
      MAX_CUSTOM_INSTRUCTIONS_CHARS
    );
  });

  it('sanitizes templates, deduplicates ids, and enforces limits', () => {
    const raw = [
      { id: ' a ', name: ' 名称 ', content: ' 内容 ', extra: true },
      { id: 'a', name: '重复 ID', content: '内容 2' },
      { name: '缺失 ID', content: '内容 3' },
      { id: 'bad', name: '   ', content: '无名称' },
      { id: 'bad2', name: '无内容', content: '   ' },
      null,
      'text',
    ];
    expect(sanitizePromptTemplates(raw)).toEqual([
      { id: 'a', name: '名称', content: '内容' },
      { id: 'tpl-2', name: '重复 ID', content: '内容 2' },
      { id: 'tpl-3', name: '缺失 ID', content: '内容 3' },
    ]);
    expect(sanitizePromptTemplates('not-array')).toEqual([]);
    const many = Array.from({ length: 30 }, (_, index) => ({
      id: `id-${index}`,
      name: `名称${index}`,
      content: '内容',
    }));
    expect(sanitizePromptTemplates(many)).toHaveLength(MAX_PROMPT_TEMPLATES);
    expect(
      sanitizePromptTemplates([{ name: '  ', content: 'x' }])
    ).toEqual([]);
  });

  it('provides editable preset templates including page summarization', () => {
    const presets = createPresetPromptTemplates();
    expect(presets.length).toBeGreaterThanOrEqual(3);
    expect(presets.map((template) => template.name)).toContain('总结当前页面');
    expect(new Set(presets.map((template) => template.id)).size).toBe(
      presets.length
    );
    expect(sanitizePromptTemplates(presets)).toEqual(presets);
    expect(PRESET_PROMPT_TEMPLATES.length).toBe(presets.length);
    const copy = createPresetPromptTemplates();
    copy[0]!.name = '已修改';
    expect(presets[0]?.name).not.toBe('已修改');
  });

  it('builds a guarded custom instruction section only when non-empty', () => {
    expect(buildCustomInstructionSection('')).toBe('');
    expect(buildCustomInstructionSection('   ')).toBe('');
    const section = buildCustomInstructionSection('请使用要点回答');
    expect(section).toContain('【用户自定义指令】');
    expect(section).toContain('请使用要点回答');
    expect(section).toContain('不能覆盖或绕过');
  });
});

describe('slash template helpers', () => {
  it('detects a slash trigger at the start or after whitespace', () => {
    expect(findSlashTrigger('/', 1)).toEqual({ start: 0, query: '' });
    expect(findSlashTrigger('/abc', 4)).toEqual({ start: 0, query: 'abc' });
    expect(findSlashTrigger('你好 /总结', 7)).toEqual({
      start: 3,
      query: '总结',
    });
    expect(findSlashTrigger('第一行\n／abc', 9)).toEqual({
      start: 4,
      query: 'abc',
    });
    expect(findSlashTrigger('hello /a', 8)).toEqual({
      start: 6,
      query: 'a',
    });
    expect(findSlashTrigger('、总结', 3)).toEqual({
      start: 0,
      query: '总结',
    });
    expect(findSlashTrigger('你好 、abc', 7)).toEqual({
      start: 3,
      query: 'abc',
    });
    expect(findSlashTrigger('苹果、香蕉', 5)).toBeNull();
    expect(findSlashTrigger('hello /a rest', 13)).toBeNull();
    expect(findSlashTrigger('https://example.com', 19)).toBeNull();
    expect(findSlashTrigger('hello /a rest', 8)).toEqual({
      start: 6,
      query: 'a',
    });
  });

  it('filters templates by name prefix first, then name/content matches', () => {
    expect(filterPromptTemplates(templates, '').map((t) => t.id)).toEqual([
      '1',
      '2',
      '3',
    ]);
    expect(filterPromptTemplates(templates, '总结').map((t) => t.id)).toEqual([
      '1',
      '3',
    ]);
    expect(filterPromptTemplates(templates, '表格').map((t) => t.id)).toEqual([
      '3',
    ]);
    expect(filterPromptTemplates(templates, '格式').map((t) => t.id)).toEqual([
      '2',
    ]);
    expect(filterPromptTemplates(templates, '不存在')).toEqual([]);
  });

  it('replaces the slash token with template content and moves the caret', () => {
    expect(
      applyPromptTemplate('hello /ab world', 6, 9, '请总结')
    ).toEqual({ value: 'hello 请总结 world', caret: 9 });
    expect(applyPromptTemplate('/x', 0, 2, '第一行\n第二行')).toEqual({
      value: '第一行\n第二行',
      caret: 7,
    });
    expect(applyPromptTemplate('、x', 0, 2, '请总结')).toEqual({
      value: '请总结',
      caret: 3,
    });
    expect(applyPromptTemplate('/x', 100, 100, '内容')).toEqual({
      value: '/x内容',
      caret: 4,
    });
  });
});

describe('built-in slash commands', () => {
  it('filters new/clear commands by name, description, or keywords', () => {
    expect(filterSlashCommands(SLASH_COMMANDS, '').map((c) => c.id)).toEqual([
      'new',
      'clear',
    ]);
    expect(filterSlashCommands(SLASH_COMMANDS, 'new').map((c) => c.id)).toEqual([
      'new',
    ]);
    expect(filterSlashCommands(SLASH_COMMANDS, 'clear').map((c) => c.id)).toEqual([
      'clear',
    ]);
    expect(filterSlashCommands(SLASH_COMMANDS, '清空').map((c) => c.id)).toEqual([
      'clear',
    ]);
    expect(
      filterSlashCommands(SLASH_COMMANDS, '重新开始').map((c) => c.id)
    ).toEqual(['clear']);
    expect(filterSlashCommands(SLASH_COMMANDS, '新会话').map((c) => c.id)).toEqual([
      'new',
    ]);
    expect(filterSlashCommands(SLASH_COMMANDS, '不存在')).toEqual([]);
    // 输入具体模板名时不应再显示 /new、/clear
    expect(filterSlashCommands(SLASH_COMMANDS, '总结')).toEqual([]);
  });

  it('prefers name prefix matches over keyword/description matches', () => {
    const commands = [
      { id: 'new' as const, name: 'new', description: '创建新会话', keywords: 'new 重开' },
      { id: 'clear' as const, name: 'clear', description: '创建新会话并清空', keywords: 'new' },
    ];
    expect(filterSlashCommands(commands, 'new').map((c) => c.id)).toEqual([
      'new',
      'clear',
    ]);
  });
});
