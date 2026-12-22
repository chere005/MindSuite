const { getDefaultConfig } = require('expo/metro-config');
const path = require('node:path');
const { publicEnvCacheVersion } = require('./metro-cache');

const config = getDefaultConfig(__dirname);
config.watchFolders = [...new Set([...(config.watchFolders || []), path.resolve(__dirname, '../..')])];
// See metro-cache.js: a changed EXPO_PUBLIC_* (EXPO_PUBLIC_API_URL) must not
// be answered from a warm transform cache.
config.cacheVersion = publicEnvCacheVersion(process.env, config.cacheVersion);
// The photo reader's PP-OCRv5 models (assets/ocr/*.onnx) are assets, never
// source: requiring one bundles a reference, and the file ships beside the
// bundle (native) or is served beside the page and fetched on the first read
// (web). See src/ocr/models.ts.
config.resolver.assetExts = [...new Set([...config.resolver.assetExts, 'onnx'])];

module.exports = require('../../packages/typography/metro')(config);
