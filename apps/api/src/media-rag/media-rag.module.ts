import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { MediaLibraryController, MediaStoryboardAssetsController } from './media-library.controller';
import { MediaLibraryService } from './media-library.service';
import { MediaSearchService } from './media-search.service';
import { StoryboardToolsService } from './storyboard-tools.service';

/**
 * Media-RAG (ADR-025): общий in-process модуль-библиотека поиска и owner-контура
 * медиа-библиотеки. Используется API (assistant-чат, owner API) и worker
 * (storyboard-этап) без внутреннего HTTP-хопа и без MCP-сервера.
 */
@Module({
  imports: [AiModule],
  controllers: [MediaLibraryController, MediaStoryboardAssetsController],
  providers: [MediaLibraryService, MediaSearchService, StoryboardToolsService],
  exports: [MediaLibraryService, MediaSearchService, StoryboardToolsService],
})
export class MediaRagModule {}
