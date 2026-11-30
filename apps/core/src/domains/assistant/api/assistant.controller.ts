import { Body, Controller, Get, Headers, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../platform/auth/current-user.decorator';
import type { SessionUser } from '../../../platform/auth/auth.service';
import { assertAdmin, assertControl } from '../../../platform/http/control-guard';
import { AssistantInstructions, AssistantModel, AssistantStatus, UpdateInstructionsRequest } from '../domain/assistant.dto';
import { InstructionsStore } from '../infrastructure/instructions.store';
import { OllamaClient } from '../infrastructure/ollama.client';

/**
 * Domain "assistant": language models on the Pi through the host's Ollama
 * (ASSISTANT_OLLAMA_URL), for every account. The chat itself streams over
 * Socket.IO /assistant (assistant.events.ts). Models are added on the host
 * with `ollama pull <model>`; only those there are listed.
 */
@ApiTags('assistant')
@Controller('api/assistant')
export class AssistantController {
  constructor(
    private readonly ollama: OllamaClient,
    private readonly instructions: InstructionsStore,
  ) {}

  /** What admins tell the Assistant about this outpost (admins only). */
  @Get('instructions')
  getInstructions(@CurrentUser() user: SessionUser | undefined): AssistantInstructions {
    assertAdmin(user);
    return this.instructions.get();
  }

  /** Change them; they apply to the next question (admins only). */
  @Put('instructions')
  setInstructions(
    @Body() body: UpdateInstructionsRequest,
    @Headers('x-pi-monitor') pm: string | undefined,
    @CurrentUser() user: SessionUser | undefined,
  ): Promise<AssistantInstructions> {
    assertControl(pm, user);
    return this.instructions.set(body.text, user!.username);
  }

  /** The models on the Pi, by name. */
  @Get('models')
  models(): Promise<AssistantModel[]> {
    return this.ollama.models();
  }

  /** Ollama's version, the number of models and the one in memory. */
  @Get('status')
  async status(): Promise<AssistantStatus> {
    const [version, models, loaded] = await Promise.all([this.ollama.version(), this.ollama.models(), this.ollama.loaded().catch(() => null)]);
    return { version, models: models.length, loaded };
  }
}
