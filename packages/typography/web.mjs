import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

export function installTypography(file, html) {
  cpSync(new URL('./web/', import.meta.url), join(dirname(file), 'fonts'), { recursive: true });
  const link = '<link rel="stylesheet" href="./fonts/suite.css">';
  return html.includes(link) ? html : html.replace('</head>', link + '</head>');
}

// Install the two web faces alongside the exported app.
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const file = process.argv[2];
  writeFileSync(file, installTypography(file, readFileSync(file, 'utf8')));
}
