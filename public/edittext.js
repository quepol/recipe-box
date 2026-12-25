// Recipe lists as plain text, one thing per line, which is far easier to fix on a phone than a row of boxes.
// A line ending in ":" is a heading. A lone ":" starts a group with no heading (only needed after a headed one).
const clean = (text) => String(text).split('\n').map((l) => l.trim()).filter(Boolean);

export function ingredientsToText(groups = []) {
  return groups.map((g, i) => [
    ...(g.section ? [`${g.section.replace(/:+$/, '')}:`] : i ? [':'] : []),
    ...g.items,
  ].join('\n')).join('\n\n');
}

export function textToIngredients(text) {
  const groups = [];
  let cur;
  for (const l of clean(text)) {
    if (l.endsWith(':')) groups.push((cur = { section: l.replace(/:+$/, '').trim(), items: [] }));
    else {
      if (!cur) groups.push((cur = { section: '', items: [] }));
      cur.items.push(l);
    }
  }
  return groups.filter((g) => g.items.length);
}

export const stepsToText = (steps = []) => steps.join('\n\n');
export const textToSteps = clean;
// The method is one list; a short line ending in ":" in it is a sub-heading ("Make the sauce:"), not a step.
export const isStepHeading = (s) => s.length <= 60 && s.endsWith(':');

// Notes as blocks to show: headings, plain text, and numbered notes. A numbered note that opens with a short label
// or question ("Make ahead: …", "Can I freeze these? …") has it picked out, so nobody has to break the line by hand.
export function noteBlocks(notes) {
  const blocks = [];
  for (const raw of String(notes).split('\n')) {
    const l = raw.trim();
    if (!l) continue;
    const last = blocks.at(-1);
    const num = /^(\d{1,2})\.\s+(.*)$/.exec(l);
    if (num) {
      const lead = /^([^.!?:]{2,70}(?::|\?:?))(?:\s+(.*))?$/.exec(num[2]);
      const item = { n: num[1], label: lead ? lead[1].replace(/:$/, '') : '', lines: (lead ? [lead[2]] : [num[2]]).filter(Boolean) };
      if (last?.items) last.items.push(item); else blocks.push({ items: [item] });
    } else if (isStepHeading(l)) blocks.push({ head: l.slice(0, -1) });
    else if (last?.items) last.items.at(-1).lines.push(l);
    else if (last?.lines) last.lines.push(l);
    else blocks.push({ lines: [l] });
  }
  return blocks;
}
