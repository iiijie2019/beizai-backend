import { Body, Controller, Post, Get } from '@nestjs/common';
import { ChatService } from './chat.service';
import type { ChatMessage } from './chat-response';
import { GenerateRouteDto } from './dto/chat.dto';

@Controller()
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  @Get()
  root() {
    return {
      code: 0,
      message: '背仔熊后端服务已启动',
      endpoints: ['GET /api/chat/health', 'POST /api/chat/route'],
    };
  }

  @Post('api/chat/route')
  async generateRoute(@Body() dto: GenerateRouteDto): Promise<{ code: number; data: ChatMessage[] }> {
    const messages = await this.chatService.generate(dto);
    return { code: 0, data: messages };
  }

  @Get('api/chat/health')
  health() {
    return { code: 0, message: '背仔熊后端服务正常', time: new Date().toISOString() };
  }
}
