import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { RagController } from './rag.controller';
import { RagEventsService } from './rag-events.service';
import { RagIndexService } from './rag-index.service';
import { RagSearchService } from './rag-search.service';
import { RagService } from './rag.service';

@Module({
  imports: [AiModule],
  controllers: [RagController],
  providers: [RagService, RagSearchService, RagIndexService, RagEventsService],
  exports: [RagService, RagSearchService, RagIndexService, RagEventsService],
})
export class RagModule {}
