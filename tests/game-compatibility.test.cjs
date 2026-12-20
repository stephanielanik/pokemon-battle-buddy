const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const html = read('index.html');
const bundleName = markup => markup.match(/<script src="(app[^"]+)"/)[1];
const app = read(bundleName(html));
const teamStorage = read('universal-team-store.js');
const catalog = JSON.parse(read('za-battle-catalog.json'));

function start(initialStorage = {}, source = app, markup = html) {
  const storage = new Map(Object.entries(initialStorage).map(([key, value]) => [
    key, typeof value === 'string' ? value : JSON.stringify(value)
  ]));
  const elements = new Map();
  let failNextWriteTo = null;
  let writes = 0;
  const makeElement = () => ({
    value: '', textContent: '', hidden: true, dataset: {}, style: {}, options: [],
    classList: { add() {}, remove() {}, toggle() {} },
    handlers: new Map(),
    dispatchEvent(event) {
      for (const handler of this.handlers.get(event.type) || []) handler(event);
    },
    addEventListener(event, handler) {
      if (!this.handlers.has(event)) this.handlers.set(event, []);
      this.handlers.get(event).push(handler);
    },
    append(...children) { this.options.push(...children); },
    prepend(...children) { this.options.unshift(...children); },
    replaceChildren(...children) { this.options = children; },
    setAttribute() {},
    removeAttribute() {}
  });
  function element(id) {
    if (!elements.has(id)) elements.set(id, makeElement());
    return elements.get(id);
  }
  const picker = element('game');
  picker.options = Array.from(markup.match(/<select id="game">([\s\S]*?)<\/select>/)[1]
    .matchAll(/<option value="([^"]+)">([^<]+)<\/option>/g),
    ([, value, textContent]) => ({ value, textContent }));
  Object.defineProperty(picker, 'selectedOptions', {
    get() { return this.options.filter(option => option.value === this.value); }
  });
  const document = {
    documentElement: element('root'),
    getElementById: element,
    createElement: makeElement,
    createDocumentFragment: makeElement,
    querySelector: element,
    querySelectorAll: () => [],
    addEventListener() {}
  };
  const context = vm.createContext({
    document, URL, console, Event,
    window: { location: { href: 'https://battle-buddy.test/' }, addEventListener() {} },
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem(key, value) {
        if (key === failNextWriteTo) {
          failNextWriteTo = null;
          throw Error('Simulated storage write failure');
        }
        writes++;
        storage.set(key, value);
      },
      removeItem(key) { storage.delete(key); }
    },
    fetch: async url => ({
      ok: true,
      json: async () => String(url).includes('za-battle-catalog.json') ? catalog : { results: [] }
    }),
    confirm: () => true
  });
  vm.runInContext(teamStorage, context);
  vm.runInContext(source, context);
  return {
    element,
    stored: key => storage.has(key) ? JSON.parse(storage.get(key)) : null,
    storageSnapshot: () => Object.fromEntries(storage),
    failNextWrite: key => { failNextWriteTo = key; },
    writes: () => writes,
    activeGame: () => storage.get('battleBuddyGame'),
    run: source => vm.runInContext(source, context),
    choose(value) {
      picker.value = value;
      picker.handlers.get('change').forEach(handler => handler());
    },
    async importBackup(payload, expected = /^Restored /) {
      const json = JSON.stringify(payload);
      const file = { size: Buffer.byteLength(json), text: async () => json };
      await element('backupFile').handlers.get('change')[0]({ target: { files: [file] } });
      assert.match(element('backupStatus').textContent, expected);
    },
    exportBackup(version = 5) {
      return JSON.parse(vm.runInContext('JSON.stringify(backupPayload(' + version + '))', context));
    }
  };
}

const pikachu = { recordId: 'party-pikachu', id: 25, name: 'pikachu', types: ['electric'] };
const eevee = { recordId: 'box-eevee', id: 133, name: 'eevee', types: ['normal'] };
const inventory = [{ name: 'Charcoal', category: 'held', quantity: 3 }];

test('cached earlier bundles and editor assets cannot serve the 2.0.1 Pages upgrade', () => {
  const page = 'https://stephanielanik.github.io/pokemon-battle-buddy/';
  const newUrl = new URL(bundleName(html), page);
  assert.equal(newUrl.pathname, '/pokemon-battle-buddy/app-2.0.1.js');
  assert.match(html, /name="battle-buddy-version" content="2\.0\.1"/);
  const editorAssets = ['universal-team-store.js', 'universal-teams.js',
    'universal-team-suggestions.js', 'universal-teams.css'];
  for (const asset of editorAssets) assert.ok(html.includes('"' + asset + '?v=2.0.1"'));

  for (const [version, commit, game] of [
    ['1.24.5', '0daa185', 'sword'],
    ['2.0.0', '86392a78', 'battle-assistant']
  ]) {
    const oldHtml = execFileSync('git', ['show', commit + ':index.html'], {
      cwd: path.join(__dirname, '..'), encoding: 'utf8'
    });
    const oldUrl = new URL(bundleName(oldHtml), page);
    assert.equal(oldUrl.pathname, '/pokemon-battle-buddy/app-' + version + '.js');
    for (const asset of editorAssets) assert.ok(!oldHtml.includes('"' + asset + '?v=2.0.1"'));
    const cache = new Map([[oldUrl.href, read(bundleName(oldHtml))]]);
    const load = url => {
      if (!cache.has(url.href)) cache.set(url.href, read(url.pathname.split('/').pop()));
      return cache.get(url.href);
    };
    const previous = start({ battleBuddyGame: game }, load(oldUrl), oldHtml);
    assert.equal(previous.element('installedVersion').textContent, version);
    const candidate = start(previous.storageSnapshot(), load(newUrl));
    assert.equal(candidate.element('installedVersion').textContent, '2.0.1');
    assert.equal(load(newUrl), read('app.js'));
    assert.equal(candidate.element('game').value, 'battle-assistant');
    candidate.choose('battle-assistant');
    assert.equal(start(candidate.storageSnapshot(), load(newUrl)).element('game').value, 'battle-assistant');
  }
});

test('Shield uses Galar forms and the standard type matchup', () => {
  const app = start({ battleBuddyGame: 'shield' });
  assert.equal(app.element('game').value, 'shield');
  assert.equal(app.run("preferredName('ponyta')"), 'ponyta-galar');
  assert.equal(app.element('root').dataset.game, 'shield');
  assert.equal(app.element('zaAdvisor').hidden, true);
  assert.equal(app.element('.raid-panel').hidden, false);
});

test('switching between Shield and Z-A preserves their separate parties and advisor modes', () => {
  const app = start({
    battleBuddyGameCollections: {
      shield: { team: [pikachu], box: [] },
      'legends-za': { team: [eevee], box: [] }
    }
  });
  app.choose('legends-za');
  assert.equal(app.activeGame(), 'legends-za');
  assert.equal(app.run("preferredName('ponyta')"), 'ponyta');
  assert.equal(app.run('team[0].recordId'), eevee.recordId);
  assert.equal(app.element('zaAdvisor').hidden, false);
  assert.equal(app.element('.raid-panel').hidden, true);
  app.choose('shield');
  assert.equal(app.run('team[0].recordId'), pikachu.recordId);
  assert.equal(app.element('zaAdvisor').hidden, true);
});

test('legacy party, box, and inventory migrate to Shield even when Z-A is selected', () => {
  const app = start({
    battleBuddyGame: 'legends-za',
    battleBuddyTeam: [pikachu],
    battleBuddyBox: [eevee],
    battleBuddyItemBank: inventory
  });
  const collections = app.stored('battleBuddyGameCollections');
  assert.deepEqual(collections.shield, { team: [pikachu], box: [eevee] });
  assert.deepEqual(collections['legends-za'], { team: [], box: [] });
  const banks = app.stored('battleBuddyGameItemBanks');
  assert.deepEqual(banks.shield, inventory);
  assert.deepEqual(banks['legends-za'], []);
});

test('schema 5 backup round trip preserves all game profiles and machine banks', async () => {
  const keys = ['shield', 'sword', 'lets-go-pikachu', 'lets-go-eevee', 'legends-za'];
  const collections = Object.fromEntries(keys.map(key => [
    key, { team: [{ ...pikachu, recordId: key }], box: [{ ...eevee, recordId: key + '-box' }] }
  ]));
  const banks = Object.fromEntries(keys.map((key, index) => [
    key, [{ ...inventory[0], quantity: index + 1 }]
  ]));
  const source = start({
    battleBuddyGame: 'legends-za',
    battleBuddyGameCollections: collections,
    battleBuddyGameItemBanks: banks,
    battleBuddyMachineBanks: { shield: { TR01: 2 }, sword: { TM02: 1 } },
    battleBuddyTheme: 'cozy'
  }).exportBackup();
  assert.equal(source.schemaVersion, 5);
  assert.deepEqual(source.gameItemBanks, { ...banks, 'battle-assistant': [] });
  delete source.gameCollections['battle-assistant'];
  delete source.gameItemBanks['battle-assistant'];
  const target = start();
  await target.importBackup(source);
  const restored = target.exportBackup();
  assert.equal(restored.game, 'legends-za');
  assert.equal(restored.theme, 'cozy');
  assert.deepEqual(restored.gameItemBanks, { ...banks, 'battle-assistant': [] });
  assert.deepEqual(restored.machineBanks, source.machineBanks);
  for (const key of keys) {
    assert.equal(restored.gameCollections[key].team[0].recordId, key);
    assert.equal(restored.gameCollections[key].box[0].recordId, key + '-box');
  }
});

test('schema 4 backup restores into its original profile and preserves unrelated collections', async () => {
  const app = start({
    battleBuddyGameCollections: { shield: { team: [pikachu], box: [] } }
  });
  await app.importBackup({
    format: 'pokemon-battle-buddy-backup', schemaVersion: 4, game: 'lets-go-eevee',
    theme: 'battle', team: [eevee], box: [], machineBanks: {}, itemBank: inventory
  });
  const restored = app.exportBackup();
  assert.equal(restored.activeGame, 'battle-assistant');
  assert.equal(restored.gameCollections.shield.team[0].recordId, pikachu.recordId);
  assert.equal(restored.gameCollections['lets-go-eevee'].team[0].recordId, eevee.recordId);
  assert.deepEqual(restored.gameItemBanks['lets-go-eevee'], inventory);
});

test('picker has exactly the approved options and defaults to Battle Assistant', () => {
  const app = start();
  assert.deepEqual(app.element('game').options, [
    { value: 'shield', textContent: 'Pokémon Shield' },
    { value: 'legends-za', textContent: 'Pokémon Legends: Z-A' },
    { value: 'battle-assistant', textContent: 'Pokémon Battle Assistant' }
  ]);
  assert.equal(app.element('game').value, 'battle-assistant');
  assert.equal(app.element('activeGame').textContent, 'Pokémon Battle Assistant');
  assert.equal(app.exportBackup().activeGame, 'battle-assistant');
});

test('an existing Z-A preference opens with the Z-A skin and advisor', async () => {
  const app = start({ battleBuddyGame: 'legends-za' });
  assert.equal(app.element('game').value, 'legends-za');
  assert.equal(app.element('root').dataset.game, 'legends-za');
  assert.equal(app.element('zaAdvisor').hidden, false);
  assert.equal((await app.run('loadZABattleCatalog()')).game, 'legends-za');
});

for (const key of ['sword', 'lets-go-pikachu', 'lets-go-eevee']) {
  test(`an existing ${key} preference opens Battle Assistant with its archive intact`, () => {
    const app = start({
      battleBuddyGame: key,
      battleBuddyGameCollections: { [key]: { team: [pikachu], box: [eevee] } },
      battleBuddyGameItemBanks: { [key]: inventory },
      battleBuddyMachineBanks: { sword: { TR01: 2 } }
    });
    assert.equal(app.element('game').value, 'battle-assistant');
    assert.equal(app.run('team.length'), 0);
    assert.equal(app.run('itemBank.length'), 0);
    const backup = app.exportBackup();
    assert.equal(backup.activeGame, 'battle-assistant');
    assert.deepEqual(backup.gameCollections[key], { team: [pikachu], box: [eevee] });
    assert.deepEqual(backup.gameItemBanks[key], inventory);
    assert.deepEqual(backup.machineBanks.sword, { TR01: 2 });
  });
}

for (const schemaVersion of [1, 2, 3]) {
  test(`schema ${schemaVersion} backup restores into Sword and keeps its existing Item Bank`, async () => {
    const app = start({ battleBuddyGameItemBanks: { sword: inventory } });
    const payload = {
      format: 'pokemon-battle-buddy-backup', schemaVersion, game: 'sword',
      theme: 'battle', team: [pikachu]
    };
    if (schemaVersion >= 2) payload.box = [eevee];
    if (schemaVersion >= 3) payload.machineBanks = { sword: { TR01: 2 } };
    await app.importBackup(payload);
    const restored = app.exportBackup();
    assert.equal(restored.activeGame, 'battle-assistant');
    assert.equal(restored.gameCollections.sword.team[0].recordId, pikachu.recordId);
    assert.deepEqual(restored.gameCollections.sword.box.map(record => record.recordId),
      schemaVersion >= 2 ? [eevee.recordId] : []);
    assert.deepEqual(restored.gameItemBanks.sword, inventory);
    if (schemaVersion === 3) assert.deepEqual(restored.machineBanks.sword, { TR01: 2 });
  });
}

test('schema 5 import preserves unrecognized profiles and routes archived selections to Assistant', async () => {
  const app = start();
  const futureCollections = { team: [pikachu], box: [], extra: { level: 1 } };
  const futureItems = [{ name: 'Future item', quantity: 4 }];
  const futureMachines = { special: 7 };
  await app.importBackup({
    format: 'pokemon-battle-buddy-backup', schemaVersion: 5, game: 'lets-go-pikachu',
    theme: 'battle', team: [pikachu], box: [],
    machineBanks: { 'future-game': futureMachines },
    itemBank: inventory,
    gameCollections: {
      'lets-go-pikachu': { team: [pikachu], box: [] },
      'future-game': futureCollections
    },
    gameItemBanks: { 'lets-go-pikachu': inventory, 'future-game': futureItems }
  });
  assert.equal(app.element('game').value, 'battle-assistant');
  const restored = app.exportBackup();
  assert.equal(restored.gameCollections['lets-go-pikachu'].team[0].recordId, pikachu.recordId);
  assert.deepEqual(restored.gameItemBanks['lets-go-pikachu'], inventory);
  const reloaded = start({
    battleBuddyGame: restored.activeGame || restored.game,
    battleBuddyGameCollections: restored.gameCollections,
    battleBuddyGameItemBanks: restored.gameItemBanks,
    battleBuddyMachineBanks: restored.machineBanks
  }).exportBackup();
  assert.deepEqual(reloaded.gameCollections['future-game'], futureCollections);
  assert.deepEqual(reloaded.gameItemBanks['future-game'], futureItems);
  assert.deepEqual(reloaded.machineBanks['future-game'], futureMachines);
});

test('an Assistant backup restores correctly in both original v1.24.5 and the new build', async () => {
  const baseline = '0daa185c23eb66fa2d618ab7cbfab24d5ef19597';
  const original = file => execFileSync('git', ['show', `${baseline}:${file}`], {
    cwd: path.join(__dirname, '..'), encoding: 'utf8'
  });
  const legacyKeys = ['shield', 'sword', 'lets-go-pikachu', 'lets-go-eevee', 'legends-za'];
  const keys = [...legacyKeys, 'battle-assistant'];
  const collections = Object.fromEntries(keys.map(key => [key, {
    team: [{ ...pikachu, recordId: key + '-party' }],
    box: [{ ...eevee, recordId: key + '-box' }]
  }]));
  const banks = Object.fromEntries(keys.map((key, index) => [
    key, [{ ...inventory[0], quantity: index + 1 }]
  ]));
  const machines = { shield: { TM02: 1 }, sword: { TR01: 3 } };
  const payload = start({
    battleBuddyGame: 'battle-assistant',
    battleBuddyGameCollections: collections,
    battleBuddyGameItemBanks: banks,
    battleBuddyMachineBanks: machines
  }).exportBackup();
  assert.equal(payload.schemaVersion, 5);
  assert.equal(payload.activeGame, 'battle-assistant');
  assert.equal(payload.game, 'shield');
  assert.deepEqual(payload.team, collections.shield.team);
  assert.deepEqual(payload.box, collections.shield.box);
  assert.deepEqual(payload.itemBank, banks.shield);

  const legacy = start({}, original('app-1.24.5.js'), original('index.html'));
  await legacy.importBackup(payload);
  assert.equal(legacy.element('game').value, 'shield');
  const downgraded = legacy.exportBackup();
  assert.deepEqual(Object.keys(downgraded.gameCollections).sort(), [...legacyKeys].sort());
  for (const key of legacyKeys) {
    assert.equal(downgraded.gameCollections[key].team[0].recordId, key + '-party');
    assert.equal(downgraded.gameCollections[key].box[0].recordId, key + '-box');
    assert.deepEqual(downgraded.gameItemBanks[key], banks[key]);
  }
  assert.deepEqual(downgraded.machineBanks, machines);

  const current = start();
  await current.importBackup(payload);
  assert.equal(current.element('game').value, 'battle-assistant');
  assert.equal(current.run('team[0].recordId'), 'battle-assistant-party');
  const restored = current.exportBackup();
  assert.equal(restored.gameCollections['battle-assistant'].box[0].recordId, 'battle-assistant-box');
  assert.deepEqual(restored.gameItemBanks, banks);
  assert.deepEqual(restored.machineBanks, machines);
});

const namedTeamKey = 'battleBuddyUniversalTeams';
const pendingImportKey = 'battleBuddyPendingBackupImport';
const taurosBuild = {
  memberId: 'tauros-main', speciesId: 'tauros', formKey: 'paldea-aqua-breed',
  nickname: 'Riptide', level: 54, ability: 'Intimidate', heldItem: 'Mystic Water',
  moves: ['Aqua Jet', '', 'Raging Bull', 'Protect']
};
const violetTeams = {
  schemaVersion: 1,
  selectedTeamId: 'violet-catching',
  teams: [
    { teamId: 'violet-main', name: 'Violet Main Team', members: [
      taurosBuild,
      { ...taurosBuild, memberId: 'tauros-blaze', formKey: 'paldea-blaze-breed', level: 58, moves: ['Flame Charge'] }
    ] },
    { teamId: 'violet-catching', name: 'Violet Catching Team', members: [
      { ...taurosBuild, memberId: 'tauros-catching', nickname: '', ability: 'Anger Point', moves: ['Double Kick'] }
    ] }
  ]
};

test('all 25 natures use the original profile stat changes and explanations', () => {
  const app = start();
  const stats = ['attack', 'defense', 'special-attack', 'special-defense', 'speed'];
  const labels = ['Attack', 'Defense', 'Sp. Atk', 'Sp. Def', 'Speed'];
  // Rows are the raised stat and columns are the lowered stat, as in the Nature chart.
  const chart = [
    ['hardy', 'lonely', 'adamant', 'naughty', 'brave'],
    ['bold', 'docile', 'impish', 'lax', 'relaxed'],
    ['modest', 'mild', 'bashful', 'rash', 'quiet'],
    ['calm', 'gentle', 'careful', 'quirky', 'sassy'],
    ['timid', 'hasty', 'jolly', 'naive', 'serious']
  ];
  assert.deepEqual(JSON.parse(app.run('JSON.stringify(Object.keys(NATURES).sort())')), chart.flat().sort());
  chart.forEach((row, raised) => row.forEach((nature, lowered) => {
    const expected = stats.map((_, i) => raised === lowered ? 1 : i === raised ? 1.1 : i === lowered ? .9 : 1);
    assert.deepEqual(JSON.parse(app.run(`JSON.stringify(${JSON.stringify(stats)}.map(stat => natureMultiplier('${nature}', stat)))`)),
      expected, nature);
    assert.equal(app.run(`natureSummary('${nature}')`), raised === lowered ? 'Neutral nature — no stat changes'
      : '+10% ' + labels[raised] + ' · −10% ' + labels[lowered], nature);
  }));
});

test('independent and duplicated team natures survive complete v6 export and restore', async () => {
  const data = JSON.parse(JSON.stringify(violetTeams));
  data.teams[0].members[0].nature = 'adamant';
  data.teams[0].members[1].nature = 'hardy';
  data.teams[1].members[0].nature = 'jolly';
  const source = start({ [namedTeamKey]: data });
  source.run(`assistantTeamStore.update(localStorage, data => {
    data.teams.push(assistantTeamStore.duplicate(data.teams[0], 'Nature copy', newPokemonId));
  })`);
  const duplicate = source.stored(namedTeamKey).teams[2];
  assert.notEqual(duplicate.teamId, data.teams[0].teamId);
  assert.deepEqual(duplicate.members.map(member => member.nature), ['adamant', 'hardy']);
  assert.notEqual(duplicate.members[0].memberId, data.teams[0].members[0].memberId);
  source.run("assistantTeamStore.update(localStorage, data => { data.teams[2].members[0].nature = 'careful'; })");
  const backup = source.exportBackup(6);
  assert.equal(backup.universalTeams.teams[0].members[0].nature, 'adamant');
  assert.equal(backup.universalTeams.teams[1].members[0].nature, 'jolly');
  assert.equal(backup.universalTeams.teams[2].members[0].nature, 'careful');
  const restored = start();
  await restored.importBackup(backup);
  assert.deepEqual(restored.stored(namedTeamKey), backup.universalTeams);

  const malformed = JSON.parse(JSON.stringify(backup));
  malformed.universalTeams.teams[0].members[0].nature = 'constructor';
  const writes = restored.writes();
  await restored.importBackup(malformed, /invalid universal team member nature/i);
  assert.equal(restored.writes(), writes);
  assert.deepEqual(restored.stored(namedTeamKey), backup.universalTeams);
});

test('complete v6 round-trips named teams, selected team, exact forms, roster order and builds', async () => {
  const games = ['shield', 'legends-za', 'battle-assistant', 'sword', 'lets-go-pikachu', 'lets-go-eevee'];
  const gameCollections = Object.fromEntries(games.map(key => [key, { team: [pikachu], box: [eevee] }]));
  const gameItemBanks = Object.fromEntries(games.map((key, i) => [key, [{ ...inventory[0], quantity: i + 1 }]]));
  const machineBanks = { shield: { TM02: 1 }, sword: { TR01: 3 } };
  const localOnly = {
    battleBuddyZABerryInventory: { Cheri: 4 },
    battleBuddyDonutHistory: [{ berries: ['Cheri'] }]
  };
  const source = start({
    ...localOnly,
    [namedTeamKey]: violetTeams,
    battleBuddyGame: 'battle-assistant',
    battleBuddyGameCollections: gameCollections,
    battleBuddyGameItemBanks: gameItemBanks,
    battleBuddyMachineBanks: machineBanks
  });
  const backup = JSON.parse(source.run('JSON.stringify(backupPayload())'));
  assert.equal(backup.schemaVersion, 6);
  assert.deepEqual(backup.gameCollections, gameCollections);
  assert.deepEqual(backup.gameItemBanks, gameItemBanks);
  assert.deepEqual(backup.machineBanks, machineBanks);
  assert.deepEqual(Object.keys(backup).sort(), [
    'exportedAt', 'format', 'game', 'gameCollections', 'gameItemBanks', 'machineBanks',
    'schemaVersion', 'theme', 'universalTeams'
  ]);
  const target = start();
  await target.importBackup(backup);
  assert.deepEqual(target.stored(namedTeamKey), violetTeams);
  assert.equal(Object.hasOwn(target.stored(namedTeamKey).teams[0].members[0], 'nature'), false);
  assert.equal(target.activeGame(), 'battle-assistant');
  assert.deepEqual(target.stored('battleBuddyGameCollections'), gameCollections);
  assert.deepEqual(target.stored('battleBuddyGameItemBanks'), gameItemBanks);
  assert.deepEqual(target.stored('battleBuddyMachineBanks'), machineBanks);
  for (const key of Object.keys(localOnly)) assert.equal(target.stored(key), null);
  const existingDevice = start(localOnly);
  await existingDevice.importBackup(backup);
  for (const [key, value] of Object.entries(localOnly)) assert.deepEqual(existingDevice.stored(key), value);
  const reloaded = start(target.storageSnapshot());
  assert.deepEqual(reloaded.exportBackup(6).universalTeams, violetTeams);
});

test('copying and duplicating builds preserves originals and creates independent moves', () => {
  const app = start({ [namedTeamKey]: violetTeams,
    battleBuddyGameCollections: { shield: { team: [{ ...pikachu, level: 42, nature: 'timid', moves: ['Thunderbolt'] }], box: [] },
      'legends-za': { team: [], box: [{ ...eevee, moves: ['Quick Attack'] }] } }
  });
  app.run(`(() => {
    const data = assistantTeamStore.read(localStorage);
    const duplicate = assistantTeamStore.duplicate(data.teams[0], 'Duplicate', newPokemonId);
    duplicate.members[0].moves[0] = 'Rest';
    const shieldCopy = assistantTeamStore.copyMember(gameCollections.shield.team[0], 'shield', 'team',
      {speciesId:'pikachu',formKey:'base'}, newPokemonId);
    const zaCopy = assistantTeamStore.copyMember(gameCollections['legends-za'].box[0], 'legends-za', 'box',
      {speciesId:'eevee',formKey:'base'}, newPokemonId);
    shieldCopy.moves[0] = 'Swift';
    if (shieldCopy.nature !== 'timid') throw Error('Original nature was not copied');
    shieldCopy.nature = 'relaxed';
    zaCopy.level = 50;
    assistantTeamStore.update(localStorage, state => {
      state.teams[1].members[0].moves[0] = 'Take Down';
      state.teams[1].members.push(shieldCopy,zaCopy);
      state.teams.push(duplicate);
    });
  })()`);
  const data = app.stored(namedTeamKey);
  assert.notEqual(data.teams[0].teamId, data.teams[2].teamId);
  assert.notEqual(data.teams[0].members[0].memberId, data.teams[2].members[0].memberId);
  assert.equal(data.teams[0].members[0].moves[0], 'Aqua Jet');
  assert.equal(data.teams[1].members[0].moves[0], 'Take Down');
  assert.equal(data.teams[2].members[0].moves[0], 'Rest');
  assert.equal(app.run("gameCollections.shield.team[0].moves[0]"), 'Thunderbolt');
  assert.equal(app.run("gameCollections.shield.team[0].level"), 42);
  assert.equal(app.run("gameCollections.shield.team[0].nature"), 'timid');
  assert.equal(app.run("gameCollections['legends-za'].box[0].moves[0]"), 'Quick Attack');
  assert.equal(app.run("gameCollections['legends-za'].box[0].level"), undefined);
});

test('legacy backups preserve named teams and legacy v5 exports omit them', async () => {
  const teams = JSON.parse(JSON.stringify(violetTeams));
  teams.teams[0].members[0].nature = 'adamant';
  const target = start({ [namedTeamKey]: teams });
  const legacy = start().exportBackup(5);
  assert.equal(legacy.schemaVersion, 5);
  assert.equal(Object.hasOwn(legacy, 'universalTeams'), false);
  for (const schemaVersion of [1,2,3,4,5]) {
    await target.importBackup({ ...legacy, schemaVersion });
    assert.deepEqual(target.stored(namedTeamKey), teams);
  }
});

test('previous Stage 2 build rejects complete v6 rather than importing a partial backup', async () => {
  const original = file => execFileSync('git', ['show', 'b6a9980f0c59251ac4a0de1372e224a8d5d700f3:' + file], {
    cwd: path.join(__dirname, '..'), encoding: 'utf8'
  });
  const target = start({}, original('app-1.24.5.js'), original('index.html'));
  const before = target.storageSnapshot();
  await target.importBackup(start({ [namedTeamKey]: violetTeams }).exportBackup(6), /not a supported/);
  assert.deepEqual(target.storageSnapshot(), before);
});

test('invalid complete backups are rejected before any writes', async () => {
  const target = start({ [namedTeamKey]: violetTeams });
  const backup = start({ [namedTeamKey]: violetTeams }).exportBackup(6);
  const before = target.storageSnapshot();
  const mutations = [
    data => { delete data.gameCollections.shield; },
    data => { delete data.gameItemBanks['legends-za']; },
    data => { data.universalTeams.teams[0].members[0].moves.push('Fifth Move'); },
    data => { data.universalTeams.teams[1].members[0].memberId = 'tauros-main'; },
    data => { data.universalTeams.teams[0].members = Array(7).fill(taurosBuild); },
    data => { data.universalTeams.teams[1].members[0].formKey = ''; },
    data => { data.universalTeams.selectedTeamId = 'missing'; },
    data => { data.machineBanks = null; }
  ];
  for (const mutate of mutations) {
    const invalid = JSON.parse(JSON.stringify(backup));
    mutate(invalid);
    const writes = target.writes();
    await target.importBackup(invalid, /^Import failed:/);
    assert.equal(target.writes(), writes);
    assert.deepEqual(target.storageSnapshot(), before);
  }
});

test('a write failure rolls a complete backup back without changing memory or retained teams', async () => {
  const target = start({ [namedTeamKey]: violetTeams, battleBuddyGame: 'shield' });
  const backup = start({
    [namedTeamKey]: { schemaVersion: 1, selectedTeamId: null, teams: [] },
    battleBuddyGame: 'battle-assistant',
    battleBuddyTheme: 'cozy',
    battleBuddyGameCollections: { shield: { team: [pikachu], box: [] } }
  }).exportBackup(6);
  const before = target.storageSnapshot();
  target.failNextWrite(namedTeamKey);
  await target.importBackup(backup, /Simulated storage write failure/);
  assert.deepEqual(target.storageSnapshot(), before);
  assert.equal(target.activeGame(), 'shield');
  assert.equal(target.run('game'), 'shield');
  assert.equal(target.run('team.length'), 0);
  assert.equal(target.stored(pendingImportKey), null);

  await target.importBackup(backup);
  assert.equal(target.activeGame(), 'battle-assistant');
  assert.equal(target.stored(namedTeamKey).teams.length, 0);
});

test('startup restores an interrupted import before reading named teams and preferences', () => {
  const before = start({ [namedTeamKey]: violetTeams }).storageSnapshot();
  const interrupted = {
    ...before,
    battleBuddyGame: 'shield',
    [namedTeamKey]: JSON.stringify({ schemaVersion: 1, selectedTeamId: null, teams: [] }),
    [pendingImportKey]: JSON.stringify([
      ['battleBuddyGame', before.battleBuddyGame || null],
      [namedTeamKey, before[namedTeamKey]]
    ])
  };
  const recovered = start(interrupted);
  assert.deepEqual(recovered.stored(namedTeamKey), violetTeams);
  assert.equal(recovered.run('game'), 'battle-assistant');
  assert.equal(recovered.stored(pendingImportKey), null);
});


test('fresh team storage initializes exactly one empty My Team and keeps intentional empty storage', () => {
  const expected = {
    schemaVersion: 1,
    selectedTeamId: 'my-team',
    teams: [{ teamId: 'my-team', name: 'My Team', members: [] }]
  };
  const app = start();
  assert.deepEqual(app.exportBackup(6).universalTeams, expected);
  app.run('assistantTeamStore.initialize(localStorage); assistantTeamStore.initialize(localStorage)');
  assert.deepEqual(app.stored(namedTeamKey), expected);
  app.run('assistantTeamStore.update(localStorage, data => { data.teams = []; data.selectedTeamId = null; })');
  assert.deepEqual(start(app.storageSnapshot()).exportBackup(6).universalTeams, {
    schemaVersion: 1, selectedTeamId: null, teams: []
  });
});
