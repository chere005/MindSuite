'use strict';

// Universal Electron builds need a single JS payload usable on either CPU. A valid
// signature and even a matching ElectronAsarIntegrity can describe an empty ASAR.
const { createHash } = require('node:crypto');
const { join, normalize } = require('node:path');
const asar = require('@electron/asar');

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function checkMacArchive(resources, pkg, headerHash, required) {
  const archive = join(resources, 'app.asar');
  asar.uncache(archive);
  const { header, headerString } = asar.getRawHeader(archive);
  if (!Object.keys(header.files).length) throw new Error('app.asar is empty');
  if (sha256(headerString) !== headerHash) throw new Error('app.asar differs from ElectronAsarIntegrity');
  const read = file => {
    file = normalize(file);
    const entry = asar.statFile(archive, file, false);
    if (!entry.size || entry.unpacked || entry.link) throw new Error(`app.asar needs a nonempty packed ${file}`);
    const bytes = asar.extractFile(archive, file, false);
    if (entry.integrity?.hash !== sha256(bytes)) throw new Error(`app.asar integrity check failed for ${file}`);
    return bytes;
  };
  const packaged = JSON.parse(read('package.json'));
  for (const field of ['name', 'productName', 'version', 'main']) {
    if (packaged[field] !== pkg[field]) throw new Error(`app.asar package.json has the wrong ${field}`);
  }
  for (const file of [pkg.main, 'node_modules/electron-updater/out/main.js', ...required]) read(file);
  return read;
}

// Check the final packaged files, including the JS bundles the HTML references.
function checkWebBundle(read, folder, prefix) {
  const html = read(join(folder, 'index.html')).toString('utf8');
  const scripts = [...html.matchAll(/src="([^"]+\.js)"/g)].map(m => m[1]).filter(src => src.startsWith(prefix));
  if (!scripts.length) throw new Error(`${folder}/index.html has no scripts for ${prefix}`);
  for (const src of scripts) {
    const file = src.slice(prefix.length);
    if (file.split('/').includes('..') || !read(join(folder, file)).length) throw new Error(`Invalid web bundle ${src}`);
  }
}

module.exports = { checkMacArchive, checkWebBundle };
