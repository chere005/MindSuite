// The ingredient-LINE audit of 2026-11-29: ~640 real lines from three
// independent finders (US cooking units, metric and international cards,
// budget-site prices), each one's quantity, unit and name pinned. The rows
// are what a person reads off the badge and the row; a change that moves one
// should be one somebody meant. The regression tests below them name the
// defect each fix closed.
import { describe, expect, it } from 'vitest';
import {
  canonicalUnit, formatRecipe, ingredientParts, orderIngredients, parseIngredient, precleanOcrLine, qtyValue,
  recipeFromHtml, recipeFromPages, scaleIngredient, scaleRecipeBody, scrubLine, singularOf, stripIngredientNoise,
} from '../src/recipe';

/** [line, qty, unit, name] — ingredientParts of the line as written. */
const PARTS: [string, string | null, string | null, string][] = [
  ["1 Tbsp olive oil ($0.16)", "1", "tbsp", "olive oil"],
  ["2 cups rice $0.68", "2", "cups", "rice"],
  ["1/2 lb ground beef ($2.50*)", "½", "lb", "ground beef"],
  ["1 onion (0.32)", "1", null, "onion"],
  ["$1.99 for 2", null, null, ""],
  ["2 avocados ($1.99 for 2)", "2", null, "avocados"],
  ["1 can (15 oz.) black beans, $0.89", "1", "can", "(15 oz.) black beans"],
  ["1 tsp salt ($0.05)", "1", "tsp", "salt"],
  ["2 cloves garlic, minced ($0.16)", "2", "cloves", "garlic, minced"],
  ["1/4 cup chopped cilantro ($0.20)", "¼", "cup", "chopped cilantro"],
  ["1 lb. boneless skinless chicken breast ($3.99)", "1", "lb", "boneless skinless chicken breast"],
  ["2 Tbsp butter ($0.24) ", "2", "tbsp", "butter"],
  ["1 cup frozen corn ($0.48*)", "1", "cup", "frozen corn"],
  ["1 1/2 cups chicken broth ($0.20)", "1 ½", "cups", "chicken broth"],
  ["1/2 tsp cumin ($0.05)", "½", "tsp", "cumin"],
  ["1 jalapeño ($0.15)", "1", null, "jalapeño"],
  ["2 large eggs ($0.54)", "2", null, "large eggs"],
  ["8 oz. pasta $0.50", "8", "oz", "pasta"],
  ["1 (28 oz.) can crushed tomatoes ($1.29)", "1", "can", "(28 oz.) crushed tomatoes"],
  ["1/4 tsp black pepper (fresh ground) ($0.02)", "¼", "tsp", "black pepper (fresh ground)"],
  ["1 bunch green onions ($0.79)", "1", "bunch", "green onions"],
  ["2 medium carrots ($0.30)", "2", null, "medium carrots"],
  ["1 cup shredded cheddar ($1.00)", "1", "cup", "shredded cheddar"],
  ["1 Tbsp chili powder ($0.30)", "1", "tbsp", "chili powder"],
  ["1 lime ($0.25)", "1", null, "lime"],
  ["1 cup milk – $0.20", "1", "cup", "milk"],
  ["1 cup milk - $0.20", "1", "cup", "milk"],
  ["3 cups water (free)", "3", "cups", "water"],
  ["1/2 cup sour cream ($0.38) optional", "½", "cup", "sour cream optional"],
  ["1 tsp garlic powder $0.10", "1", "tsp", "garlic powder"],
  ["1 lb ground turkey $3.49/lb", "1", "lb", "ground turkey"],
  ["2 Tbsp. soy sauce ($.12)", "2", "tbsp", "soy sauce"],
  ["1 cup rice (0.21) ", "1", "cup", "rice"],
  ["4 oz cream cheese ($0.75 )", "4", "oz", "cream cheese"],
  ["1 tsp vanilla extract", "1", "tsp", "vanilla extract"],
  ["1 tsp. baking soda", "1", "tsp", "baking soda"],
  ["1 teaspoon salt", "1", "tsp", "salt"],
  ["2 teaspoons baking powder", "2", "tsp", "baking powder"],
  ["1 t. salt", "1", "tsp", "salt"],
  ["2 t cinnamon", "2", "tsp", "cinnamon"],
  ["1 T. sugar", "1", "tbsp", "sugar"],
  ["1 T butter", "1", "tbsp", "butter"],
  ["1 tbs soy sauce", "1", "tbsp", "soy sauce"],
  ["1 Tbls honey", "1", "tbsp", "honey"],
  ["1 tblsp oil", "1", "tbsp", "oil"],
  ["1 Tbl. flour", "1", "tbsp", "flour"],
  ["3 TBSP lemon juice", "3", "tbsp", "lemon juice"],
  ["1 Tablespoon olive oil", "1", "tbsp", "olive oil"],
  ["½ tsp kosher salt", "½", "tsp", "kosher salt"],
  ["1/2 teaspoon ground cumin", "½", "tsp", "ground cumin"],
  ["2 tsps paprika", "2", "tsp", "paprika"],
  ["1 tsp + 1/2 tsp salt", "1", "tsp", "+ 1/2 tsp salt"],
  ["1 heaping tablespoon cocoa powder", "1 heaping", "tbsp", "cocoa powder"],
  ["1 scant teaspoon salt", "1 scant", "tsp", "salt"],
  ["1 level tsp baking soda", "1 level", "tsp", "baking soda"],
  ["heaping 1/2 cup flour", "heaping ½", "cup", "flour"],
  ["scant 1/4 teaspoon nutmeg", "scant ¼", "tsp", "nutmeg"],
  ["1 cup sugar", "1", "cup", "sugar"],
  ["2 cups all-purpose flour", "2", "cups", "all-purpose flour"],
  ["1 c. milk", "1", "cup", "milk"],
  ["2 c flour", "2", "cup", "flour"],
  ["1 C. brown sugar, packed", "1", "cup", "brown sugar, packed"],
  ["1/3 cup water", "⅓", "cup", "water"],
  ["⅔ cup heavy cream", "⅔", "cup", "heavy cream"],
  ["3/4 cup buttermilk", "¾", "cup", "buttermilk"],
  ["1 cup plus 2 tablespoons flour", "1", "cup", "plus 2 tablespoons flour"],
  ["1 1/4 cups sugar, divided", "1 ¼", "cups", "sugar, divided"],
  ["1-1/2 cups milk", "1 ½", "cups", "milk"],
  ["1½ cups rice", "1 ½", "cups", "rice"],
  ["1 ½ cups oats", "1 ½", "cups", "oats"],
  ["1⁄2 cup butter, softened", "½", "cup", "butter, softened"],
  ["1 cup (2 sticks) unsalted butter, at room temperature", "1", "cup", "(2 sticks) unsalted butter, at room temperature"],
  ["1 cup (240 ml) whole milk", "1", "cup", "(240 ml) whole milk"],
  ["2 heaping cups spinach", "2 heaping", "cups", "spinach"],
  ["1 cup packed brown sugar", "1", "cup", "packed brown sugar"],
  ["1 cup firmly packed light brown sugar", "1", "cup", "firmly packed light brown sugar"],
  ["1 CUP SUGAR", "1", "cup", "SUGAR"],
  ["1cup flour", "1", "cup", "flour"],
  ["1/2c sugar", "½", "cup", "sugar"],
  ["1 1/2 c. flour", "1 ½", "cup", "flour"],
  ["8 fl oz heavy cream", "8", "fl oz", "heavy cream"],
  ["8 fl. oz. milk", "8", "fl oz", "milk"],
  ["4 fluid ounces lime juice", "4", "fl oz", "lime juice"],
  ["12 fl oz beer", "12", "fl oz", "beer"],
  ["6 oz cream cheese", "6", "oz", "cream cheese"],
  ["16 ounces pasta", "16", "oz", "pasta"],
  ["12 oz. bag chocolate chips", "12", "oz", "bag chocolate chips"],
  ["1 oz unsweetened chocolate", "1", "oz", "unsweetened chocolate"],
  ["2 oz. tequila", "2", "oz", "tequila"],
  ["1 OZ parmesan", "1", "oz", "parmesan"],
  ["1 pint heavy cream", "1", "pt", "heavy cream"],
  ["1 pt strawberries", "1", "pt", "strawberries"],
  ["2 pints cherry tomatoes", "2", "pt", "cherry tomatoes"],
  ["1 quart chicken stock", "1", "qt", "chicken stock"],
  ["1 qt. water", "1", "qt", "water"],
  ["2 qts vegetable broth", "2", "qt", "vegetable broth"],
  ["1 gallon whole milk", "1", "gal", "whole milk"],
  ["1/2 gal milk", "½", "gal", "milk"],
  ["1 gal. water", "1", "gal", "water"],
  ["1 lb ground beef", "1", "lb", "ground beef"],
  ["2 lbs potatoes", "2", "lb", "potatoes"],
  ["1 lb. bacon", "1", "lb", "bacon"],
  ["1 pound shrimp", "1", "lb", "shrimp"],
  ["1.5 pounds chicken thighs", "1.5", "lb", "chicken thighs"],
  ["2# ground beef", "2", "lb", "ground beef"],
  ["1 # butter", "1", "lb", "butter"],
  ["3 lbs. chuck roast", "3", "lb", "chuck roast"],
  ["1/2 pound mushrooms, sliced", "½", "lb", "mushrooms, sliced"],
  ["1 LB carrots", "1", "lb", "carrots"],
  ["1 lb dried black beans", "1", "lb", "dried black beans"],
  ["1 stick butter", "1", "stick", "butter"],
  ["2 sticks unsalted butter, softened", "2", "sticks", "unsalted butter, softened"],
  ["1 stick (1/2 cup) butter", "1", "stick", "(1/2 cup) butter"],
  ["½ stick butter, melted", "½", "stick", "butter, melted"],
  ["1 pinch salt", "1", "pinch", "salt"],
  ["a pinch of salt", null, null, "a pinch of salt"],
  ["pinch of nutmeg", null, null, "pinch of nutmeg"],
  ["2 pinches saffron", "2", "pinches", "saffron"],
  ["1 dash hot sauce", "1", "dash", "hot sauce"],
  ["a dash of Worcestershire sauce", null, null, "a dash of Worcestershire sauce"],
  ["2 dashes bitters", "2", "dashes", "bitters"],
  ["a smidgen of cayenne", null, null, "a smidgen of cayenne"],
  ["1 smidgen cayenne", "1", "smidgen", "cayenne"],
  ["pinch red pepper flakes", null, null, "pinch red pepper flakes"],
  ["1 1/2 cups flour", "1 ½", "cups", "flour"],
  ["1 and 1/2 cups milk", "1 ½", "cups", "milk"],
  ["2 1/4 tsp yeast", "2 ¼", "tsp", "yeast"],
  ["1/8 tsp cayenne", "⅛", "tsp", "cayenne"],
  ["⅛ teaspoon cloves", "⅛", "tsp", "cloves"],
  ["1 3/4 cups water", "1 ¾", "cups", "water"],
  ["0.5 cup oil", "0.5", "cup", "oil"],
  [".5 cup oil", "0.5", "cup", "oil"],
  ["2 ⅓ cups flour", "2 ⅓", "cups", "flour"],
  ["2⅓ cups flour", "2 ⅓", "cups", "flour"],
  ["10 1/2 oz cream of mushroom soup", "10 ½", "oz", "cream of mushroom soup"],
  ["1 5/8 cups milk", "1 ⅝", "cups", "milk"],
  ["1 1/2 lb pork shoulder", "1 ½", "lb", "pork shoulder"],
  ["1\u00a0½ cups flour", "1 ½", "cups", "flour"],
  ["1\u2009½ cups flour", "1 ½", "cups", "flour"],
  ["1\u202f1/2 cups flour", "1 ½", "cups", "flour"],
  ["1\u00a0cup\u00a0sugar", "1", "cup", "sugar"],
  ["1 ⁄ 2 cup sugar", "½", "cup", "sugar"],
  ["1 1⁄2 cups sugar", "1 ½", "cups", "sugar"],
  ["3/4 c sugar", "¾", "cup", "sugar"],
  ["12/3 cups flour", "1 ⅔", "cups", "flour"],
  ["1 10/16 cups flour", "1 10/16", "cups", "flour"],
  ["1-2 tsp chili flakes", "1-2", "tsp", "chili flakes"],
  ["1 to 2 tablespoons sugar", "1 to 2", "tbsp", "sugar"],
  ["1–2 cups broth", "1-2", "cups", "broth"],
  ["1—2 cups broth", "1-2", "cups", "broth"],
  ["1 or 2 jalapeños", "1 or 2", null, "jalapeños"],
  ["2-3 cloves garlic", "2-3", "cloves", "garlic"],
  ["1/2-1 tsp salt", "½-1", "tsp", "salt"],
  ["½–1 tsp salt", "½-1", "tsp", "salt"],
  ["1 1/2-2 cups flour", "1 ½-2", "cups", "flour"],
  ["3 to 4 pounds chicken", "3 to 4", "lb", "chicken"],
  ["2 - 3 Tbsp water", "2-3", "tbsp", "water"],
  ["4-6 slices bacon", "4-6", "slices", "bacon"],
  ["1-1/2 to 2 cups water", "1 ½ to 2", "cups", "water"],
  ["1 (14.5 oz) can diced tomatoes", "1", "can", "(14.5 oz) diced tomatoes"],
  ["1 (14.5-ounce) can diced tomatoes", "1", "can", "(14.5-ounce) diced tomatoes"],
  ["2 (8-ounce) packages cream cheese, softened", "2", "packages", "(8-ounce) cream cheese, softened"],
  ["one 28-ounce can crushed tomatoes", "1", "can", "(28-ounce) crushed tomatoes"],
  ["1 15-ounce can chickpeas, drained and rinsed", "1", "can", "(15-ounce) chickpeas, drained and rinsed"],
  ["2 (15 oz.) cans black beans", "2", "cans", "(15 oz.) black beans"],
  ["1 (16 oz) package spaghetti", "1", "package", "(16 oz) spaghetti"],
  ["1 12-oz bag frozen peas", "1", "bag", "(12-oz) frozen peas"],
  ["2 cans (14.5 oz each) diced tomatoes", "2", "cans", "(14.5 oz each) diced tomatoes"],
  ["1 can (10 3/4 oz) cream of mushroom soup", "1", "can", "(10 3/4 oz) cream of mushroom soup"],
  ["1 (.25 oz) packet active dry yeast", "1", "packet", "(0.25 oz) active dry yeast"],
  ["1 (8 oz.) block cream cheese", "1", "block", "(8 oz.) cream cheese"],
  ["1 14 oz can coconut milk", "1", "can", "(14 oz) coconut milk"],
  ["1 large egg", "1", null, "large egg"],
  ["2 large eggs, beaten", "2", null, "large eggs, beaten"],
  ["3 eggs", "3", null, "eggs"],
  ["1 egg yolk", "1", null, "egg yolk"],
  ["4 cloves garlic", "4", "cloves", "garlic"],
  ["1 clove garlic", "1", "clove", "garlic"],
  ["1 garlic clove, minced", "1", null, "garlic clove, minced"],
  ["3 sprigs fresh thyme", "3", "sprigs", "fresh thyme"],
  ["1 sprig rosemary", "1", "sprig", "rosemary"],
  ["4 slices bacon", "4", "slices", "bacon"],
  ["1 head garlic", "1", "head", "garlic"],
  ["1 head romaine lettuce", "1", "head", "romaine lettuce"],
  ["1 bunch cilantro", "1", "bunch", "cilantro"],
  ["2 bunches kale", "2", "bunches", "kale"],
  ["2 stalks celery, chopped", "2", "stalks", "celery, chopped"],
  ["1 celery stalk", "1", null, "celery stalk"],
  ["2 ears corn", "2", "ears", "corn"],
  ["4 ears of corn", "4", "ears", "corn"],
  ["1 medium onion, diced", "1", null, "medium onion, diced"],
  ["1 small red onion, finely diced", "1", null, "small red onion, finely diced"],
  ["2 ribs celery", "2", "ribs", "celery"],
  ["2 bay leaves", "2", null, "bay leaves"],
  ["3 green onions, thinly sliced", "3", null, "green onions, thinly sliced"],
  ["2 lg eggs", "2", null, "lg eggs"],
  ["1 med. onion", "1", null, "med. onion"],
  ["1 pkg cream cheese", "1", "pkg", "cream cheese"],
  ["1 dozen eggs", "1", "dozen", "eggs"],
  ["a handful of spinach", null, null, "a handful of spinach"],
  ["a handful fresh basil leaves", null, null, "a handful fresh basil leaves"],
  ["salt to taste", null, null, "salt to taste"],
  ["freshly ground black pepper, to taste", null, null, "freshly ground black pepper, to taste"],
  ["fresh ground pepper", null, null, "fresh ground pepper"],
  ["1 tsp fresh ground pepper", "1", "tsp", "fresh ground pepper"],
  ["olive oil, for drizzling", null, null, "olive oil, for drizzling"],
  ["1/4 cup sugar, plus 2 Tbsp", "¼", "cup", "sugar, plus 2 Tbsp"],
  ["2 tbsp olive oil, divided", "2", "tbsp", "olive oil, divided"],
  ["1 cup broth, or more as needed", "1", "cup", "broth, or more as needed"],
  ["about 1 cup water", "about 1", "cup", "water"],
  ["about 2 lbs chicken", "about 2", "lb", "chicken"],
  ["~2 Tbsp butter", "~2", "tbsp", "butter"],
  ["1 tablespoon sugar (or more)", "1", "tbsp", "sugar (or more)"],
  ["1 cup rice x2", "2", "cups", "rice"],
  ["2 cups flour (x2)", "4", "cups", "flour"],
  ["garlic cloves x 4", "4", null, "garlic cloves"],
  ["eggs x6", "6", null, "eggs"],
  ["1 cup butter, at room temperature", "1", "cup", "butter, at room temperature"],
  ["2 cups chopped onion", "2", "cups", "chopped onion"],
  ["1 cup finely chopped onion", "1", "cup", "finely chopped onion"],
  ["3 tomatoes, seeded and chopped", "3", null, "tomatoes, seeded and chopped"],
  ["1 cup cooked rice", "1", "cup", "cooked rice"],
  ["2 cups shredded mozzarella cheese", "2", "cups", "shredded mozzarella cheese"],
  ["1 red pepper, diced", "1", null, "red pepper, diced"],
  ["1 red bell pepper", "1", null, "red bell pepper"],
  ["1/2 tsp crushed red pepper flakes", "½", "tsp", "crushed red pepper flakes"],
  ["1 tsp ground black pepper", "1", "tsp", "ground black pepper"],
  ["1/4 tsp cracked black pepper", "¼", "tsp", "cracked black pepper"],
  ["1 tsp freshly ground black pepper", "1", "tsp", "freshly ground black pepper"],
  ["1 green pepper", "1", null, "green pepper"],
  ["1 tsp red pepper flakes", "1", "tsp", "red pepper flakes"],
  ["1 tsp fresh cracked pepper", "1", "tsp", "fresh cracked pepper"],
  ["milk 1 gal", null, null, "milk 1 gal"],
  ["ground beef 2 lb", null, null, "ground beef 2 lb"],
  ["butter - 2 sticks", null, null, "butter - 2 sticks"],
  ["eggs (1 dozen)", null, null, "eggs (1 dozen)"],
  ["2 lb bag carrots", "2", "lb", "bag carrots"],
  ["1 tbsp.olive oil", "1", "tbsp", "olive oil"],
  ["2tsp salt", "2", "tsp", "salt"],
  ["1Tbsp oil", "1", "tbsp", "oil"],
  ["200 g flour", "200", "g", "flour"],
  ["200g flour", "200", "g", "flour"],
  ["200 G Flour", "200", "g", "Flour"],
  ["200 grams plain flour", "200", "g", "plain flour"],
  ["200 gram sugar", "200", "g", "sugar"],
  ["200gr sugar", "200", "g", "sugar"],
  ["200 gr. sugar", "200", "g", "sugar"],
  ["200 g. caster sugar", "200", "g", "caster sugar"],
  ["1 kg potatoes", "1", "kg", "potatoes"],
  ["1kg potatoes", "1", "kg", "potatoes"],
  ["1 kilo potatoes", "1", "kg", "potatoes"],
  ["1 kilogram beef mince", "1", "kg", "beef mince"],
  ["2 kilos onions", "2", "kg", "onions"],
  ["500 mg saffron", "500", "mg", "saffron"],
  ["500mg vitamin c powder", "500", "mg", "vitamin c powder"],
  ["250 ml milk", "250", "ml", "milk"],
  ["250ml milk", "250", "ml", "milk"],
  ["250 mL milk", "250", "ml", "milk"],
  ["250 ML milk", "250", "ml", "milk"],
  ["250 ml. milk", "250", "ml", "milk"],
  ["250 millilitres milk", "250", "ml", "milk"],
  ["250 milliliters milk", "250", "ml", "milk"],
  ["250 millilitre milk", "250", "ml", "milk"],
  ["1 l stock", "1", "l", "stock"],
  ["1 L stock", "1", "l", "stock"],
  ["1l stock", "1", "l", "stock"],
  ["1 litre chicken stock", "1", "l", "chicken stock"],
  ["1 liter chicken stock", "1", "l", "chicken stock"],
  ["2 litres water", "2", "l", "water"],
  ["1.5 litres vegetable stock", "1.5", "l", "vegetable stock"],
  ["4 cl rum", "4", "cl", "rum"],
  ["4cl gin", "4", "cl", "gin"],
  ["2 dl cream", "2", "dl", "cream"],
  ["2dl single cream", "2", "dl", "single cream"],
  ["1 fl oz brandy", "1", "fl oz", "brandy"],
  ["8 floz milk", "8", "fl oz", "milk"],
  ["16 fl oz (475ml) water", "16", "fl oz", "(475ml) water"],
  ["1,5 kg potatoes", "1.5", "kg", "potatoes"],
  ["0,5 l milk", "0.5", "l", "milk"],
  ["2,25 kg pork shoulder", "2.25", "kg", "pork shoulder"],
  ["1,000 g flour", "1000", "g", "flour"],
  ["1 000 g flour", "1000", "g", "flour"],
  ["1\u00a0000 g flour", "1000", "g", "flour"],
  ["1\u2009000 g flour", "1000", "g", "flour"],
  ["1.000 g Mehl", "1000", "g", "Mehl"],
  ["200\u00a0g flour", "200", "g", "flour"],
  ["200\u202fg flour", "200", "g", "flour"],
  ["0.5kg chicken thighs", "0.5", "kg", "chicken thighs"],
  [".5 kg rice", "0.5", "kg", "rice"],
  ["200-250 g flour", "200-250", "g", "flour"],
  ["200–250 g flour", "200-250", "g", "flour"],
  ["200—250 g flour", "200-250", "g", "flour"],
  ["200 - 250g flour", "200-250", "g", "flour"],
  ["200g-250g flour", "200-250", "g", "flour"],
  ["1 to 1,5 l stock", "1 to 1.5", "l", "stock"],
  ["100/150 ml milk", "100-150", "ml", "milk"],
  ["1–2 tbsp oil", "1-2", "tbsp", "oil"],
  ["2 x 400g tins chopped tomatoes", "2", "tins", "(400g) chopped tomatoes"],
  ["2 x 400 g cans chickpeas", "2", "cans", "(400 g) chickpeas"],
  ["2x400g tins chopped tomatoes", "2", "tins", "(400g) chopped tomatoes"],
  ["2 × 400g tins chopped tomatoes", "2", "tins", "(400g) chopped tomatoes"],
  ["1 x 400g tin coconut milk", "1", "tin", "(400g) coconut milk"],
  ["1 tin chopped tomatoes", "1", "tin", "chopped tomatoes"],
  ["1 tin (400g) chickpeas, drained", "1", "tin", "(400g) chickpeas, drained"],
  ["2 tins coconut milk", "2", "tins", "coconut milk"],
  ["1 400g tin black beans", "1", "tin", "(400g) black beans"],
  ["400g tin chopped tomatoes", "400", "g", "tin chopped tomatoes"],
  ["1 punnet cherry tomatoes", "1", "punnet", "cherry tomatoes"],
  ["2 punnets strawberries", "2", "punnets", "strawberries"],
  ["1 punnet (250g) raspberries", "1", "punnet", "(250g) raspberries"],
  ["1 bag spinach (200g)", "1", "bag", "spinach (200g)"],
  ["1 packet (7g) dried yeast", "1", "packet", "(7g) dried yeast"],
  ["1 sachet fast-action yeast", "1", "sachet", "fast-action yeast"],
  ["1 x 7g sachet fast-action dried yeast", "1", "sachet", "(7g) fast-action dried yeast"],
  ["1 jar (350g) passata", "1", "jar", "(350g) passata"],
  ["1 block (250g) butter", "1", "block", "(250g) butter"],
  ["1 bunch coriander", "1", "bunch", "coriander"],
  ["2 bunches spring onions", "2", "bunches", "spring onions"],
  ["3 cloves garlic, crushed", "3", "cloves", "garlic, crushed"],
  ["3 garlic cloves, crushed", "3", null, "garlic cloves, crushed"],
  ["1 knob ginger", "1", "knob", "ginger"],
  ["2 sticks celery", "2", "sticks", "celery"],
  ["1 stick (113g) butter", "1", "stick", "(113g) butter"],
  ["knob of butter", null, null, "knob of butter"],
  ["a knob of butter", null, null, "a knob of butter"],
  ["a large knob of butter", null, null, "a large knob of butter"],
  ["glug of olive oil", null, null, "glug of olive oil"],
  ["a glug of olive oil", null, null, "a glug of olive oil"],
  ["a good glug of olive oil", null, null, "a good glug of olive oil"],
  ["a splash of white wine", null, null, "a splash of white wine"],
  ["a handful of basil leaves", null, null, "a handful of basil leaves"],
  ["a small handful of parsley", null, null, "a small handful of parsley"],
  ["a big pinch of sea salt", null, null, "a big pinch of sea salt"],
  ["a sprig of rosemary", null, null, "a sprig of rosemary"],
  ["few sprigs thyme", null, null, "few sprigs thyme"],
  ["salt and pepper, to taste", null, null, "salt and pepper, to taste"],
  ["1 dessertspoon honey", "1", "dsp", "honey"],
  ["2 dessertspoons sugar", "2", "dsp", "sugar"],
  ["1 dsp honey", "1", "dsp", "honey"],
  ["1 heaped tbsp flour", "1 heaped", "tbsp", "flour"],
  ["1 heaped tablespoon cocoa powder", "1 heaped", "tbsp", "cocoa powder"],
  ["2 heaped tsp baking powder", "2 heaped", "tsp", "baking powder"],
  ["1 level tsp salt", "1 level", "tsp", "salt"],
  ["1 rounded tbsp sugar", "1 rounded", "tbsp", "sugar"],
  ["1 scant tsp salt", "1 scant", "tsp", "salt"],
  ["1 tbs olive oil", "1", "tbsp", "olive oil"],
  ["1 tblsp olive oil", "1", "tbsp", "olive oil"],
  ["1 tbl olive oil", "1", "tbsp", "olive oil"],
  ["1 Tbsp. olive oil", "1", "tbsp", "olive oil"],
  ["1 tbsp. olive oil", "1", "tbsp", "olive oil"],
  ["1 T olive oil", "1", "tbsp", "olive oil"],
  ["1 t salt", "1", "tsp", "salt"],
  ["1 tsp. salt", "1", "tsp", "salt"],
  ["2 teasp salt", "2", "tsp", "salt"],
  ["1 cup (250ml) milk", "1", "cup", "(250ml) milk"],
  ["1 metric cup milk", "1", null, "metric cup milk"],
  ["1 cup (240 ml) milk", "1", "cup", "(240 ml) milk"],
  ["1 C milk", "1", "cup", "milk"],
  ["½ cup (125ml) cream", "½", "cup", "(125ml) cream"],
  ["1 ½ cups (375ml) stock", "1 ½", "cups", "(375ml) stock"],
  ["1½ cups (375ml) stock", "1 ½", "cups", "(375ml) stock"],
  ["1 1⁄2 cups flour", "1 ½", "cups", "flour"],
  ["1⁄2 cup sugar", "½", "cup", "sugar"],
  ["3⁄4 cup milk", "¾", "cup", "milk"],
  ["⅛ tsp cayenne", "⅛", "tsp", "cayenne"],
  ["⅕ cup oil", "1/5", "cup", "oil"],
  ["225g (8 oz) flour", "225", "g", "(8 oz) flour"],
  ["225 g/8 oz plain flour", "225", "g", "(8 oz) plain flour"],
  ["225g / 8oz self-raising flour", "225", "g", "(8 oz) self-raising flour"],
  ["8 oz (225g) flour", "8", "oz", "(225g) flour"],
  ["1 lb (450g) minced beef", "1", "lb", "(450g) minced beef"],
  ["450g (1lb) minced beef", "450", "g", "(1lb) minced beef"],
  ["300ml (½ pint) double cream", "300", "ml", "(½ pint) double cream"],
  ["600ml/1 pint milk", "600", "ml", "(1 pt) milk"],
  ["1.2 litres (2 pints) stock", "1.2", "l", "(2 pints) stock"],
  ["50g (2oz) butter, softened", "50", "g", "(2oz) butter, softened"],
  ["2 tbsp (30 ml) olive oil", "2", "tbsp", "(30 ml) olive oil"],
  ["100g/3½oz dark chocolate", "100", "g", "(3 ½ oz) dark chocolate"],
  ["175g/6oz caster sugar", "175", "g", "(6 oz) caster sugar"],
  ["180°C / 160°C fan / gas mark 4", null, null, "180°C / 160°C fan / gas mark 4"],
  ["Gas mark 6", null, null, "Gas mark 6"],
  ["gas mark 4 (180°C)", null, null, "gas mark 4 (180°C)"],
  ["200°C oven", null, null, "200°C oven"],
  ["350°F", null, null, "350°F"],
  ["Oven 180 °C", null, null, "Oven 180 °C"],
  ["2 EL Olivenöl", "2", "tbsp", "Olivenöl"],
  ["1 TL Salz", "1", "tsp", "Salz"],
  ["1 Prise Salz", "1", "pinch", "Salz"],
  ["1 Bund Petersilie", "1", "bunch", "Petersilie"],
  ["500 g Mehl", "500", "g", "Mehl"],
  ["250 ml Milch", "250", "ml", "Milch"],
  ["1 Pck. Backpulver", "1", "packet", "Backpulver"],
  ["1 Stück Ingwer", "1", "piece", "Ingwer"],
  ["2 Zehen Knoblauch", "2", "cloves", "Knoblauch"],
  ["1 Dose Tomaten", "1", "can", "Tomaten"],
  ["etwas Butter", null, null, "etwas Butter"],
  ["Salz und Pfeffer", null, null, "Salz und Pfeffer"],
  ["3 Eier", "3", null, "Eier"],
  ["1/2 TL Zimt", "½", "tsp", "Zimt"],
  ["1 EL Zucker", "1", "tbsp", "Zucker"],
  ["2 c. à soupe d'huile d'olive", "2", "tbsp", "huile d'olive"],
  ["1 c. à café de sel", "1", "tsp", "sel"],
  ["1 cuillère à soupe de sucre", "1", "tbsp", "sucre"],
  ["1 cuill. à café de cannelle", "1", "tsp", "cannelle"],
  ["1 c.à.s. de miel", "1", "tbsp", "miel"],
  ["1 cs de miel", "1", null, "cs de miel"],
  ["1 pincée de sel", "1", "pinch", "sel"],
  ["2 gousses d'ail", "2", "cloves", "ail"],
  ["250 g de farine", "250", "g", "farine"],
  ["20 cl de crème fraîche", "20", "cl", "crème fraîche"],
  ["1 l de lait", "1", "l", "lait"],
  ["sel, poivre", null, null, "sel, poivre"],
  ["2 cucchiai di olio d'oliva", "2", "tbsp", "olio d'oliva"],
  ["1 cucchiaino di sale", "1", "tsp", "sale"],
  ["200 g di farina 00", "200", "g", "farina 00"],
  ["1 spicchio di aglio", "1", "clove", "aglio"],
  ["sale q.b.", null, null, "sale q.b."],
  ["pepe q.b.", null, null, "pepe q.b."],
  ["500 ml di latte", "500", "ml", "latte"],
  ["1 pizzico di sale", "1", "pinch", "sale"],
  ["醤油 大さじ2", null, null, "醤油 大さじ2"],
  ["大さじ2 醤油", null, null, "大さじ2 醤油"],
  ["小さじ1 塩", null, null, "小さじ1 塩"],
  ["砂糖 小さじ1/2", null, null, "砂糖 小さじ1/2"],
  ["米 2カップ", null, null, "米 2カップ"],
  ["豚肉 200g", null, null, "豚肉 200g"],
  ["玉ねぎ 1個", null, null, "玉ねぎ 1個"],
  ["にんじん 1本", null, null, "にんじん 1本"],
  ["にんにく 1片", null, null, "にんにく 1片"],
  ["200g. flour", "200", "g", "flour"],
  ["2OOg flour", "2", null, "OOg flour"],
  ["1Og butter", "1", null, "Og butter"],
  ["l50ml milk", null, null, "l50ml milk"],
  ["250 mls milk", "250", "ml", "milk"],
  ["2 kgs potatoes", "2", "kg", "potatoes"],
  ["3 lbs potatoes", "3", "lb", "potatoes"],
  ["100 grs sugar", "100", "g", "sugar"],
  ["flour 500g", null, null, "flour 500g"],
  ["Milk - 2L", null, null, "Milk - 2L"],
  ["butter 250 g", null, null, "butter 250 g"],
  ["eggs x 6", "6", null, "eggs"],
  ["6 x eggs", "6", null, "eggs"],
  ["Tomatoes x2", "2", null, "Tomatoes"],
  ["2 cups long grain white rice ($0.68)", "2", "cups", "long grain white rice"],
  ["1 yellow onion ($0.32)", "1", null, "yellow onion"],
  ["1 15oz. can black beans ($0.89)", "1", "can", "(15oz) black beans"],
  ["1 can (15 oz.) black beans ($0.89)", "1", "can", "(15 oz.) black beans"],
  ["1/4 tsp salt ($0.02)", "¼", "tsp", "salt"],
  ["2 Tbsp butter ($0.26)", "2", "tbsp", "butter"],
  ["1 lb. boneless skinless chicken thighs ($3.24)", "1", "lb", "boneless skinless chicken thighs"],
  ["4 large eggs ($0.84)", "4", null, "large eggs"],
  ["1/2 bunch cilantro ($0.40)", "½", "bunch", "cilantro"],
  ["8 oz. pasta ($0.50)", "8", "oz", "pasta"],
  ["1 cup frozen corn ($0.33)", "1", "cup", "frozen corn"],
  ["2 green onions ($0.20)", "2", null, "green onions"],
  ["1/4 cup sour cream ($0.35)", "¼", "cup", "sour cream"],
  ["1 jalapeño ($0.10)", "1", null, "jalapeño"],
  ["1 (15 oz.) can diced tomatoes ($0.59)", "1", "can", "(15 oz.) diced tomatoes"],
  ["2 Tbsp all-purpose flour ($0.02)", "2", "tbsp", "all-purpose flour"],
  ["1/2 cup water ($0.00)", "½", "cup", "water"],
  ["3 medium potatoes ($1.06)", "3", null, "medium potatoes"],
  ["1 tsp smoked paprika ($0.10) ", "1", "tsp", "smoked paprika"],
  ["1 Tbsp soy sauce ($0.06)", "1", "tbsp", "soy sauce"],
  ["2 lbs. chicken drumsticks ($3.98)", "2", "lb", "chicken drumsticks"],
  ["12 oz. frozen broccoli ($1.00)", "12", "oz", "frozen broccoli"],
  ["1 onion ( 0.32)", "1", null, "onion"],
  ["1 Tbsp olive oil $.16", "1", "tbsp", "olive oil"],
  ["1 Tbsp olive oil ($.16)", "1", "tbsp", "olive oil"],
  ["2 carrots – $0.45", "2", null, "carrots"],
  ["2 carrots — $0.45", "2", null, "carrots"],
  ["2 carrots - $0.45", "2", null, "carrots"],
  ["1 lb ground turkey $3.49", "1", "lb", "ground turkey"],
  ["1 lb ground turkey ($3.49)*", "1", "lb", "ground turkey"],
  ["1 bell pepper ($1)", "1", null, "bell pepper"],
  ["1 bell pepper ($1.5)", "1", null, "bell pepper"],
  ["1 bell pepper $1", "1", null, "bell pepper"],
  ["1 bag spinach ($12.99)", "1", "bag", "spinach"],
  ["1 whole chicken ($10.47)", "1", null, "whole chicken"],
  ["1 pork shoulder ($112.50)", "1", null, "pork shoulder"],
  ["1 cup milk ($0.25) (optional)", "1", "cup", "milk (optional)"],
  ["1 cup milk, $0.25, optional", "1", "cup", "milk, optional"],
  ["1/2 cup salsa ($0.50), plus more for serving", "½", "cup", "salsa, plus more for serving"],
  ["1 cup milk (with juices, $0.50)", "1", "cup", "milk (with juices)"],
  ["1 can tomatoes (with juices, $0.89)", "1", "can", "tomatoes (with juices)"],
  ["1 Tbsp olive oil ($0.16) divided", "1", "tbsp", "olive oil divided"],
  ["1/4 cup parmesan $0.62", "¼", "cup", "parmesan"],
  ["2 Tbsp brown sugar ($0.08 )", "2", "tbsp", "brown sugar"],
  ["2 Tbsp brown sugar (\u00a0$0.08\u00a0)", "2", "tbsp", "brown sugar"],
  ["200 g Mehl (£1.20)", "200", "g", "Mehl"],
  ["200 g plain flour £1.20", "200", "g", "plain flour"],
  ["250 g Quark (€0,89)", "250", "g", "Quark"],
  ["250 g quark €0,89", "250", "g", "quark"],
  ["250 g quark (1,20 €)", "250", "g", "quark"],
  ["250 g quark 1,20 €", "250", "g", "quark"],
  ["1 Zwiebel (0,25 €)", "1", null, "Zwiebel"],
  ["300 g tofu (¥200)", "300", "g", "tofu"],
  ["300 g tofu ¥200", "300", "g", "tofu"],
  ["1 kg potatoes (£0.95)", "1", "kg", "potatoes"],
  ["500 ml milk (€0.79)", "500", "ml", "milk"],
  ["2 eggs (50p)", "2", null, "eggs"],
  ["1 cup rice (USD 0.40)", "1", "cup", "rice"],
  ["1 cup rice (CA$0.55)", "1", "cup", "rice"],
  ["1 cup rice (A$0.55)", "1", "cup", "rice"],
  ["1 cup rice (₹20)", "1", "cup", "rice"],
  ["1 cup rice (20¢)", "1", "cup", "rice"],
  ["1,5 kg Kartoffeln (2,49 €)", "1.5", "kg", "Kartoffeln"],
  ["1 lb ground beef @ $2/lb", "1", "lb", "ground beef"],
  ["2 avocados @ $1.25 each", "2", null, "avocados"],
  ["2 avocados ($1.25 each)", "2", null, "avocados"],
  ["2 avocados, $1.99 for 2", "2", null, "avocados"],
  ["$1.99 for 2 avocados", "2", null, "avocados"],
  ["1 lb carrots (about $3)", "1", "lb", "carrots"],
  ["1 lb carrots (approx. $0.99)", "1", "lb", "carrots"],
  ["1 lb carrots (~$0.99)", "1", "lb", "carrots"],
  ["3 lb chuck roast ($4.99/lb)", "3", "lb", "chuck roast"],
  ["3 lb chuck roast ($4.99 per lb)", "3", "lb", "chuck roast"],
  ["3 lb chuck roast ($14.97 total)", "3", "lb", "chuck roast"],
  ["1 dozen eggs ($2.99/dozen)", "1", "dozen", "eggs"],
  ["2 limes (2 for $1)", "2", null, "limes"],
  ["2 limes, 2/$1", "2", null, "limes"],
  ["1 cup rice ($0.68 per cup)", "1", "cup", "rice"],
  ["$0.68 1 cup rice", "1", "cup", "rice"],
  ["1 cup rice............$0.68", "1", "cup", "rice"],
  ["1 cup rice\t$0.68", "1", "cup", "rice"],
  ["1/2 lb ground beef*", "½", "lb", "ground beef"],
  ["1/2 lb ground beef ($2.50)*", "½", "lb", "ground beef"],
  ["*price at time of posting", null, null, ""],
  ["*Prices at time of publishing", null, null, ""],
  ["1 Tbsp olive oil¹", "1", "tbsp", "olive oil"],
  ["1 Tbsp olive oil ²", "1", "tbsp", "olive oil"],
  ["1 cup buttermilk†", "1", "cup", "buttermilk"],
  ["1 cup buttermilk‡", "1", "cup", "buttermilk"],
  ["1 cup buttermilk (see note 1)", "1", "cup", "buttermilk"],
  ["1 cup buttermilk, see note 1", "1", "cup", "buttermilk"],
  ["1 cup buttermilk (Note 2)", "1", "cup", "buttermilk"],
  ["1 cup buttermilk [note]", "1", "cup", "buttermilk"],
  ["1 cup buttermilk [1]", "1", "cup", "buttermilk"],
  ["1 cup buttermilk (see notes)", "1", "cup", "buttermilk"],
  ["2 tsp vanilla extract (optional)", "2", "tsp", "vanilla extract (optional)"],
  ["1 cup buttermilk*, (see note)", "1", "cup", "buttermilk"],
  ["1 cup buttermilk **", "1", "cup", "buttermilk"],
  ["1 Tbsp gochujang (I use Mother-in-Law's) (affiliate link)", "1", "tbsp", "gochujang (I use Mother-in-Law's)"],
  ["1 tsp fish sauce (affiliate link)", "1", "tsp", "fish sauce"],
  ["1 tsp fish sauce - Buy on Amazon", "1", "tsp", "fish sauce"],
  ["1 tsp fish sauce Buy on Amazon", "1", "tsp", "fish sauce"],
  ["1 tsp fish sauce (buy it here)", "1", "tsp", "fish sauce"],
  ["1 tsp fish sauce (#ad)", "1", "tsp", "fish sauce"],
  ["1 tsp fish sauce (Shop Now)", "1", "tsp", "fish sauce"],
  ["1 tsp fish sauce (I use Red Boat)", "1", "tsp", "fish sauce (I use Red Boat)"],
  ["1 tsp fish sauce (this one: https://amzn.to/3xyz)", "1", "tsp", "fish sauce"],
  ["1 tsp fish sauce (paid link)", "1", "tsp", "fish sauce"],
  ["1 tsp fish sauce (sponsored)", "1", "tsp", "fish sauce"],
  ["1.5 cups milk", "1.5", "cups", "milk"],
  ["2.25 oz cream cheese", "2.25", "oz", "cream cheese"],
  ["0.25 cup honey", "0.25", "cup", "honey"],
  [".5 cup honey", "0.5", "cup", "honey"],
  ["1 (2.25 oz) can sliced olives", "1", "can", "(2.25 oz) sliced olives"],
  ["1 can (2.25 oz) sliced olives", "1", "can", "(2.25 oz) sliced olives"],
  ["500 g 00 flour", "500", "g", "00 flour"],
  ["2 cups \"00\" flour", "2", "cups", "\"00\" flour"],
  ["00 flour, for dusting", null, null, "00 flour, for dusting"],
  ["1 can 7-Up", "1", "can", "7-Up"],
  ["12 oz 7-Up", "12", "oz", "7-Up"],
  ["7-Up, to top", null, null, "7-Up, to top"],
  ["1 cup V8 juice", "1", "cup", "V8 juice"],
  ["V8 juice", null, null, "V8 juice"],
  ["1 cup 1/2 & 1/2 (half and half)", "1", "cup", "1/2 & 1/2 (half and half)"],
  ["1/2 & 1/2", null, null, "1/2 & 1/2"],
  ["1/2 cup half & half", "½", "cup", "half & half"],
  ["2 Tbsp A1 sauce", "2", "tbsp", "A1 sauce"],
  ["A1 sauce, to serve", null, null, "A1 sauce, to serve"],
  ["1 tsp 5-spice powder", "1", "tsp", "5-spice powder"],
  ["5-spice powder", null, null, "5-spice powder"],
  ["1 tsp Chinese five spice", "1", "tsp", "Chinese five spice"],
  ["1 cup 2% milk", "1", "cup", "2% milk"],
  ["2% milk", null, null, "2% milk"],
  ["1 lb 80/20 ground beef", "1", "lb", "80/20 ground beef"],
  ["1 lb 85% lean ground beef", "1", "lb", "85% lean ground beef"],
  ["1 14.5-ounce can diced tomatoes", "1", "can", "(14.5-ounce) diced tomatoes"],
  ["1 x 400g tin chickpeas", "1", "tin", "(400g) chickpeas"],
  ["2 x 400g tins chickpeas", "2", "tins", "(400g) chickpeas"],
  ["2x 400g tins chickpeas", "2", "tins", "(400g) chickpeas"],
  ["1 cup Rice Krispies", "1", "cup", "Rice Krispies"],
  ["1 cup 7 grain cereal", "1", "cup", "7 grain cereal"],
  ["1 Tbsp Dijon (about 0.5 oz)", "1", "tbsp", "Dijon (about 0.5 oz)"],
  ["1 ½ cups (360 ml) milk", "1 ½", "cups", "(360 ml) milk"],
  ["2.5 lb pork shoulder", "2.5", "lb", "pork shoulder"],
  ["0.75 lb shrimp", "0.75", "lb", "shrimp"],
  ["1.25 cups sugar", "1.25", "cups", "sugar"],
  ["10.5 oz can cream of mushroom soup", "10.5", "oz", "can cream of mushroom soup"],
  ["1 (10.75 oz) can cream of chicken soup", "1", "can", "(10.75 oz) cream of chicken soup"],
  ["3.5 oz dark chocolate (70%)", "3.5", "oz", "dark chocolate (70%)"],
  ["1 tsp Old Bay", "1", "tsp", "Old Bay"],
  ["1 cup Hellmann's mayonnaise", "1", "cup", "Hellmann's mayonnaise"],
  ["1 tbsp 100% pure maple syrup", "1", "tbsp", "100% pure maple syrup"],
  ["1 cup cream (35% fat)", "1", "cup", "cream (35% fat)"],
  ["2 cups 1% milk", "2", "cups", "1% milk"],
  ["1 lb 90/10 ground beef ($4.99)", "1", "lb", "90/10 ground beef"],
  ["1 (12 oz) can 7-Up ($0.50)", "1", "can", "(12 oz) 7-Up"],
  ["1 cup V8 juice ($0.40)", "1", "cup", "V8 juice"],
  ["1 tsp 5-spice powder ($0.15)", "1", "tsp", "5-spice powder"],
  ["500 g 00 flour (£1.10)", "500", "g", "00 flour"],
  ["1.5 cups milk ($0.38)", "1.5", "cups", "milk"],
  ["2.25 oz cream cheese (0.50)", "2.25", "oz", "cream cheese"],
  ["1\u00a0Tbsp olive oil ($0.16)", "1", "tbsp", "olive oil"],
  ["1\u2009Tbsp olive oil ($0.16)", "1", "tbsp", "olive oil"],
  ["1\u202fTbsp olive oil", "1", "tbsp", "olive oil"],
  ["½ cup sugar ($0.10)", "½", "cup", "sugar"],
  ["1½ cups sugar ($0.30)", "1 ½", "cups", "sugar"],
  ["1 ½ cups sugar", "1 ½", "cups", "sugar"],
  ["1\u00a0½ cups sugar", "1 ½", "cups", "sugar"],
  ["¼ tsp salt", "¼", "tsp", "salt"],
  ["⅕ cup sugar", "1/5", "cup", "sugar"],
  ["2–3 cloves garlic ($0.20)", "2-3", "cloves", "garlic"],
  ["2—3 cloves garlic", "2-3", "cloves", "garlic"],
  ["1/2–1 tsp chili flakes", "½-1", "tsp", "chili flakes"],
  ["2 to 3 Tbsp water", "2 to 3", "tbsp", "water"],
  ["2 x 1 Tbsp butter", "2", null, "x 1 Tbsp butter"],
  ["2 TBSP. BUTTER ($0.26)", "2", "tbsp", "BUTTER"],
  ["2 T. butter", "2", "tbsp", "butter"],
  ["2 t. salt", "2", "tsp", "salt"],
  ["2 Tbs butter", "2", "tbsp", "butter"],
  ["2 tbsps butter", "2", "tbsp", "butter"],
  ["1 tsp. salt ($0.01)", "1", "tsp", "salt"],
  ["1 c. flour", "1", "cup", "flour"],
  ["1 C flour", "1", "cup", "flour"],
  ["8 fl oz milk", "8", "fl oz", "milk"],
  ["8 fl. oz. milk ($0.40)", "8", "fl oz", "milk"],
  ["16 oz. sour cream", "16", "oz", "sour cream"],
  ["1 pkg. cream cheese ($1.79)", "1", "pkg", "cream cheese"],
  ["1 doz eggs", "1", "dozen", "eggs"],
  ["3 Cups Flour", "3", "cups", "Flour"],
  ["100 G butter", "100", "g", "butter"],
  ["100g butter (£0.60)", "100", "g", "butter"],
  ["1 litre stock", "1", "l", "stock"],
  ["250 millilitres cream", "250", "ml", "cream"],
  ["50 mg saffron", "50", "mg", "saffron"],
  ["2 dl milk", "2", "dl", "milk"],
  ["1 tablespoonful oil", "1", "tbsp", "oil"],
  ["1 heaped tbsp sugar ($0.04)", "1 heaped", "tbsp", "sugar"],
  ["1 can (15 oz) black beans, drained and rinsed ($0.89)", "1", "can", "(15 oz) black beans, drained and rinsed"],
  ["1 (15 oz.) can black beans, rinsed, $0.89", "1", "can", "(15 oz.) black beans, rinsed"],
];

describe('ingredient lines — the audit table', () => {
  it.each(PARTS)('%s', (line, qty, unit, name) => {
    expect(ingredientParts(line)).toEqual({ qty, unit, name });
  });

  it('no line in the table keeps a price after parsing', () => {
    const money = /[$£€¥₹¢]|\(\s*\d*[.,]\d\d\s*\)/;
    for (const [line] of PARTS) expect(parseIngredient(line), line).not.toMatch(money);
  });
});

describe('prices come off every imported line', () => {
  it.each([
    ['1 Tbsp olive oil ($0.16)', '1 tbsp olive oil'],
    ['2 cups rice $0.68', '2 cups rice'],
    ['1/2 lb ground beef ($2.50*)', '½ lb ground beef'],
    ['1 onion (0.32)', '1 onion'],
    ['1 onion ( 0.32)', '1 onion'],
    ['1 can (15 oz.) black beans, $0.89', '1 can (15 oz.) black beans'],
    ['1 cup milk – $0.20', '1 cup milk'],
    ['1 cup milk, $0.25, optional', '1 cup milk, optional'],
    ['1 cup milk (with juices, $0.50)', '1 cup milk (with juices)'],
    ['1 Tbsp olive oil (or 1/2 tsp butter, $0.10)', '1 tbsp olive oil (or 1/2 tsp butter)'],
    ['1 cup milk (about 1/2 cup = $0.25)', '1 cup milk (about 1/2 cup)'],
    ['3 cups water (free)', '3 cups water'],
    ['2 Tbsp. soy sauce ($.12)', '2 tbsp. soy sauce'],
    ['1 Tbsp olive oil $.16', '1 tbsp olive oil'],
    ['1 lb ground turkey $3.49/lb', '1 lb ground turkey'],
    ['1 lb ground beef @ $2/lb', '1 lb ground beef'],
    ['2 avocados ($1.99 for 2)', '2 avocados'],
    ['2 avocados, $1.99 for 2', '2 avocados'],
    ['2 limes (2 for $1)', '2 limes'],
    ['2 limes, 2/$1', '2 limes'],
    ['3 lb chuck roast ($14.97 total)', '3 lb chuck roast'],
    ['1 cup rice ($0.68 per cup)', '1 cup rice'],
    ['1 cup rice............$0.68', '1 cup rice'],
    ['1 cup rice\t$0.68', '1 cup rice'],
    ['$1.99 for 2 avocados', '2 avocados'],
    ['$0.68 1 cup rice', '1 cup rice'],
    ['200 g plain flour £1.20', '200 g plain flour'],
    ['250 g Quark (€0,89)', '250 g Quark'],
    ['250 g quark 1,20 €', '250 g quark'],
    ['2 eggs (50p)', '2 eggs'],
    ['1 cup rice (USD 0.40)', '1 cup rice'],
    ['1 cup rice (CA$0.55)', '1 cup rice'],
    ['1 cup rice (20¢)', '1 cup rice'],
    ['300 g tofu ¥200', '300 g tofu'],
    ['1 lb ground turkey ($3.49)*', '1 lb ground turkey'],
  ])('%s → %s', (line, want) => {
    expect(parseIngredient(line)).toBe(want);
  });

  it('a line that was only a price, or the site\'s note about its prices, is dropped', () => {
    expect(parseIngredient('$1.99 for 2')).toBe('');
    expect(parseIngredient('*price at time of posting')).toBe('');
    expect(parseIngredient('*Prices at time of publishing')).toBe('');
  });

  it('what LOOKS like a price and is not stays exactly where it was', () => {
    for (const line of [
      '1 (14.5 oz) can diced tomatoes', '1 cup (240 ml) whole milk', '1 lb 85% lean ground beef',
      '1 cup 2% milk', '1 lb 80/20 ground beef', '3.5 oz dark chocolate (70%)', '1 cup cream (35% fat)',
      '1 Tbsp Dijon (about 0.5 oz)', '2 cans (14.5 oz each) diced tomatoes', '1 tsp fish sauce (I use Red Boat)',
      '1 (2.25 oz) can sliced olives',
    ]) expect(stripIngredientNoise(line), line).toBe(line);
  });

  it('footnote marks and shop links go too', () => {
    expect(parseIngredient('1 cup buttermilk (see note 1)')).toBe('1 cup buttermilk');
    expect(parseIngredient('1 cup buttermilk, see note 1')).toBe('1 cup buttermilk');
    expect(parseIngredient('1 cup buttermilk [1]')).toBe('1 cup buttermilk');
    expect(parseIngredient('1 cup buttermilk*, (see note)')).toBe('1 cup buttermilk');
    expect(parseIngredient('1 Tbsp olive oil¹')).toBe('1 tbsp olive oil');
    expect(parseIngredient('1 tsp fish sauce (affiliate link)')).toBe('1 tsp fish sauce');
    expect(parseIngredient('1 tsp fish sauce - Buy on Amazon')).toBe('1 tsp fish sauce');
    expect(parseIngredient('1 tsp fish sauce (this one: https://amzn.to/3xyz)')).toBe('1 tsp fish sauce');
  });

  it('a bare link a person typed is theirs and stays', () => {
    expect(parseIngredient('1 tsp fish sauce https://amzn.to/3xyz')).toBe('1 tsp fish sauce https://amzn.to/3xyz');
  });

  it('URL import (JSON-LD) drops them, with the entities and markup a page leaves in', () => {
    const page = `<script type="application/ld+json">${JSON.stringify({
      '@type': 'Recipe', name: 'Rice',
      recipeIngredient: [
        '1 Tbsp olive oil ($0.16)', '2 cups rice $0.68', '2 &ndash;3 cloves garlic', '&frac13; cup milk',
        '1 &#8260; 2 cup sugar', '<span class="price">($0.16)</span> 1 tsp salt', '$1.99 for 2',
        '*price at time of posting', '1 cup buttermilk (see note 1)', '1 lb ground beef (&#36;2.50)',
      ],
      recipeInstructions: ['Cook.'],
    })}</script>`;
    expect(recipeFromHtml(page)?.ingredients).toEqual([
      '1 tbsp olive oil', '2 cups rice', '2-3 cloves garlic', '⅓ cup milk', '½ cup sugar', '1 tsp salt',
      '1 cup buttermilk', '1 lb ground beef',
    ]);
  });

  it('photo (OCR) import drops them too — before the scrubber eats the $ that marks them', () => {
    const r = recipeFromPages([
      'Ingredients\n1 Tbsp olive oil ($0.16)\n2 cups rice $0.68\n1 can (15 oz.) black beans, $0.89\n' +
      '1 1⁄2 cups sugar\n2OOg flour\nl50ml milk\n$1.99 for 2\n*Prices at time of posting\n2–3 cloves garlic\n' +
      '1 cup milk (with juices, $0.50)\n200 g Mehl (€1,20)\n1Og butter',
    ]);
    expect(r.ingredients).toEqual([
      '1 tbsp olive oil', '2 cups rice', '1 can (15 oz.) black beans', '1 ½ cups sugar', '200 g flour',
      '150 ml milk', '2-3 cloves garlic', '1 cup milk (with juices)', '200 g Mehl', '10 g butter',
    ]);
  });

  it('a price never moves an OCR line out of the ingredient list or into a step', () => {
    const r = formatRecipe(['Rice\nIngredients\n1 cup rice ($0.68)\n2 cups water (free)']);
    expect(r.body).toBe('**Ingredients**\n- 1 cup rice\n- 2 cups water');
  });

  it('a price does not decide the first order of a fresh list', () => {
    expect(orderIngredients(['1 cup buttermilk (see note 1)', '1 cup flour ($0.10)'])).toEqual(['1 cup flour ($0.10)', '1 cup buttermilk (see note 1)']);
  });
});

describe('quantities, regression per audit defect', () => {
  it('US one-and-a-half: 1-1/2 is 1 ½, not the range 1 to ½', () => {
    expect(ingredientParts('1-1/2 cups milk')).toEqual({ qty: '1 ½', unit: 'cups', name: 'milk' });
    expect(ingredientParts('2-3/4 cups flour').qty).toBe('2 ¾');
    expect(ingredientParts('1-1/2 to 2 cups water')).toEqual({ qty: '1 ½ to 2', unit: 'cups', name: 'water' });
    expect(ingredientParts('1/2-1 tsp salt').qty).toBe('½-1');
  });

  it('en and em dash ranges', () => {
    expect(ingredientParts('1–2 cups broth')).toEqual({ qty: '1-2', unit: 'cups', name: 'broth' });
    expect(ingredientParts('200—250 g flour')).toEqual({ qty: '200-250', unit: 'g', name: 'flour' });
    expect(ingredientParts('200g-250g flour')).toEqual({ qty: '200-250', unit: 'g', name: 'flour' });
  });

  it('the fraction slash and the rarer vulgar fractions', () => {
    expect(parseIngredient('1⁄2 cup butter')).toBe('½ cup butter');
    expect(parseIngredient('1 1⁄2 cups sugar')).toBe('1 ½ cups sugar');
    expect(parseIngredient('1 ⁄ 2 cup sugar')).toBe('½ cup sugar');
    expect(qtyValue(ingredientParts('⅕ cup oil').qty!)).toBeCloseTo(0.2);
    expect(parseIngredient('.5 cup oil')).toBe('0.5 cup oil');
    expect(parseIngredient('1/16 tsp cayenne')).toBe('1/16 tsp cayenne');
  });

  it("OCR's fused 11/2 is 1 1/2, never the range 11 to 2", () => {
    expect(parseIngredient('11/2 cups flour')).toBe('1 ½ cups flour');
    expect(parseIngredient('21/4 tsp yeast')).toBe('2 ¼ tsp yeast');
    expect(parseIngredient('13/4 cups water')).toBe('1 ¾ cups water');
    expect(parseIngredient('200/250 g flour')).toBe('200-250 g flour');
  });

  it('thousands separators', () => {
    expect(ingredientParts('1,000 g flour').qty).toBe('1000');
    expect(ingredientParts('1.000 g Mehl').qty).toBe('1000');
    expect(ingredientParts('1 000 g flour').qty).toBe('1000');
    expect(ingredientParts('1\u00a0000 g flour').qty).toBe('1000');
    // …but a count and a size are not a thousands group.
    expect(ingredientParts('1 400g tin black beans')).toEqual({ qty: '1', unit: 'tin', name: '(400g) black beans' });
    expect(ingredientParts('4 100g bars dark chocolate').qty).toBe('4');
    expect(ingredientParts('1,5 kg potatoes').qty).toBe('1.5');
  });

  it('hedges keep the quantity and the unit', () => {
    expect(ingredientParts('about 2 lbs chicken')).toEqual({ qty: 'about 2', unit: 'lb', name: 'chicken' });
    expect(ingredientParts('~2 Tbsp butter')).toEqual({ qty: '~2', unit: 'tbsp', name: 'butter' });
    expect(ingredientParts('1 heaping tablespoon cocoa')).toEqual({ qty: '1 heaping', unit: 'tbsp', name: 'cocoa' });
    expect(qtyValue('about 2')).toBe(2);
    expect(qtyValue('1 heaping')).toBe(1);
    expect(qtyValue('~½')).toBe(0.5);
  });

  it('number words and "or" ranges', () => {
    expect(ingredientParts('two eggs')).toEqual({ qty: '2', unit: null, name: 'eggs' });
    expect(ingredientParts('One cup sugar')).toEqual({ qty: '1', unit: 'cup', name: 'sugar' });
    expect(ingredientParts('half an onion')).toEqual({ qty: '½', unit: null, name: 'onion' });
    expect(ingredientParts('1 or 2 jalapeños')).toEqual({ qty: '1 or 2', unit: null, name: 'jalapeños' });
    // A number word that is part of a name stays one.
    expect(ingredientParts('Five spice powder').qty).toBeNull();
    expect(ingredientParts('three cheese blend').qty).toBeNull();
    expect(ingredientParts('half and half').qty).toBeNull();
  });

  it('not a quantity: 7-Up, 5-spice, 2% milk, 00 flour, half & half, an oven', () => {
    for (const l of ['7-Up, to top', '5-spice powder', '2% milk', '00 flour, for dusting', '1/2 & 1/2', '180°C oven', '350°F', '1-inch piece ginger']) {
      expect(ingredientParts(l).qty, l).toBeNull();
      expect(parseIngredient(l), l).toBe(l);
    }
  });

  it('multipliers', () => {
    expect(parseIngredient('1 cup rice x2')).toBe('2 cups rice');
    expect(parseIngredient('eggs x6')).toBe('6 eggs');
    expect(parseIngredient('6 x eggs')).toBe('6 eggs');
    expect(parseIngredient('1 (9 x 13) baking dish')).toBe('1 (9 x 13) baking dish');
    expect(parseIngredient('2 × 400g tins tomatoes')).toBe('2 x 400g tins tomatoes');
  });

  it('a slash second measure takes the bracket shape', () => {
    expect(parseIngredient('225 g/8 oz plain flour')).toBe('225 g (8 oz) plain flour');
    expect(parseIngredient('1 tbsp/15 ml oil')).toBe('1 tbsp (15 ml) oil');
    expect(parseIngredient('100g/3½oz dark chocolate')).toBe('100 g (3 ½ oz) dark chocolate');
  });

  it('the size in front of a container is the size of each, and the container is the unit', () => {
    expect(ingredientParts('1 (14.5 oz) can diced tomatoes')).toEqual({ qty: '1', unit: 'can', name: '(14.5 oz) diced tomatoes' });
    expect(ingredientParts('2 x 400g tins chickpeas')).toEqual({ qty: '2', unit: 'tins', name: '(400g) chickpeas' });
    expect(ingredientParts('1 15-ounce can chickpeas')).toEqual({ qty: '1', unit: 'can', name: '(15-ounce) chickpeas' });
  });
});

describe('the one unit alias table', () => {
  it.each([
    ['T', 'tbsp'], ['t', 'tsp'], ['c', 'cup'], ['C', 'cup'], ['Tbls', 'tbsp'], ['tbs', 'tbsp'], ['tsps', 'tsp'],
    ['fl oz', 'fl oz'], ['fl. oz.', 'fl oz'], ['fluid ounces', 'fl oz'], ['litres', 'l'], ['millilitre', 'ml'],
    ['mg', 'mg'], ['cl', 'cl'], ['dl', 'dl'], ['gr', 'g'], ['kilos', 'kg'], ['pinches', 'pinches'],
    ['sprigs', 'sprigs'], ['tin', 'tin'], ['doz', 'dozen'], ['EL', 'tbsp'], ['TL', 'tsp'], ['dessertspoon', 'dsp'],
  ])('%s → %s', (word, unit) => {
    expect(canonicalUnit(word)).toBe(unit);
  });

  it('is not a unit: words that only begin like one', () => {
    for (const w of ['el', 'cupcakes', 'galangal', 'tinned', 'ribeye', 'baguettes', 'stickers', 'onion']) expect(canonicalUnit(w), w).toBeNull();
  });

  it('the fused-unit splitter leaves real words whole', () => {
    expect(parseIngredient('2 cupcakes')).toBe('2 cupcakes');
    expect(parseIngredient('1 galangal root')).toBe('1 galangal root');
    expect(parseIngredient('2 tinned tomatoes')).toBe('2 tinned tomatoes');
    expect(parseIngredient('2 ribeye steaks')).toBe('2 ribeye steaks');
    expect(parseIngredient('1 tablespoonful oil')).toBe('1 tbsp oil');
    expect(parseIngredient('1 1/4tspsalt')).toBe('1 ¼ tsp salt');
  });
});

describe('singular forms', () => {
  it.each([
    ['strawberries', 'strawberry'], ['chilies', 'chili'], ['mangoes', 'mango'], ['hummus', 'hummus'],
    ['asparagus', 'asparagus'], ['plus', 'plus'], ['molasses', 'molasses'], ['cookies', 'cookie'],
    ['cheeses', 'cheese'], ['peaches', 'peach'], ['glasses', 'glass'], ['cloves', 'clove'], ['eggs', 'egg'],
    ['pies', 'pie'], ['anchovies', 'anchovy'], ['tomatoes', 'tomato'],
  ])('%s → %s', (plural, one) => {
    expect(singularOf(plural)).toBe(one);
  });
});

describe('scaling, regression per audit defect', () => {
  it.each([
    ['1-1/2 cups milk', 2, '3 cups milk'],
    ['1½ cups rice', 2, '3 cups rice'],
    ['2⅓ cups flour', 2, '4 ⅔ cups flour'],
    ['1 and 1/2 cups milk', 2, '3 cups milk'],
    ['1–2 cups broth', 2, '2-4 cups broth'],
    ['½–1 tsp salt', 2, '1-2 tsp salt'],
    ['1⁄2 cup butter', 2, '1 cup butter'],
    ['1 can (15 oz) black beans', 2, '2 cans (15 oz) black beans'],
    ['1 can (15 oz) black beans', 0.5, '½ can (15 oz) black beans'],
    ['1 can (10 3/4 oz) cream of mushroom soup', 2, '2 cans (10 3/4 oz) cream of mushroom soup'],
    ['1 jar (16 oz) salsa', 2, '2 jars (16 oz) salsa'],
    ['1 package (8 oz) cream cheese', 2, '2 packages (8 oz) cream cheese'],
    ['1 bottle (750 ml) red wine', 2, '2 bottles (750 ml) red wine'],
    ['1 stick (1/2 cup) butter', 2, '2 sticks (1 cup) butter'],
    ['1 lb (450 g) beef', 2, '2 lb (900 g) beef'],
    ['heaping 1/2 cup flour', 2, 'heaping 1 cup flour'],
    ['1 heaping tablespoon cocoa', 2, '2 heaping tablespoons cocoa'],
    ['1 pinch salt', 2, '2 pinches salt'],
    ['1 CUP SUGAR', 2, '2 CUPS SUGAR'],
    ['3 × 400 g cans tomatoes', 2, '6 x 400 g cans tomatoes'],
    ['1 yellow onion (chopped)', 2, '2 yellow onions (chopped)'],
    ['2 cups rice ($0.68)', 2, '4 cups rice'],
    ['1,000 g flour', 2, '2000 g flour'],
    ['200–250 g flour', 2, '400-500 g flour'],
    ['180°C oven', 2, '180°C oven'],
    ['7-Up, to top', 2, '7-Up, to top'],
    ['2% milk', 2, '2% milk'],
    ['1 15oz. can black beans', 2, '2 15oz. cans black beans'],
    ['1 14.5-ounce can diced tomatoes', 2, '2 14.5-ounce cans diced tomatoes'],
    ['1 or 2 jalapeños', 2, '2 or 4 jalapeños'],
    ['1 T butter', 2, '2 T butter'],
  ] as [string, number, string][])('%s ×%s → %s', (line, f, want) => {
    expect(scaleIngredient(line, f)).toBe(want);
  });

  it('a body typed straight into a note scales the same way', () => {
    expect(scaleRecipeBody('**Ingredients**\n- 1½ cups rice\n- 1–2 cups broth', 2)).toBe('**Ingredients**\n- 3 cups rice\n- 2-4 cups broth');
  });
});

// The review of the audit branch: what its own fixes broke, and what main
// already got wrong in the same lines.
describe('audit review, regression per finding', () => {
  it('half-and-half with a price keeps the ingredient (it has no letter)', () => {
    expect(parseIngredient('1/2 & 1/2 ($0.40)')).toBe('1/2 & 1/2');
    expect(parseIngredient('½ & ½ $0.40')).toBe('½ & ½');
    // …while a price's own count is still dropped.
    expect(parseIngredient('$1.99 for 2')).toBe('');
  });

  it('½ & ½ written in glyphs is a name, not a quantity', () => {
    expect(ingredientParts('½ & ½')).toEqual({ qty: null, unit: null, name: '½ & ½' });
  });

  it("a price's own measure goes with it: ($1.20 for 4 cups)", () => {
    expect(parseIngredient('3 cups broth ($1.20 for 4 cups)')).toBe('3 cups broth');
    expect(parseIngredient('2 eggs ($0.50 each)')).toBe('2 eggs');
    // Words that are not a measure stay.
    expect(parseIngredient('1 cup broth (with juices, $0.50)')).toBe('1 cup broth (with juices)');
  });

  it('cost summary lines are not ingredients', () => {
    for (const l of ['Total: $5.67', 'Recipe cost: $8.12', '$8.12 recipe / $2.03 serving', 'Total cost: $8.12 ($2.03 per serving)', 'Cost per serving: $2.03']) {
      expect(stripIngredientNoise(l), l).toBe('');
      expect(parseIngredient(l), l).toBe('');
    }
    // A real ingredient that only shares a word stays.
    expect(parseIngredient('1 recipe pie crust ($1.20)')).toBe('1 recipe pie crust');
  });

  it('an unclosed price bracket (a wrapped line) is dropped', () => {
    expect(parseIngredient('1 1/2 cups rice ($0.42')).toBe('1 ½ cups rice');
  });

  it('the fused-unit splitter leaves one space', () => {
    expect(ingredientParts('1 tbspsoy sauce')).toEqual({ qty: '1', unit: 'tbsp', name: 'soy sauce' });
    expect(ingredientParts('1 cupshredded cheese')).toEqual({ qty: '1', unit: 'cup', name: 'shredded cheese' });
  });

  it('a fused singular unit keeps the s of the word after it', () => {
    expect(ingredientParts('1 cupsugar')).toEqual({ qty: '1', unit: 'cup', name: 'sugar' });
    expect(ingredientParts('1 tablespoonsugar')).toEqual({ qty: '1', unit: 'tbsp', name: 'sugar' });
    expect(ingredientParts('2 lbsausage')).toEqual({ qty: '2', unit: 'lb', name: 'sausage' });
    expect(ingredientParts('1 cupshallots')).toEqual({ qty: '1', unit: 'cup', name: 'shallots' });
    // A fused PLURAL still reads as one.
    expect(ingredientParts('2 cupsflour')).toEqual({ qty: '2', unit: 'cups', name: 'flour' });
    expect(ingredientParts('2 cupsmilk')).toEqual({ qty: '2', unit: 'cups', name: 'milk' });
    expect(ingredientParts('2 lbground beef')).toEqual({ qty: '2', unit: 'lb', name: 'ground beef' });
  });

  it("OCR's l, I and O for a digit at the front of a quantity", () => {
    expect(precleanOcrLine('1l/2 cups sugar')).toBe('1 1/2 cups sugar');
    expect(precleanOcrLine('l cup sugar')).toBe('1 cup sugar');
    expect(precleanOcrLine('I cup sugar')).toBe('1 cup sugar');
    expect(precleanOcrLine('l tsp salt')).toBe('1 tsp salt');
    expect(precleanOcrLine('O.5 tsp salt')).toBe('0.5 tsp salt');
    // Words keep their letters.
    expect(precleanOcrLine('Instant yeast')).toBe('Instant yeast');
    expect(precleanOcrLine('lemon juice')).toBe('lemon juice');
    expect(recipeFromPages(['Ingredients\n1l/2 cups sugar\nl cup flour']).ingredients).toEqual(['1 ½ cups sugar', '1 cup flour']);
  });

  it('OCR price shapes at the end of a line', () => {
    expect(scrubLine('1 cup sugar ........ 0.68')).toBe('1 cup sugar');
    expect(scrubLine('1 cup rice S0.50')).toBe('1 cup rice');
    expect(scrubLine('2 eggs $O.50')).toBe('2 eggs');
    expect(scrubLine('200 g flour 15p')).toBe('200 g flour');
    expect(scrubLine('1 cup sugar ($)')).toBe('1 cup sugar');
    expect(scrubLine('1 cup sugar, $')).toBe('1 cup sugar');
    expect(scrubLine('1 can (15 oz.) black beans, $0.89')).toBe('1 can (15 oz.) black beans');
    expect(scrubLine('1.5 cups rice')).toBe('1.5 cups rice');
  });

  it('a slash dual measure with a two-word unit takes the bracket shape', () => {
    expect(parseIngredient('100 ml / 3.5 fl oz cream')).toBe('100 ml (3.5 fl oz) cream');
    expect(parseIngredient('225 g/8 oz. plain flour')).toBe('225 g (8 oz) plain flour');
    expect(scaleIngredient(parseIngredient('100 ml / 3.5 fl oz cream'), 2)).toBe('200 ml (7 fl oz) cream');
  });

  it('full-width digits read as digits', () => {
    expect(ingredientParts('１ cup rice')).toEqual({ qty: '1', unit: 'cup', name: 'rice' });
  });
});
