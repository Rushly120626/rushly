// Rushly menu choices: sizes, sauces, piece counts...
// A menu item can have "options": a list of groups, and the customer picks one choice from each group.
//   "options": [
//     { "name": "Size", "choices": [ { "name": "Personal 10\"", "price": 15.99 }, { "name": "Large 18\"", "price": 25.99 } ] },
//     { "name": "Sauce", "choices": [ { "name": "Buffalo" }, { "name": "Garlic Parmesan", "add": 0.50 } ] },
//     { "name": "Extra dip", "optional": true, "choices": [ { "name": "Ranch", "add": 0.75 } ] }
//   ]
// "price" sets the item's price for that choice (use it for sizes; one group per item at most).
// "add" adds to the price. "optional": true lets the customer skip that group.
// A "count" group lets the customer pick how many of each choice (like dipping sauces), with some free:
//     { "name": "Dipping sauce", "type": "count", "each": 0.75, "free": 1, "freeIf": { "24 wings": 2 },
//       "choices": [ { "name": "Ranch" }, { "name": "Blue Cheese" } ] }
//   "free" is how many come free; "freeIf" gives a different number when another choice is picked (like a bigger size);
//   "each" is the price of every one past the free ones. "max" caps each choice (default 10).
// A group can also be written as a name, like "wingSauce", to share it: it then comes from the
// restaurant's "optionSets": { "wingSauce": { "name": "Sauce", "choices": [...] } }.
// The browser sends which choice it picked in each group (by position); the server works out the price here.

// The item's option groups, with shared ones looked up
function optionGroups(restaurant, item) {
  return (item.options || []).map(g => typeof g === 'string' ? restaurant.optionSets?.[g] : g);
}

// Price and labels for one item with the customer's choices. Returns { price, labels } or { error }.
// picks: one entry per group, in order: the position of the chosen choice, null to skip an optional group,
// or for a "count" group a list of how many of each choice.
function priceItem(restaurant, item, picks) {
  const groups = optionGroups(restaurant, item);
  picks = Array.isArray(picks) ? picks : [];
  if (picks.length > groups.length) return { error: `Please check the choices for ${item.name}.` };
  let price = item.price;
  const labels = groups.map(() => []);
  const chosen = [];   // names of the one-of choices picked (for "freeIf")
  const gone = { error: `A choice for ${item.name} is no longer available. Please refresh.` };

  // One-of groups first: they can set the price
  for (let g = 0; g < groups.length; g++) {
    const group = groups[g], pick = picks[g];
    if (group.type === 'count') continue;
    if (pick === null || pick === undefined) {
      if (group.optional) continue;
      return { error: `Please choose a ${group.name.toLowerCase()} for ${item.name}.` };
    }
    const choice = Number.isInteger(pick) ? group.choices[pick] : undefined;
    if (!choice) return gone;
    if (choice.price !== undefined) price = choice.price;
    chosen.push(choice.name);
    labels[g].push(choice.name);
  }
  // Then "add" amounts and "count" groups go on top
  for (let g = 0; g < groups.length; g++) {
    const group = groups[g], pick = picks[g];
    if (group.type !== 'count') {
      const choice = Number.isInteger(pick) ? group.choices[pick] : null;
      if (choice?.add) price += choice.add;
      continue;
    }
    const counts = pick === null || pick === undefined ? [] : Array.isArray(pick) ? pick : [pick];
    if (counts.length > group.choices.length) return gone;
    const max = group.max ?? 10;
    if (counts.some(n => !Number.isInteger(n) || n < 0 || n > max)) return { error: `You can pick up to ${max} of each ${group.name.toLowerCase()}.` };
    const total = counts.reduce((a, b) => a + b, 0);
    price += Math.max(0, total - freeCount(group, chosen)) * (group.each || 0);
    counts.forEach((n, c) => { if (n > 0) labels[g].push(`${n} ${group.choices[c].name}`); });
  }
  return { price: Math.round(price * 100) / 100, labels: labels.flat() };
}

// How many of a "count" group come free, given the other choices picked
function freeCount(group, chosen) {
  let free = group.free || 0;
  for (const name of chosen) if (group.freeIf?.[name] !== undefined) free = group.freeIf[name];
  return free;
}

// Mistakes in the menu data, shown in the terminal when the server starts
function checkOptions(restaurants) {
  const problems = [];
  for (const r of restaurants) {
    for (const item of r.menu || []) {
      const groups = optionGroups(r, item);
      groups.forEach((g, i) => {
        const where = `${r.name}, ${item.name}`;
        if (!g) return problems.push(`${where}: option set "${item.options[i]}" is not in the restaurant's optionSets`);
        if (!g.name || !Array.isArray(g.choices) || !g.choices.length) return problems.push(`${where}: each option group needs a name and choices`);
        if (g.type === 'count' && (!(g.each === undefined || g.each >= 0) || !(g.free === undefined || g.free >= 0) || Object.values(g.freeIf || {}).some(n => !(n >= 0)))) {
          problems.push(`${where}: "${g.name}" has a bad each, free or freeIf amount`);
        }
        for (const c of g.choices) {
          if (!c.name) problems.push(`${where}: a choice in "${g.name}" has no name`);
          if (c.price !== undefined && !(c.price >= 0)) problems.push(`${where}: "${c.name}" has a bad price`);
          if (c.add !== undefined && !(typeof c.add === 'number')) problems.push(`${where}: "${c.name}" has a bad add amount`);
        }
      });
      if (groups.filter(g => g?.choices?.some(c => c.price !== undefined)).length > 1) {
        problems.push(`${r.name}, ${item.name}: only one option group can set the price`);
      }
    }
  }
  return problems;
}

module.exports = { optionGroups, priceItem, checkOptions };
