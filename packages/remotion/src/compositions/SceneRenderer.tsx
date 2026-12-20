import type { CSSProperties, ReactNode } from 'react';
import {
  AbsoluteFill,
  Img,
  Loop,
  OffthreadVideo,
  Sequence,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import {
  hexToRgba,
  kenBurnsTransform,
  textAppearance,
  timelineProgress,
  transitionProgress,
  transitionStyle,
} from '../layout';
import type {
  RenderCompositionProps,
  RenderMediaSegment,
  RenderScene,
  RenderTextSpec,
} from '../types';
import { FontGate } from './FontGate';

/** Текст на подложке/скриме; строки уже перенесены design-code.v1/v2, обрезки нет. */
function TextLayer({ text, sceneDurationFrames }: { text: RenderTextSpec; sceneDurationFrames: number }): ReactNode {
  const frame = useCurrentFrame();
  const { opacity, translateY } = textAppearance(frame, sceneDurationFrames);
  const zone = text.zone;
  const container: CSSProperties = {
    position: 'absolute',
    left: zone.x,
    top: zone.y,
    width: zone.width,
    height: zone.height,
    display: 'flex',
    flexDirection: 'column',
    justifyContent: text.align,
    alignItems: 'center',
    boxSizing: 'border-box',
  };
  const box: CSSProperties = {
    ...(text.plate
      ? {
          backgroundColor: hexToRgba(text.plate.color, text.plate.opacity),
          padding: text.plate_padding_px,
        }
      : {}),
    maxWidth: zone.width,
    ...(text.list ? { width: '100%' } : {}),
    boxSizing: 'border-box',
    color: text.color,
    fontFamily: `"${text.font_family}"`,
    fontSize: text.font_size_px,
    fontWeight: text.font_weight,
    lineHeight: text.line_height,
    textAlign: text.list ? 'left' : 'center',
    // design-code версии манифеста уже перенёс строки с консервативным запасом;
    // pre-wrap + overflowWrap — только render-side страховка от горизонтального
    // выхода за зону при расхождении метрик браузера. Это перенос, а не silent clipping.
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
    opacity,
    transform: `translateY(${translateY}px)`,
  };
  return (
    <div style={container}>
      <div style={box}>
        {text.list
          ? text.list.map((item, itemIndex) => (
              <div
                key={itemIndex}
                style={{ display: 'flex', alignItems: 'flex-start', textAlign: 'left' }}
              >
                <span
                  style={{
                    display: 'inline-block',
                    width: text.hanging_indent_px,
                    flex: '0 0 auto',
                    whiteSpace: 'pre',
                  }}
                >
                  {item.marker}
                </span>
                <span style={{ flex: '1 1 auto', minWidth: 0 }}>
                  {item.lines.map((line, lineIndex) => (
                    <div
                      key={lineIndex}
                      style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxWidth: '100%' }}
                    >
                      {line.length > 0 ? line : '\u00A0'}
                    </div>
                  ))}
                </span>
              </div>
            ))
          : text.lines.map((line, index) => (
              <div
                key={index}
                style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxWidth: '100%' }}
              >
                {line.length > 0 ? line : '\u00A0'}
              </div>
            ))}
      </div>
    </div>
  );
}

/** Локальный медиа-сегмент сцены: фото с Ken Burns или видео без звука (с учётом in/out). */
function MediaSegmentView({ segment }: { segment: RenderMediaSegment }): ReactNode {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const progress = timelineProgress(frame, segment.duration_frames);
  const transform = segment.ken_burns ? kenBurnsTransform(segment.ken_burns, progress) : undefined;
  const style: CSSProperties = {
    position: 'absolute',
    inset: 0,
    width: '100%',
    height: '100%',
    objectFit: segment.fit,
    objectPosition: segment.position,
    transform,
    transformOrigin: 'center center',
    backgroundColor: '#000000',
  };
  if (segment.media_type === 'image') {
    return <Img src={staticFile(segment.src)} style={style} />;
  }
  // Видео всегда без звука; исходная длительность и in/out определяют доступный
  // отрезок. Если сцена длиннее отрезка, он детерминированно повторяется.
  const sourceFrames =
    segment.source_duration_sec !== null ? Math.max(1, Math.round(segment.source_duration_sec * fps)) : null;
  const trimBefore = segment.in_sec !== null ? Math.max(0, Math.round(segment.in_sec * fps)) : 0;
  const clipEnd =
    segment.out_sec !== null
      ? Math.max(1, Math.round(segment.out_sec * fps))
      : (sourceFrames ?? trimBefore + segment.duration_frames);
  const availableFrames =
    sourceFrames !== null
      ? Math.max(1, Math.min(sourceFrames, clipEnd) - trimBefore)
      : Math.max(1, segment.duration_frames);
  const loopFrames = Math.max(1, Math.min(segment.duration_frames, availableFrames));
  const video = (
    <OffthreadVideo
      src={staticFile(segment.src)}
      muted
      trimBefore={trimBefore}
      style={style}
    />
  );
  if (sourceFrames !== null && segment.duration_frames > loopFrames) {
    const times = Math.ceil(segment.duration_frames / loopFrames);
    return (
      <Loop durationInFrames={loopFrames} times={times}>
        {video}
      </Loop>
    );
  }
  return video;
}

function SceneLayer({ scene }: { scene: RenderScene }): ReactNode {
  const frame = useCurrentFrame();
  const progress = transitionProgress(frame, scene.enter_transition_duration_frames);
  const entryStyle = transitionStyle(scene.enter_transition, progress);
  const background = scene.background.type === 'color' ? scene.background.color : '#000000';
  return (
    <AbsoluteFill style={{ backgroundColor: background, overflow: 'hidden', ...entryStyle }}>
      {scene.media.map((segment) => (
        <Sequence
          key={`${segment.asset_id}-${segment.order}-${segment.start_frame}`}
          from={segment.start_frame}
          durationInFrames={segment.duration_frames}
          layout="absolute-fill"
        >
          <MediaSegmentView segment={segment} />
        </Sequence>
      ))}
      {scene.texts.map((text) => (
        <TextLayer key={text.slot_id} text={text} sceneDurationFrames={scene.duration_frames} />
      ))}
    </AbsoluteFill>
  );
}

/**
 * Общий стек сцен для всех 4 типов: сцены идут по таймингам конфига, переход
 * входа сцены накладывается на предыдущую (её окно показа продлено).
 */
export function CompositionRoot({
  props,
  expected,
}: {
  props: RenderCompositionProps;
  expected: RenderCompositionProps['composition_type'];
}): ReactNode {
  if (props.render_props_version !== 'remotion-props.v1') {
    throw new Error('Неподдерживаемая версия props композиции');
  }
  if (props.composition_type !== expected || props.composition_id !== expected) {
    throw new Error(`Композиция ${expected} получила props типа ${props.composition_type}`);
  }
  if (props.width !== 1080 || props.height !== 1920 || props.fps !== 30) {
    throw new Error('Композиции доступен только формат 1080×1920 30 fps');
  }
  return (
    <AbsoluteFill style={{ backgroundColor: '#000000' }}>
      <FontGate fonts={props.fonts}>
        {props.scenes.map((scene) => (
          <Sequence
            key={scene.ordinal}
            from={scene.start_frame}
            durationInFrames={scene.display_frames}
            layout="absolute-fill"
          >
            <SceneLayer scene={scene} />
          </Sequence>
        ))}
      </FontGate>
    </AbsoluteFill>
  );
}
