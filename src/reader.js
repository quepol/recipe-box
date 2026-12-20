// Turns screenshot slices into a structured recipe with Claude.
const MODEL_DEFAULT = 'claude-sonnet-5-5';

const TOOL = {
  name: 'save_recipe',
  description: 'Save the recipe that appears in the screenshot.',
  input_schema: {
    type: 'object',
    properties: {
      is_recipe: { type: 'boolean', description: 'False if the image does not contain a recipe (or enough of one to cook from).' },
      problem: { type: 'string', description: 'If is_recipe is false, one short plain-English sentence on what the image shows instead.' },
      title: { type: 'string' },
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
      steps: { type: 'array', items: { type: 'string' }, description: 'Method steps in order, without step numbers.' },
      notes: { type: 'string', description: 'Tips, storage notes, substitutions from the screenshot. Empty if none.' },
      source: { type: 'string', description: 'Website, account or author if visible (e.g. "@somecook on Instagram"). Empty if not.' },
      incomplete: { type: 'boolean', description: 'True if parts of the recipe look cut off or missing (e.g. ingredients but no method).' },
    },
    required: ['is_recipe', 'title', 'ingredients', 'steps'],
  },
};

const SYSTEM = `You turn screenshots of recipes into clean recipe cards for a home cook.
The screenshots come from Instagram, TikTok, Pinterest, recipe blogs, messages and apps. They may be long, cropped, or have captions, buttons and comments around the recipe.
- Transcribe faithfully. Never invent quantities, ingredients, temperatures or steps that are not in the image.
- If several images are given they are consecutive slices of one long screenshot, with a little overlap. Merge them into one recipe and do not repeat the overlapping text.
- Ignore ads, likes, comments, navigation and app chrome.
- Keep the author's units. Tidy obvious typos and line-wrap damage. Put the quantity first in each ingredient.
- Split a paragraph of instructions into separate steps when natural.
- If it is not a recipe, set is_recipe to false and say what it is.
Always respond by calling the save_recipe tool. Do not reply with plain text.`;

export class ReaderError extends Error {
  constructor(message, userMessage) { super(message); this.userMessage = userMessage; }
}

export async function readRecipe(env, slices) {
  if (env.MOCK_AI) return mock();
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
      max_tokens: 4096,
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

// Local development / tests with no API key (MOCK_AI=1).
async function mock() {
  await new Promise((r) => setTimeout(r, 1200));
  return {
    is_recipe: true,
    title: 'Lemon Garlic Roast Chicken',
    description: 'Crispy skin, juicy inside, one pan.',
    servings: '4',
    prep_time: '15 min',
    cook_time: '1 hr 15 min',
    ingredients: [
      { section: '', items: ['1 whole chicken (about 4 lb)', '4 cloves garlic, minced', '2 lemons', '3 tbsp butter, softened', '1 tsp salt', '½ tsp black pepper'] },
      { section: 'For the pan', items: ['1 lb baby potatoes, halved', '1 onion, wedged'] },
    ],
    steps: [
      'Heat the oven to 425°F. Pat the chicken very dry.',
      'Mix butter, garlic, zest of one lemon, salt and pepper. Rub under and over the skin.',
      'Stuff the cavity with the zested lemon, halved. Scatter potatoes and onion in the pan and set the chicken on top.',
      'Roast 1 hr to 1 hr 15 min, until the thigh reads 165°F. Rest 10 minutes before carving.',
    ],
    notes: 'Squeeze the second lemon over everything before serving.',
    source: '@weeknightcook on Instagram',
    incomplete: false,
  };
}
