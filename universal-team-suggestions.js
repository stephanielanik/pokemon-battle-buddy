// Suggestions come from the exact PokéAPI variety. They never write a team build.
const assistantTeamSuggestions = (() => {
  const requests = new Map();
  const games = [
    ['Sword/Shield', ['sword-shield']],
    ['Scarlet/Violet', ['scarlet-violet']],
    ['Legends: Z-A', ['legends-za', 'legends-z-a']],
    ['Z-A: Mega Dimension', ['mega-dimension']]
  ];
  const normalize = value => value.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');
  const empty = { abilities: [], moves: [] };

  function moveEvidence(details) {
    const versions = new Set((details || []).map(entry => entry.version_group?.name).filter(Boolean));
    const current = games.filter(([, ids]) => ids.some(id => versions.has(id))).map(([label]) => label);
    if (current.length) return 'Recorded learnset · ' + current.join(', ');
    if (versions.size) return 'Other game learnset · ' + title([...versions].at(-1));
    return 'Game availability unknown';
  }

  function readPokemon(id) {
    if (!requests.has(id)) {
      const request = api('pokemon/' + id).then(data => {
        if (data.id !== id || !Array.isArray(data.abilities) || !Array.isArray(data.moves)) {
          throw Error('Pokémon data does not match the selected form.');
        }
        return {
          abilities: data.abilities.filter(row => row.ability?.name).map(row => ({
            name: title(row.ability.name),
            detail: row.is_hidden ? 'Possible hidden ability' : 'Possible ability'
          })),
          moves: data.moves.filter(row => row.move?.name).map(row => ({
            name: title(row.move.name),
            detail: moveEvidence(row.version_group_details)
          }))
        };
      }).catch(error => {
        requests.delete(id);
        throw error;
      });
      requests.set(id, request);
    }
    return requests.get(id);
  }

  function matching(rows, value) {
    const query = normalize(value);
    const matched = rows.filter(row => normalize(row.name).includes(query));
    return matched.sort((left, right) =>
      Number(normalize(right.name).startsWith(query)) - Number(normalize(left.name).startsWith(query)) ||
      left.name.localeCompare(right.name)).slice(0, 8);
  }

  function connect(abilityInput, moveInputs, status) {
    let selection = null;
    let data = empty;
    let active = null;

    function hide(control) {
      control.list.hidden = true;
      control.list.replaceChildren();
      control.highlight = -1;
      control.input.setAttribute('aria-expanded', 'false');
      control.input.removeAttribute('aria-activedescendant');
    }

    function dismiss() {
      if (active) hide(active);
      active = null;
    }

    function choose(control, row) {
      control.input.value = row.name;
      dismiss();
      control.input.focus();
    }

    function render(control) {
      hide(control);
      const rows = matching(data[control.kind], control.input.value);
      if (!rows.length) return;
      const items = rows.map((row, i) => {
        const item = document.createElement('li');
        item.id = control.list.id + '-' + i;
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', 'false');
        const name = document.createElement('strong');
        name.textContent = row.name;
        const detail = document.createElement('small');
        detail.textContent = row.detail;
        item.append(name, detail);
        // Keep focus in the combobox while a pointer chooses an option.
        item.addEventListener('pointerdown', event => event.preventDefault());
        item.addEventListener('click', () => choose(control, row));
        return item;
      });
      control.rows = rows;
      control.list.replaceChildren(...items);
      control.list.hidden = false;
      control.input.setAttribute('aria-expanded', 'true');
    }

    function setup(input, kind) {
      const list = document.createElement('ul');
      list.id = input.id + 'Suggestions';
      list.className = 'ut-suggestions';
      list.setAttribute('role', 'listbox');
      list.setAttribute('aria-label', kind === 'abilities' ? 'Possible abilities' : 'Recorded learnset moves');
      input.parentElement.after(list);
      input.setAttribute('role', 'combobox');
      input.setAttribute('aria-autocomplete', 'list');
      input.setAttribute('aria-controls', list.id);
      const control = { input, list, kind, rows: [] };
      hide(control);

      function open() {
        if (active && active !== control) dismiss();
        active = control;
        render(control);
      }

      input.addEventListener('focus', open);
      input.addEventListener('input', open);
      input.addEventListener('blur', () => {
        if (active === control) dismiss();
      });
      input.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !list.hidden) {
          event.preventDefault();
          dismiss();
        } else if (event.key === 'Enter' && control.highlight >= 0) {
          event.preventDefault();
          choose(control, control.rows[control.highlight]);
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          if (list.hidden) open();
          const count = list.children.length;
          if (!count) return;
          event.preventDefault();
          list.children[control.highlight]?.setAttribute('aria-selected', 'false');
          const offset = event.key === 'ArrowDown' ? 1 : -1;
          control.highlight = control.highlight < 0 ? (offset > 0 ? 0 : count - 1)
            : (control.highlight + offset + count) % count;
          const item = list.children[control.highlight];
          item.setAttribute('aria-selected', 'true');
          input.setAttribute('aria-activedescendant', item.id);
          item.scrollIntoView({ block: 'nearest' });
        }
      });
    }

    setup(abilityInput, 'abilities');
    moveInputs.forEach(input => setup(input, 'moves'));

    async function update(version, speciesId, formKey) {
      const current = {};
      selection = current;
      data = empty;
      dismiss();
      status.textContent = '';
      if (!version || !speciesId || !formKey) return;
      status.textContent = 'Loading ability and move suggestions…';
      try {
        const index = await assistantArtwork.readIndex(version);
        if (selection !== current) return;
        const id = index.pokemonIds[speciesId]?.[formKey];
        if (!Number.isInteger(id)) {
          status.textContent = 'No suggestions are available for this form. You can enter values manually.';
          return;
        }
        const result = await readPokemon(id);
        if (selection !== current) return;
        data = result;
        status.textContent = result.abilities.length || result.moves.length ? ''
          : 'No ability or move data is recorded for this form. You can enter values manually.';
        if (active) render(active);
      } catch {
        if (selection === current) status.textContent = 'Suggestions could not load. You can enter values manually.';
      }
    }

    return { update };
  }

  return { connect };
})();
