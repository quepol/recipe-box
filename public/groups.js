// The home-screen tiles. Everything here is worked out in the browser from what the
// reader already stored (meal type, title, main ingredient), so changing a rule or
// a name never means re-reading a screenshot. Tune the keyword lists below.
//
// Every recipe lands in exactly ONE group (by meal type, then keywords), plus
// High-protein, which cuts across the others.

export const SECTIONS = ['', 'Dinner', 'Sweets', 'Everything else'];

export const GROUPS = [
  { name: 'High-protein', section: '', icon: 'bolt', cross: true },
  { name: 'Chicken & turkey', section: 'Dinner', icon: 'chicken' },
  { name: 'Beef, pork & fish', section: 'Dinner', icon: 'fish' },
  { name: 'Tofu & plant-based', section: 'Dinner', icon: 'leaf' },
  { name: 'Soups & stews', section: 'Dinner', icon: 'pot' },
  { name: 'Pasta & rice', section: 'Dinner', icon: 'noodles' },
  { name: 'More dinners', section: 'Dinner', icon: 'plate' },
  { name: 'Brownies & bars', section: 'Sweets', icon: 'bars' },
  { name: 'Cakes & cheesecake', section: 'Sweets', icon: 'cake' },
  { name: 'More sweets', section: 'Sweets', icon: 'cupcake' },
  { name: 'Breakfast', section: 'Everything else', icon: 'sun' },
  { name: 'Drinks', section: 'Everything else', icon: 'glass' },
  { name: 'Sauces, dips & dressings', section: 'Everything else', icon: 'jar' },
  { name: 'Sides & snacks', section: 'Everything else', icon: 'bowl' },
];

const has = (re, s) => re.test(s);

export function isHighProtein(r) {
  return has(/protein|cottage cheese|greek yogurt/, `${r.title || ''} ${r.main || ''}`.toLowerCase())
    || (r.ing || []).some((i) => /protein powder/i.test(i));
}

export function groupOf(r) {
  const t = `${r.title || ''} ${r.main || ''}`.toLowerCase();
  switch (r.course) {
    case 'Dinner':
      if (has(/soup|stew|chili|chilli|ramen|broth|chowder/, t)) return 'Soups & stews';
      if (has(/tofu|tempeh|tvp|chickpea|lentil|vegan|plant-based|edamame|jackfruit/, t)) return 'Tofu & plant-based'; // before meat: "chickpea 'tuna'", "TVP 'beef'"
      if (has(/chicken|turkey/, t)) return 'Chicken & turkey';
      if (has(/beef|pork|steak|meatball|meatloaf|sausage|bacon|brisket|chuck|\bham\b|lamb|salmon|tuna|shrimp|fish|\bcod\b|prawn|seafood|scallop/, t)) return 'Beef, pork & fish';
      if (has(/bean|plant|veggie|vegetable/, t)) return 'Tofu & plant-based';
      if (has(/pasta|noodle|\bmac\b|lasagna|rice|spaghetti|gnocchi|risotto/, t)) return 'Pasta & rice';
      return 'More dinners';
    case 'Sweets':
      if (has(/brownie|\bbars?\b|blondie|squares?|\bslice\b/, t)) return 'Brownies & bars';
      if (has(/cake|cheesecake|tiramisu|cupcake|torte|\btart|\bpie\b/, t)) return 'Cakes & cheesecake';
      return 'More sweets';
    case 'Breakfast': return 'Breakfast';
    case 'Drinks': return 'Drinks';
    default:
      return has(/sauce|dip\b|dips\b|dressing|vinaigrette|hummus|spread|aioli|mayo|gravy|marinade|salsa|pesto/, t) ? 'Sauces, dips & dressings' : 'Sides & snacks';
  }
}

export const inGroup = (r, name) => (name === 'High-protein' ? isHighProtein(r) : groupOf(r) === name);
export const isGroup = (name) => GROUPS.some((g) => g.name === name);
