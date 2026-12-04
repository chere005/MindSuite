'use strict';

// Run against a staged or installed NoteMind runtime. The renderer sees only fixture text.
const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { test } = require('node:test');

const root = process.argv[2];
if (!root) throw new Error('Usage: node test/notemind-storage.cjs <NoteMind runtime folder>');
const { name, version } = require(resolve(root, 'package.json'));
assert.equal(name, 'notemind');
const { render, toMarkdown } = require(resolve(root, 'src/document-renderer.cjs'));

// These forms share archive format version 1. A renderer that cannot read them can still open the file,
// then turn their markers into literal text when the user edits an unrelated paragraph in Visual mode.
const fixtures = {
  'inline footnote': 'An observation^[An annotation with **emphasis**].',
  'page break': 'First section.\n\n\\newpage\n\nSecond section.',
  'callout': '> [!NOTE]\n> Keep this text in the callout.',
};
const added = 'An unrelated edit.';
for (const [feature, source] of Object.entries(fixtures)) {
  test(`NoteMind ${version} preserves ${feature} syntax after a Visual edit`, () => {
    const edited = `${render(source)}<p>${added}</p>`;
    assert.equal(toMarkdown(edited), `${source}\n\n${added}`);
  });
}
