import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { JobsModule } from '../jobs/jobs.module';
import { MediaRagModule } from '../media-rag/media-rag.module';
import { ProfileModule } from '../profile/profile.module';
import { RagModule } from '../rag/rag.module';
import { StyleProfileModule } from '../style-profile/style-profile.module';
import { TemplatesModule } from '../templates/templates.module';
import { AssistantController } from './assistant.controller';
import { AssistantPendingService } from './assistant-pending.service';
import { AssistantService } from './assistant.service';
import { ToolRegistry } from './tool-registry.service';

@Module({
  imports: [AiModule, JobsModule, MediaRagModule, ProfileModule, RagModule, StyleProfileModule, TemplatesModule],
  controllers: [AssistantController],
  providers: [AssistantService, ToolRegistry, AssistantPendingService],
  exports: [AssistantService, AssistantPendingService],
})
export class AssistantModule {}
