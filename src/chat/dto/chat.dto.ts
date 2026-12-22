import { IsArray, IsOptional, IsString, IsNumber, IsIn, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

/**
 * 游玩方式枚举
 */
export const TRAVEL_MODES = ['自驾游', '公共交通', '骑行', '徒步'] as const;
export type TravelMode = (typeof TRAVEL_MODES)[number];

/**
 * 用户提交的出行需求（结构化表单）
 */
export class TripRequirement {
  @IsOptional() @IsString()
  date?: string; // 出行时间，如 "2026-12-24" 或 "下周末"

  @IsOptional() @IsString()
  location?: string; // 目的地城市/地区

  @IsOptional() @IsString()
  departure?: string; // 出发点

  @IsOptional() @IsString()
  destination?: string; // 目的地

  @IsOptional() @IsNumber()
  days?: number; // 游玩天数

  @IsOptional() @IsNumber()
  hoursPerDay?: number; // 每天游玩时长

  @IsOptional() @IsIn(TRAVEL_MODES)
  travelMode?: TravelMode; // 游玩方式
}

/**
 * 前端传给后端的单条消息
 */
export class ChatMessageDto {
  @IsIn(['user', 'assistant'])
  role: 'user' | 'assistant';

  @IsString()
  content: string;
}

/**
 * 路线生成请求
 */
export class GenerateRouteDto {
  @IsOptional() @ValidateNested()
  @Type(() => TripRequirement)
  requirement?: TripRequirement;

  @IsOptional() @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ChatMessageDto)
  history?: ChatMessageDto[];

  @IsOptional() @IsString()
  userInput?: string; // 用户在聊天框的自由输入
}
