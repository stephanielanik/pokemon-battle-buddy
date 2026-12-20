// Named teams are stored separately from every existing game collection.
const assistantTeamStore = (() => {
  const key = 'battleBuddyUniversalTeams';
  const version = 1;
  const maxMembers = 6;
  const maxMoves = 4;
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const text = (value, max) => typeof value === 'string' && value.length <= max;
  const id = value => text(value, 100) && /^[a-z0-9][a-z0-9-]*$/i.test(value);
  const copy = value => JSON.parse(JSON.stringify(value));
  const initialTeams = () => ({
    schemaVersion: version,
    selectedTeamId: 'my-team',
    teams: [{ teamId: 'my-team', name: 'My Team', members: [] }]
  });

  function validate(data) {
    if (!object(data) || data.schemaVersion !== version || !Array.isArray(data.teams)) {
      throw Error('Invalid universal team data.');
    }
    const teams = new Set(), members = new Set();
    for (const team of data.teams) {
      if (!object(team) || !id(team.teamId) || teams.has(team.teamId) ||
          !text(team.name, 60) || !team.name.trim() ||
          !Array.isArray(team.members) || team.members.length > maxMembers) {
        throw Error('Invalid universal team or team size.');
      }
      teams.add(team.teamId);
      for (const member of team.members) {
        if (!object(member) || !id(member.memberId) || members.has(member.memberId) ||
            !text(member.nickname, 40) || !text(member.ability, 100) || !text(member.heldItem, 100) ||
            (member.level !== null && (!Number.isInteger(member.level) || member.level < 1 || member.level > 100)) ||
            !Array.isArray(member.moves) || member.moves.length > maxMoves ||
            !member.moves.every(move => text(move, 60))) {
          throw Error('Invalid universal team member or move slots.');
        }
        if (member.nature !== undefined && member.nature !== '' &&
            (typeof member.nature !== 'string' || !Object.hasOwn(NATURES, member.nature))) {
          throw Error('Invalid universal team member nature.');
        }
        members.add(member.memberId);
        const resolved = id(member.speciesId) && id(member.formKey);
        const unresolved = member.speciesId === null && member.formKey === null && member.copiedFrom;
        if (!resolved && !unresolved) throw Error('Invalid universal Pokémon or form identity.');
        if (member.copiedFrom !== undefined) {
          const source = member.copiedFrom;
          if (!object(source) || !['shield', 'legends-za'].includes(source.game) ||
              !['team', 'box'].includes(source.collection) ||
              !Number.isInteger(source.pokemonId) || source.pokemonId < 1 ||
              !text(source.name, 80) || !source.name.trim()) {
            throw Error('Invalid copied Pokémon information.');
          }
        }
      }
    }
    if (data.selectedTeamId !== null && !teams.has(data.selectedTeamId)) {
      throw Error('Invalid universal team selection.');
    }
    return data;
  }

  function read(storage) {
    const stored = storage.getItem(key);
    return stored === null ? initialTeams() : validate(JSON.parse(stored));
  }

  function initialize(storage) {
    if (storage.getItem(key) === null) storage.setItem(key, JSON.stringify(initialTeams()));
    return read(storage);
  }

  function update(storage, change) {
    const data = read(storage);
    change(data);
    storage.setItem(key, JSON.stringify(validate(data)));
    return data;
  }

  function duplicate(team, name, createId) {
    return {
      teamId: createId(), name,
      members: team.members.map(member => ({ ...copy(member), memberId: createId() }))
    };
  }

  function copyMember(record, game, collection, reference, createId) {
    return {
      memberId: createId(),
      speciesId: reference?.speciesId ?? null,
      formKey: reference?.formKey ?? null,
      nickname: record.nickname || '',
      level: record.level ?? null,
      ability: record.ability || '',
      ...(typeof record.nature === 'string' && Object.hasOwn(NATURES, record.nature) ? { nature: record.nature } : {}),
      heldItem: record.heldItem || '',
      moves: [...(record.moves || [])],
      copiedFrom: { game, collection, pokemonId: record.id, name: record.name }
    };
  }

  return { key, maxMembers, maxMoves, read, initialize, validate, update, duplicate, copyMember };
})();

// Local storage has no multi-key transaction. Keep the pre-import state until
// every write succeeds. Recovery runs before the application reads collections.
const battleBuddyBackupTransaction = (() => {
  const journal = 'battleBuddyPendingBackupImport';
  const keys = new Set([
    'battleBuddyGame', 'battleBuddyTheme', 'battleBuddyGameCollections',
    'battleBuddyGameItemBanks', 'battleBuddyMachineBanks', 'battleBuddyTeam',
    'battleBuddyBox', 'battleBuddyItemBank', assistantTeamStore.key
  ]);

  function recover(storage) {
    const pending = storage.getItem(journal);
    if (pending === null) return;
    const entries = JSON.parse(pending);
    if (!Array.isArray(entries) || entries.some(entry => !Array.isArray(entry) ||
        entry.length !== 2 || !keys.has(entry[0]) || (entry[1] !== null && typeof entry[1] !== 'string'))) {
      throw Error('The backup recovery record is invalid.');
    }
    // Remove newly created values and shrink larger replacements first.
    for (const [key, value] of entries) {
      if (value === null) storage.removeItem(key);
      else if ((storage.getItem(key)?.length || 0) > value.length) storage.setItem(key, value);
    }
    for (const [key, value] of entries) {
      if (value !== null && storage.getItem(key) !== value) storage.setItem(key, value);
    }
    storage.removeItem(journal);
  }

  function write(storage, values) {
    if (storage.getItem(journal) !== null) throw Error('A backup recovery is still pending.');
    const changes = Object.entries(values).filter(([key, value]) => storage.getItem(key) !== value);
    if (!changes.length) return;
    if (changes.some(([key, value]) => !keys.has(key) || typeof value !== 'string')) {
      throw Error('The backup contains unsupported storage changes.');
    }
    storage.setItem(journal, JSON.stringify(changes.map(([key]) => [key, storage.getItem(key)])));
    try {
      for (const [key, value] of changes) storage.setItem(key, value);
      storage.removeItem(journal);
    } catch (error) {
      try {
        recover(storage);
      } catch {
        const failure = Error('Backup recovery is pending. Reopen Battle Buddy to retry recovery.');
        failure.recoveryPending = true;
        throw failure;
      }
      throw error;
    }
  }

  return { recover, write };
})();
