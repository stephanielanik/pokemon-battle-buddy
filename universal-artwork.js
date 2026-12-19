// Both Assistant views share the same local-review policy and exact-form sources.
const assistantArtwork = (() => {
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const sources = [
    ['other/official-artwork/', 'Official artwork © Pokémon'],
    ['other/home/', 'Pokémon HOME image © Pokémon'],
    ['', 'Game sprite © Pokémon']
  ];
  const indexes = new Map();

  function enabled() {
    return local && document.getElementById('universalArtworkToggle').checked;
  }

  function readIndex(version) {
    if (!indexes.has(version)) {
      const url = new URL('catalog/artwork.' + version + '.json', document.baseURI);
      const request = fetch(url).then(response => {
        if (!response.ok) throw Error('Artwork index unavailable.');
        return response.json();
      }).then(index => {
        if (index.catalogVersion !== version || !/^[a-f0-9]{40}$/.test(index.spriteRevision)) {
          throw Error('Artwork catalog version mismatch.');
        }
        return index;
      }).catch(error => {
        indexes.delete(version);
        throw error;
      });
      indexes.set(version, request);
    }
    return indexes.get(version);
  }

  function load(version, speciesId, formKey, alt, callbacks) {
    let cancelled = false;
    let pending = null;
    const current = () => !cancelled && enabled() && (callbacks.current?.() ?? true);
    const missing = () => { if (current()) callbacks.missing?.(); };

    if (enabled() && version && speciesId && formKey) readIndex(version).then(index => {
      const id = index.pokemonIds[speciesId]?.[formKey];
      if (!Number.isInteger(id)) return missing();
      const base = 'https://raw.githubusercontent.com/PokeAPI/sprites/' + index.spriteRevision + '/sprites/pokemon/';
      function trySource(position) {
        if (!current()) return;
        if (position >= sources.length) return missing();
        const [directory, source] = sources[position];
        const image = new Image();
        image.alt = alt;
        image.decoding = 'async';
        image.draggable = false;
        pending = image;
        image.onload = () => {
          pending = null;
          if (current()) callbacks.loaded(image, source);
        };
        image.onerror = () => {
          pending = null;
          trySource(position + 1);
        };
        image.src = base + directory + id + '.png';
      }
      trySource(0);
    }).catch(missing);
    else missing();

    return () => {
      cancelled = true;
      if (!pending) return;
      pending.onload = pending.onerror = null;
      pending.removeAttribute('src');
      pending = null;
    };
  }

  return { local, enabled, readIndex, load };
})();
