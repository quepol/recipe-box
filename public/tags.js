// Shared by the Worker (to validate what the reader returns) and the app (to show it).
// One vocabulary, so a filter button can never disagree with what the reader may produce.
export const COURSES = ['Dinner', 'Breakfast', 'Sweets', 'Sides & snacks', 'Drinks'];
export const DIETS = ['Gluten-free', 'Lactose-free', 'Dairy-free', 'Vegetarian', 'Vegan', 'Nut-free', 'Egg-free'];
export const OCCASIONS = ['Holiday', 'Cold-weather', 'Summer'];

const match = (v, allowed) => allowed.find((a) => a.toLowerCase() === String(v ?? '').trim().toLowerCase());
const matchAll = (list, allowed) => [...new Set((Array.isArray(list) ? list : []).map((v) => match(v, allowed)).filter(Boolean))];

// Accepts raw tags from the reader or from a person editing them; drops anything off-list.
export function cleanTags(raw = {}) {
  const mins = Math.round(Number(raw.totalMinutes ?? raw.total_minutes));
  return {
    course: match(raw.course, COURSES) || null,
    main: String(raw.main ?? raw.main_ingredient ?? '').trim().slice(0, 30),
    totalMinutes: Number.isFinite(mins) && mins > 0 && mins < 2000 ? mins : null,
    diet: matchAll(raw.diet, DIETS),
    occasions: matchAll(raw.occasions, OCCASIONS),
  };
}

export const fmtMins = (m) => (m < 60 ? `${m} min` : m % 60 === 0 ? `${m / 60} hr` : `${Math.floor(m / 60)} hr ${m % 60} min`);

// Derived, never stored: so it stays consistent with the time.
export const effortOf = (m) => (!m ? null : m <= 30 ? 'Quick' : m >= 90 ? 'Involved' : null);

// "2 cloves garlic, minced" -> "garlic". Good enough for "Has lemons, garlic".
const UNITS = 'cups?|c|tbsp|tsp|tablespoons?|teaspoons?|oz|ounces?|lbs?|pounds?|g|kg|ml|l|cloves?|cans?|pinch(?:es)?|large|medium|small|whole|bunch(?:es)?|sprigs?|slices?|sticks?|packages?|pkg|heads?';
export function ingredientName(line) {
  return String(line)
    .replace(/\(.*?\)/g, '')
    .split(',')[0]
    .replace(new RegExp(`^[\\d\\s/½¼¾⅓⅔.\\-–]+(?:(?:${UNITS})\\b\\.?\\s*(?:of\\s+)?)*`, 'i'), '')
    .trim()
    .toLowerCase();
}

export function ago(ms, now = Date.now()) {
  const days = Math.floor((now - ms) / 86400000);
  if (days < 1) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.round(days / 7)} weeks ago`;
  return `${Math.round(days / 30)} months ago`;
}

// The reader used to tack notes onto titles, e.g. "Yeast Dough (title not shown)".
// Strip a trailing bracket only when it is that kind of note; "(Fake Donuts)" and
// "(60 Calories)" are part of the name and stay.
const NOTE = /\s*\((?=[^)]*\b(?:title|cut[- ]?off|partial|not shown|missing|incomplete|ingredient list|truncated|cropped|screenshot|unclear)\b)[^)]*\)\s*$/i;
export function tidyTitle(title) {
  const t = String(title ?? '').replace(NOTE, '').replace(/\s+/g, ' ').trim();
  return t || 'Untitled recipe';
}

// ---- tapping a main-ingredient tag ----
// "Cookie" and "Cookies" are one tag; "Chicken" also finds "Chicken thighs". Display text is never changed, and
// nothing is stored or re-read: this is only how a tapped tag is matched in the app.
const stemWord = (w) => {
  if (w.endsWith('ies')) return w.slice(0, -3) + 'y'; // berries, cookies, brownies -> berry, cooky, browny
  if (w.endsWith('ie') && w.length > 3) return w.slice(0, -2) + 'y'; // cookie, brownie
  if (/(oes|ches|shes|xes|zes|sses)$/.test(w)) return w.slice(0, -2); // tomatoes, peaches
  if (/[^sui]s$/.test(w)) return w.slice(0, -1); // eggs, noodles; not hummus, bass, couscous
  return w;
};
export const stemWords = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean).map(stemWord);

// Does a recipe's main ingredient fall under the tapped tag? The reader writes these freely ("Gin", "Gin cocktail",
// "Chicken soup", "Rice salad"), so a tag matches at either end of the name:
//   "Chicken" finds "Chicken soup" (it starts the name), and "Soup" finds "Chicken soup" (it ends it).
// The reverse never holds: "Chicken soup" does not find plain "Chicken".
// Three short lists cover what that cannot; add to them as odd ones turn up (test/fixtures/mains.txt is a real list).
const key = (s) => stemWords(s).join(' ');
// Dish-type words match only at the END of a name: "Cocktail" finds "Gin cocktail", not "Cocktail sauce".
const TYPE_WORDS = new Set(stemWords('cocktail salad sauce soup stew dip dressing pie mousse bars'));
// A main that is really another one. Keys and values are plain lowercase words.
const ALIASES = { oatmeal: 'oats', margarita: 'cocktail', cachaça: 'cocktail', cheesecake: 'cake', vinaigrette: 'dressing', mayonnaise: 'sauce', tzatziki: 'sauce', gravy: 'sauce' };
// Names that only look like a tag: tag -> mains to leave out.
const NOT_THIS = { cake: ['rice cakes', 'rice cake bars'].map(key) };

// Dish types that get a tag of their own (Tags page, "Dish type"), even when no recipe has the word as its main ingredient.
// A type shows up once two recipes fit it. Add a word here and it is picked up everywhere.
export const DISH_TYPES = ['Salad', 'Bowl', 'Soup', 'Stew', 'Curry', 'Casserole', 'Sandwich', 'Wrap', 'Tacos', 'Burgers', 'Pizza', 'Bake', 'Meatballs', 'Meatloaf',
  'Pancakes', 'Muffins', 'Cookies', 'Brownies', 'Bars', 'Bites', 'Cake', 'Pie', 'Pudding', 'Mousse', 'Rolls', 'Bread', 'Smoothie', 'Cocktail', 'Sauce', 'Dressing', 'Dip', 'Slaw'];

// The dish a title names: what comes before "with", "in", a comma, a dash or a bracket, minus a trailing "recipe".
// "Chicken Salad with Peanut Dressing" is a chicken salad; "Chicken Caesar Salad Pizza" is a pizza.
// (Not split on "and"/"&": "Chicken & Bean Soup" is a soup.)
export const dishName = (title) => String(title ?? '').replace(/\([^)]*\)?/g, ' ').split(/\s+(?:with|in|on|for|plus|without|using)\s+|[,:|]|\s[-–—]\s/i)[0]
  .replace(/\s+recipes?\s*$/i, '').trim();
// Does the dish's name end with the tag? ("Cucumber Tuna Salad" ends with "Salad".)
export function titleEnds(title, tag) {
  const h = stemWords(dishName(title)), t = stemWords(tag);
  return t.length > 0 && t.length <= h.length && t.every((w, i) => w === h[h.length - t.length + i]);
}

export function mainMatches(main, tag) {
  const m = stemWords(main), t = stemWords(tag);
  if (!t.length || !m.length) return false;
  const tk = t.join(' '), mk = m.join(' ');
  if (NOT_THIS[tk]?.includes(mk)) return false;
  if (ALIASES[mk] && key(ALIASES[mk]) === tk) return true;
  if (t.length > m.length) return false;
  const starts = t.every((w, i) => w === m[i]);
  const ends = t.every((w, i) => w === m[m.length - t.length + i]);
  return ends || (starts && !(t.length === 1 && TYPE_WORDS.has(t[0])));
}
