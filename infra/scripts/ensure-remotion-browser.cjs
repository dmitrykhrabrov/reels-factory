#!/usr/bin/env node
'use strict';

/**
 * Build/CI helper: install the Chrome Headless Shell pinned by @remotion/renderer
 * and print ONLY its executable path to stdout.
 *
 * Why a separate script: ensureBrowser() writes download progress and hints to
 * stdout through Remotion's logger by default. A shell command substitution
 * (`chrome_path="$(node -e ...)"`) then captures those log lines together with
 * the path, so `test -x "$chrome_path"` fails on a fresh runner/image build.
 * Here progress is disabled (no-op onBrowserDownload + logLevel=error); errors
 * go to stderr and the process exits non-zero. The worker runtime never calls
 * this script.
 */

const { ensureBrowser } = require('@remotion/renderer');

ensureBrowser({
  chromeMode: 'headless-shell',
  logLevel: 'error',
  onBrowserDownload: () => ({ onProgress: () => {}, version: null }),
})
  .then((status) => {
    if (!status.path) throw new Error('Chrome Headless Shell did not install');
    process.stdout.write(status.path);
  })
  .catch((error) => {
    console.error(error instanceof Error ? error.stack || error.message : String(error));
    process.exit(1);
  });
