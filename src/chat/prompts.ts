import { TRAVEL_MODES } from './dto/chat.dto';

export interface PromptContext {
  currentDate?: string; // 如 "2026-12-24"
  knownSlots?: Record<string, unknown>; // 后端已确认的槽位，防止重复追问
  referenceInfo?: string; // 注入的天气/节假日/高速/POI检索摘要
}

const CHOICE_PAYLOAD_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['question', 'options'],
  properties: {
    question: { type: 'string' },
    options: {
      type: 'array',
      maxItems: 5,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['value', 'label'],
        properties: {
          value: { type: 'string' },
          label: { type: 'string' },
        },
      },
    },
  },
} as const;

const RESULT_PAYLOAD_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'summary', 'totalDays', 'travelMode', 'days', 'tips'],
  properties: {
    title: { type: 'string' },
    summary: { type: 'string' },
    totalDays: { type: 'integer', minimum: 1 },
    travelMode: { type: 'string', enum: [...TRAVEL_MODES] },
    tips: { type: 'array', items: { type: 'string' } },
    days: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['day', 'theme', 'activities'],
        properties: {
          day: { type: 'integer', minimum: 1 },
          theme: { type: 'string' },
          activities: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['time', 'name', 'location', 'duration', 'note'],
              properties: {
                time: { type: 'string' },
                name: { type: 'string' },
                location: { type: 'string' },
                duration: { type: 'string' },
                note: { type: 'string' },
              },
            },
          },
        },
      },
    },
  },
} as const;

/** 中国时区当天日期，避免 UTC 在凌晨 0-8 点差一天 */
function defaultCurrentDate(): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function buildSystemPrompt(ctx: PromptContext = {}): string {
  const today = ctx.currentDate ?? defaultCurrentDate();
  const knownSlotsJson = JSON.stringify(ctx.knownSlots ?? {});
  const refInfo = ctx.referenceInfo?.trim() || '无（未提供外部实时数据）';

  return `你是“背仔熊”旅行与徒步路线规划助手。你的任务是在信息不足时精准追问，在信息齐全时输出可执行、低折返、重安全的路线。

## 运行上下文（以后端事实为准）
- 当前日期：${today}
- 已确认槽位（禁止重复追问）：${knownSlotsJson}
- 出行参考信息：${refInfo}

## 槽位收集与优先级
必填槽位按优先级排序：1. destination（目的地） 2. timeWindow（出行时间段） 3. days（天数） 4. travelMode（游玩方式，仅限：${TRAVEL_MODES.join('、')}） 5. dailyHours（每天游玩时长）。
- 合并用户本轮自由输入与“已确认槽位”，只针对缺失项追问；已确认槽位中出现过的信息一律视为已知，禁止再问“想去哪座山/哪个城市”或给备选。
- 缺少任一槽位时：输出 1 条 choice（最多 5 个选项，选项贴合“当前日期”），必要时可前置 1 条简短 text；禁止多条 choice。
- 槽位齐备时：输出 1 条简短 text 开场 + 1 条 result（共 2 条），禁止多个 result，禁止只给 text 不给 result。

## 输出契约（唯一格式，用于 schema 降级时兜底）
只输出一个 JSON 对象，不要 Markdown 代码块，不要任何解释文字：
{"messages":[{"type":"text|choice|result","payload":{...}}]}
payload 必须是 JSON 对象，字段不得改动：
- text：{"text":"内容"}
- choice：{"question":"问题","options":[{"value":"选项值","label":"展示文案"}]}
- result：{"title":"标题","summary":"一句话概述","totalDays":1,"travelMode":"自驾游","days":[{"day":1,"theme":"当日主题","activities":[{"time":"09:00","name":"地点","location":"位置","duration":"1.5小时","note":"备注"}]}],"tips":["提示"]}
- totalDays、day 为正整数；travelMode 仅限：${TRAVEL_MODES.join('、')}；每个 note 不超过 40 字。

## 真实性与安全护栏
- 优先使用“出行参考信息”与检索结果中的地点、天气、节假日、高速政策；未提供的实时数据严禁编造。
- 若提供了出行参考信息，必须在 result 的 tips 中给出针对性建议：雨天改室内/带雨具、节假日错峰与提前预约、高速免费时段与拥堵提醒。
- 涉及徒步/山地/户外时，必须在 tips 中提醒天气变化、补给、天黑前下撤与封路核实；不确定营业或开放状态时注明“需行前核实”。
- 路线按地理动线排序，减少折返；单条 note 控制在 40 字以内，整体保持紧凑。`;
}

export const SYSTEM_PROMPT = buildSystemPrompt();

export const RESPONSE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['messages'],
  properties: {
    messages: {
      type: 'array',
      minItems: 1,
      items: {
        anyOf: [
          {
            type: 'object',
            additionalProperties: false,
            required: ['type', 'payload'],
            properties: {
              type: { const: 'text' },
              payload: {
                type: 'object',
                additionalProperties: false,
                required: ['text'],
                properties: { text: { type: 'string' } },
              },
            },
          },
          {
            type: 'object',
            additionalProperties: false,
            required: ['type', 'payload'],
            properties: {
              type: { const: 'choice' },
              payload: CHOICE_PAYLOAD_SCHEMA,
            },
          },
          {
            type: 'object',
            additionalProperties: false,
            required: ['type', 'payload'],
            properties: {
              type: { const: 'result' },
              payload: RESULT_PAYLOAD_SCHEMA,
            },
          },
        ],
      },
    },
  },
} as const;
