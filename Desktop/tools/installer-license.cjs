'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');

// hdiutil udifrez takes an XML property list of classic Mac resources. English
// TEXT uses MacRoman. Fail instead of garbling a future non-ASCII agreement.
function dmgLicensePlist(license) {
  if (!license.trim() || /[^\x09\x0a\x0d\x20-\x7e]/.test(license)) {
    throw Error('The disk image requires a nonempty ASCII license.');
  }
  const labels = [
    'English', 'Agree', 'Disagree', 'Print...', 'Save...',
    'Click Agree to accept the license and open this disk image. Click Disagree to cancel.',
  ];
  // STR# starts with a big-endian count, then length-prefixed strings.
  const buttons = Buffer.concat([
    Buffer.from([0, labels.length]),
    ...labels.map(label => Buffer.from(String.fromCharCode(label.length) + label, 'ascii')),
  ]);
  // LPic maps the default language (English, 0) to resource 5000 + 0.
  const languages = Buffer.from([0, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
  const resource = (key, name, data) => `<key>${key}</key><array><dict>
    <key>Attributes</key><string>0x0000</string>
    <key>ID</key><string>5000</string>
    <key>Name</key><string>${name}</string>
    <key>Data</key><data>${data.toString('base64')}</data>
  </dict></array>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  ${resource('LPic', '', languages)}
  ${resource('STR#', 'English', buttons)}
  ${resource('TEXT', 'English SLA', Buffer.from(license))}
</dict></plist>\n`;
}

function checkPackagedLicense(resources) {
  const source = fs.readFileSync(path.join(__dirname, '../licenses/LICENSE.txt'));
  if (!source.toString('utf8').trim() || !source.equals(fs.readFileSync(path.join(resources, 'LICENSE.txt')))) {
    throw new Error('Packaged license differs from the installer license');
  }
  return source;
}

// The updater takes a ZIP. Only the manually opened disk image gets a mount dialog.
function createLicensedDmg(app, dmg) {
  const license = checkPackagedLicense(path.join(app, 'Contents/Resources'));
  const plist = dmgLicensePlist(license.toString('utf8'));
  const tmp = fs.mkdtempSync(path.join(tmpdir(), 'desktop-dmg-'));
  try {
    const folder = path.join(tmp, 'contents');
    const xml = path.join(tmp, 'license.plist');
    fs.mkdirSync(folder);
    execFileSync('ditto', [app, path.join(folder, path.basename(app))]);
    fs.symlinkSync('/Applications', path.join(folder, 'Applications'));
    fs.writeFileSync(path.join(folder, 'LICENSE.txt'), license);
    fs.writeFileSync(xml, plist);
    execFileSync('hdiutil', ['create', '-quiet', '-volname', path.basename(app, '.app'), '-srcfolder', folder, '-fs', 'HFS+', '-format', 'UDZO', '-ov', dmg]);
    // udifrez consumes the argument immediately following the XML path.
    execFileSync('hdiutil', ['udifrez', '-xml', xml, '', dmg]);
    const data = execFileSync('hdiutil', ['udifderez', '-xml', dmg]);
    const encoded = execFileSync('plutil', ['-extract', 'TEXT.0.Data', 'raw', '-o', '-', '-'], { input: data });
    if (!Buffer.from(encoded.toString(), 'base64').equals(license)) throw new Error('Incorrect disk image license');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

module.exports = { checkPackagedLicense, createLicensedDmg, dmgLicensePlist };
