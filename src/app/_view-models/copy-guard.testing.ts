/**
 * D-12 文案守卫的测试助手（只被 `*.test.ts` 使用，不进入运行时入口）。
 *
 * 四个视图模型测试原本各抄一份 `collectStrings()` 与 AI/助理白名单，白名单
 * 一旦改动就要四处同步。这里收成一份：
 * - `collectStrings()`：深度收集模型/文案对象里的全部字符串；
 * - `aiCopyOffenders()`：挑出出现 `AI` / `助理` 但不在白名单里的字符串；
 * - `ALLOWED_AI_COPY`：唯一允许出现这两个词的两句（购物车/收据折扣行与说明）；
 * - `NO_ALLOWED_AI_COPY`：列表页与详情页用空白名单，一个都不许出现。
 *
 * 正则按规范区分大小写：`AI` 特指折扣行，不是任意包含 ai 的英文单词。
 */

/** 白名单只有折扣行与它的说明；其余任何可见文案都不得出现 AI / 助理。 */
export const ALLOWED_AI_COPY: ReadonlySet<string> = new Set([
  'AI 助理 95 折',
  '・由 AI 助理建立報價時套用',
]);

/** 没有折扣行的页面（列表 / 详情）用空白名单。 */
export const NO_ALLOWED_AI_COPY: ReadonlySet<string> = new Set<string>();

/** 深度收集 value 里的全部字符串；对象键不算可见文案，不收集。 */
export function collectStrings(value: unknown, output: string[] = []): string[] {
  if (typeof value === 'string') {
    output.push(value);
    return output;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, output);
    return output;
  }
  if (value !== null && typeof value === 'object') {
    for (const item of Object.values(value)) collectStrings(item, output);
    return output;
  }
  return output;
}

/** 返回踩线的字符串（空数组 = 守卫通过）；默认白名单是折扣行那两句。 */
export function aiCopyOffenders(
  strings: readonly string[],
  allowed: ReadonlySet<string> = ALLOWED_AI_COPY,
): string[] {
  return strings.filter(
    (text) => /AI|助理/.test(text) && !allowed.has(text),
  );
}
