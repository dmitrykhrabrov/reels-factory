import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface MediaProbeResult {
  durationSec: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  hasAudio: boolean;
  formatName: string | null;
}

export class FfprobeUnavailableError extends Error {
  constructor(message = 'ffprobe недоступен') {
    super(message);
    this.name = 'FfprobeUnavailableError';
  }
}

export class MediaProbeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MediaProbeError';
  }
}

function parseFps(value: unknown): number | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const [num, den] = value.split('/');
  const n = Number(num);
  const d = den === undefined ? 1 : Number(den);
  if (!Number.isFinite(n) || !Number.isFinite(d) || d === 0) return null;
  return Math.round((n / d) * 1000) / 1000;
}

/**
 * Запускает ffprobe без pipe-каналов: stdout пишется во временный файл.
 * Это надёжнее для длинных ответов и работает в средах, где pipe к дочернему
 * процессу недоступен; временный каталог удаляется в любом исходе.
 */
export function probeMedia(filePath: string, ffprobePath: string, timeoutMs = 20_000): Promise<MediaProbeResult> {
  return new Promise((resolve, reject) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reels-probe-'));
    const outPath = path.join(tmpDir, 'ffprobe.json');
    let outFd: number;
    try {
      outFd = fs.openSync(outPath, 'w');
    } catch {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      reject(new MediaProbeError('ffprobe: не удалось подготовить временный файл'));
      return;
    }
    let settled = false;
    let timedOut = false;
    const timerRef: { id?: NodeJS.Timeout } = {};
    const cleanup = (): void => {
      if (timerRef.id) clearTimeout(timerRef.id);
      try {
        fs.closeSync(outFd);
      } catch {
        // descriptor already closed
      }
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup errors
      }
    };
    const finish = (action: () => void): void => {
      if (settled) return;
      settled = true;
      cleanup();
      action();
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(
        ffprobePath,
        ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath],
        { stdio: ['ignore', outFd, 'ignore'], windowsHide: true },
      );
    } catch {
      finish(() => reject(new FfprobeUnavailableError()));
      return;
    }
    timerRef.id = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore kill errors
      }
      finish(() => reject(new MediaProbeError('ffprobe превысил таймаут')));
    }, Math.max(500, timeoutMs));
    timerRef.id.unref?.();
    child.on('error', (error) => {
      const code = (error as NodeJS.ErrnoException).code;
      finish(() => {
        if (code === 'ENOENT') reject(new FfprobeUnavailableError());
        else reject(new MediaProbeError('ffprobe недоступен'));
      });
    });
    child.on('exit', (code, signal) => {
      if (timedOut || signal) {
        finish(() => reject(new MediaProbeError('ffprobe превысил таймаут')));
        return;
      }
      if (code !== 0) {
        finish(() => reject(new MediaProbeError('ffprobe не смог прочитать файл')));
        return;
      }
      let stdout: string;
      try {
        stdout = fs.readFileSync(outPath, 'utf8');
      } catch {
        finish(() => reject(new MediaProbeError('ffprobe: не удалось прочитать ответ')));
        return;
      }
      try {
        const parsed = JSON.parse(stdout) as {
          format?: { duration?: string; format_name?: string };
          streams?: Array<{
            codec_type?: string;
            codec_name?: string;
            width?: number;
            height?: number;
            r_frame_rate?: string;
            avg_frame_rate?: string;
            duration?: string;
          }>;
        };
        const streams = parsed.streams ?? [];
        const video = streams.find((s) => s.codec_type === 'video');
        const audio = streams.find((s) => s.codec_type === 'audio');
        const duration = Number(parsed.format?.duration ?? video?.duration ?? audio?.duration);
        finish(() =>
          resolve({
            durationSec: Number.isFinite(duration) && duration > 0 ? duration : null,
            width: typeof video?.width === 'number' ? video.width : null,
            height: typeof video?.height === 'number' ? video.height : null,
            fps: parseFps(video?.r_frame_rate ?? video?.avg_frame_rate),
            videoCodec: typeof video?.codec_name === 'string' ? video.codec_name : null,
            audioCodec: typeof audio?.codec_name === 'string' ? audio.codec_name : null,
            hasAudio: Boolean(audio),
            formatName: typeof parsed.format?.format_name === 'string' ? parsed.format.format_name : null,
          }),
        );
      } catch {
        finish(() => reject(new MediaProbeError('Некорректный ответ ffprobe')));
      }
    });
  });
}
