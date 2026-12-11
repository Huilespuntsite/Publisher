/*
 * Koppeling met de Opnames-website (bibliotheek)
 * ----------------------------------------------
 * Eén los bestand zonder afhankelijkheden. Het gebruikt dezelfde privé GitHub-repository
 * als de synchronisatie van de scripts-app (bij Instellingen: dezelfde repo en dezelfde sleutel),
 * dus er is niets nieuws in te vullen. In die repo staan naast scripts-data.json:
 *
 *   library.json            lijst met mappen en opnames (zie hieronder)
 *   files/<id>/media.<ext>  het bestand zelf, of part-0.bin, part-1.bin, ... bij grote bestanden
 *
 * Een opname in library.json:
 *   { id, name, folder, type, ext, size, added, parts:[{path,sha}],
 *     duration?, thumb?, scriptId?, marks?, source? }
 *   scriptId = id van een script in scripts-data.json, marks = [{at, snip}] zoals bij de opnames
 *
 * Gebruik:
 *   const k = Koppeling.open('naam/opslag', 'github_pat_...');
 *   await k.check();
 *   await k.upload(blob, { name: 'Aflevering 3', scriptId, marks, duration, folder: 'Serie 1' });
 *   const { items } = await k.list();
 *   const blob = await k.download(items[0]);
 */
(function (root) {
  'use strict';
  const CHUNK = 20 * 1024 * 1024;
  const MAX_SIZE = 300 * 1024 * 1024;
  const LIB = { file: 'library.json', empty: { folders: [], items: [] } };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  function open(repo, token) {
    repo = String(repo || '').trim().replace(/^https?:\/\/(www\.)?github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '');
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('Geen geldige repository (naam/opslag).');
    if (!token) throw new Error('Geen sleutel ingevuld.');
    let branch = null;

    async function api(path, { method = 'GET', body, raw } = {}) {
      let res;
      try {
        res = await fetch('https://api.github.com/repos/' + repo + path, {
          method, cache: 'no-store',
          headers: { Authorization: 'Bearer ' + token, Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json' },
          body: body && JSON.stringify(body)
        });
      } catch (e) { const err = new Error('Geen verbinding.'); err.offline = true; throw err; }
      if (!res.ok) {
        let msg = res.statusText;
        try { msg = (await res.json()).message; } catch (e) { /* geen json */ }
        const err = new Error('GitHub ' + res.status + ': ' + msg);
        err.status = res.status;
        throw err;
      }
      return raw ? res.arrayBuffer() : res.json();
    }

    async function readJson(file, ref, empty) {
      try { return JSON.parse(new TextDecoder().decode(await api('/contents/' + file + '?ref=' + ref, { raw: true }))); }
      catch (e) { if (e.status === 404) return structuredClone(empty); throw e; }
    }

    async function check() {
      const r = await api('');
      if (!r.permissions || !r.permissions.push) throw new Error('De sleutel mag niet schrijven in ' + repo + '.');
      if (!r.private) throw new Error(repo + ' is openbaar. Gebruik een privé-repository voor opnames.');
      branch = r.default_branch;
      await api('/git/ref/heads/' + branch);
      return true;
    }
    async function ready() { if (!branch) await check(); }

    // Eén wijziging = één commit; botst het met een andere wijziging, dan opnieuw proberen.
    async function commit(message, mutate) {
      await ready();
      for (let attempt = 0; ; attempt++) {
        const head = (await api('/git/ref/heads/' + branch)).object.sha;
        const parent = await api('/git/commits/' + head);
        const index = await readJson(LIB.file, head, LIB.empty);
        const changes = (await mutate(index)) || [];
        const tree = await api('/git/trees', { method: 'POST', body: {
          base_tree: parent.tree.sha,
          tree: [...changes, { path: LIB.file, mode: '100644', type: 'blob', content: JSON.stringify(index, null, 1) }]
        } });
        const next = await api('/git/commits', { method: 'POST', body: { message, tree: tree.sha, parents: [head] } });
        try { await api('/git/refs/heads/' + branch, { method: 'PATCH', body: { sha: next.sha } }); return index; }
        catch (e) { if (e.status !== 422 || attempt >= 3) throw e; }
      }
    }

    const toBase64 = blob => new Promise((ok, fail) => {
      const r = new FileReader();
      r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1));
      r.onerror = () => fail(r.error);
      r.readAsDataURL(blob);
    });
    async function putBlob(blob) {
      return (await api('/git/blobs', { method: 'POST', body: { content: await toBase64(blob), encoding: 'base64' } })).sha;
    }

    async function list() { await ready(); return readJson(LIB.file, branch, LIB.empty); }
    // De scripts uit de synchronisatie van de scripts-app (alleen lezen).
    async function scripts() { await ready(); return readJson('scripts-data.json', branch, { series: [], scripts: [] }); }

    async function upload(file, meta = {}, onProgress) {
      await ready();
      const type = String(file.type || meta.type || '').split(';')[0];
      if (!/^(audio|video)\//.test(type)) throw new Error('Alleen audio of video kan worden bewaard.');
      if (file.size > MAX_SIZE) throw new Error('Dit bestand is groter dan ' + Math.round(MAX_SIZE / 1048576) + ' MB.');
      const ext = (meta.ext || (/mp4/.test(type) ? (type.startsWith('audio') ? 'm4a' : 'mp4') : /webm/.test(type) ? 'webm' : /mpeg/.test(type) ? 'mp3' : 'bin')).replace(/[^a-z0-9]/gi, '');
      const id = uid(), count = Math.max(1, Math.ceil(file.size / CHUNK)), parts = [];
      for (let n = 0; n < count; n++) {
        if (onProgress) onProgress(n + 1, count);
        const sha = await putBlob(file.slice(n * CHUNK, (n + 1) * CHUNK));
        parts.push({ path: 'files/' + id + '/' + (count === 1 ? 'media.' + ext : 'part-' + n + '.bin'), sha });
      }
      const item = {
        id, name: String(meta.name || 'Opname').slice(0, 200), folder: null, type, ext, size: file.size,
        added: new Date().toISOString(), parts, source: meta.source || 'scripts-app'
      };
      if (meta.duration) item.duration = Math.round(meta.duration);
      if (meta.thumb) item.thumb = meta.thumb;
      if (meta.scriptId) item.scriptId = meta.scriptId;
      if (meta.marks && meta.marks.length) item.marks = meta.marks.map(m => ({ at: Math.round(m.at * 10) / 10, snip: String(m.snip || '').slice(0, 80) }));
      await commit('Opname toegevoegd', index => {
        if (meta.folder) {
          let f = index.folders.find(x => x.name === meta.folder && !x.parent);
          if (!f) { f = { id: uid(), name: meta.folder, parent: null }; index.folders.push(f); }
          item.folder = f.id;
        }
        index.items.push(item);
        return parts.map(p => ({ path: p.path, mode: '100644', type: 'blob', sha: p.sha }));
      });
      return item;
    }

    async function download(item) {
      const buffers = [];
      for (const p of item.parts) buffers.push(await api('/git/blobs/' + p.sha, { raw: true }));
      return new Blob(buffers, { type: item.type === 'video/quicktime' ? 'video/mp4' : item.type });
    }

    // Koppel een opname aan een script (of los met scriptId = '').
    async function link(itemId, scriptId) {
      await commit('Opname gekoppeld', index => {
        const it = index.items.find(i => i.id === itemId);
        if (!it) throw new Error('Opname niet gevonden.');
        if (scriptId) it.scriptId = scriptId; else delete it.scriptId;
      });
    }

    async function remove(itemId) {
      await commit('Opname verwijderd', index => {
        const it = index.items.find(i => i.id === itemId);
        if (!it) return [];
        index.items = index.items.filter(i => i !== it);
        return it.parts.map(p => ({ path: p.path, mode: '100644', type: 'blob', sha: null }));
      });
    }

    return { repo, check, list, scripts, upload, download, link, remove };
  }

  root.Koppeling = { open, version: 1 };
})(typeof window !== 'undefined' ? window : globalThis);
