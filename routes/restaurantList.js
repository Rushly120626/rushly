// All restaurants Rushly lists: data/restaurants.json, plus data/local-restaurants.json if that file exists.
// local-restaurants.json is kept out of git, for restaurants that should stay on this computer only
// (for example a demo to show a real restaurant before they agree to be on Rushly). Same format as restaurants.json.

const restaurants = [...require('../data/restaurants.json')];

try {
  const local = require('../data/local-restaurants.json');
  for (const r of local) {
    if (restaurants.some(x => x.id === r.id)) console.warn(`data/local-restaurants.json: id ${r.id} (${r.name}) is already used, so it was skipped.`);
    else restaurants.push(r);
  }
} catch (err) {
  if (err.code !== 'MODULE_NOT_FOUND') console.warn('data/local-restaurants.json could not be read:', err.message);
}

module.exports = restaurants;
