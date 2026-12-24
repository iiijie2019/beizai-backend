import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { GenerateRouteDto, TRAVEL_MODES, TripRequirement } from './dto/chat.dto';
import { buildSystemPrompt, RESPONSE_SCHEMA } from './prompts';
import { ChatMessage, normalizeAiContent, parseAiMessages } from './chat-response';
import { buildTravelInfo, TravelInfoPayload } from './travel-info';
import { extractDestination, extractDestinationFromHistory } from './destination';

export type { ChatMessage } from './chat-response';

const FALLBACK_TEXT = '这次的路线信息我没能整理好，麻烦再说一次想去哪、玩几天，我重新帮你安排～';
const ERROR_TEXT = '背仔熊稍忙，这次没能连上规划服务，请稍等一下再试～';

/** 判定是否属于「接口不支持该 response_format」类错误，需要降级重试 */
function isFormatUnsupported(error: unknown): boolean {
  const err = error as any;
  const message = String(err?.message || err?.error?.message || '');
  const code = String(err?.status || err?.statusCode || err?.code || '');
  return (
    code === '400' ||
    /response_format|json_schema|json_object|unsupported|not supported|invalid_request/i.test(message)
  );
}

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);
  private readonly client: OpenAI;
  private readonly model: string;

  constructor(private readonly config: ConfigService) {
    this.client = new OpenAI({
      apiKey: this.config.get<string>('DEEPSEEK_API_KEY'),
      baseURL: this.config.get<string>('DEEPSEEK_BASE_URL') || 'https://api.deepseek.com/v1',
      timeout: 60_000,
      maxRetries: 1,
    });
    this.model = this.config.get<string>('DEEPSEEK_MODEL') || 'deepseek-flash';
  }

  /**
   * 生成对话消息。
   * 保证永远返回可渲染的 ChatMessage[]，绝不把异常或原始 JSON 抛给前端。
   */
  async generate(dto: GenerateRouteDto): Promise<ChatMessage[]> {
    try {
      return await this.generateSafe(dto);
    } catch (error: any) {
      this.logger.error(`AI 服务调用失败: ${error?.message || error}`);
      return [{ type: 'text', payload: { text: ERROR_TEXT } }];
    }
  }

  private async generateSafe(dto: GenerateRouteDto): Promise<ChatMessage[]> {
    const r = dto.requirement;
    // 目的地优先级：已确认的结构化字段 > 当前自由输入 > 历史对话
    // 防止多轮选择把首句提到的目的地挤出上下文后被重复追问
    const destination =
      r?.destination ||
      r?.location ||
      extractDestination(dto.userInput) ||
      extractDestinationFromHistory(dto.history) ||
      '';
    // 先查询出行参考信息（含天气，超时 4s 自动降级），再注入 AI 上下文
    // 日期优先取结构化选择，其次从用户自由输入中解析
    const travelInfo = await buildTravelInfo(r?.date || dto.userInput, destination, r?.days);

    // 对接新版 prompts：注入日期、已确认槽位与实时出行参考信息
    const systemPrompt = buildSystemPrompt({
      knownSlots: this.buildKnownSlots(r, destination, dto.userInput),
      referenceInfo: travelInfo?.summaryLines?.join('\n'),
    });

    const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
      { role: 'system', content: systemPrompt },
      ...(dto.history || []).map((h) => ({ role: h.role as 'user' | 'assistant', content: h.content })),
      { role: 'user', content: this.buildUserContent(dto, destination) },
    ];

    const raw = await this.callWithFallback(messages);
    if (!raw) {
      return [{ type: 'text', payload: { text: ERROR_TEXT } }];
    }

    const parsed = parseAiMessages(raw);
    if (parsed.length) {
      // 模型偶尔声称"信息已齐全"却只回一句开场白，补一次强制输出 result 的重试
      if (this.needsResultRetry(parsed, dto)) {
        const retryMessages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
          {
            role: 'system',
            content: `${systemPrompt}\n\n# 特别要求\n上一次回复只给了开场白，漏掉了路线。本次必须在 messages 中同时输出 1 条 text 开场白和 1 条完整 result（含 title、summary、totalDays、travelMode、days、tips）。`,
          },
          ...messages.slice(1),
        ];
        const retryRaw = await this.callWithFallback(retryMessages);
        if (retryRaw) {
          const retryParsed = parseAiMessages(retryRaw);
          if (retryParsed.some((m) => m.type === 'result')) {
            return this.withTravelInfo(retryParsed, travelInfo);
          }
        }
      }
      return this.withTravelInfo(parsed, travelInfo);
    }

    // 输出较长或被字段校验拦掉时，要求模型精简重试一次，尽量救回完整路线
    if (raw.length > 800) {
      this.logger.warn('输出可能被截断或字段不合规，尝试精简重试一次');
      const retryMessages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
        { role: 'system', content: `${systemPrompt}\n\n# 特别要求\n上次回复太长被截断，本次务必大幅精简：每天最多 3 个活动，备注可省略，总字数控制在 1200 字以内。` },
        ...messages.slice(1),
      ];
      const retryRaw = await this.callWithFallback(retryMessages);
      if (retryRaw) {
        const retryParsed = parseAiMessages(retryRaw);
        if (retryParsed.length) return this.withTravelInfo(retryParsed, travelInfo);
      }
    }

    // 最后兜底：若模型输出的是自然语言而非 JSON，直接当聊天气泡展示；否则给友好提示
    const friendly = this.extractPlainText(raw);
    if (friendly) return [{ type: 'text', payload: { text: friendly } }];

    this.logger.warn(`消息解析失败，已降级为提示语。原始内容前 1200 字: ${raw.slice(0, 1200)}`);
    return [{ type: 'text', payload: { text: FALLBACK_TEXT } }];
  }

  /** 判断是否属于「信息已齐全却只回了纯文本」的漏出路线场景 */
  private needsResultRetry(parsed: ChatMessage[], dto: GenerateRouteDto): boolean {
    if (parsed.length !== 1 || parsed[0].type !== 'text') return false;
    const text = parsed[0].payload.text;
    const r = dto.requirement;
    const hasCore = Boolean((r?.destination || r?.location) && r?.days && r?.travelMode);
    const claimsDone = /信息齐全|已齐全|安排好|已安排|路线已|行程已|信息都|规划好|按.{0,20}安排|ready|arranged|planned/i.test(text);
    return hasCore || claimsDone;
  }

  /** 生成完整路线时，附带系统查询到的出行参考信息卡片（跟随 result 一起出现） */
  private withTravelInfo(messages: ChatMessage[], info: TravelInfoPayload | null): ChatMessage[] {
    if (!info || !messages.some((m) => m.type === 'result')) return messages;
    const out: ChatMessage[] = [];
    let inserted = false;
    for (const m of messages) {
      if (!inserted && m.type === 'result') {
        out.push({ type: 'info', payload: info });
        inserted = true;
      }
      out.push(m);
    }
    return out;
  }

  /**
   * 结构化输出三级降级：
   *  1. json_schema (strict) —— 最强约束，锁定 {"messages":[{type,payload}]}
   *  2. json_object          —— 兼容仅支持 JSON 模式的模型
   *  3. 不传 response_format —— 兼容完全不支持该参数的接口，靠 prompt + 解析兜底
   */
  private async callWithFallback(
    messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
  ): Promise<string | null> {
    const modes: Array<OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming['response_format']> = [
      { type: 'json_schema', json_schema: { name: 'beizai_reply', strict: true, schema: RESPONSE_SCHEMA } },
      { type: 'json_object' },
      undefined,
    ];

    for (let i = 0; i < modes.length; i++) {
      try {
        this.logger.log(`调用 DeepSeek (${this.model})，格式模式 ${i + 1}/${modes.length}`);
        const params: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming = {
          model: this.model,
          messages,
          temperature: 0.2,
          max_tokens: 8192,
        };
        if (modes[i]) params.response_format = modes[i];

        const response = await this.client.chat.completions.create(params);
        return normalizeAiContent(response.choices[0]?.message?.content);
      } catch (error: any) {
        if (i < modes.length - 1 && isFormatUnsupported(error)) {
          this.logger.warn(`格式模式 ${i + 1} 不被支持，自动降级: ${String(error?.message || error).slice(0, 180)}`);
          continue;
        }
        throw error;
      }
    }
    return null;
  }

  /**
   * 只在原始输出明显是自然语言（非 JSON 残片）时才作为文本展示，
   * 避免把半截 JSON 或结构化 JSON 字符串直接丢给用户。
   */
  private extractPlainText(raw: string): string | null {
    const text = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    if (!text || text.length < 2) return null;
    if (/^[\[{]/.test(text) || /"[a-zA-Z_]+"\s*:/.test(text)) return null;
    if (/[{}[\]]/.test(text) && text.length > 120) return null;
    return text.slice(0, 500);
  }

  /**
   * 将 TripRequirement 与本轮输入映射为新提示词的槽位名，
   * 注入「已确认槽位」防止模型重复追问（参考信息已由 buildSystemPrompt 注入，不再重复拼接）。
   */
  private buildKnownSlots(
    r: TripRequirement | undefined,
    destination: string,
    userInput?: string,
  ): Record<string, unknown> {
    const slots: Record<string, unknown> = {};
    if (destination) slots.destination = destination;
    if (r?.date) slots.timeWindow = r.date;
    if (r?.days) slots.days = r.days;
    if (r?.travelMode) slots.travelMode = r.travelMode;
    if (r?.hoursPerDay) slots.dailyHours = `${r.hoursPerDay}小时`;

    const input = userInput || '';
    if (!slots.days) {
      const m = input.match(/(\d{1,2})\s*天(?:\d{1,2}\s*晚)?/);
      if (m) slots.days = Number(m[1]);
    }
    if (!slots.timeWindow) {
      const m = input.match(/今天|明天|后天|周末|下周|元旦|新年|春节|过年|除夕|清明|五一|劳动节|端午|中秋|国庆|十一|假期|\d{1,2}月\d{1,2}日|\d{4}-\d{1,2}-\d{1,2}/);
      if (m) slots.timeWindow = m[0];
    }
    if (!slots.dailyHours) {
      const m = input.match(/(\d{1,2}(?:[-~～至]\d{1,2})?)\s*小时/);
      if (m) slots.dailyHours = `${m[1]}小时`;
    }
    if (!slots.travelMode) {
      const mode = TRAVEL_MODES.find((item) => input.includes(item));
      if (mode) slots.travelMode = mode;
    }
    return slots;
  }

  private buildUserContent(dto: GenerateRouteDto, destination: string): string {
    const r = dto.requirement;
    const parts: string[] = [];

    if (destination && !r?.destination && !r?.location) {
      parts.push('对话中已确认的目的地（禁止再次追问）：', `- 目的地: ${destination}`);
    }

    if (r) {
      const fields: [string, any][] = [
        ['出行时间', r.date],
        ['地点/城市', r.location],
        ['出发点', r.departure],
        ['目的地', r.destination],
        ['游玩天数', r.days],
        ['每天游玩时长', r.hoursPerDay ? `${r.hoursPerDay}小时` : undefined],
        ['游玩方式', r.travelMode],
      ];
      const filled = fields.filter(([, v]) => v !== undefined && v !== null && v !== '');
      if (filled.length) {
        parts.push('用户已填写的信息：');
        for (const [k, v] of filled) parts.push(`- ${k}: ${v}`);
      }
    }

    if (dto.userInput) parts.push(`用户补充说：${dto.userInput}`);
    if (!parts.length) parts.push('用户还没提供任何信息，请友好地引导他补充出行需求。');

    return parts.join('\n');
  }
}
