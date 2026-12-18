import type { CompositionType } from '@reels/contracts';
import type { ComponentType } from 'react';
import { REMOTION_COMPOSITION_IDS } from '../composition-id';
import type { RenderCompositionProps } from '../types';
import { defaultCompositionProps } from './defaults';
import { AuthorIntroMemes, MemeCaption, PhotoSlideshow, QuoteCard } from './four';

export interface CompositionDefinition {
  /** Тип композиции из RenderManifest v2 (закрытый список, с '_'). */
  type: CompositionType;
  /** Валидный Remotion id (регистрация/selectComposition, без '_'). */
  id: string;
  component: ComponentType<RenderCompositionProps>;
  defaultProps: RenderCompositionProps;
}

/** Закрытый список 4 композиций: одна на тип, новый экземпляр = конфиг версии. */
export const COMPOSITION_DEFINITIONS: readonly CompositionDefinition[] = [
  {
    type: 'photo_slideshow',
    id: REMOTION_COMPOSITION_IDS.photo_slideshow,
    component: PhotoSlideshow,
    defaultProps: defaultCompositionProps('photo_slideshow'),
  },
  {
    type: 'meme_caption',
    id: REMOTION_COMPOSITION_IDS.meme_caption,
    component: MemeCaption,
    defaultProps: defaultCompositionProps('meme_caption'),
  },
  {
    type: 'author_intro_memes',
    id: REMOTION_COMPOSITION_IDS.author_intro_memes,
    component: AuthorIntroMemes,
    defaultProps: defaultCompositionProps('author_intro_memes'),
  },
  {
    type: 'quote_card',
    id: REMOTION_COMPOSITION_IDS.quote_card,
    component: QuoteCard,
    defaultProps: defaultCompositionProps('quote_card'),
  },
];
