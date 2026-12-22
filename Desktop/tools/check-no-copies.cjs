'use strict';

// MindSuite 2 never carries a copy of an app that has its own release (Sean, 2026-12-21: "never use a built in copy of
// calmind"). CalMind is the installed app (calmind-host.cjs), and MealMind, PlanMind and TaskMind are the live site. Every
// build is refused if its resources hold anything but AcctMind, or if its code archive holds a CalMind shell, page or
// fallback. No flag and no variable turns this off.

const fs = require('node:fs');
const path = require('node:path');

/** Every file under `root`, as paths with /. */
function listFolder(root) {
  return fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
    .map(entry => path.relative(root, path.join(entry.parentPath ?? entry.path, entry.name)).split(path.sep).join('/')).sort();
}

/** resources/mindsuite-local (or Desktop/runtime): AcctMind and the manifest, nothing else. */
function checkNoCopies(files) {
  const extra = files.filter(file => file !== 'MANIFEST.json' && !file.startsWith('acctmind/'));
  if (extra.length) throw new Error(`MindSuite carries only AcctMind; this build also holds ${extra.slice(0, 5).join(', ')}${extra.length > 5 ? ` and ${extra.length - 5} more` : ''}`);
  if (!files.includes('acctmind/index.html')) throw new Error('this build holds no AcctMind');
}

/** app.asar: MindSuite's own files only. `files` are paths with /, without a leading one. */
function checkArchive(files) {
  const bad = files.filter(file => !file.startsWith('node_modules/') && (/(^|\/)(calmind|mealmind|planmind|taskmind)\//i.test(file)
    || /(^|\/)(web|shell|runtime|_expo)\//.test(file) || /(^|\/)calmind\.cjs$/.test(file)));
  if (bad.length) throw new Error(`MindSuite's archive holds another app's files: ${bad.slice(0, 5).join(', ')}`);
}

/** The packaged app's resources folder. */
function checkResources(resources) {
  checkNoCopies(listFolder(path.join(resources, 'mindsuite-local')));
  const { listPackage } = require('@electron/asar');
  checkArchive(listPackage(path.join(resources, 'app.asar')).map(file => file.split(path.sep).join('/').replace(/^\//, '')));
  const others = fs.readdirSync(resources).filter(name => /\.asar$/.test(name) && name !== 'app.asar');
  if (others.length) throw new Error(`unexpected archives beside MindSuite's: ${others.join(', ')}`);
}

module.exports = { listFolder, checkNoCopies, checkArchive, checkResources };
