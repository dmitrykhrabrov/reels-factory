import type { ReactNode } from 'react';
import type { RenderCompositionProps } from '../types';
import { CompositionRoot } from './SceneRenderer';

/**
 * Четыре фиксированные композиции (по одной на тип). Экземпляр шаблона не
 * создаёт новый код: сцены/медиа/тайминги/тексты приходят типизированными props
 * из RenderManifest v2.
 */
export function PhotoSlideshow(props: RenderCompositionProps): ReactNode {
  return <CompositionRoot props={props} expected="photo_slideshow" />;
}

export function MemeCaption(props: RenderCompositionProps): ReactNode {
  return <CompositionRoot props={props} expected="meme_caption" />;
}

export function AuthorIntroMemes(props: RenderCompositionProps): ReactNode {
  return <CompositionRoot props={props} expected="author_intro_memes" />;
}

export function QuoteCard(props: RenderCompositionProps): ReactNode {
  return <CompositionRoot props={props} expected="quote_card" />;
}
