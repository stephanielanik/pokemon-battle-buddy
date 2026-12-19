// Lookup state has no write path into Pokémon profiles, team builds or backups.
const assistantEncounterState = (() => {
  const modeKey = 'battleBuddyLookupMode';
  const rulesets = ['general', 'scarlet-violet', 'shield', 'legends-za'];
  const emptyFacts = () => ({ level: null, hp: null, ability: '', moves: [], status: '' });

  function create(session) {
    let mode = 'battle';
    try {
      if (session.sessionStorage.getItem(modeKey) === 'catch') mode = 'catch';
    } catch {
      // In-tab mode switching still works if session storage is unavailable.
    }
    let ruleset = 'general';
    let opponentId = null;
    let formKey = null;
    let teamId = null;
    let teamSignature = null;
    let teamRevision = 0;
    let contextRevision = 0;
    let factsRevision = 0;
    let facts = emptyFacts();

    function snapshot() {
      return { mode, ruleset, opponentId, formKey, teamId, teamRevision, contextRevision, factsRevision,
        facts: { ...facts, hp: facts.hp && { ...facts.hp }, moves: [...facts.moves] } };
    }

    function isCurrent(ticket, includeFacts = true) {
      return ticket.contextRevision === contextRevision && (!includeFacts || ticket.factsRevision === factsRevision);
    }

    function setMode(value) {
      if (value === mode || !['battle', 'catch'].includes(value)) return false;
      mode = value;
      contextRevision++;
      try {
        session.sessionStorage.setItem(modeKey, value);
      } catch {
        // Keep the selected mode in memory when storage is unavailable.
      }
      return true;
    }

    function setRuleset(value) {
      if (value === ruleset || !rulesets.includes(value)) return false;
      ruleset = value;
      contextRevision++;
      return true;
    }

    function setTeam(team) {
      const signature = JSON.stringify(team || null);
      if (signature === teamSignature) return false;
      teamSignature = signature;
      teamId = team?.teamId || null;
      teamRevision++;
      contextRevision++;
      return true;
    }

    function newEncounter() {
      facts = emptyFacts();
      factsRevision++;
      contextRevision++;
    }

    function selectOpponent(id, form, keepFacts = false) {
      if (opponentId === id && formKey === form) return false;
      opponentId = id;
      formKey = form;
      if (id && keepFacts) contextRevision++;
      else newEncounter();
      return true;
    }

    function hasFacts() {
      return facts.level !== null || facts.hp !== null || Boolean(facts.ability || facts.status || facts.moves.length);
    }

    function setFacts(value) {
      const level = Number.isInteger(value.level) && value.level >= 1 && value.level <= 100 ? value.level : null;
      const hp = value.hp;
      const validHp = hp && Number.isFinite(hp.value) && hp.value >= 0 &&
        (hp.kind === 'exact' ? Number.isSafeInteger(hp.value)
          : hp.kind === 'percent' && hp.value <= 100);
      facts = {
        level, hp: validHp ? { ...hp } : null, ability: value.ability.trim(),
        moves: value.moves.map(move => move.trim()).filter(Boolean), status: value.status.trim()
      };
      factsRevision++;
    }

    return { snapshot, isCurrent, setMode, setRuleset, setTeam, selectOpponent, newEncounter, hasFacts, setFacts };
  }

  return { create };
})();
