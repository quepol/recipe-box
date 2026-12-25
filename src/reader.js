// Turns screenshot slices into a structured recipe with Claude.
import { COURSES, DIETS, OCCASIONS } from '../public/tags.js';
const MODEL_DEFAULT = 'claude-sonnet-5-5';

const TOOL = {
  name: 'save_recipe',
  description: 'Save the recipe that appears in the screenshot.',
  input_schema: {
    type: 'object',
    properties: {
      is_recipe: { type: 'boolean', description: 'False if the image does not contain a recipe (or enough of one to cook from).' },
      problem: { type: 'string', description: 'If is_recipe is false, one short plain-English sentence on what the image shows instead.' },
      title: { type: 'string', description: 'Just the recipe\'s name, nothing else: no notes or brackets about the screenshot. If no title is visible, name the dish yourself in a few plain words (for example "Lemon Cottage Cheese Cream").' },
      description: { type: 'string', description: 'One short sentence, only if the screenshot gives one. Otherwise empty.' },
      servings: { type: 'string', description: 'e.g. "4" or "12 muffins". Empty if not shown.' },
      prep_time: { type: 'string', description: 'e.g. "15 min". Empty if not shown.' },
      cook_time: { type: 'string', description: 'e.g. "1 hr". Empty if not shown.' },
      ingredients: {
        type: 'array',
        description: 'Ingredient groups. Use one group with an empty section name when the recipe has no sub-headings.',
        items: {
          type: 'object',
          properties: {
            section: { type: 'string', description: 'e.g. "For the sauce". Empty if none.' },
            items: { type: 'array', items: { type: 'string' }, description: 'One ingredient per entry, with quantity.' },
          },
          required: ['section', 'items'],
        },
      },
      steps: { type: 'array', items: { type: 'string' }, description: 'Method steps in order, without step numbers. A sub-heading ("Make the sauce:") is its own entry ending with a colon, before its steps.' },
      notes: { type: 'string', description: 'Tips, storage notes, substitutions. A Notes section is copied in full, one note per line; a sub-heading in it is its own line ending with a colon. Empty if none.' },
      source: { type: 'string', description: 'Website, account or author if visible (e.g. "@somecook on Instagram"). Empty if not.' },
      incomplete: { type: 'boolean', description: 'True if parts of the recipe look cut off or missing (e.g. ingredients but no method).' },
      course: { type: 'string', enum: COURSES, description: 'Where this belongs in the recipe box. Desserts and baked goods are both "Sweets". Pick exactly one.' },
      main_ingredient: { type: 'string', description: 'The main ingredient, one or two words, e.g. "Chicken", "Pasta", "Salmon". When the dish is a kind of thing, add the dish type after it: "Chicken soup", "Rice salad", "Banana muffins"; for a mixed drink, its main spirit plus "cocktail". Use the dish type alone ("Soup", "Cookies", "Salad") only when there is no single main ingredient. No brand names.' },
      total_minutes: { type: 'integer', description: 'Total time to get it on the table, in minutes. Use the times shown; add prep and cook if both are given. If none are shown, make a sensible estimate from the steps. Never leave it out.' },
      diet: {
        type: 'array',
        items: { type: 'string', enum: DIETS },
        description: 'Dietary labels, ONLY if the screenshot itself says so (a title, caption, label or hashtag such as "gluten-free" or "dairy free"). Never work it out from the ingredients: a wrong label could hurt someone. Empty if none are stated.',
      },
      occasions: {
        type: 'array',
        items: { type: 'string', enum: OCCASIONS },
        description: 'Only when clearly seasonal: Holiday (Christmas, Thanksgiving, Easter and similar), Cold-weather (soups, stews, braises, hot drinks) or Summer (grilling, cold salads, ice cream). Usually empty.',
      },
    },
    required: ['is_recipe', 'title', 'ingredients', 'steps', 'course', 'main_ingredient', 'total_minutes'],
  },
};

const SYSTEM = `You turn screenshots of recipes into clean recipe cards for a home cook.
The screenshots come from Instagram, TikTok, Pinterest, recipe blogs, messages and apps. They may be long, cropped, or have captions, buttons and comments around the recipe.
- Transcribe faithfully. Never invent quantities, ingredients, temperatures or steps that are not in the image.
- If several images are given they are ONE recipe. They may be consecutive slices of one long screenshot (with a little overlap), or separate screenshots in any order, such as the ingredients in one and the method in another. Merge them into one recipe in sensible order and do not repeat overlapping text.
- The title is only the dish's name. Never add notes about the screenshot to it, such as "(title not shown)" or "(partial recipe)". If the title is missing, name the dish yourself. If part of the recipe is cut off, say so with the incomplete flag instead.
- Ignore ads, likes, comments, navigation and app chrome.
- Keep the author's units. Tidy obvious typos and line-wrap damage. Put the quantity first in each ingredient.
- Split a paragraph of instructions into separate steps when natural.
- If the method has sub-headings, give each as its own entry in steps, ending with a colon. Do not add headings that are not there.
- If it is not a recipe, set is_recipe to false and say what it is.
- If the recipe has its own Notes section, copy all of it into notes, word for word, keeping its lines. Do not shorten or summarise it.
- Dietary labels (diet) must be stated in the screenshot. Do not infer them.
Always respond by calling the save_recipe tool. Do not reply with plain text.`;

export class ReaderError extends Error {
  constructor(message, userMessage) { super(message); this.userMessage = userMessage; }
}

export async function readRecipe(env, slices) {
  if (env.MOCK_AI) return mock(slices);
  if (!env.ANTHROPIC_API_KEY) throw new ReaderError('ANTHROPIC_API_KEY not set', 'The recipe reader is not set up yet.');

  const content = [
    ...slices.map((buf) => ({
      type: 'image',
      source: { type: 'base64', media_type: 'image/jpeg', data: Buffer.from(buf).toString('base64') },
    })),
    { type: 'text', text: 'Read the recipe in this screenshot and save it.' },
  ];
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: env.RECIPE_MODEL || MODEL_DEFAULT,
      max_tokens: 8192,
      system: SYSTEM,
      tools: [TOOL],
      tool_choice: { type: 'auto' }, // newer models reject a forced tool choice; the prompt requires the call
      messages: [{ role: 'user', content }],
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const friendly = res.status === 401 || res.status === 403 ? 'The recipe reader has a key problem. Tell Hillary.' : undefined;
    throw new ReaderError(`Anthropic ${res.status}: ${body.slice(0, 300)}`, friendly);
  }
  const data = await res.json();
  const use = data.content?.find((b) => b.type === 'tool_use');
  if (!use) throw new ReaderError(`model did not call save_recipe (stop_reason: ${data.stop_reason})`);
  return use.input;
}

// Local development / tests with no API key (MOCK_AI=1). Picks one of several
// sample recipes from the image bytes, so a dev box has variety to filter.
const SAMPLES = [
  { title: 'Lemon Garlic Roast Chicken', description: 'Crispy skin, juicy inside, one pan.', servings: '4', prep_time: '15 min', cook_time: '1 hr 15 min', course: 'Dinner', main_ingredient: 'Chicken', total_minutes: 90, diet: [], occasions: ['Cold-weather'],
    ingredients: [{ section: '', items: ['1 whole chicken (about 4 lb)', '4 cloves garlic, minced', '2 lemons', '3 tbsp butter, softened', '1 lb baby potatoes, halved'] }],
    steps: ['Heat the oven to 425°F. Pat the chicken very dry.', 'Mix butter, garlic, lemon zest, salt and pepper. Rub under and over the skin.', 'Roast 1 hr to 1 hr 15 min, until the thigh reads 165°F. Rest 10 minutes.'], source: '@weeknightcook on Instagram' },
  { title: 'Sheet Pan Gnocchi and Sausage', description: '', servings: '4', prep_time: '10 min', cook_time: '20 min', course: 'Dinner', main_ingredient: 'Sausage', total_minutes: 30, diet: [], occasions: [],
    ingredients: [{ section: '', items: ['1 lb gnocchi', '1 lb Italian sausage', '2 bell peppers, sliced', '1 red onion, wedged', '3 tbsp olive oil'] }],
    steps: ['Heat the oven to 425°F.', 'Toss everything with the oil on a sheet pan.', 'Roast 20 minutes, stirring once.'], source: '' },
  { title: 'Thai Coconut Curry', description: 'Weeknight curry, ready in 25.', servings: '4', prep_time: '10 min', cook_time: '15 min', course: 'Dinner', main_ingredient: 'Tofu', total_minutes: 25, diet: ['Vegetarian', 'Dairy-free'], occasions: [],
    ingredients: [{ section: '', items: ['1 can coconut milk', '2 tbsp red curry paste', '1 block tofu, cubed', '1 head broccoli', '1 lime'] }],
    steps: ['Simmer the paste and coconut milk 3 minutes.', 'Add tofu and broccoli; cook 10 minutes.', 'Finish with lime and serve over rice.'], source: '' },
  { title: 'Overnight Oats', description: '', servings: '1', prep_time: '5 min', cook_time: '', course: 'Breakfast', main_ingredient: 'Oats', total_minutes: 10, diet: ['Lactose-free'], occasions: [],
    ingredients: [{ section: '', items: ['½ cup rolled oats', '½ cup oat milk', '1 tbsp chia seeds', '1 tbsp maple syrup'] }],
    steps: ['Stir everything together in a jar.', 'Refrigerate overnight.'], source: '' },
  { title: 'Gingerbread Cookies', description: '', servings: '24 cookies', prep_time: '30 min', cook_time: '12 min', course: 'Sweets', main_ingredient: 'Cookies', total_minutes: 120, diet: [], occasions: ['Holiday'],
    ingredients: [{ section: '', items: ['3 cups flour', '½ cup molasses', '1 tbsp ground ginger', '½ cup butter', '¾ cup brown sugar'] }],
    steps: ['Cream the butter and sugar; beat in the molasses.', 'Mix in the dry ingredients and chill 1 hour.', 'Roll, cut and bake at 350°F for 10 to 12 minutes.'], source: '' },
  { title: 'Flourless Chocolate Cake', description: 'Naturally gluten-free.', servings: '8', prep_time: '15 min', cook_time: '35 min', course: 'Sweets', main_ingredient: 'Chocolate', total_minutes: 50, diet: ['Gluten-free'], occasions: [],
    ingredients: [{ section: '', items: ['8 oz dark chocolate', '½ cup butter', '4 eggs', '¾ cup sugar', '¼ cup cocoa'] }],
    steps: ['Melt the chocolate and butter.', 'Whisk in sugar, eggs and cocoa.', 'Bake at 375°F for 25 minutes.'], source: '' },
];

async function mock(slices) {
  await new Promise((r) => setTimeout(r, 1200));
  let h = 0;
  for (const b of slices[0].slice(0, 4000)) h = (h * 31 + b) | 0;
  return { is_recipe: true, notes: '', incomplete: false, ...SAMPLES[Math.abs(h) % SAMPLES.length] };
}

// ---------- recipes from web pages ----------
const SYSTEM_TEXT = `You turn the text of a recipe web page into a clean recipe card for a home cook.
The text is either the recipe's structured data (Title, Yield, Ingredients, Instructions) or the visible text of the whole page, which may include ads, comments, navigation and a long story before the recipe.
- Transcribe faithfully. Never invent quantities, ingredients, temperatures or steps that are not in the text.
- The title is only the dish's name. Drop site names and taglines such as "- Allrecipes".
- Ignore ads, comments, newsletter prompts and navigation. Skip the blog story; keep tips and storage notes in notes.
- Keep the author's units. Put the quantity first in each ingredient. Use ingredient groups (sections) only when the page has sub-headings.
- "Ingredients as laid out on the page" shows where the sub-headings fall. Group the listed ingredients under those sub-headings, in page order. The Ingredients list stays the authority on what the ingredients are.
- Split a paragraph of instructions into separate steps when natural.
- If the method has sub-headings, give each as its own entry in steps, ending with a colon. Do not add headings that are not there. "Method as laid out on the page" shows where they fall; the Instructions list stays the authority on the steps.
- If the text does not contain a recipe (a home page, an article, a blocked or empty page), set is_recipe to false and say what it is in one short sentence.
- Dietary labels (diet) must be stated in the text. Do not infer them.
- Set incomplete to true only if the text itself breaks off or lacks the ingredients or the method. A missing cook time, description or notes does not make a recipe incomplete.
- Set source to the website's name if it is clear from the text; otherwise leave it empty.
Always respond by calling the save_recipe tool. Do not reply with plain text.`;

export async function readRecipeFromText(env, { text, url }) {
  if (env.MOCK_AI) return mockText(text);
  if (!env.ANTHROPIC_API_KEY) throw new ReaderError('ANTHROPIC_API_KEY not set', 'The recipe reader is not set up yet.');
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: env.RECIPE_MODEL || MODEL_DEFAULT,
      max_tokens: 8192,
      system: SYSTEM_TEXT,
      tools: [TOOL],
      tool_choice: { type: 'auto' },
      messages: [{ role: 'user', content: `Page address: ${url}\n\n<page_text>\n${text}\n</page_text>\n\nRead the recipe on this page and save it.` }],
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const friendly = res.status === 401 || res.status === 403 ? 'The recipe reader has a key problem. Tell Hillary.' : undefined;
    throw new ReaderError(`Anthropic ${res.status}: ${body.slice(0, 300)}`, friendly);
  }
  const data = await res.json();
  const use = data.content?.find((b) => b.type === 'tool_use');
  if (!use) throw new ReaderError(`model did not call save_recipe (stop_reason: ${data.stop_reason})`);
  return use.input;
}

// Tests: the made-up page has a "Title:" line; anything else reads as not a recipe.
async function mockText(text) {
  await new Promise((r) => setTimeout(r, 600));
  const title = /^Title: (.+)$/m.exec(text)?.[1];
  if (!title) return { is_recipe: false, problem: 'That page is not a recipe.' };
  const ing = [...text.matchAll(/^- (.+)$/gm)].map((m) => m[1]);
  const steps = [...text.matchAll(/^\d+\. (.+)$/gm)].map((m) => m[1]);
  return { is_recipe: true, title, description: '', servings: '4', prep_time: '10 min', cook_time: '15 min', ingredients: [{ section: '', items: ing }], steps, notes: '', source: '', incomplete: false, course: 'Breakfast', main_ingredient: 'Pancakes', total_minutes: 25, diet: [], occasions: [] };
}
