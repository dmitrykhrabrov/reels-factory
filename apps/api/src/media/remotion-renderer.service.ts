import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../config';
import {
  type RemotionRenderInput,
  type RemotionRenderResult,
  type RemotionRendererPort,
} from './render-engine.port';

/**
 * Реализация порта Remotion-движка: worker-настройки (бандл/браузер/шрифты/
 * concurrency/sandbox) берутся только из env (`REMOTION_*`). Сама композиция —
 * фиксированный бандл; медиа/тексты — типизированные props из RenderManifest v2.
 */
@Injectable()
export class RemotionRendererService implements RemotionRendererPort {
  readonly engine = 'remotion' as const;

  constructor(private readonly config: AppConfigService) {}

  async render(input: RemotionRenderInput): Promise<RemotionRenderResult> {
    const c = this.config.get();
    // Ленивая загрузка: API-процессу Remotion/Chromium не нужны, пока воркер не
    // взял рендер; S1–S3 endpoints/startup не зависят от тяжёлого движка.
    const { renderRemotionVideo } = await import('@reels/remotion');
    const result = await renderRemotionVideo({
      manifest: input.manifest,
      media: input.media.map((media) => ({
        asset_id: media.asset_id,
        kind: media.kind,
        checksum: media.checksum,
        file_path: media.file_path,
        duration_sec: media.duration_sec,
      })),
      workDir: input.work_dir,
      outputFile: input.output_file,
      timeoutMs: input.timeout_ms,
      traceId: input.trace_id,
      bundleDir: c.REMOTION_BUNDLE_DIR,
      chromiumPath: c.REMOTION_CHROMIUM_PATH,
      fontsDir: c.REMOTION_FONTS_DIR,
      concurrency: c.REMOTION_CONCURRENCY,
      disableSandbox: c.REMOTION_DISABLE_SANDBOX,
    });
    return { video_file: result.videoFile };
  }
}
