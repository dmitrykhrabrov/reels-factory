import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { RagChatService } from './rag-chat.service';
import { RagController } from './rag.controller';
import { RagEventsService } from './rag-events.service';
import { RagIndexService } from './rag-index.service';
import { RagSearchService } from './rag-search.service';
import { RagService } from './rag.service';

@Module({
  imports: [AiModule],
  controllers: [RagController],
  providers: [RagService, RagSearchService, RagIndexService, RagChatService, RagEventsService],
  exports: [RagService, RagSearchService, RagIndexService, RagChatService, RagEventsService],
})
export class RagModule {}
