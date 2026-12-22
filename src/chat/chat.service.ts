import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { GenerateRouteDto } from './dto/chat.dto';
import { SYSTEM_PROMPT } from './prompts';

export interface ChatMessage {
  type: 'text' | 'choice' | 'result';
  payload: any;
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
    });
    this.model = this.config.get<string>('DEEPSEEK_MODEL') || 'deepseek-flash';
  }

  async generate(dto: GenerateRouteDto): Promise<ChatMessage[]> {
    const userContent = this.buildUserContent(dto);

    const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
      { role: 'system', content: SYSTEM_PROMPT },
    ];

    // 拼接历史对话（只取 text 类型的纯文本，避免 structured payload 干扰）
    for (const h of dto.history || []) {
      messages.push({ role: h.role, content: h.content });
    }
    messages.push({ role: 'user', content: userContent });

    this.logger.log(`调用 DeepSeek (${this.model}) 生成路线...`);

    const response = await this.client.chat.completions.create({
      model: this.model,
      messages,
      temperature: 0.7,
      max_tokens: 4000,
      // 不使用 response_format:json_object —— 它要求顶层是对象，
      // 与本 prompt 要求的顶层数组冲突，会导致模型偶发返回包裹对象或格式异常。
    });

    const raw = response.choices[0]?.message?.content || '[]';
    return this.parseMessages(raw);
  }

  private buildUserContent(dto: GenerateRouteDto): string {
    const r = dto.requirement;
    const parts: string[] = [];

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

    if (dto.userInput) {
      parts.push(`用户补充说：${dto.userInput}`);
    }

    if (!parts.length) parts.push('用户还没提供任何信息，请友好地引导他填写出行需求。');

    return parts.join('\n');
  }

  /**
   * 解析 AI 返回的 JSON。
   * 兼容多种形态：
   *  1. 直接数组 [...]
   *  2. 包裹对象 {"messages": [...]} / {"result": [...]} / {"data": [...]}
   *  3. 带 ```json 代码块或前后说明文字
   *  4. 消息 payload 是 JSON 字符串（二次编码）
   * 降级时绝不把原始 JSON 暴露给用户。
   */
  private parseMessages(raw: string): ChatMessage[] {
    let cleaned = (raw || '').trim();
    // 去掉 markdown 代码块
    if (cleaned.startsWith('```')) {
      cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    }

    // 提取字符串中最外层的 JSON（兼容前后夹带说明文字）
    const extracted = this.extractJson(cleaned);
    let arr: any[] = [];

    if (extracted) {
      try {
        const parsed = JSON.parse(extracted);
        if (Array.isArray(parsed)) {
          arr = parsed;
        } else if (parsed && typeof parsed === 'object') {
          // 常见包裹键
          const wrapped = parsed.messages ?? parsed.data ?? parsed.result ?? parsed.results;
          if (Array.isArray(wrapped)) {
            arr = wrapped;
          } else if (parsed.type && parsed.payload) {
            arr = [parsed];
          }
        }
      } catch {
        // 解析失败继续走降级
      }
    }

    // 归一化每条消息，处理二次编码的 payload
    const valid: ChatMessage[] = [];
    for (const m of arr) {
      if (!m || typeof m !== 'object') continue;
      let type = String(m.type || '').toLowerCase();
      let payload = m.payload;
      // payload 若是字符串，尝试再解析一次
      if (typeof payload === 'string') {
        try { payload = JSON.parse(payload); } catch { payload = { text: payload }; }
      }
      if (!payload || typeof payload !== 'object') continue;
      // 未知类型按 text 处理，取常见文本字段
      if (!['text', 'choice', 'result'].includes(type)) {
        type = 'text';
        payload = { text: payload.text ?? payload.question ?? payload.message ?? JSON.stringify(payload) };
      }
      // text 类型保证有 text 字段，且不是一整段 JSON
      if (type === 'text') {
        let text = String(payload.text ?? '');
        if (this.looksLikeJson(text)) {
          const inner = this.tryParseTextMessage(text);
          text = inner || '（收到一条无法解析的消息，请重试）';
        }
        if (!text) continue;
        payload = { text };
      }
      // choice 类型保证字段完整
      if (type === 'choice') {
        const question = String(payload.question ?? payload.text ?? '请补充以下信息');
        const options = Array.isArray(payload.options)
          ? payload.options
              .filter((o: any) => o && (o.value !== undefined || o.label !== undefined))
              .map((o: any) => ({
                value: String(o.value ?? o.label ?? ''),
                label: String(o.label ?? o.value ?? ''),
              }))
          : [];
        if (!options.length) continue;
        payload = { question, options };
      }
      valid.push({ type: type as ChatMessage['type'], payload });
    }

    if (valid.length) return valid;

    // 降级：给一句友好提示，绝不把原始 JSON 展示给用户
    this.logger.warn(`消息解析失败，已降级为提示语。原始内容前 200 字: ${cleaned.slice(0, 200)}`);
    return [{ type: 'text', payload: { text: '抱歉，这次的路线信息格式有点乱，我没能整理好。请再说一次你的出行需求，我来重新规划～' } }];
  }

  /** 从字符串中截取最外层的 JSON（数组或对象） */
  private extractJson(s: string): string | null {
    const firstArr = s.indexOf('[');
    const firstObj = s.indexOf('{');
    let start = -1;
    let open = '';
    let close = '';
    if (firstArr >= 0 && (firstObj < 0 || firstArr < firstObj)) {
      start = firstArr; open = '['; close = ']';
    } else if (firstObj >= 0) {
      start = firstObj; open = '{'; close = '}';
    }
    if (start < 0) return null;
    // 从后往前找匹配的闭合符，取最长的一段
    const end = s.lastIndexOf(close);
    if (end <= start) return null;
    return s.slice(start, end + 1);
  }

  /** 判断文本是否整体是一段 JSON */
  private looksLikeJson(text: string): boolean {
    const t = text.trim();
    return (t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'));
  }

  /** 尝试把形如 JSON 的文本还原成可读文字 */
  private tryParseTextMessage(text: string): string | null {
    try {
      const p = JSON.parse(text);
      if (p && typeof p === 'object') {
        // 是单条消息对象
        if (p.type === 'text' && p.payload?.text) return String(p.payload.text);
        if (p.question) return String(p.question);
        if (p.text) return String(p.text);
      }
    } catch {
      return null;
    }
    return null;
  }
}
