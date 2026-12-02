import { describe, it, expect } from 'vitest';
import { recipeFromHtml, recipeFromPages, recipeFromText, lenientJson } from '../src/recipe';

/**
 * The page shapes the recipe-link survey (MealMind/docs/RECIPE-URLS.md,
 * 2026-11-29) found arriving fine and reading as "No recipe found": five of
 * 75 real links. Each fixture is written here in the SHAPE of the page it
 * names, with made-up text: the markup is what the parser meets, and no one
 * else's recipe is copied into the repository.
 */
const ld = (json: string, attrs = 'type="application/ld+json"') => `<html><head><script ${attrs}>${json}</script></head><body></body></html>`;
const recipe = { '@type': 'Recipe', name: 'Toast', recipeIngredient: ['2 slices bread', '1 tbsp butter'], recipeInstructions: [{ '@type': 'HowToStep', text: 'Toast the bread.' }] };

describe('JSON-LD the strict path missed', () => {
  it('reads an UNQUOTED type attribute (minified Yoast pages, loveandlemons.com)', () => {
    const html = ld(JSON.stringify({ '@context': 'https://schema.org', '@graph': [{ '@type': 'WebPage' }, recipe] }), 'type=application/ld+json class=yoast-schema-graph');
    const r = recipeFromHtml(html)!;
    expect(r.title).toBe('Toast');
    expect(r.ingredients).toEqual(['2 slices bread', '1 tbsp butter']);
    expect(r.steps).toEqual(['Toast the bread.']);
  });

  it('repairs raw newlines inside strings and trailing commas (inspiredtaste.net)', () => {
    const broken = '{"@context": "https://schema.org/", "@type": "Recipe", "name": "Toast",\n "description": "Line one\nline two\ttabbed",\n "recipeIngredient": ["2 slices bread", "1 tbsp butter",],\n "recipeInstructions": [{"@type": "HowToStep", "text": "Toast the bread."},]}';
    expect(() => JSON.parse(broken)).toThrow();
    const r = recipeFromHtml(ld(broken))!;
    expect(r.ingredients).toEqual(['2 slices bread', '1 tbsp butter']);
    expect(r.steps).toEqual(['Toast the bread.']);
  });

  it('keeps a comma that is INSIDE a string while dropping the trailing ones', () => {
    expect(lenientJson('{"a": "x, }", "b": [1, 2,],}')).toEqual({ a: 'x, }', b: [1, 2] });
    expect(lenientJson('<!--{"a": 1}-->')).toEqual({ a: 1 });
    expect(lenientJson('not json at all')).toBeUndefined();
  });

  it('finds a Recipe by its URL-form type, and as a page mainEntity', () => {
    const asUrl = { ...recipe, '@type': 'https://schema.org/Recipe' };
    expect(recipeFromHtml(ld(JSON.stringify(asUrl)))!.title).toBe('Toast');
    const asMain = { '@type': 'WebPage', mainEntity: recipe };
    expect(recipeFromHtml(ld(JSON.stringify(asMain)))!.title).toBe('Toast');
  });
});

describe('microdata, no JSON-LD at all', () => {
  it('reads itemprop rows and a list-shaped method (a grocer recipe page, heinens.com)', () => {
    const html = `<html><body><div itemscope itemtype="https://schema.org/Recipe">
      <h1 itemprop="name">Skillet Hash</h1><meta itemprop="name" content="A Cook">
      <ul><li itemprop="recipeIngredient">2 tbsp butter</li><li itemprop="recipeIngredient">1 small onion, diced</li><li itemprop="recipeIngredient">Salt and pepper</li></ul>
      <div class="instructions" itemprop="recipeInstructions"><h3>Instructions</h3><ol><li>Melt the butter.</li><li>Add the <b>onion</b> and cook.</li></ol></div>
      </div></body></html>`;
    const r = recipeFromHtml(html)!;
    expect(r.title).toBe('Skillet Hash');
    expect(r.ingredients).toEqual(['2 tbsp butter', '1 small onion, diced', 'Salt and pepper']);
    expect(r.steps).toEqual(['Melt the butter.', 'Add the onion and cook.']);
  });

  it("reads Jetpack's recipe block: itemprop rows, an h-recipe method in paragraphs (smittenkitchen.com)", () => {
    const html = `<html><body><div class="hrecipe h-recipe jetpack-recipe" itemscope itemtype="https://schema.org/Recipe">
      <h3 class="p-name jetpack-recipe-title" itemprop="name">Upside-Down Cake</h3>
      <div class="jetpack-recipe-ingredients"><ul><h5>Topping</h5>
      <li class="jetpack-recipe-ingredient p-ingredient" itemprop="recipeIngredient">4 tablespoons butter</li>
      <li class="jetpack-recipe-ingredient p-ingredient" itemprop="recipeIngredient">½ cup brown sugar</li></ul></div>
      <p><div class="jetpack-recipe-directions e-instructions"><strong>Heat the oven:</strong> To 325°F.</p> <p>Melt the butter &amp; sugar.</p></div>
      </div></body></html>`;
    const r = recipeFromHtml(html)!;
    expect(r.title).toBe('Upside-Down Cake');
    expect(r.ingredients).toEqual(['4 tbsp butter', '½ cup brown sugar']);
    expect(r.steps).toEqual(['Heat the oven: To 325°F.', 'Melt the butter & sugar.']);
  });

  it('wants two ingredients before it calls microdata a recipe', () => {
    const html = '<div itemscope itemtype="https://schema.org/Recipe"><span itemprop="recipeIngredient">salt</span></div>';
    expect(recipeFromHtml(html)).toBeNull();
  });
});

describe('Ingredients and Directions headings over plain lists', () => {
  const page = (after: string) => `<html><head><title>Flaky Biscuits | A Chef | Chef Site</title>
    <meta property="og:title" content="Flaky Biscuits"></head><body>
    <h1>Get notified about new recipes</h1>
    <div class="ingredients-card"><h2>Ingredients</h2><article><p><strong>Biscuits:</strong></p>
    <ul><li>3 cups flour</li><li>1 tbsp sugar</li><li>¾ cup cold butter</li></ul></article></div>
    <div><h2>Directions</h2><div><ol><li>Heat the oven to 425°F.</li><li>Cut the butter into the flour.</li></ol></div></div>
    ${after}</body></html>`;

  it('reads the lists between the headings, and ends at the next real heading (joshuaweissman.com)', () => {
    const r = recipeFromHtml(page('<div><h1>Comments &amp; Ratings</h1><form><input placeholder="Email"></form><div>Oops! Something went wrong.</div></div>'))!;
    expect(r.title).toBe('Flaky Biscuits');
    expect(r.ingredients).toEqual(['Biscuits:', '3 cups flour', '1 tbsp sugar', '¾ cup cold butter']);
    expect(r.steps).toEqual(['Heat the oven to 425°F.', 'Cut the butter into the flour.']);
  });

  it('leaves alone a page that only TALKS about ingredients', () => {
    const prose = '<html><body><h1>My week</h1><p>The ingredients were simple and the directions to the farm were not.</p><p>2 cups of coffee later, we cooked.</p></body></html>';
    expect(recipeFromHtml(prose)).toBeNull();
    const noMethod = '<html><body><h2>Ingredients</h2><ul><li>3 cups flour</li><li>1 tbsp sugar</li></ul><p>More soon.</p></body></html>';
    expect(recipeFromHtml(noMethod)).toBeNull();
  });

  it('ends a method with no heading after it at the page furniture, not 80 lines on', () => {
    const footer = '<div><p>Subscribe to the newsletter</p><p>Get new recipes every week.</p>' +
      Array.from({ length: 60 }, (_, i) => `<p>Footer link ${i}</p>`).join('') + '</div>';
    const html = `<html><body><h2>Ingredients</h2><ul><li>3 cups flour</li><li>1 tbsp sugar</li></ul>
      <h2>Directions</h2><p>Mix the flour and sugar.</p><p>Bake 20 minutes.</p>${footer}</body></html>`;
    expect(recipeFromHtml(html)!.steps).toEqual(['Mix the flour and sugar.', 'Bake 20 minutes.']);
    // And nothing ends it at all: at most 40 lines.
    const endless = `<html><body><h2>Ingredients</h2><ul><li>3 cups flour</li><li>1 tbsp sugar</li></ul><h2>Directions</h2>` +
      Array.from({ length: 90 }, (_, i) => `<p>Line ${i} of the page.</p>`).join('') + '</body></html>';
    expect(recipeFromHtml(endless)!.steps.length).toBeLessThanOrEqual(40);
  });

  it('prefers JSON-LD when a page has both', () => {
    const both = page('').replace('</head>', `<script type="application/ld+json">${JSON.stringify(recipe)}</script></head>`);
    expect(recipeFromHtml(both)!.title).toBe('Toast');
  });
});

describe('Paste text', () => {
  const pasted = [
    'Corned Beef Hash with a Very Long Title That Wraps Across Lines on a Phone',
    'Serves 4',
    'Ingredients',
    '2 tbsp butter',
    '3 cups cooked corned beef, chopped',
    'salt and pepper to taste',
    'Directions',
    '1. Melt the butter.',
    '2. Fold in the corned beef.',
    'My grandmother doubled the onion.',
  ].join('\r\n');

  it('takes a long first line as the name, drops the yield, and joins nothing', () => {
    const r = recipeFromText(pasted);
    expect(r.title).toBe('Corned Beef Hash with a Very Long Title That Wraps Across Lines on a Phone');
    expect(r.ingredients).toEqual(['2 tbsp butter', '3 cups cooked corned beef, chopped', 'salt and pepper to taste']);
    expect(r.steps[0]).toBe('Melt the butter.');
    expect(r.steps.join(' ')).toContain('Fold in the corned beef.');
    expect([...r.extra, ...r.steps].join(' ')).not.toMatch(/Serves 4/);
  });

  it('the photo reader still joins a wrapped OCR line, which is why paste has its own entry', () => {
    const ocr = recipeFromPages(['Ingredients\n3 cups cooked corned beef, chopped\nsalt and pepper to taste']);
    expect(ocr.ingredients).toHaveLength(1);
  });

  it('a paste with no name still reads, the first line being a heading', () => {
    const r = recipeFromText('Ingredients\n1 cup rice\n2 cups water\nMethod\nSimmer 18 minutes.');
    expect(r.title).toBeNull();
    expect(r.ingredients).toEqual(['1 cup rice', '2 cups water']);
    expect(r.steps).toEqual(['Simmer 18 minutes.']);
  });
});

describe('RDFa and the recipe-card plugins, no JSON-LD', () => {
  it('reads RDFa: typeof="Recipe" under the schema.org vocab, property= rows', () => {
    const html = `<body><div vocab="https://schema.org/" typeof="Recipe"><h1 property="name">Hash</h1>
      <ul><li property="recipeIngredient">2 cups diced potatoes</li><li property="schema:recipeIngredient">1 onion</li></ul>
      <div property="recipeInstructions"><ol><li>Fry the potatoes.</li><li>Add the onion.</li></ol></div></div></body>`;
    const r = recipeFromHtml(html)!;
    expect(r.title).toBe('Hash');
    expect(r.ingredients).toEqual(['2 cups diced potatoes', '1 onion']);
    expect(r.steps).toEqual(['Fry the potatoes.', 'Add the onion.']);
  });

  it('reads a WP Recipe Maker card by its class tokens, not the -amount/-unit spans', () => {
    const html = `<head><title>Hash | Blog</title></head><body><p>A long story.</p><div class="wprm-recipe wprm-recipe-template-x">
      <h2 class="wprm-recipe-name wprm-block-text-bold">Corned Beef Hash</h2>
      <div class="wprm-recipe-ingredient-group"><h3 class="wprm-recipe-group-name">Ingredients</h3><ul class="wprm-recipe-ingredients">
        <li class="wprm-recipe-ingredient"><span class="wprm-recipe-ingredient-amount">2</span> <span class="wprm-recipe-ingredient-unit">cups</span> <span class="wprm-recipe-ingredient-name">potatoes</span></li>
        <li class="wprm-recipe-ingredient"><span class="wprm-recipe-ingredient-amount">12</span> <span class="wprm-recipe-ingredient-unit">oz</span> <span class="wprm-recipe-ingredient-name">corned beef</span></li></ul></div>
      <ul class="wprm-recipe-instructions"><li class="wprm-recipe-instruction"><div class="wprm-recipe-instruction-text">Brown the potatoes.</div></li>
        <li class="wprm-recipe-instruction"><div class="wprm-recipe-instruction-text">Stir in the beef.</div></li></ul>
      <div class="wprm-recipe-notes">Chatter that must not come along.</div></div></body>`;
    const r = recipeFromHtml(html)!;
    expect(r.title).toBe('Corned Beef Hash');
    expect(r.ingredients).toEqual(['2 cups potatoes', '12 oz corned beef']);
    expect(r.steps).toEqual(['Brown the potatoes.', 'Stir in the beef.']);
  });

  it('reads a Tasty Recipes card, dropping its own "Ingredients" heading', () => {
    const html = `<body><div class="tasty-recipes"><h2 class="tasty-recipes-title">Hash</h2>
      <div class="tasty-recipes-ingredients"><h3>Ingredients</h3><ul><li>2 cups potatoes</li><li>1 onion</li></ul></div>
      <div class="tasty-recipes-instructions"><h3>Instructions</h3><ol><li>Fry it all.</li></ol></div></div></body>`;
    expect(recipeFromHtml(html)).toEqual({ title: 'Hash', ingredients: ['2 cups potatoes', '1 onion'], steps: ['Fry it all.'], extra: [] });
  });

  it('reads a Mediavine Create card', () => {
    const html = `<body><div class="mv-create-card"><h2 class="mv-create-title mv-create-title-primary">Hash</h2>
      <div class="mv-create-ingredients"><ul><li>2 cups potatoes</li><li>1 onion</li></ul></div>
      <div class="mv-create-instructions"><ol><li>Fry it all.</li><li>Serve.</li></ol></div></div></body>`;
    const r = recipeFromHtml(html)!;
    expect(r.title).toBe('Hash');
    expect(r.steps).toEqual(['Fry it all.', 'Serve.']);
  });

  it('a card with a single ingredient and no method is not a recipe', () => {
    expect(recipeFromHtml('<body><div class="wprm-recipe-ingredients"><li>salt</li></div></body>')).toBeNull();
  });
});

describe('microdata stays inside its own recipe', () => {
  const card = (name: string, ings: string[], step: string, before = '') =>
    `<div itemscope itemtype="https://schema.org/Recipe">${before}<h1 itemprop="name">${name}</h1>` +
    ings.map((i) => `<span itemprop="recipeIngredient">${i}</span>`).join('') +
    `<div itemprop="recipeInstructions"><p>${step}</p></div></div>`;

  it("reads the recipe's name, not its author's, and not a related recipe further down", () => {
    const author = '<div itemprop="author" itemscope itemtype="https://schema.org/Person"><span itemprop="name">Pat Writer</span></div>';
    const html = `<html><body>${card('Corned Beef Hash', ['2 cups potatoes', '1 onion'], 'Fry it all.', author)}` +
      `<aside>${card('Related: Shepherd Pie', ['1 lb lamb', '3 carrots'], 'Bake it.')}</aside></body></html>`;
    const r = recipeFromHtml(html)!;
    expect(r.title).toBe('Corned Beef Hash');
    expect(r.ingredients).toEqual(['2 cups potatoes', '1 onion']);
    expect(r.steps).toEqual(['Fry it all.']);
  });

  it('still reads a recipe whose element never closes (broken markup)', () => {
    const html = '<html><body><div itemscope itemtype="https://schema.org/Recipe"><h1 itemprop="name">Hash</h1>' +
      '<div><span itemprop="recipeIngredient">2 cups potatoes</span><span itemprop="recipeIngredient">1 onion</span>' +
      '<div itemprop="recipeInstructions"><p>Fry.</p></div></body></html>';
    const r = recipeFromHtml(html)!;
    expect(r.ingredients).toEqual(['2 cups potatoes', '1 onion']);
  });
});
