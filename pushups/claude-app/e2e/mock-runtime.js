// Mock of the artifact runtime (db + user + downloads) for local testing.
// Identity comes from window.__ME, set by the test before this script runs.
(() => {
  const ME = window.__ME || { id: 'u_owner', isOwner: true, level: 'owner', can: true };
  const KEY = 'mockdb';
  let store = JSON.parse(localStorage.getItem(KEY) || '{}');
  const listeners = new Set();
  const clone = v => JSON.parse(JSON.stringify(v));
  const deepFreeze = o => { if (o && typeof o === 'object') { Object.values(o).forEach(deepFreeze); Object.freeze(o); } return o; };
  const persist = () => localStorage.setItem(KEY, JSON.stringify(store));
  const notify = () => setTimeout(() => listeners.forEach(l => l()), 5);
  window.addEventListener('storage', ev => { if (ev.key === KEY) { store = JSON.parse(ev.newValue || '{}'); notify(); } });
  const err = (code, message) => Object.assign(new Error(message), { code, message });
  const segs = p => p.split('/');
  function canWrite(path) {
    if (ME.level === 'owner') return true;
    if (ME.level === 'view' || !ME.id) return false;
    const s = segs(path);
    if (['config', 'members', 'entries', 'reviews'].includes(s[0])) return s[1] === ME.id;
    return true;
  }
  function merge(a, b) {
    const out = { ...a };
    for (const [k, v] of Object.entries(b)) {
      out[k] = v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k]) ? merge(out[k], v) : v;
    }
    return out;
  }
  const meta = { fromCache: false, hasPendingWrites: false };
  const snap = path => { const d = store[path]; return Object.freeze({ id: segs(path).pop(), exists: !!d, data: () => (d ? deepFreeze(clone(d)) : undefined), metadata: meta }); };
  function qsnap(path, filters) {
    const n = segs(path).length + 1;
    const docs = Object.keys(store).filter(p => p.startsWith(path + '/') && segs(p).length === n).sort().map(snap)
      .filter(s => filters.every(([f, op, v]) => { const x = s.data()[f]; return op === '>=' ? x >= v : op === '==' ? x === v : true; }));
    return { docs, size: docs.length, empty: !docs.length, metadata: meta, docChanges: () => [] };
  }
  function check(path, parity) {
    if (typeof path !== 'string' || !path || segs(path).some(x => !/^[A-Za-z0-9_.~:@+-]+$/.test(x))) throw new TypeError('bad path ' + path);
    if (segs(path).length % 2 !== parity) throw new TypeError('bad parity ' + path);
  }
  window.__writes = [];
  function docRef(path) {
    check(path, 0);
    return {
      id: segs(path).pop(), path,
      async get() { await 0; return snap(path); },
      async set(data) { if (!canWrite(path)) throw err('invalid_argument', 'denied'); window.__writes.push(['set', path]); store[path] = clone(data); persist(); notify(); },
      async update(data) {
        if (!canWrite(path)) throw err('invalid_argument', 'denied');
        if (!store[path]) throw err('invalid_argument', 'missing doc');
        window.__writes.push(['update', path]); store[path] = merge(store[path], clone(data)); persist(); notify();
      },
      async delete() { if (!canWrite(path)) throw err('invalid_argument', 'denied'); delete store[path]; persist(); notify(); },
      onSnapshot(next, onError) { const l = () => next(snap(path)); listeners.add(l); setTimeout(l, 20); return () => listeners.delete(l); },
      collection(sub) { return collRef(path + '/' + sub); }
    };
  }
  function collRef(path, filters = []) {
    check(path, 1);
    const q = {
      path,
      where(f, op, v) { return collRef(path, [...filters, [f, op, v]]); },
      orderBy() { return q; }, limit() { return q; },
      async get() { await 0; return qsnap(path, filters); },
      onSnapshot(next, onError) { const l = () => next(qsnap(path, filters)); listeners.add(l); setTimeout(l, 20); return () => listeners.delete(l); },
      doc(id) { return docRef(path + '/' + id); }
    };
    return q;
  }
  const db = Object.freeze({ doc: docRef, collection: collRef });
  const user = Object.freeze({
    me: async () => ({ id: ME.id, name: '', avatarUrl: '', color: '#888', email: null, isOwner: !!ME.isOwner, canEdit: ME.level === 'owner' || ME.level === 'admin' }),
    id: async () => ME.id, isOwner: async () => !!ME.isOwner, canEdit: async () => ME.level === 'owner' || ME.level === 'admin',
    can: async () => ME.can
  });
  const downloads = Object.freeze({ save: async ({ filename, data }) => { window.__dl = { filename, data: String(data) }; return { status: 'saved' }; } });
  const caps = { db, user, downloads };
  window.claude = Object.freeze({ use: name => new Promise(r => setTimeout(() => r(caps[name] || null), 30)) });
})();
