import { Module } from '@nestjs/common';
import { TemplateMediaModule } from '../template-media/template-media.module';
import { TemplatesModule } from '../templates/templates.module';
import { DraftsController } from './drafts.controller';
import { DraftsService } from './drafts.service';
import { MusicController } from './music.controller';
import { MusicService } from './music.service';
import { RemotionRendererService } from './remotion-renderer.service';
import { REMOTION_RENDERER } from './render-engine.port';
import { RenderService } from './render.service';

@Module({
  imports: [TemplatesModule, TemplateMediaModule],
  controllers: [MusicController, DraftsController],
  providers: [
    MusicService,
    DraftsService,
    RemotionRendererService,
    { provide: REMOTION_RENDERER, useExisting: RemotionRendererService },
    RenderService,
  ],
  exports: [MusicService, DraftsService, RenderService],
})
export class MediaModule {}
