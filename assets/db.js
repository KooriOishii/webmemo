// Firebase初期化とDB操作
import { ulid } from './ulid.js';
import { normalizeUrl, sha256Hex, tagsToArray, arrayToTags } from './csv.js';

let app, auth, db, storage;
let _config = null;

// 許可メール
export const allowlistedEmails = [
  'fuwafuwa1997@gmail.com',
  'momotaro8991@gmail.com'
];

// Firebase v10 CDNモジュール動的インポート
async function importFirebase() {
  const firebaseApp = await import('https://www.gstatic.com/firebasejs/10.14.0/firebase-app.js');
  const firebaseAuth = await import('https://www.gstatic.com/firebasejs/10.14.0/firebase-auth.js');
  const firebaseFS = await import('https://www.gstatic.com/firebasejs/10.14.0/firebase-firestore.js');
  const firebaseSt = await import('https://www.gstatic.com/firebasejs/10.14.0/firebase-storage.js');
  return { firebaseApp, firebaseAuth, firebaseFS, firebaseSt };
}

export async function initFirebase() {
  // config.json 読み込み
  const r = await fetch('./config.json');
  if (!r.ok) {
    throw new Error('config.jsonが見つかりません。config.example.jsonを参考に作成してください。');
  }
  _config = await r.json();

  const { firebaseApp, firebaseAuth, firebaseFS, firebaseSt } = await importFirebase();
  app = firebaseApp.initializeApp(_config.firebaseConfig);
  auth = firebaseAuth.getAuth(app);
  db = firebaseFS.getFirestore(app);
  storage = firebaseSt.getStorage(app);

  // 永続化はブラウザ標準
}

export async function signInWithGoogle() {
  const { firebaseAuth } = await importFirebase();
  const provider = new firebaseAuth.GoogleAuthProvider();
  const result = await firebaseAuth.signInWithPopup(auth, provider);
  // 許可メールチェック（クライアント側）
  const email = result.user?.email || '';
  if (!allowlistedEmails.includes(email)) {
    await firebaseAuth.signOut(auth);
    alert('許可されたメールアドレスではありません');
    throw new Error('not-allowlisted');
  }
}

export async function signOutApp() {
  const { firebaseAuth } = await importFirebase();
  await firebaseAuth.signOut(auth);
}

export function onAuthState(cb) {
  importFirebase().then(({ firebaseAuth }) => {
    firebaseAuth.onAuthStateChanged(auth, cb);
  });
}

// ——— クエリ状態とローカルキャッシュ ———
let pageSize = 200;
let lastDoc = null;
let cache = []; // 表示用キャッシュ
let lastDeleted = null; // Undo用

export function setQueryOptions({ pageSize: ps }) {
  if (ps) pageSize = ps;
}

export function allLoadedItems() {
  return cache;
}

// 初期フェッチ（updated_at desc）
export async function fetchInitial() {
  const { firebaseFS } = await importFirebase();
  const q = firebaseFS.query(
    firebaseFS.collection(db, 'memos'),
    firebaseFS.orderBy('updated_at', 'desc'),
    firebaseFS.limit(pageSize)
  );
  const snap = await firebaseFS.getDocs(q);
  cache = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  lastDoc = snap.docs[snap.docs.length - 1] || null;
  return cache.length;
}

// 追加フェッチ
export async function fetchMore() {
  if (!lastDoc) return 0;
  const { firebaseFS } = await importFirebase();
  const q = firebaseFS.query(
    firebaseFS.collection(db, 'memos'),
    firebaseFS.orderBy('updated_at', 'desc'),
    firebaseFS.startAfter(lastDoc),
    firebaseFS.limit(pageSize)
  );
  const snap = await firebaseFS.getDocs(q);
  const rows = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  cache = cache.concat(rows);
  lastDoc = snap.docs[snap.docs.length - 1] || null;
  return rows.length;
}

// 追加
export async function addMemo({ title, url, tags, body, done }) {
  const { firebaseFS } = await importFirebase();
  const id = ulid();
  const now = firebaseFS.serverTimestamp();

  const normalizedUrl = url ? normalizeUrl(url) : '';
  const url_hash = normalizedUrl ? (await sha256Hex(normalizedUrl)) : '';

  const data = {
    title: title || '',
    url: url || '',
    url_hash,
    tags: Array.isArray(tags) ? tags : tagsToArray(tags),
    body: body || '',
    comment: '', // UI非表示
    done: !!done,
    updated_at: now
  };

  // 重複検出（url_hash一致がある場合は通知）
  if (url_hash) {
    const q = firebaseFS.query(
      firebaseFS.collection(db, 'memos'),
      firebaseFS.where('url_hash', '==', url_hash),
      firebaseFS.limit(1)
    );
    const exists = await firebaseFS.getDocs(q);
    if (!exists.empty) {
      if (!confirm('同一URLのメモが既に存在します。開きますか？\n（キャンセルで新規作成を続行）')) {
        // 既存を開く→キャッシュから探す（簡易）
        const found = cache.find(x => x.url_hash === url_hash) || { id: exists.docs[0].id, ...exists.docs[0].data() };
        // 編集を開くだけの責務はapp.js側（ここでは作成を中止）
        throw new Error('dup-url-exists');
      }
    }
  }

  await firebaseFS.setDoc(firebaseFS.doc(db, 'memos', id), data);
  // ローカル反映（先頭に追加）
  cache.unshift({ id, ...{ ...data, updated_at: new Date() } });
}

// 更新（updated_atはサーバ時刻に）
export async function updateMemo(id, payload) {
  const { firebaseFS } = await importFirebase();
  const ref = firebaseFS.doc(db, 'memos', id);

  // URL変更時はurl_hash再計算
  const patch = { ...payload };
  if (Object.prototype.hasOwnProperty.call(patch, 'url')) {
    const normalizedUrl = patch.url ? normalizeUrl(patch.url) : '';
    patch.url_hash = normalizedUrl ? (await sha256Hex(normalizedUrl)) : '';
  }
  patch.updated_at = firebaseFS.serverTimestamp();

  await firebaseFS.updateDoc(ref, patch);

  // キャッシュ反映
  const idx = cache.findIndex(x => x.id === id);
  if (idx >= 0) {
    cache[idx] = { ...cache[idx], ...patch, updated_at: new Date() };
  }
}

// 削除（Undo対応）
export async function deleteMemo(id) {
  const { firebaseFS } = await importFirebase();
  const ref = firebaseFS.doc(db, 'memos', id);
  // 退避
  const item = cache.find(x => x.id === id);
  lastDeleted = item ? { ...item } : null;

  await firebaseFS.deleteDoc(ref);
  cache = cache.filter(x => x.id !== id);
}

export async function restoreLastDeleted() {
  if (!lastDeleted) return;
  const { firebaseFS } = await importFirebase();
  const data = { ...lastDeleted };
  const id = data.id;
  delete data.id;
  data.updated_at = firebaseFS.serverTimestamp();
  await firebaseFS.setDoc(firebaseFS.doc(db, 'memos', id), data);
  cache.unshift({ id, ...data, updated_at: new Date() });
  lastDeleted = null;
}

// CSVエクスポート（全件取得→Storageへ）
export async function exportAllToCSV() {
  const rows = await fetchAllMemosAsc(); // 負荷分散で昇順
  // CSV列：タイトル,メモ,URL,タグ,コメント,完了,updated_at（JST、yyyy-MM-ddTHH:mm:ss）
  const data = rows.map(r => ({
    'タイトル': r.title || '',
    'メモ': r.body || '',
    'URL': r.url || '',
    'タグ': arrayToTags(r.tags || []),
    'コメント': r.comment || '',
    '完了': r.done ? 1 : 0,
    'updated_at': formatJST(r.updated_at)
  }));
  const csv = Papa.unparse(data, { quotes: true, encoding: 'utf-8' });
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });

  const { firebaseSt } = await importFirebase();
  const path = 'datasets/memos.csv';
  const ref = firebaseSt.ref(storage, path);
  const res = await firebaseSt.uploadBytes(ref, blob, { contentType: 'text/csv' });
  const url = await firebaseSt.getDownloadURL(ref);
  return { url, res };
}

// 全件取得（バッチ）
async function fetchAllMemosAsc() {
  const { firebaseFS } = await importFirebase();
  const rows = [];
  let cursor = null;
  const batchSize = 1000;
  while (true) {
    const q = cursor
      ? firebaseFS.query(firebaseFS.collection(db, 'memos'),
          firebaseFS.orderBy('updated_at', 'asc'),
          firebaseFS.startAfter(cursor),
          firebaseFS.limit(batchSize))
      : firebaseFS.query(firebaseFS.collection(db, 'memos'),
          firebaseFS.orderBy('updated_at', 'asc'),
          firebaseFS.limit(batchSize));
    const snap = await firebaseFS.getDocs(q);
    if (snap.empty) break;
    snap.docs.forEach(d => rows.push({ id: d.id, ...d.data() }));
    cursor = snap.docs[snap.docs.length - 1];
    if (snap.size < batchSize) break;
  }
  return rows;
}

// JSTフォーマット（UI非表示だがCSVに出力）
function formatJST(ts) {
  // Firestore Timestamp or Date or string
  let d;
  if (!ts) return '';
  if (ts.toDate) d = ts.toDate();
  else d = new Date(ts);
  return dayjs(d).tz('Asia/Tokyo').format('YYYY-MM-DDTHH:mm:ss');
}
