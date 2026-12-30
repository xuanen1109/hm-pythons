// A small isolated UI test adapter, not an emulator or a substitute for Firestore Rules tests.
export const STORE_KEY = 'hm-admin-preview-v1';
const clone = value => JSON.parse(JSON.stringify(value));
class PreviewTimestamp {
  constructor(ms) { this.seconds = Math.floor(ms / 1000); this.nanoseconds = (ms % 1000) * 1e6; }
  toDate() { return new Date(this.seconds * 1000 + this.nanoseconds / 1e6); }
}
function revive(value) {
  if (!value || typeof value !== 'object') return value;
  if (Object.hasOwn(value, '__previewTimestamp')) return new PreviewTimestamp(value.__previewTimestamp);
  if (Array.isArray(value)) return value.map(revive);
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, revive(entry)]));
}
function materialize(value) {
  if (value?.__serverTimestamp) return { __previewTimestamp: Date.now() };
  if (value instanceof Date) return { __previewTimestamp: value.getTime() };
  if (value === undefined) throw new Error('測試寫入包含 undefined');
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(materialize);
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, materialize(entry)]));
}
export function previewFixtures({ withSaleExample = false, withWorkspaceExamples = false } = {}) {
  const image = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="500" height="350"><rect width="500" height="350" fill="#efe4d1"/><text x="250" y="180" text-anchor="middle" font-size="30" fill="#624632">測試個體・虛構資料</text></svg>');
  const snake = (code, sex, name, price) => ({ code, sex, nameZh: name, nameEn: 'Demo animal', morph: 'Normal', tags: ['Normal'], species: 'ball_python', status: 'sale', price: String(price), specialPrice: String(price), birth: '2026/09/04', frozen: 'yes', imgUrl: image, sire: '測試公蛇', dam: '測試母蛇', createdAt: { __previewTimestamp: 1800000000000 } });
  const fixtures = { docs: {
    'snakes/demo-male': snake('TEST260904#1-01', 'M', '測試公蛇 A', 2000),
    'snakes/demo-female': snake('TEST260904#1-02', 'F', '測試母蛇 B', 3000),
    'snakes/demo-other': snake('TEST260904#1-03', 'F', '測試母蛇 C', 4000),
    'im_males/demo-sire': { owner: '宣恩', gene: '測試種公', species: '球蟒', sex: 'M', year: 2023, cost: 0, status: '安全穩定', selfBreedId: 'DEMO-SIRE', createdAt: { __previewTimestamp: 1800000000000 } },
    'im_females/demo-dam': { owner: '宣恩', gene: '測試種母', species: '球蟒', sex: 'F', year: 2023, cost: 0, status: '安全穩定', selfBreedId: 'DEMO-DAM', createdAt: { __previewTimestamp: 1800000000000 } },
    'im_cost_params/auto_markdown': { enabled: false, intervalValue: 7, intervalUnit: 'days', quantity: 1, minPct: 5, maxPct: 5, floorPrice: 1000, onceOnly: true, nextRunAt: '', lastRunAt: '', history: [] }
  } };
  if (withSaleExample) {
    Object.assign(fixtures.docs['snakes/demo-male'], { specialPrice: '1500', fromIM: true, imSaleId: 'demo-sale', publicVisible: true });
    fixtures.docs['im_sales/demo-sale'] = { owner: '宣恩', saleId: 'TEST260904#1-01', gene: 'Normal', species: '球蟒', sex: 'M', nameZh: '測試公蛇 A', birth: '2026/09/04', cost: 500, price: 2000, fund: 150, status: '待售', delivery: '未交付', fundPaid: false, source: '品牌自繁', createdAt: { __previewTimestamp: 1800000000000 } };
  }
  if (withWorkspaceExamples) {
    fixtures.docs['snakes/demo-gecko'] = {
      ...snake('TEST260000#0-06', 'F', '測試豹紋守宮 W&Y', 1200),
      species: 'leopard_gecko', status: 'ready', publicVisible: false,
      nameEn: 'Leopard Gecko', morph: 'W&Y', tags: ['W&Y'], sire: '', dam: ''
    };
    const examples = [
      ['reserved','TEST261001#1-01','測試保留案件',2100,500,'待售','reserved',1900,false,'','未交付',false],
      ['receipt','TEST261001#1-02','測試待收款案件',1400,500,'待售','sold',1400,true,'','未交付',false],
      ['delivery','TEST261001#1-03','測試待交付案件',2400,700,'出貨中、面交 (已收款)','sold',2400,true,'','未交付',false],
      ['closure','TEST261001#1-04','測試待結案案件',4200,1200,'出貨中、面交 (已收款)','sold',4200,true,'2026/12/04','未交付',false],
      ['fund','TEST261001#1-05','測試公基金案件',3200,900,'到貨、結案','sold',3200,true,'2026/12/03','已交付',false]
    ];
    for (const [id,code,name,price,cost,status,siteStatus,special,captured,ship,delivery,fundPaid] of examples) {
      const saleId='case_'+id;
      fixtures.docs['im_sales/'+saleId]={owner:'宣恩',saleId:code,nameZh:name,gene:'Normal',species:'球蟒',sex:'F',birth:'2026/10/01',price,cost,fund:Math.round((price-cost)*.1),status,buyer:captured?'測試買家 '+id:'',ship,delivery,fundPaid,source:'品牌自繁',...(captured?{salePriceCapturedAt:{__previewTimestamp:1800000000000},saleListPrice:price+500}:{})};
      fixtures.docs['snakes/case_'+id]={...snake(code,'F',name,price),specialPrice:String(special),status:siteStatus,fromIM:true,imSaleId:saleId,publicVisible:true};
    }
  }
  return fixtures;
}

export function createOfflineSDK({ storage, key = STORE_KEY, fixtures = previewFixtures(), lock } = {}) {
  let memory = clone(fixtures);
  let queue = Promise.resolve();
  const apps = new Map(), listeners = new Set();
  const read = () => storage ? JSON.parse(storage.getItem(key) || JSON.stringify(fixtures)) : clone(memory);
  const save = state => { if (storage) storage.setItem(key, JSON.stringify(state)); else memory = clone(state); };
  const serialized = fn => {
    if (lock) return lock.request(key, fn);
    const result = queue.then(fn); queue = result.catch(() => {}); return result;
  };
  function reference(kind, parent, ...parts) {
    const path = [parent?.path, ...parts].filter(Boolean).join('/');
    const segments = path.split('/');
    if (!path || segments.some(x => !x) || (kind === 'doc' && segments.length % 2 !== 0)) throw new Error('文件路徑無效');
    return { kind, path, id: segments.at(-1), db: parent?.db || parent };
  }
  const doc = (parent, ...parts) => reference('doc', parent, ...parts);
  const collection = (parent, ...parts) => reference('collection', parent, ...parts);
  const snapshot = (ref, state) => ({ id: ref.id, ref, exists: () => Object.hasOwn(state.docs, ref.path), data: () => Object.hasOwn(state.docs, ref.path) ? revive(clone(state.docs[ref.path])) : undefined });
  function querySnapshot(target) {
    const state = read(), source = target.source || target;
    let docs = Object.keys(state.docs).filter(path => path.startsWith(source.path + '/') && path.split('/').length === source.path.split('/').length + 1).map(path => snapshot({ ...source, kind: 'doc', path, id: path.split('/').at(-1) }, state));
    for (const constraint of target.constraints || []) {
      if (constraint.type === 'where') docs = docs.filter(item => {
        const value = item.data()[constraint.field];
        if (constraint.op === '==') return value === constraint.value;
        if (constraint.op === 'in') return constraint.value.includes(value);
        throw new Error('離線測試尚不支援此查詢：' + constraint.op);
      });
      if (constraint.type === 'order') docs.sort((a, b) => {
        const val = item => { const v = item.data()[constraint.field]; return v?.toDate ? v.toDate().getTime() : v; };
        return ((val(a) > val(b)) - (val(a) < val(b))) * (constraint.direction === 'desc' ? -1 : 1);
      });
    }
    return { docs, size: docs.length, empty: docs.length === 0, forEach: fn => docs.forEach(fn), docChanges: () => docs.map(item => ({ type: 'added', doc: item })) };
  }
  async function runTransaction(db, callback) {
    return serialized(async () => {
      const state = read(); let writing = false;
      const tx = {
        get: async ref => { if (writing) throw new Error('交易必須先完成讀取，再寫入'); return snapshot(ref, state); },
        set: (ref, data, options) => {
          writing = true;
          const next = options?.merge ? { ...state.docs[ref.path], ...materialize(data) } : materialize(data);
          for (const [name, value] of Object.entries(data)) if (value?.__deleteField) {
            if (!options?.merge) throw new Error('只有更新既有文件才能拿掉欄位');
            delete next[name];
          }
          state.docs[ref.path] = next; return tx;
        },
        update: (ref, data) => { if (!Object.hasOwn(state.docs, ref.path)) throw new Error('找不到文件：' + ref.path); return tx.set(ref, data, { merge: true }); },
        delete: ref => { writing = true; delete state.docs[ref.path]; return tx; }
      };
      const result = await callback(tx);
      save(state); for (const notify of listeners) queueMicrotask(notify);
      return result;
    });
  }
  const api = {
    initializeApp: (options, name = '[DEFAULT]') => { const app = { options, name }; apps.set(name, app); return app; },
    getApp: (name = '[DEFAULT]') => { if (!apps.has(name)) throw new Error('尚未初始化測試App'); return apps.get(name); },
    getApps: () => [...apps.values()],
    getAuth: app => app.auth ||= { currentUser: { uid: 'offline-demo', email: 'preview@hm.local', displayName: '本機測試管理員' } },
    GoogleAuthProvider: class {},
    onAuthStateChanged: (auth, callback) => { queueMicrotask(() => callback(auth.currentUser)); auth.callback = callback; return () => {}; },
    signInWithPopup: async auth => { auth.currentUser = { uid: 'offline-demo', email: 'preview@hm.local', displayName: '本機測試管理員' }; auth.callback?.(auth.currentUser); return { user: auth.currentUser }; },
    signOut: async auth => { auth.currentUser = null; auth.callback?.(null); },
    getFirestore: app => ({ app, preview: true }), doc, collection,
    query: (source, ...constraints) => ({ kind: 'query', source, constraints }),
    orderBy: (field, direction = 'asc') => ({ type: 'order', field, direction }),
    where: (field, op, value) => ({ type: 'where', field, op, value }),
    getDoc: async ref => snapshot(ref, read()), getDocs: async target => querySnapshot(target),
    serverTimestamp: () => ({ __serverTimestamp: true }),
    deleteField: () => ({ __deleteField: true }),
    runTransaction,
    setDoc: (ref, data, options) => runTransaction(ref.db, async tx => { tx.set(ref, data, options); }),
    updateDoc: (ref, data) => runTransaction(ref.db, async tx => { tx.update(ref, data); }),
    deleteDoc: ref => runTransaction(ref.db, async tx => { tx.delete(ref); }),
    addDoc: async (ref, data) => { const id = globalThis.crypto.randomUUID(); const target = doc(ref, id); await api.setDoc(target, data); return target; },
    onSnapshot: (ref, next, error) => { const notify = () => { try { next(ref.kind === 'doc' ? snapshot(ref, read()) : querySnapshot(ref)); } catch (e) { error?.(e); } }; listeners.add(notify); queueMicrotask(notify); return () => listeners.delete(notify); },
    writeBatch: db => { const operations = []; const batch = { set: (...args) => { operations.push(['set', args]); return batch; }, update: (...args) => { operations.push(['update', args]); return batch; }, delete: (...args) => { operations.push(['delete', args]); return batch; }, commit: () => runTransaction(db, async tx => { for (const [method, args] of operations) tx[method](...args); }) }; return batch; }
  };
  return api;
}
