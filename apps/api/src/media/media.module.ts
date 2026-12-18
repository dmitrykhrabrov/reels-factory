import { Module } from '@nestjs/common';
import { TemplatesModule } from '../templates/templates.module';
import { DraftsController } from './drafts.controller';
import { DraftsService } from './drafts.service';
import { MusicController } from './music.controller';
import { MusicService } from './music.service';
import { RenderService } from './render.service';

@Module({
  imports: [TemplatesModule],
  controllers: [MusicController, DraftsController],
  providers: [MusicService, DraftsService, RenderService],
  exports: [MusicService, DraftsService, RenderService],
})
export class MediaModule {}
