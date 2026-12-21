import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { AssistantModule } from '../assistant/assistant.module';
import { JobsModule } from '../jobs/jobs.module';
import { MediaModule } from '../media/media.module';
import { QueueModule } from '../queue/queue.module';
import { RagModule } from '../rag/rag.module';
import { WorkerService } from './worker.service';

@Module({
  imports: [AiModule, JobsModule, QueueModule, RagModule, AssistantModule, MediaModule],
  providers: [WorkerService],
  exports: [WorkerService],
})
export class WorkersModule {}
