import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { MediaRagModule } from '../media-rag/media-rag.module';
import { ProfileModule } from '../profile/profile.module';
import { QueueModule } from '../queue/queue.module';
import { StyleProfileModule } from '../style-profile/style-profile.module';
import { TemplatesModule } from '../templates/templates.module';
import { JobPipelineService } from './job.pipeline';
import { JobsController } from './jobs.controller';
import { JobsService } from './jobs.service';

@Module({
  imports: [AiModule, MediaRagModule, ProfileModule, StyleProfileModule, TemplatesModule, QueueModule],
  controllers: [JobsController],
  providers: [JobsService, JobPipelineService],
  exports: [JobsService, JobPipelineService],
})
export class JobsModule {}
