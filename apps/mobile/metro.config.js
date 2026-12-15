const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');
const config = getDefaultConfig(projectRoot);

// Явно указываем Metro, где лежат linked workspace-пакеты.
// Без этого на Windows/pnpm резолв через symlink/junction в node_modules
// может не сработать ("Unable to resolve module @reels/api-client").
config.resolver.extraNodeModules = {
  ...config.resolver.extraNodeModules,
  '@reels/api-client': path.resolve(workspaceRoot, 'packages/api-client'),
  '@reels/contracts': path.resolve(workspaceRoot, 'packages/contracts'),
};

module.exports = config;
