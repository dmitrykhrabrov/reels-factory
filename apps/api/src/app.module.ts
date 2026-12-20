import { Module } from '@nestjs/common';
import { AiModule } from './ai/ai.module';
import { AssistantModule } from './assistant/assistant.module';
import { AuthModule } from './auth/auth.module';
import { ConfigModule } from './config.module';
import { DatabaseModule } from './database/database.module';
import { EventsModule } from './events/events.module';
import { HealthModule } from './health/health.module';
import { JobsModule } from './jobs/jobs.module';
import { MediaModule } from './media/media.module';
import { MediaRagModule } from './media-rag/media-rag.module';
import { MetricsModule } from './metrics/metrics.module';
import { MonitoringModule } from './monitoring/monitoring.module';
import { ProfileModule } from './profile/profile.module';
import { QueueModule } from './queue/queue.module';
import { RagModule } from './rag/rag.module';
import { StorageModule } from './storage/storage.module';
import { StyleProfileModule } from './style-profile/style-profile.module';
import { TemplateMediaModule } from './template-media/template-media.module';
import { TemplatesModule } from './templates/templates.module';
import { WorkersModule } from './workers/workers.module';

@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    EventsModule,
    QueueModule,
    StorageModule,
    AuthModule,
    AiModule,
    ProfileModule,
    StyleProfileModule,
    TemplateMediaModule,
    TemplatesModule,
    JobsModule,
    MediaModule,
    MediaRagModule,
    RagModule,
    AssistantModule,
    MetricsModule,
    MonitoringModule,
    HealthModule,
    WorkersModule,
  ],
})
export class AppModule {}
