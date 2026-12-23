import { TRAVEL_MODES, TravelMode } from './dto/chat.dto';
import type { TravelInfoPayload } from './travel-info';

export interface TextPayload {
  text: string;
}

export interface ChoiceOption {
  value: string;
  label: string;
}

export interface ChoicePayload {
  question: string;
  options: ChoiceOption[];
}

export interface ActivityItem {
  time: string;
  name: string;
  location: string;
  duration: string;
  note?: string;
}

export interface DayPlan {
  day: number;
  theme: string;
  activities: ActivityItem[];
}

export interface ResultPayload {
  title: string;
  summary: string;
  totalDays: number;
  travelMode: TravelMode;
  days: DayPlan[];
  tips: string[];
}

export type ChatMessage =
  | { type: 'text'; payload: TextPayload }
  | { type: 'choice'; payload: ChoicePayload }
  | { type: 'result'; payload: ResultPayload }
  | { type: 'info'; payload: TravelInfoPayload };

type JsonRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const asText = (value: unknown): string => {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
};

const asPositiveInt = (value: unknown): number | null => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
};

export function normalizeAiContent(raw: unknown): string {
  if (typeof raw === 'string') return raw.replace(/^\uFEFF/, '').trim();

  if (Array.isArray(raw)) {
    const contentParts = raw.map((part) => {
      if (typeof part === 'string') return part;
      if (!isRecord(part)) return null;
      if (part.type === 'text' && typeof part.text === 'string') return part.text;
      if (typeof part.text === 'string') return part.text;
      return null;
    });

    if (contentParts.length && contentParts.every((part) => typeof part === 'string')) {
      return contentParts.join('').trim();
    }

    return JSON.stringify(raw);
  }

  if (isRecord(raw)) return JSON.stringify(raw);
  return '';
}

/** 修复常见模型输出毛病：中文引号、全角标点、尾随逗号 */
function sanitizeJsonText(text: string): string {
  return text
    .replace(/^[\uFEFF\s]+/, '')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/，/g, ',')
    .replace(/：/g, ':')
    .replace(/,\s*([}\]])/g, '$1');
}

/** 尝试补齐被截断的括号，救回半截 JSON */
function repairTruncatedJson(text: string): string {
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  let cut = text.length;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '{') stack.push('}');
    else if (char === '[') stack.push(']');
    else if (char === '}' || char === ']') {
      if (stack.pop() !== char) return '';
    }
  }

  // 字符串没闭合：截到最后一个完整字段后补引号
  if (inString) {
    cut = text.lastIndexOf('"');
    if (cut < 0) return '';
    // 若最后一个引号是键值引号，直接截在它之前更稳妥
    const before = text.slice(0, cut).replace(/,\s*$/, '');
    const completed = before + '"' + stack.reverse().join('');
    return completed;
  }

  if (!stack.length) return '';
  const body = text.slice(0, cut).replace(/,\s*$/, '');
  return body + stack.reverse().join('');
}

function tryParseJson(text: string): unknown {
  if (!text || !text.trim()) return undefined;
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // 尝试清理标点与尾随逗号
    try {
      return JSON.parse(sanitizeJsonText(trimmed));
    } catch {
      // 尝试补齐被截断的括号
      try {
        const repaired = repairTruncatedJson(sanitizeJsonText(trimmed));
        return repaired ? JSON.parse(repaired) : undefined;
      } catch {
        return undefined;
      }
    }
  }
}

function extractFencedBlocks(text: string): string[] {
  const blocks: string[] = [];
  const pattern = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text)) !== null) {
    const block = match[1].trim();
    if (block) blocks.push(block);
  }

  return blocks;
}

function extractBalancedJsonValues(text: string): string[] {
  const values: string[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    let start = cursor;
    while (start < text.length && text[start] !== '{' && text[start] !== '[') start++;
    if (start >= text.length) break;

    const stack: string[] = [];
    let inString = false;
    let escaped = false;
    let end = -1;

    for (let i = start; i < text.length; i++) {
      const char = text[i];

      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (char === '\\') {
          escaped = true;
        } else if (char === '"') {
          inString = false;
        }
        continue;
      }

      if (char === '"') {
        inString = true;
      } else if (char === '{') {
        stack.push('}');
      } else if (char === '[') {
        stack.push(']');
      } else if (char === '}' || char === ']') {
        if (stack.pop() !== char) break;
        if (!stack.length) {
          end = i;
          break;
        }
      }
    }

    if (end < 0) {
      cursor = start + 1;
      continue;
    }

    values.push(text.slice(start, end + 1));
    cursor = end + 1;
  }

  return values;
}

function parseRawValues(raw: unknown): unknown[] {
  const text = normalizeAiContent(raw);
  if (!text) return [];

  const direct = tryParseJson(text);
  if (direct !== undefined) return [direct];

  const fencedBlocks = extractFencedBlocks(text);
  const sources = fencedBlocks.length ? [...fencedBlocks, text] : [text];
  const candidates = new Set(sources.flatMap(extractBalancedJsonValues));

  const parsed: unknown[] = [];
  for (const candidate of candidates) {
    const value = tryParseJson(candidate);
    if (value !== undefined) parsed.push(value);
  }
  return parsed;
}

function looksLikeResult(value: JsonRecord): boolean {
  return Boolean(asText(value.title) && Array.isArray(value.days));
}

function looksLikeChoice(value: JsonRecord): boolean {
  return Boolean(asText(value.question) && Array.isArray(value.options));
}

function unwrapMessages(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (!isRecord(value)) return [];

  for (const key of ['messages', 'data', 'results']) {
    const nested = value[key];
    if (Array.isArray(nested)) return nested;
    if (isRecord(nested)) return unwrapMessages(nested);
  }

  if (Array.isArray(value.result)) return value.result;
  if (isRecord(value.result)) return [{ type: 'result', payload: value.result }];
  if (value.type !== undefined || looksLikeResult(value) || looksLikeChoice(value)) {
    return [value];
  }

  return [];
}

function parsePayload(value: unknown): JsonRecord | null {
  if (isRecord(value)) return value;
  if (typeof value !== 'string') return null;

  const text = value.trim();
  const direct = tryParseJson(text);
  if (isRecord(direct)) return direct;

  for (const block of extractFencedBlocks(text)) {
    const parsed = tryParseJson(block);
    if (isRecord(parsed)) return parsed;
  }

  return null;
}

function normalizeChoicePayload(payload: JsonRecord): ChoicePayload | null {
  const question = asText(payload.question ?? payload.text);
  if (!question || !Array.isArray(payload.options)) return null;

  const options: ChoiceOption[] = [];
  for (const option of payload.options) {
    if (typeof option === 'string' || typeof option === 'number') {
      const text = asText(option);
      if (text) options.push({ value: text, label: text });
      continue;
    }

    if (!isRecord(option)) continue;
    const value = asText(option.value ?? option.label);
    const label = asText(option.label ?? option.value);
    if (value && label) options.push({ value, label });
  }

  return options.length ? { question, options } : null;
}

function normalizeActivity(value: unknown): ActivityItem | null {
  if (typeof value === 'string' || typeof value === 'number') {
    const name = asText(value);
    return name ? { time: '', name, location: '', duration: '' } : null;
  }

  if (!isRecord(value)) return null;
  const name = asText(value.name ?? value.title);
  if (!name) return null;

  const note = asText(value.note);
  return {
    time: asText(value.time),
    name,
    location: asText(value.location ?? value.address),
    duration: asText(value.duration),
    ...(note ? { note } : {}),
  };
}

function normalizeDayPlan(value: unknown, index: number): DayPlan | null {
  if (!isRecord(value) || !Array.isArray(value.activities)) return null;

  // 保证 day 单调递增且唯一，避免模型返回重复天数导致前端渲染异常
  const parsedDay = asPositiveInt(value.day);
  const day = parsedDay && parsedDay > index + 1 ? parsedDay : index + 1;
  const activities = value.activities
    .map(normalizeActivity)
    .filter((item): item is ActivityItem => item !== null);
  if (!activities.length) return null;

  return {
    day,
    theme: asText(value.theme) || `第 ${day} 天`,
    activities,
  };
}

function normalizeTravelMode(value: unknown): TravelMode | null {
  const text = asText(value).replace(/\s+/g, '');
  if (TRAVEL_MODES.includes(text as TravelMode)) return text as TravelMode;
  if (/自驾|开车|驾车|汽车|租车/.test(text)) return '自驾游';
  if (/公交|地铁|公共交通|打车|高铁|火车|动车|轻轨/.test(text)) return '公共交通';
  if (/骑行|自行车|骑车|单车/.test(text)) return '骑行';
  if (/徒步|步行|走路/.test(text)) return '徒步';
  return null;
}

function normalizeResultPayload(payload: JsonRecord): ResultPayload | null {
  const title = asText(payload.title);
  const rawDays = Array.isArray(payload.days) ? payload.days : [];
  const days = rawDays
    .map(normalizeDayPlan)
    .filter((item): item is DayPlan => item !== null);
  const travelMode = normalizeTravelMode(payload.travelMode);

  if (!title || !days.length || !travelMode) return null;

  const tips = Array.isArray(payload.tips)
    ? payload.tips.map(asText).filter(Boolean)
    : [];

  return {
    title,
    summary: asText(payload.summary),
    totalDays: asPositiveInt(payload.totalDays) ?? days.length,
    travelMode,
    days,
    tips,
  };
}

function normalizeTextPayload(raw: unknown): TextPayload | null {
  if (typeof raw === 'string' && raw.trim()) return { text: raw.trim() };
  if (!isRecord(raw)) return null;

  const text = asText(raw.text ?? raw.question ?? raw.message ?? raw.content);
  return text ? { text } : null;
}

export function normalizeChatMessage(raw: unknown): ChatMessage | null {
  if (!isRecord(raw)) return null;

  const rawType = typeof raw.type === 'string' ? raw.type.trim().toLowerCase() : '';
  const hasPayload = Object.prototype.hasOwnProperty.call(raw, 'payload');
  const rawPayload = hasPayload ? raw.payload : raw;

  if (rawType === 'text') {
    const payload = normalizeTextPayload(rawPayload);
    return payload ? { type: 'text', payload } : null;
  }

  if (rawType === 'choice') {
    const payload = parsePayload(rawPayload);
    const normalized = payload ? normalizeChoicePayload(payload) : null;
    return normalized ? { type: 'choice', payload: normalized } : null;
  }

  if (rawType === 'result') {
    const payload = parsePayload(rawPayload);
    const normalized = payload ? normalizeResultPayload(payload) : null;
    return normalized ? { type: 'result', payload: normalized } : null;
  }

  if (looksLikeResult(raw)) {
    const normalized = normalizeResultPayload(raw);
    return normalized ? { type: 'result', payload: normalized } : null;
  }

  if (looksLikeChoice(raw)) {
    const normalized = normalizeChoicePayload(raw);
    return normalized ? { type: 'choice', payload: normalized } : null;
  }

  const textPayload = normalizeTextPayload(rawPayload);
  return textPayload ? { type: 'text', payload: textPayload } : null;
}

export function parseAiMessages(raw: unknown): ChatMessage[] {
  const parsedValues = parseRawValues(raw);
  const normalized: ChatMessage[] = [];

  for (const value of parsedValues) {
    for (const item of unwrapMessages(value)) {
      const message = normalizeChatMessage(item);
      if (!message) continue;

      if (message.type === 'text' && /^[\[{]/.test(message.payload.text)) {
        const nestedValues = parseRawValues(message.payload.text);
        const nested = nestedValues.flatMap((nestedValue) =>
          unwrapMessages(nestedValue)
            .map(normalizeChatMessage)
            .filter((entry): entry is ChatMessage => entry !== null),
        );
        if (nested.length) {
          normalized.push(...nested);
          continue;
        }
      }

      normalized.push(message);
    }
  }

  // 硬性约束：每次回复最多 1 条 choice，避免多个追问卡片造成连点/并发请求
  let choiceSeen = false;
  return normalized.filter((message) => {
    if (message.type !== 'choice') return true;
    if (choiceSeen) return false;
    choiceSeen = true;
    return true;
  });
}
