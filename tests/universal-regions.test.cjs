const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const readCatalog = name => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'catalog', name), 'utf8'));
const manifest = readCatalog('manifest.json');
const index = readCatalog(manifest.index.file);
const regions = readCatalog(`regions.${manifest.catalogVersion}.json`);
const bySpecies = new Map(index.map(([id, , , forms]) => [id, forms]));

test('regional mappings belong to the pinned index and partition each mapped species', () => {
  assert.equal(regions.catalogVersion, manifest.catalogVersion);
  for (const [id, mapping] of Object.entries(regions.species)) {
    assert.ok(bySpecies.has(id), id);
    const groups = Object.entries(mapping);
    assert.ok(groups.length > 1, id);
    assert.equal(groups[0][1][0], 'base', id);
    for (const [region, forms] of groups) {
      assert.ok(regions.labels[region] && forms.length, `${id} ${region}`);
    }
    assert.deepEqual(groups.flatMap(([, forms]) => forms).sort(),
      bySpecies.get(id).map(([form]) => form).sort(), id);
  }
});

test('Tauros, Meowth, and Wooper preserve the explicit region and variant order', () => {
  assert.deepEqual(Object.entries(regions.species.tauros), [
    ['kanto', ['base']],
    ['paldea', ['paldea-combat-breed', 'paldea-blaze-breed', 'paldea-aqua-breed']]
  ]);
  assert.deepEqual(Object.entries(regions.species.meowth), [
    ['kanto', ['base', 'gmax']], ['alola', ['alola']], ['galar', ['galar']]
  ]);
  assert.deepEqual(Object.entries(regions.species.wooper), [
    ['johto', ['base']], ['paldea', ['paldea']]
  ]);
});

test('alternate-only and single-form species have no regional mapping', () => {
  for (const [id, expected] of [
    ['rotom', ['base', 'heat', 'wash', 'frost', 'fan', 'mow']],
    ['deoxys', ['base', 'attack', 'defense', 'speed']],
    ['altaria', ['base', 'mega']],
    ['browt', ['base']]
  ]) {
    assert.equal(Object.hasOwn(regions.species, id), false, id);
    assert.deepEqual(bySpecies.get(id).map(([form]) => form), expected, id);
  }
  assert.ok(bySpecies.get('deoxys').every(([, , types]) => types.length === 1 && types[0] === 14));
  assert.equal(bySpecies.get('altaria')[1][3], 'battle-only');
});
