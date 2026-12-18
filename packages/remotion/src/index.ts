import { registerRoot } from 'remotion';
import { RemotionRoot } from './root';

/** Entry point для @remotion/bundler (фиксированный бандл в образе worker). */
registerRoot(RemotionRoot);
