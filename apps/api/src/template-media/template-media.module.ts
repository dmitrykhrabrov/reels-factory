import { Module } from '@nestjs/common';
import { TemplateMediaController } from './template-media.controller';
import { TemplateMediaService } from './template-media.service';

@Module({
  controllers: [TemplateMediaController],
  providers: [TemplateMediaService],
  exports: [TemplateMediaService],
})
export class TemplateMediaModule {}
