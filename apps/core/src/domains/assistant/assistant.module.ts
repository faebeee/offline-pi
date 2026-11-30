import { Module } from '@nestjs/common';
import { BoardModule } from '../board/board.module';
import { InfoModule } from '../info/info.module';
import { MissionsModule } from '../missions/missions.module';
import { SuppliesModule } from '../supplies/supplies.module';
import { ContextService } from './application/context.service';
import { InstructionsStore } from './infrastructure/instructions.store';
import { AssistantController } from './api/assistant.controller';
import { ChatService } from './application/chat.service';
import { AssistantEvents } from './assistant.events';
import { OllamaClient } from './infrastructure/ollama.client';

/** Domain "assistant": language models through the host's Ollama (ASSISTANT_OLLAMA_URL; hidden while unset). */
@Module({
  imports: [InfoModule, BoardModule, SuppliesModule, MissionsModule],
  controllers: [AssistantController],
  providers: [OllamaClient, InstructionsStore, ContextService, ChatService, AssistantEvents],
})
export class AssistantModule {}
