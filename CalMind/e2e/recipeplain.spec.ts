import { expect, test, type Page } from '@playwright/test';
import { enroll } from './account';

/**
 * The Recipe button pressed on a note that is not a recipe.
 *
 * It sits in the note editor's toolbar next to B / I / U, so it is one
 * mis-tap away at all times. Opening the page and leaving it writes nothing;
 * a change made there, or "Make it a recipe", is what makes the recipe, and
 * the note's other words stay as typed.
 */
/** What people type that a rewrite spoils: marks, prices, odd spaces, a list of their own, two recipes in one note. */
const TYPED: Record<string, string> = {
  prose: 'Called about the boiler ($45!) — ref #4471.\n\n\n  They said Thursday, 9 - 1.\n* ring back  \n\n| a | b |\n|---|---|',
  recipe: 'Soup   #dinner\n2 cups  stock ($3.20)\n1 tablespoon oil ▢\n\nMethod:\n1) Heat it.\n3) Eat.\n\n\nFrom my aunt 😀',
  two: '**Ingredients**\n- 2 cups flour\n\n**Directions**\n1. Mix.\n\nNotes in between\n\n**Ingredients**\n- 3 eggs\n',
};
const PROSE = [
  'Called the letting agent about the boiler.',
  '',
  'They said someone can come Thursday between 9 and 1, which is no use, so',
  'I asked for Saturday instead and they are checking.',
  '',
  'Reference 4471-B.',
].join('\n');

let seq = 0;
async function signup(page: Page): Promise<string> {
  const user = `plain${Date.now()}${seq++}`;
  await enroll(page, user);
  await expect(page.getByTestId('tab-reminders')).toBeVisible({ timeout: 10_000 });
  return user;
}

test('a plain note keeps its FIRST line through the Recipe page', async ({ page }) => {
  // The parse reads an early short line as a title and consumes it. A note
  // that already has a title has no use for that, so without putting the line
  // back, Save wrote the note out with its opening line deleted — off one
  // mis-tap on a button that sits beside B/I/U.
  await signup(page);
  await page.getByTestId('tab-notes').click();
  await page.getByTestId('secadd-General').first().click();
  await page.getByTestId('note-title').fill('Shopping');
  // The title touch collapsed the body to its view (deterministic since
  // the title-tap rule, 2026-08-18) — reopen it the way a hand would.
  await page.getByTestId('note-body-view').click();
  await page.getByTestId('note-body-edit').fill('Shopping list\nmilk\neggs\nbread');
  await page.getByTestId('note-back').click();
  await page.getByTestId('note-row').filter({ hasText: 'Shopping' }).click();

  await page.getByTestId('note-type').click();
  await page.getByText('Recipe', { exact: true }).last().click();
  await page.getByTestId('recipe-back').click();
  const body = await page.getByTestId('note-body-view').innerText();
  expect(body, 'the opening line is still there').toContain('Shopping list');
  for (const item of ['milk', 'eggs', 'bread']) expect(body).toContain(item);
});

test('the Recipe page on an ordinary note gives the words back unharmed', async ({ page }) => {
  await signup(page);
  await page.getByTestId('tab-notes').click();
  await page.getByTestId('secadd-General').first().click();
  await page.getByTestId('note-title').fill('Boiler');
  // The title touch collapsed the body to its view (deterministic since
  // the title-tap rule, 2026-08-18) — reopen it the way a hand would.
  await page.getByTestId('note-body-view').click();
  await page.getByTestId('note-body-edit').fill(PROSE);
  await page.getByTestId('note-back').click();
  await page.getByTestId('note-row').filter({ hasText: 'Boiler' }).click();

  // In and straight out again through Save — the mis-tap, then the reflex.
  await page.getByTestId('note-type').click();
  await page.getByText('Recipe', { exact: true }).last().click();
  await page.getByTestId('recipe-back').click();

  // Every line of it still there, in order, and nothing invented.
  const body = await page.getByTestId('note-body-view').innerText();
  for (const line of PROSE.split('\n').filter(Boolean)) {
    expect(body, `kept: ${line}`).toContain(line);
  }
  expect(body, 'no ingredients heading appeared').not.toContain('**Ingredients**');
  expect(body, 'no directions heading appeared').not.toContain('**Directions**');
  const first = body.indexOf('Called the letting agent');
  const last = body.indexOf('Reference 4471-B');
  expect(first, 'the note still reads top to bottom').toBeLessThan(last);
});

test('editing a recipe twice does not eat it', async ({ page }) => {
  // The most ordinary thing anyone does with a recipe: open it again and
  // change something. Through the OCR heuristics a second pass consumed the
  // first ingredient as a title, doubled the dash on the next, and swallowed
  // the closing note as another step.
  await signup(page);
  await page.getByTestId('tab-notes').click();
  await page.getByTestId('secadd-General').first().click();
  await page.getByTestId('note-title').fill('Pancakes');
  // Start from a recipe as the page SAVES it — that is what "editing it
  // again" means. (Raw text takes the OCR path, whose title guess is its own,
  // documented, humbler story.)
  // The title touch collapsed the body to its view (deterministic since
  // the title-tap rule, 2026-08-18) — reopen it the way a hand would.
  await page.getByTestId('note-body-view').click();
  await page.getByTestId('note-body-edit').fill(
    '**Ingredients**\n- 2 cups flour\n- a pinch of salt\n\n**Directions**\n1. Whisk it.\n2. Fry it.\n\nGrandma doubled the butter.',
  );
  await page.getByTestId('note-back').click();
  await page.getByTestId('note-row').filter({ hasText: 'Pancakes' }).click();

  // Save it three times over, opening the page fresh each round.
  for (let i = 0; i < 3; i++) {
    await page.getByTestId('note-type').click();
  await page.getByText('Recipe', { exact: true }).last().click();
    await expect(page.getByTestId('ing-row').first()).toBeVisible();
    await expect(page.getByTestId('ing-row')).toHaveCount(2);
    await page.getByTestId('recipe-back').click();
    await expect(page.getByTestId('note-body-view')).toBeVisible();
  }

  const body = await page.getByTestId('note-body-view').innerText();
  // The measure is the badge now, the name the text — both still in the body.
  expect(body, 'both ingredients survived three rounds').toContain('flour');
  expect(body).toContain('2 cups');
  expect(body).toContain('a pinch of salt');
  expect(body, 'the personal line is still prose, not a step').toContain('Grandma doubled the butter.');
  expect(body).not.toContain('3. Grandma');
});

async function typedNote(page: Page, title: string, body: string) {
  await page.getByTestId('tab-notes').click();
  await page.getByTestId('secadd-General').first().click();
  await page.getByTestId('note-title').fill(title);
  await page.getByTestId('note-body-view').click();
  await page.getByTestId('note-body-edit').fill(body);
  await page.getByTestId('note-back').click();
  await page.getByTestId('note-row').filter({ hasText: title }).click();
}
const openRecipe = async (page: Page) => {
  await page.getByTestId('note-type').click();
  await page.getByText('Recipe', { exact: true }).last().click();
  await expect(page.getByTestId('recipe-back')).toBeVisible({ timeout: 10_000 });
};
/** The note's text as stored, character for character. */
const rawBody = async (page: Page) => {
  await page.getByTestId('note-body-view').click();
  const raw = await page.getByTestId('note-body-edit').inputValue();
  await page.getByTestId('note-title').click();
  return raw;
};

for (const [name, body] of Object.entries(TYPED)) {
  test(`opening the Recipe page on a note and leaving changes not one character (${name})`, async ({ page }) => {
    await signup(page);
    await typedNote(page, 'Untouched', body);
    await openRecipe(page);
    await page.getByTestId('recipe-back').click();
    await expect(page.getByTestId('note-type'), 'and it is still a note').toContainText('Note');
    expect(await rawBody(page)).toBe(body);
  });
}

test('"Make it a recipe" turns the note into one, and its other words stay as typed', async ({ page }) => {
  await signup(page);
  await typedNote(page, 'Aunt', TYPED.recipe!);
  await openRecipe(page);
  await page.getByTestId('recipe-make').click();
  await expect(page.getByTestId('recipe-make')).toHaveCount(0);
  await page.getByTestId('recipe-back').click();
  await expect(page.getByTestId('recipe-card')).toBeVisible();
  const view = page.getByTestId('note-body-view');
  for (const words of ['#dinner', 'Heat it.', 'From my aunt 😀']) await expect(view, words).toContainText(words);
  // The card leaves prices out (core's ingredientParts); the note keeps them.
  await openRecipe(page);
  await page.getByTestId('ing-row').first().click();
  await expect(page.getByTestId('ing-edit')).toHaveValue('2 cups  stock ($3.20)');
});

test('a line typed on the Recipe page and not yet added is not lost by leaving', async ({ page }) => {
  await signup(page);
  await typedNote(page, 'Half', '2 cups flour\n1. Mix it');
  await openRecipe(page);
  await page.getByTestId('ing-field').fill('1 cup milk');
  await page.getByTestId('step-field').fill('Fry it');
  await page.getByTestId('recipe-back').click();
  const view = page.getByTestId('note-body-view');
  for (const words of ['milk', 'flour', 'Mix it', 'Fry it']) await expect(view, words).toContainText(words);
});
