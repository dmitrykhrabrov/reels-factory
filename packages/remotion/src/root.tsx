import type { ReactNode } from 'react';
import { Composition } from 'remotion';
import { calculateCompositionMetadata } from './compositions/metadata';
import { COMPOSITION_DEFINITIONS } from './compositions/registry';

/** Корень бандла: 4 композиции с фиксированными id/types и calculateMetadata. */
export const RemotionRoot = (): ReactNode => (
  <>
    {COMPOSITION_DEFINITIONS.map((definition) => (
      <Composition
        key={definition.id}
        id={definition.id}
        component={definition.component}
        width={1080}
        height={1920}
        fps={30}
        durationInFrames={90}
        defaultProps={definition.defaultProps}
        calculateMetadata={calculateCompositionMetadata}
      />
    ))}
  </>
);
