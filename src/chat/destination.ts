/**
 * 从用户自由输入或对话历史中提取目的地。
 * 仅用于补全上下文，绝不覆盖用户明确填写的 requirement.location / destination。
 */

/** 命中后在此截断，避免把「去成都玩3天」整段当成地名 */
const STOP_TAIL =
  /(?:玩|旅游|旅行|游玩|爬山|登山|徒步|自驾|骑行|逛|住|待|停留|出发|几天|天|小时|日|周|周末|假期|元旦|春节|国庆|清明|劳动节|五一|端午|中秋|并且|然后|顺便|还有|以及|和|跟|带|再|要|想|的|吧|呀|呢|啊|了|吗|[，,。！？!?;；、：:\s\d])/;

const GENERIC = new Set([
  '哪里', '哪儿', '哪座山', '什么山', '爬山', '登山', '旅游', '旅行', '游玩',
  '一个地方', '某个地方', '外地', '周边', '附近', '山里', '山脚', '景区',
  '中国', '国外', '其他', '其他时间', '随便', '都可以',
]);

function cleanCandidate(raw: string): string | null {
  let text = raw.trim();
  const stopIdx = text.search(STOP_TAIL);
  if (stopIdx >= 0) text = text.slice(0, stopIdx);
  text = text.replace(/^(?:我想|我要|打算|准备|计划|帮忙|帮我|请|去|到|前往)+/, '').trim();
  text = text.replace(/[的吧呀呢啊了吗]+$/, '').trim();

  if (text.length < 2 || text.length > 20) return null;
  if (GENERIC.has(text) || /^(?:其他|别的|任意)/.test(text)) return null;
  // 纯英文或纯中文地名，排除包含明显非地名字符的片段
  if (!/^[\u4e00-\u9fa5A-Za-z·]+$/.test(text)) return null;
  return text;
}

export function extractDestination(text?: string | null): string | null {
  if (!text) return null;
  const input = String(text).trim();
  if (!input) return null;

  const patterns: RegExp[] = [
    /(?:目的地|地点)\s*(?:是|设为|[:：])?\s*([\u4e00-\u9fa5A-Za-z][\u4e00-\u9fa5A-Za-z·\s]{1,20})/,
    /(?:我)?(?:想|要|打算|准备|计划)?去([\u4e00-\u9fa5A-Za-z][\u4e00-\u9fa5A-Za-z·\s]{1,20})/,
    /(?:我想|我要|打算|准备|计划)?(?:爬|登)([\u4e00-\u9fa5]{2,12})/,
    /\b(?:go|travel|trip)\s+to\s+([A-Za-z][A-Za-z\s]{1,24})/i,
    /\b([A-Z][a-zA-Z]{2,20})\b/,
  ];

  for (const pattern of patterns) {
    const match = input.match(pattern);
    if (!match) continue;
    const candidate = cleanCandidate(match[1]);
    if (candidate) return candidate;
  }
  return null;
}

/** 从历史对话中倒序查找最早明确提到的目的地（越早越可能是本次行程主题） */
export function extractDestinationFromHistory(
  history?: Array<{ role?: string; content?: string }>,
): string | null {
  if (!Array.isArray(history)) return null;
  for (const item of history) {
    if (item?.role !== 'user' || !item.content) continue;
    const found = extractDestination(item.content);
    if (found) return found;
  }
  return null;
}
