const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const readCatalog = file => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'catalog', file), 'utf8'));
const manifest = readCatalog('manifest.json');
const index = readCatalog(manifest.index.file);
const artwork = readCatalog(`artwork.${manifest.catalogVersion}.json`);

test('artwork mappings correspond to every numbered entry and omit provisional species', () => {
  assert.equal(artwork.catalogVersion, manifest.catalogVersion);
  assert.match(artwork.spriteRevision, /^[a-f0-9]{40}$/);
  const ids = [];
  for (const [species, number, , forms] of index) {
    const mapping = artwork.pokemonIds[species];
    if (number === null) {
      assert.equal(mapping, undefined, species);
      continue;
    }
    assert.deepEqual(Object.keys(mapping).sort(), forms.map(([form]) => form).sort(), species);
    for (const id of Object.values(mapping)) {
      assert.ok(Number.isInteger(id) && id > 0, species);
      ids.push(id);
    }
  }
  assert.equal(Object.keys(artwork.pokemonIds).length, index.filter(([, number]) => number !== null).length);
  assert.equal(ids.length, new Set(ids).size);
});

test('artwork uses distinct provider variety IDs for regional and battle forms', () => {
  assert.deepEqual(artwork.pokemonIds.tauros, {
    base: 128, 'paldea-combat-breed': 10250, 'paldea-blaze-breed': 10251, 'paldea-aqua-breed': 10252
  });
  assert.deepEqual(artwork.pokemonIds.meowth, {
    base: 52, gmax: 10200, alola: 10107, galar: 10161
  });
  assert.deepEqual(artwork.pokemonIds.rotom, {
    base: 479, heat: 10008, wash: 10009, frost: 10010, fan: 10011, mow: 10012
  });
  assert.equal(artwork.pokemonIds.altaria.mega, 10067);
  assert.equal(artwork.pokemonIds.deoxys.defense, 10002);
});
