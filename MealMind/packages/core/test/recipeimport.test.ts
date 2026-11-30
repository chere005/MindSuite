import { describe, expect, it } from 'vitest';
import {
  fixHandwrittenFractions,
  importedRecipeNote,
  ingredientText,
  parseRecipeImport,
  parseServings,
  quantityRange,
  recipeFromPages,
  type OcrTextLine,
} from '../src/index';

const page = (text: string, confidence?: number): OcrTextLine[] => text.split('\n').map((t) => ({ text: t, confidence }));
const parse = (text: string) => parseRecipeImport([page(text)]);
const texts = (text: string) => parse(text).ingredients.map((i) => i.text);

describe('fixHandwrittenFractions: what the reader makes of a written fraction', () => {
  it.each([
    ['% cup melted butter', '½ cup melted butter'],
    ['1 % cups flour', '1 ½ cups flour'],
    ['1% cups flour', '1 ½ cups flour'],
    ['3 %½ tsp baking powder', '3 ½ tsp baking powder'],
    ['/4 tsp salt', '¼ tsp salt'],
    ['/2 cup milk', '½ cup milk'],
    ['/3 cup oil', '⅓ cup oil'],
    ['1½4 cups milk', '1 ¼ cups milk'],
    ['1%4 cups milk', '1 ¼ cups milk'],
    ['%4 cup sugar', '¼ cup sugar'],
    ['11/ cups flour', '1 ½ cups flour'],
    ['1½ cups flour', '1 ½ cups flour'],
    ['2¾ cups stock', '2 ¾ cups stock'],
    ['l½ tsp salt', '1 ½ tsp salt'],
    ['14 tsp salt', '¼ tsp salt'],
    ['18 tsp cayenne', '⅛ tsp cayenne'],
    ['12 tsp vanilla', '½ tsp vanilla'],
    ['1egg', '1 egg'],
    ['2eggs, beaten', '2 eggs, beaten'],
    ['2.Whisk the eggs', '2. Whisk the eggs'],
  ])('%s → %s', (raw, want) => {
    expect(fixHandwrittenFractions(raw)).toBe(want);
  });

  it.each([
    ['2 cups 2% milk', 'a percentage keeps its sign'],
    ['1% milk', 'a percent with no unit after it'],
    ['1/4 tsp salt', 'a whole slash fraction'],
    ['12 cups chicken stock', 'twelve cups can be real'],
    ['14 oz can tomatoes', 'fourteen ounces is a size'],
    ['2nd batch', 'an ordinal'],
    ['Bake at 350F', 'a temperature'],
  ])('leaves %s alone (%s)', (raw) => {
    expect(fixHandwrittenFractions(raw)).toBe(raw);
  });
});

describe('parseServings', () => {
  it.each([
    ['Serves 4', '4'],
    ['serves 4-6', '4-6'],
    ['Servings: 8', '8'],
    ['SERVES 6 TO 8', '6-8'],
    ['Makes 12 cookies', '12 cookies'],
    ['Yield: 2 loaves', '2 loaves'],
    ['For 4 people', '4'],
    ['Serves 4.', '4'],
  ])('%s → %s', (line, want) => {
    expect(parseServings(line)).toBe(want);
  });

  it.each(['Serve warm with cream.', 'Makes a great breakfast', '4 servings of rice'])('%s is not a servings line', (line) => {
    expect(parseServings(line)).toBeNull();
  });
});

describe('quantityRange', () => {
  it.each([
    ['1 ½', 1.5, null],
    ['¾', 0.75, null],
    ['1/3', 1 / 3, null],
    ['2-3', 2, 3],
    ['2 to 3', 2, 3],
    ['1–1 ½', 1, 1.5],
    ['12', 12, null],
    ['0.5', 0.5, null],
  ])('%s', (qty, amount, max) => {
    expect(quantityRange(qty)).toEqual({ amount, amountMax: max });
  });

  it('null and words have no value', () => {
    expect(quantityRange(null)).toEqual({ amount: null, amountMax: null });
    expect(quantityRange('a few')).toEqual({ amount: null, amountMax: null });
  });
});

describe('parseRecipeImport: real reader output from the OCR benchmark corpus', () => {
  // test/fixtures (app) holds the pictures; these are the engine's exact text
  // for them (OCR_CONFIG v2), messy as it comes.
  const PNG = 'Fluffy Pancakes\n11/ cups flour\n3 %½ tsp baking powder\n/4 tsp salt\nI tbsp sugar\n1½4 cups milk\n1egg\n3 tbsp butter, melted\n1. Sift dry ingredients together.\n2. Whisk in milk, egg and butter.\n3. Cook /4 cup batter per pancake.';
  const PHOTO = 'Fluffy Pancakes\n1% cups flour\n3 % tsp baking powder\n14 tsp salt\nI tbsp sugar\n1%4 cups milk\nl egg\n3 tbsp butter, melted\n1. Sift dry ingredients together.\n2.Whisk in milk, egg and butter.\n3. Cook %4 cup batter per pancake.';
  const TRUTH = {
    title: 'Fluffy Pancakes',
    ingredients: ['1 ½ cups flour', '3 ½ tsp baking powder', '¼ tsp salt', '1 tbsp sugar', '1 ¼ cups milk', '1 egg', '3 tbsp butter, melted'],
    steps: ['Sift dry ingredients together.', 'Whisk in milk, egg and butter.', 'Cook ¼ cup batter per pancake.'],
  };

  it.each([['the handwritten card', PNG], ['the photo of it', PHOTO]])('%s reads as the card says', (_n, text) => {
    const r = parse(text);
    expect(r.title.text).toBe(TRUTH.title);
    expect(r.ingredients.map((i) => i.text)).toEqual(TRUTH.ingredients);
    expect(r.steps.map((s) => s.text)).toEqual(TRUTH.steps);
    expect(r.notes).toEqual([]);
  });

  it('splits each ingredient into amount, unit and name', () => {
    const r = parse(PNG);
    expect(r.ingredients.map((i) => [i.qty, i.amount, i.unit, i.name])).toEqual([
      ['1 ½', 1.5, 'cups', 'flour'],
      ['3 ½', 3.5, 'tsp', 'baking powder'],
      ['¼', 0.25, 'tsp', 'salt'],
      ['1', 1, 'tbsp', 'sugar'],
      ['1 ¼', 1.25, 'cups', 'milk'],
      ['1', 1, null, 'egg'],
      ['3', 3, 'tbsp', 'butter, melted'],
    ]);
  });
});

describe('parseRecipeImport: cards as people write them', () => {
  it('a card with no headings: quantities, then a method in plain lines, then a note', () => {
    const r = parse([
      "Grandma's Banana Bread",
      'Serves 8',
      '3 ripe bananas',
      '% cup melted butter',
      '3/4 cup sugar',
      '1 egg, beaten',
      '1 % cups flour',
      'Mash the bananas in a bowl.',
      'Stir in the butter, sugar, egg and',
      'vanilla.',
      'Bake at 350 for one hour.',
      'Note: freezes well',
    ].join('\n'));
    expect(r.title.text).toBe("Grandma's Banana Bread");
    expect(r.servings?.text).toBe('8');
    expect(r.ingredients.map((i) => i.text)).toEqual(['3 ripe bananas', '½ cup melted butter', '¾ cup sugar', '1 egg, beaten', '1 ½ cups flour']);
    expect(r.steps.map((s) => s.text)).toEqual(['Mash the bananas in a bowl.', 'Stir in the butter, sugar, egg and vanilla.', 'Bake at 350 for one hour.']);
    expect(r.notes.map((n) => n.text)).toEqual(['Note: freezes well']);
  });

  it('servings in the title come out of it', () => {
    const r = parse('Broccoli Soup (serves 4)\n2 cups broccoli\n1 onion\nMethod\nSimmer it all.');
    expect(r.title.text).toBe('Broccoli Soup');
    expect(r.servings?.text).toBe('4');
  });

  it('a wrapped numbered step is one step', () => {
    const r = parse('Soup\nIngredients\n2 cups stock\nMethod\n1. Add broccoli and stock; simmer\n20 minutes.\n2. Blend.');
    expect(r.steps.map((s) => s.text)).toEqual(['Add broccoli and stock; simmer 20 minutes.', 'Blend.']);
  });

  it('ranges, missing units and words for amounts', () => {
    const r = parse('Stew\nIngredients\n2-3 cloves garlic\n2 to 3 tbsp sugar\n3 eggs\nsalt and pepper to taste\na pinch of nutmeg\nMethod\nCook.');
    const by = Object.fromEntries(r.ingredients.map((i) => [i.name, i]));
    expect(by['garlic']).toMatchObject({ qty: '2-3', amount: 2, amountMax: 3, unit: 'cloves' });
    expect(by['sugar']).toMatchObject({ amount: 2, amountMax: 3, unit: 'tbsp' });
    expect(by['eggs']).toMatchObject({ qty: '3', amount: 3, unit: null, key: 'egg' });
    expect(by['salt and pepper to taste']).toMatchObject({ qty: null, amount: null, unit: null });
    expect(r.ingredients.map((i) => i.text)).toContain('a pinch of nutmeg');
  });

  it('unicode and slash fractions, fused or spaced', () => {
    expect(texts('Cake\nIngredients\n1½ cups flour\n⅓ cup oil\n2 1/4 tsp yeast\n¾ cup milk\nMethod\nBake.')).toEqual([
      '1 ½ cups flour', '⅓ cup oil', '2 ¼ tsp yeast', '¾ cup milk',
    ]);
  });

  it('subheaders stay rows of their own', () => {
    const r = parse('Croque Madame\nIngredients\nFor the sauce:\n2 tbsp butter\n1 cup milk\nFor the sandwich:\n4 slices bread\nMethod\nMake the sauce.');
    expect(r.ingredients.filter((i) => i.subheader).map((i) => i.text)).toEqual(['For the sauce:', 'For the sandwich:']);
  });

  it('several pages are one recipe', () => {
    const r = parseRecipeImport([page('Chili\n1 lb beef\n1 can beans'), page('Brown the beef.\nAdd the beans and simmer.')]);
    expect(r.ingredients.map((i) => i.text)).toEqual(['1 lb beef', '1 can beans']);
    expect(r.steps.map((s) => s.text)).toEqual(['Brown the beef.', 'Add the beans and simmer.']);
  });

  it('a percentage stays a percentage', () => {
    expect(texts('Pudding\nIngredients\n2 cups 2% milk\nMethod\nStir.')).toEqual(['2 cups 2% milk']);
  });

  it('an empty reading is an empty recipe', () => {
    expect(parseRecipeImport([[]])).toEqual({ title: { text: '', unsure: [] }, servings: null, ingredients: [], steps: [], notes: [] });
  });
});

describe('the pantry rule: units and preparation words off, kind words kept', () => {
  const keys = (lines: string[]) => parse(`X\nIngredients\n${lines.join('\n')}\nMethod\nCook.`).ingredients.map((i) => i.key);
  it('reads names the way the pantry matches them', () => {
    expect(keys(['2 cups flour', '1 tsp fresh ground pepper', '1 red pepper, diced', '1 cup almond flour', '2 cloves garlic, minced'])).toEqual([
      'flour', 'pepper', 'red pepper', 'almond flour', 'garlic',
    ]);
  });
});

describe('unsure words: only the lines the field came from', () => {
  it('marks the words the reader was unsure of, in their own line only', () => {
    const lines: OcrTextLine[] = [
      { text: 'Pancakes', confidence: 0.99, words: [{ text: 'Pancakes', confidence: 0.99 }] },
      { text: '1 cup flour', confidence: 0.97, words: [{ text: '1', confidence: 0.99 }, { text: 'cup', confidence: 0.98 }, { text: 'flour', confidence: 0.95 }] },
      { text: '1 tsp vanilla', confidence: 0.6, words: [{ text: '1', confidence: 0.55 }, { text: 'tsp', confidence: 0.9 }, { text: 'vanilla', confidence: 0.4 }] },
      { text: 'Mix the flour and vanilla.', confidence: 0.95, words: 'Mix the flour and vanilla.'.split(' ').map((t) => ({ text: t, confidence: 0.95 })) },
    ];
    const r = parseRecipeImport([lines]);
    expect(r.ingredients.map((i) => i.unsure)).toEqual([[], ['1', 'vanilla']]);
    expect(r.steps[0]!.unsure).toEqual([]);
    expect(r.title.unsure).toEqual([]);
  });

  it('a line with only a line confidence marks all of its words', () => {
    const r = parseRecipeImport([[{ text: 'Soup', confidence: 0.99 }, { text: '2 cups stcok', confidence: 0.5 }]]);
    expect(r.ingredients[0]!.unsure).toEqual(['2', 'cups', 'stcok']);
  });

  it('a wrapped step is marked from both of its lines', () => {
    const r = parseRecipeImport([[
      { text: 'Soup', confidence: 1 },
      { text: 'Method', confidence: 1 },
      { text: '1. Add the stcok and', confidence: 0.9, words: [{ text: '1.', confidence: 0.9 }, { text: 'Add', confidence: 0.9 }, { text: 'the', confidence: 0.9 }, { text: 'stcok', confidence: 0.3 }, { text: 'and', confidence: 0.9 }] },
      { text: 'simmr gently.', confidence: 0.5, words: [{ text: 'simmr', confidence: 0.4 }, { text: 'gently.', confidence: 0.9 }] },
    ]]);
    expect(r.steps.map((s) => s.text)).toEqual(['Add the stcok and simmr gently.']);
    expect(r.steps[0]!.unsure).toEqual(['stcok', 'simmr']);
  });
});

describe('importedRecipeNote: the saved recipe reads back as itself', () => {
  it('writes the marker body, servings first among the notes', () => {
    const note = importedRecipeNote({
      title: ' Pancakes ',
      servings: '4',
      ingredients: [ingredientText('1 ½', 'cups', 'flour'), ingredientText('', '', 'salt'), '  '],
      steps: ['Mix.', '', 'Cook.'],
      notes: ['From the blue book', ''],
    });
    expect(note.title).toBe('Pancakes');
    expect(note.body).toBe('**Ingredients**\n- 1 ½ cups flour\n- salt\n\n**Directions**\n1. Mix.\n2. Cook.\n\nServes 4\nFrom the blue book');
    const back = recipeFromPages([note.body]);
    expect(back.ingredients).toEqual(['1 ½ cups flour', 'salt']);
    expect(back.steps).toEqual(['Mix.', 'Cook.']);
    expect(back.extra).toEqual(['Serves 4', 'From the blue book']);
  });

  it('no servings, no notes: the body is the recipe alone', () => {
    expect(importedRecipeNote({ title: 'X', servings: '', ingredients: ['1 egg'], steps: [], notes: [] }).body).toBe('**Ingredients**\n- 1 egg');
  });
});
