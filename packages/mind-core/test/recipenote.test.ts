/**
 * The Recipe page and the text of the note it opens. Nothing typed may be changed by being read: each case is the note
 * as typed, and what the page must show for it.
 */
import { describe, expect, it } from 'vitest';
import { noteFromRecipe, parseIngredient, recipeBody, recipeFromNote, typedIngredient } from '../src/recipe';

const TYPED = `Grandma's soup 🍲 — costs $4.50 / €4, see @home #winter

Ingredients:
- 2 cups stock ($1.99!)
* 1 onion, "finely" chopped & fried @ 180°C
• 3 carrots 🥕
salt
For the topping:
½ cup crème fraîche

Method
1. Boil the stock — don't rush.
2) Add everything; wait 10–12 min.

| day | who |
|-----|-----|
| Mon | me  |

Notes: it's better the *next* day.

  - keeps for 3 days
https://example.com/soup?a=1&b=2#top`;

describe('a typed note on the Recipe page', () => {
  it('keeps every character that is not a list mark, a heading or a row number', () => {
    const r = recipeFromNote(TYPED);
    expect(r.ingredients).toEqual(['2 cups stock ($1.99!)', '1 onion, "finely" chopped & fried @ 180°C', '3 carrots 🥕', 'salt', 'For the topping:', '½ cup crème fraîche']);
    expect(r.steps.slice(0, 2)).toEqual(["Boil the stock — don't rush.", 'Add everything; wait 10–12 min.']);
    expect(r.before).toBe("Grandma's soup 🍲 — costs $4.50 / €4, see @home #winter");
    const all = noteFromRecipe(r);
    for (const words of ['| day | who |\n|-----|-----|\n| Mon | me  |', "Notes: it's better the *next* day.", 'keeps for 3 days', 'https://example.com/soup?a=1&b=2#top']) expect(all).toContain(words);
  });

  it('two recipes in one note are not mixed: the second stays as typed', () => {
    const second = 'Ingredients\n- 1 lime\nMethod\n1. Squeeze.';
    const r = recipeFromNote(`Ingredients\n- 2 eggs\nPrep\nBeat.\nMethod\nFry.\n\n${second}`);
    expect(r).toMatchObject({ ingredients: ['2 eggs'], steps: ['Beat.', 'Method:', 'Fry.'], after: second });
  });

  it('a note with nothing of a recipe in it is one piece of text, unchanged', () => {
    const text = 'Ring the plumber.\n\n\n  * indented, with a star\nTotal: $40 → paid 😀\n\nIngredients';
    const r = recipeFromNote(text);
    expect([r.before, r.ingredients, r.steps, r.after]).toEqual([text, [], [], '']);
  });

  it('lifts a title only when the note has none', () => {
    expect(recipeFromNote('Lemon cake\n2 eggs', true)).toMatchObject({ title: 'Lemon cake', before: '', ingredients: ['2 eggs'] });
    expect(recipeFromNote('Lemon cake\n2 eggs')).toMatchObject({ title: null, before: 'Lemon cake', ingredients: ['2 eggs'] });
  });
});

it('an ingredient typed on the page keeps its price and marks; one off a web page loses them', () => {
  expect(typedIngredient('1/2 CUP stock  ($1.99) *')).toBe('½ cup stock ($1.99) *');
  expect(parseIngredient('1/2 CUP stock  ($1.99) *')).toBe('½ cup stock');
  expect(typedIngredient('$5 of saffron')).toBe('$5 of saffron');
});

describe('a saved recipe', () => {
  it('comes back row for row, with the text above and below it, blank lines and all', () => {
    const ingredients = ['2 cups flour', 'For the glaze:', '1 egg @ room temp', '$5 of saffron', '- a dash', '1. brand'];
    const steps = ['Mix.', 'For the glaze:', 'Beat 2 eggs.', '2.5 hours later, 1.5 cups of water go in.'];
    const before = 'From **Mum**, 1987:\n\n\n# not a heading\n- 1 cup of nothing';
    const after = 'Good cold.\n\n1. first note\n2. second note\n\n- 2 cups more next time';
    const body = noteFromRecipe({ before, ingredients, steps, after });
    expect(body).toBe([before, recipeBody(ingredients, steps), after].join('\n\n'));
    const r = recipeFromNote(body);
    expect(r).toEqual({ title: null, before, ingredients, steps, after: r.after });
    expect(noteFromRecipe(r)).toBe(body);
  });
});

describe('any text at all', () => {
  // Letters, marks, money, emoji, bullets, headings, numbers and blank lines, thrown together 3000 times.
  let seed = 7;
  const rnd = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return Math.floor((seed / 0x80000000) * n); };
  const HEADS = ['', '', '', '- ', '* ', '• ', '1. ', '12) ', '# ', '> ', '| ', '  ', '**', '2 cups ', '½ tsp '];
  const LINES = ['Ingredients', 'ingredients:', 'Directions', 'Method', '**Ingredients**', '**Directions**', 'For the glaze:', 'For the glaze', '**For the glaze:**', '', '', '', '---'];
  const TAILS = ['', '', '.', '!', ':', ' $3', ' 😀', ' #tag', ' @me', ' €2 |', '  '];
  let n = 0;
  const line = () => rnd(3) === 0 ? LINES[rnd(LINES.length)]! : `${HEADS[rnd(HEADS.length)]}word${n++}${TAILS[rnd(TAILS.length)]}`;
  const texts = Array.from({ length: 3000 }, () => Array.from({ length: 1 + rnd(14) }, line).join('\n'));

  /** What a text says: its characters, less the marks the page puts back and white space. */
  const words = (s: string) => (s.match(/word\d+[^\s]*( [$€#@😀][^\n]*)?/gu) ?? []).map((w) => w.replace(/\*\*$/, '').replace(/:$/, '').trim()).sort();

  it('keeps every word and mark, whichever pile its line lands in', () => {
    for (const text of texts) {
      const r = recipeFromNote(text, rnd(2) === 0);
      expect(words([r.title ?? '', noteFromRecipe(r)].join('\n')), text).toEqual(words(text));
    }
  });

  it('reads its own writing back line for line, and then writes it the same every time', () => {
    const lines = (s: string) => s.split('\n').map((l) => l.trim()).filter(Boolean);
    for (const text of texts) {
      const once = noteFromRecipe(recipeFromNote(text));
      const twice = noteFromRecipe(recipeFromNote(once));
      expect(lines(twice), text).toEqual(lines(once));
      expect(noteFromRecipe(recipeFromNote(twice)), text).toBe(twice);
    }
  });

  it('a numbered list right under the steps is not more steps', () => {
    const body = noteFromRecipe({ before: '', ingredients: ['1 egg'], steps: ['Boil.'], after: '1. Ring Mum\n2. Pay $5' });
    expect(recipeFromNote(body)).toMatchObject({ steps: ['Boil.'], after: '1. Ring Mum\n2. Pay $5' });
  });
});
