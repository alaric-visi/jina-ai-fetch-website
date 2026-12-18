// @ts-nocheck
/**
 * Fetch Website Studio — pure helpers (no DOM)
 *
 *   diffLines / diffSequences   Myers diff with word-level detail for changed lines
 *   createZip                   minimal ZIP writer (stored, no compression)
 *   packChunks                  groups text units into chunks near a token target
 *   extractUrls                 pulls URLs from pasted text or sitemap XML
 *   createHistoryStore          IndexedDB store for saved fetches
 *
 * Exposed as window.FetchStudioLib and loaded before app.js. single-file.html inlines it.
 */
(function (global) {
  'use strict';

  // ---------------------------------------------------------------------------
  // Diffing (Myers, O((N+M)D)), with common prefix/suffix trimmed first
  // ---------------------------------------------------------------------------
  function groupOps(flat) {
    const ops = [];
    flat.forEach(({ type, item }) => {
      const last = ops[ops.length - 1];
      if (last && last.type === type) last.items.push(item);
      else ops.push({ type, items: [item] });
    });
    return ops;
  }

  function myers(a, b, maxEdits) {
    const n = a.length;
    const m = b.length;
    if (!n && !m) return [];
    if (!n) return [{ type: 'insert', items: b.slice() }];
    if (!m) return [{ type: 'delete', items: a.slice() }];

    const limit = Math.min(n + m, maxEdits);
    const offset = limit + 1;
    const v = new Int32Array(2 * limit + 3);
    const trace = []; // trace[d] holds v for k in [-d, d]

    for (let d = 0; d <= limit; d++) {
      for (let k = -d; k <= d; k += 2) {
        let x = (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]))
          ? v[offset + k + 1]
          : v[offset + k - 1] + 1;
        let y = x - k;
        while (x < n && y < m && a[x] === b[y]) {
          x++;
          y++;
        }
        v[offset + k] = x;
        if (x >= n && y >= m) {
          trace.push(v.slice(offset - d, offset + d + 1));
          return backtrack(trace, a, b, d);
        }
      }
      trace.push(v.slice(offset - d, offset + d + 1));
    }
    return null; // too many differences to compute within the budget
  }

  function backtrack(trace, a, b, dEnd) {
    let x = a.length;
    let y = b.length;
    const flat = [];
    for (let d = dEnd; d > 0; d--) {
      const prev = trace[d - 1];
      const at = (k) => prev[k + d - 1];
      const k = x - y;
      const prevK = (k === -d || (k !== d && at(k - 1) < at(k + 1))) ? k + 1 : k - 1;
      const prevX = at(prevK);
      const prevY = prevX - prevK;
      while (x > prevX && y > prevY) {
        flat.push({ type: 'equal', item: a[x - 1] });
        x--;
        y--;
      }
      if (x === prevX) {
        flat.push({ type: 'insert', item: b[y - 1] });
        y--;
      } else {
        flat.push({ type: 'delete', item: a[x - 1] });
        x--;
      }
    }
    while (x > 0 && y > 0) {
      flat.push({ type: 'equal', item: a[x - 1] });
      x--;
      y--;
    }
    return groupOps(flat.reverse());
  }

  // Returns [{ type: 'equal' | 'delete' | 'insert', items }] or null if over the edit budget.
  function diffSequences(a, b, { maxEdits = 2000 } = {}) {
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start++;
    let endA = a.length;
    let endB = b.length;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
      endA--;
      endB--;
    }
    const core = myers(a.slice(start, endA), b.slice(start, endB), maxEdits);
    if (core === null) return null;
    const flat = [];
    const push = (type, items) => items.forEach((item) => flat.push({ type, item }));
    push('equal', a.slice(0, start));
    core.forEach((op) => push(op.type, op.items));
    push('equal', a.slice(endA));
    return groupOps(flat);
  }

  function tokeniseWords(line) {
    return line.match(/\s+|[^\s]+/g) || [];
  }

  // Word-level parts for a changed line pair, or null when the lines are too different for
  // highlighting to help.
  function diffWords(oldLine, newLine) {
    const ops = diffSequences(tokeniseWords(oldLine), tokeniseWords(newLine), { maxEdits: 400 });
    if (!ops) return null;
    let same = 0;
    ops.forEach((op) => {
      if (op.type === 'equal') same += op.items.join('').trim().length;
    });
    const longest = Math.max(oldLine.trim().length, newLine.trim().length, 1);
    if (same / longest < 0.3) return null;
    const oldParts = [];
    const newParts = [];
    ops.forEach((op) => {
      const text = op.items.join('');
      if (op.type !== 'insert') oldParts.push({ changed: op.type === 'delete', text });
      if (op.type !== 'delete') newParts.push({ changed: op.type === 'insert', text });
    });
    return { oldParts, newParts };
  }

  // Line diff ready for display: rows carry line numbers and, for changed pairs, word parts.
  function diffLines(oldText, newText, { maxEdits = 2000 } = {}) {
    const a = oldText.split('\n');
    const b = newText.split('\n');
    const ops = diffSequences(a, b, { maxEdits });
    if (!ops) return { tooLarge: true, rows: [], added: 0, removed: 0 };

    const rows = [];
    let oldNo = 1;
    let newNo = 1;
    let added = 0;
    let removed = 0;
    for (let i = 0; i < ops.length; i++) {
      const op = ops[i];
      if (op.type === 'equal') {
        op.items.forEach((text) => rows.push({ type: 'equal', oldNo: oldNo++, newNo: newNo++, text }));
      } else if (op.type === 'delete' && ops[i + 1] && ops[i + 1].type === 'insert') {
        const ins = ops[i + 1];
        const pairs = Math.min(op.items.length, ins.items.length);
        const details = [];
        for (let p = 0; p < pairs; p++) details.push(diffWords(op.items[p], ins.items[p]));
        op.items.forEach((text, p) => rows.push({ type: 'delete', oldNo: oldNo++, newNo: null, text, parts: details[p] ? details[p].oldParts : null }));
        ins.items.forEach((text, p) => rows.push({ type: 'insert', oldNo: null, newNo: newNo++, text, parts: details[p] ? details[p].newParts : null }));
        removed += op.items.length;
        added += ins.items.length;
        i++;
      } else if (op.type === 'delete') {
        op.items.forEach((text) => rows.push({ type: 'delete', oldNo: oldNo++, newNo: null, text, parts: null }));
        removed += op.items.length;
      } else {
        op.items.forEach((text) => rows.push({ type: 'insert', oldNo: null, newNo: newNo++, text, parts: null }));
        added += op.items.length;
      }
    }
    return { tooLarge: false, rows, added, removed };
  }

  // Replaces long runs of unchanged rows with a 'skip' row, keeping `context` rows either side.
  function collapseRows(rows, { context = 3, expanded = new Set() } = {}) {
    const out = [];
    let i = 0;
    while (i < rows.length) {
      if (rows[i].type !== 'equal') {
        out.push(rows[i]);
        i++;
        continue;
      }
      let j = i;
      while (j < rows.length && rows[j].type === 'equal') j++;
      const runLength = j - i;
      const keepStart = i === 0 ? 0 : context;
      const keepEnd = j === rows.length ? 0 : context;
      const key = `${rows[i].oldNo}`;
      if (runLength > keepStart + keepEnd + 1 && !expanded.has(key)) {
        for (let k = i; k < i + keepStart; k++) out.push(rows[k]);
        out.push({ type: 'skip', count: runLength - keepStart - keepEnd, key });
        for (let k = j - keepEnd; k < j; k++) out.push(rows[k]);
      } else {
        for (let k = i; k < j; k++) out.push(rows[k]);
      }
      i = j;
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // ZIP writer (stored entries, UTF-8 names)
  // ---------------------------------------------------------------------------
  const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function uniqueNames(files) {
    const seen = new Map();
    return files.map((file) => {
      let name = file.name;
      if (seen.has(name)) {
        const count = seen.get(name) + 1;
        seen.set(file.name, count);
        const dot = name.lastIndexOf('.');
        name = dot > 0 ? `${name.slice(0, dot)}-${count}${name.slice(dot)}` : `${name}-${count}`;
      } else {
        seen.set(name, 1);
      }
      return { ...file, name };
    });
  }

  function createZip(files, date = new Date()) {
    const encoder = new TextEncoder();
    const time = ((date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2)) & 0xffff;
    const day = (((Math.max(date.getFullYear(), 1980) - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()) & 0xffff;
    const parts = [];
    const central = [];
    let offset = 0;

    uniqueNames(files).forEach((file) => {
      const name = encoder.encode(file.name);
      const data = typeof file.data === 'string' ? encoder.encode(file.data) : file.data;
      const crc = crc32(data);

      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true); // UTF-8 names
      local.setUint16(8, 0, true); // stored
      local.setUint16(10, time, true);
      local.setUint16(12, day, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, data.length, true);
      local.setUint32(22, data.length, true);
      local.setUint16(26, name.length, true);
      local.setUint16(28, 0, true);
      parts.push(new Uint8Array(local.buffer), name, data);

      const entry = new DataView(new ArrayBuffer(46));
      entry.setUint32(0, 0x02014b50, true);
      entry.setUint16(4, 20, true);
      entry.setUint16(6, 20, true);
      entry.setUint16(8, 0x0800, true);
      entry.setUint16(10, 0, true);
      entry.setUint16(12, time, true);
      entry.setUint16(14, day, true);
      entry.setUint32(16, crc, true);
      entry.setUint32(20, data.length, true);
      entry.setUint32(24, data.length, true);
      entry.setUint16(28, name.length, true);
      entry.setUint32(42, offset, true);
      central.push(new Uint8Array(entry.buffer), name);

      offset += 30 + name.length + data.length;
    });

    const centralSize = central.reduce((sum, part) => sum + part.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, centralSize, true);
    end.setUint32(16, offset, true);

    const all = [...parts, ...central, new Uint8Array(end.buffer)];
    const out = new Uint8Array(all.reduce((sum, part) => sum + part.length, 0));
    let position = 0;
    all.forEach((part) => {
      out.set(part, position);
      position += part.length;
    });
    return out;
  }

  // ---------------------------------------------------------------------------
  // Chunk packing: units arrive in document order, already no bigger than the target
  // (the app splits oversized sections first). Consecutive units share a chunk until the
  // next one would push it over the target. A chunk is labelled with the heading path of the
  // unit that contributes most of its text, so a short intro doesn't name the whole chunk.
  // ---------------------------------------------------------------------------
  function packChunks(units, target) {
    const chunks = [];
    let current = null;
    units.forEach((unit) => {
      if (current && current.tokens + unit.tokens > target) {
        chunks.push(current);
        current = null;
      }
      if (!current) current = { texts: [], tokens: 0, headings: unit.headings, lead: -1, sections: [] };
      current.texts.push(unit.text.trim());
      current.tokens += unit.tokens;
      if (unit.tokens > current.lead) {
        current.lead = unit.tokens;
        current.headings = unit.headings;
      }
      const label = unit.headings.join(' > ');
      if (label && !current.sections.includes(label)) current.sections.push(label);
    });
    if (current) chunks.push(current);
    return chunks
      .map((chunk) => ({ text: chunk.texts.filter(Boolean).join('\n\n'), headings: chunk.headings, sections: chunk.sections }))
      .filter((chunk) => chunk.text);
  }

  // ---------------------------------------------------------------------------
  // URL extraction for batch input: plain lists, prose with links, or sitemap XML
  // ---------------------------------------------------------------------------
  function decodeXml(text) {
    return text.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
  }

  function cleanUrl(raw) {
    let url = raw.trim().replace(/[),.;:!?'"\]>]+$/, '');
    // Keep a closing parenthesis that belongs to the URL, e.g. Wikipedia's "(disambiguation)".
    if (/\([^)]*$/.test(url) && raw.trim().slice(url.length).startsWith(')')) url += ')';
    return url;
  }

  function extractUrls(text) {
    const candidates = [];
    const locs = [...text.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/gi)].map((match) => decodeXml(match[1]));
    if (locs.length) {
      candidates.push(...locs);
    } else {
      text.split(/\r?\n/).forEach((line) => {
        const found = line.match(/https?:\/\/[^\s<>"'`]+/gi);
        if (found) candidates.push(...found.map(cleanUrl));
        else if (/^\s*[\w-]+(\.[\w-]+)+(\/\S*)?\s*$/.test(line)) candidates.push(`https://${line.trim()}`);
      });
    }
    const urls = [];
    let duplicates = 0;
    let invalid = 0;
    candidates.forEach((candidate) => {
      let url;
      try {
        url = new URL(candidate);
      } catch {
        invalid++;
        return;
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        invalid++;
        return;
      }
      const href = url.href;
      if (urls.includes(href)) duplicates++;
      else urls.push(href);
    });
    return { urls, duplicates, invalid, fromSitemap: locs.length > 0 };
  }

  // ---------------------------------------------------------------------------
  // History store (IndexedDB): lightweight entries for listing, bodies kept separately
  // ---------------------------------------------------------------------------
  function fnv1a(text) {
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(36);
  }

  function createHistoryStore({ name = 'fetch-website', version = 1 } = {}) {
    let dbPromise = null;

    function open() {
      if (dbPromise) return dbPromise;
      dbPromise = new Promise((resolve) => {
        const factory = global.indexedDB;
        if (!factory) {
          resolve(null);
          return;
        }
        let request;
        try {
          request = factory.open(name, version);
        } catch {
          resolve(null);
          return;
        }
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains('entries')) {
            const entries = db.createObjectStore('entries', { keyPath: 'id', autoIncrement: true });
            entries.createIndex('byKey', 'key');
            entries.createIndex('byTime', 'fetchedAt');
          }
          if (!db.objectStoreNames.contains('bodies')) db.createObjectStore('bodies', { keyPath: 'id' });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
        request.onblocked = () => resolve(null);
      });
      return dbPromise;
    }

    const promised = (request) => new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const finished = (tx) => new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
    });

    async function list() {
      const db = await open();
      if (!db) return [];
      const entries = await promised(db.transaction('entries').objectStore('entries').getAll());
      return entries.sort((x, y) => y.fetchedAt - x.fetchedAt);
    }

    async function remove(ids) {
      const db = await open();
      if (!db || !ids.length) return;
      const tx = db.transaction(['entries', 'bodies'], 'readwrite');
      ids.forEach((id) => {
        tx.objectStore('entries').delete(id);
        tx.objectStore('bodies').delete(id);
      });
      await finished(tx);
    }

    return {
      open,
      list,
      remove,

      // Saves a fetch. If the newest entry with the same key has identical content, that entry
      // is refreshed instead of adding a duplicate.
      async save(entry, body, { maxEntries = 200 } = {}) {
        const db = await open();
        if (!db) return null;
        const existing = await promised(db.transaction('entries').objectStore('entries').index('byKey').getAll(entry.key));
        const latest = existing.sort((x, y) => y.fetchedAt - x.fetchedAt)[0];
        if (latest && latest.hash === entry.hash) {
          const tx = db.transaction('entries', 'readwrite');
          tx.objectStore('entries').put({ ...latest, fetchedAt: entry.fetchedAt, checks: (latest.checks || 1) + 1 });
          await finished(tx);
          return { id: latest.id, deduped: true };
        }
        const tx = db.transaction(['entries', 'bodies'], 'readwrite');
        const id = await promised(tx.objectStore('entries').add({ ...entry, checks: 1 }));
        tx.objectStore('bodies').put({ ...body, id });
        await finished(tx);
        const all = await list();
        if (all.length > maxEntries) await remove(all.slice(maxEntries).map((item) => item.id));
        return { id, deduped: false };
      },

      async get(id) {
        const db = await open();
        if (!db) return null;
        const tx = db.transaction(['entries', 'bodies']);
        const [entry, body] = await Promise.all([promised(tx.objectStore('entries').get(id)), promised(tx.objectStore('bodies').get(id))]);
        return entry && body ? { entry, body } : null;
      },

      async findByKey(key) {
        const db = await open();
        if (!db) return [];
        const entries = await promised(db.transaction('entries').objectStore('entries').index('byKey').getAll(key));
        return entries.sort((x, y) => y.fetchedAt - x.fetchedAt);
      },

      async clear() {
        const db = await open();
        if (!db) return;
        const tx = db.transaction(['entries', 'bodies'], 'readwrite');
        tx.objectStore('entries').clear();
        tx.objectStore('bodies').clear();
        await finished(tx);
      },

      // Ids of entries whose saved text contains the query (case-insensitive).
      async searchBodies(query) {
        const db = await open();
        const matches = new Set();
        if (!db || !query) return matches;
        const needle = query.toLowerCase();
        await new Promise((resolve, reject) => {
          const request = db.transaction('bodies').objectStore('bodies').openCursor();
          request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) {
              resolve();
              return;
            }
            if (typeof cursor.value.content === 'string' && cursor.value.content.toLowerCase().includes(needle)) matches.add(cursor.value.id);
            cursor.continue();
          };
          request.onerror = () => reject(request.error);
        });
        return matches;
      },
    };
  }

  global.FetchStudioLib = {
    diffSequences,
    diffWords,
    diffLines,
    collapseRows,
    crc32,
    createZip,
    packChunks,
    extractUrls,
    createHistoryStore,
    fnv1a,
  };
}(typeof window !== 'undefined' ? window : globalThis));
