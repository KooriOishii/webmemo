// エントリポイント：認証→UIバインド→初回ロード
import { initFirebase, signInWithGoogle, signOutApp, onAuthState, allowlistedEmails } from './db.js';
import { fetchInitial, fetchMore, addMemo, updateMemo, deleteMemo, restoreLastDeleted, allLoadedItems, setQueryOptions, exportAllToCSV } from './db.js';
import { createVirtualList } from './vlist.js';
import { formatTagsLine, normalizeTagsInput, isUrl } from './csv.js';

const state = {
  currentUser: null,
  selectedId: null,
  lastSnapshotCursor: null,
  loadingMore: false
};

// DOM要素
const els = {
  signinStatus: document.getElementById('signin-status'),
  btnSignin: document.getElementById('btn-signin'),
  btnSignout: document.getElementById('btn-signout'),
  listContainer: document.getElementById('list-container'),
  sentinel: document.getElementById('list-sentinel'),
  q: document.getElementById('q'),
  btnClear: document.getElementById('btn-clear'),
  scopeRadios: document.querySelectorAll('#search-scope input[name="scope"]'),
  doneFilter: document.getElementById('done-filter'),
  btnNew: document.getElementById('btn-new'),
  btnExport: document.getElementById('btn-export'),
  syncState: document.getElementById('sync-state'),

  // Modal fields
  editModal: new bootstrap.Modal(document.getElementById('editModal')),
  editForm: document.getElementById('editForm'),
  fTitle: document.getElementById('f-title'),
  fUrl: document.getElementById('f-url'),
  fTags: document.getElementById('f-tags'),
  fBody: document.getElementById('f-body'),
  fDone: document.getElementById('f-done'),
  btnDelete: document.getElementById('btn-delete'),

  // Toast
  undoToast: new bootstrap.Toast(document.getElementById('undoToast')),
  btnUndo: document.getElementById('btn-undo'),
};

init();

async function init() {
  await initFirebase(); // config.jsonをロードして初期化
  bindUI();
  onAuthState(async (user) => {
    state.currentUser = user;
    if (user) {
      els.signinStatus.textContent = `ログイン: ${user.email}`;
      els.btnSignin.classList.add('d-none');
      els.btnSignout.classList.remove('d-none');
      await firstLoad();
    } else {
      els.signinStatus.textContent = '未ログイン（許可されたGoogleアカウントのみ）';
      els.btnSignin.classList.remove('d-none');
      els.btnSignout.classList.add('d-none');
      clearList();
    }
  });
}

function bindUI() {
  els.btnSignin.addEventListener('click', async () => {
    await signInWithGoogle();
  });
  els.btnSignout.addEventListener('click', async () => {
    await signOutApp();
  });

  // 検索/フィルタ
  els.q.addEventListener('input', applyFilterDebounced);
  els.btnClear.addEventListener('click', () => { els.q.value=''; applyFilter(); });
  els.scopeRadios.forEach(r => r.addEventListener('change', applyFilter));
  els.doneFilter.addEventListener('change', applyFilter);

  // 新規作成
  els.btnNew.addEventListener('click', () => {
    state.selectedId = null;
    els.fTitle.value = '';
    els.fUrl.value = '';
    els.fTags.value = '';
    els.fBody.value = '';
    els.fDone.checked = false;
    els.btnDelete.classList.add('disabled');
    els.editModal.show();
  });

  // 保存
  els.editForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = collectForm();
    if (!payload.title.trim()) { alert('タイトルは必須です'); return; }
    try {
      if (state.selectedId) {
        await updateMemo(state.selectedId, payload);
      } else {
        await addMemo(payload);
      }
      els.editModal.hide();
      refreshVisible(); // 再描画
    } catch (err) {
      console.error(err);
      alert('保存に失敗しました');
    }
  });

  // 削除→Undoトーストは削除のみ
  els.btnDelete.addEventListener('click', async () => {
    if (!state.selectedId) return;
    if (!confirm('このメモを削除しますか？')) return;
    try {
      await deleteMemo(state.selectedId);
      els.editModal.hide();
      refreshVisible();
      els.undoToast.show();
    } catch (e) {
      console.error(e);
      alert('削除に失敗しました');
    }
  });

  els.btnUndo.addEventListener('click', async () => {
    try {
      await restoreLastDeleted();
      refreshVisible();
    } catch (e) {
      console.error(e);
      alert('元に戻せませんでした');
    }
  });

  // CSV書き出し
  els.btnExport.addEventListener('click', async () => {
    if (!confirm('Firestoreの全データからCSVを生成し、Storageへ書き出します。よろしいですか？')) return;
    els.syncState.textContent = 'エクスポート中...';
    try {
      const { url } = await exportAllToCSV();
      els.syncState.textContent = 'CSVを書き出しました';
      // 任意：成功後の簡易通知
      console.log('CSV uploaded:', url);
    } catch (e) {
      console.error(e);
      els.syncState.textContent = 'エクスポート失敗';
      alert('エクスポートに失敗しました');
    }
  });

  // 無限スクロール
  els.listContainer.addEventListener('scroll', handleScrollBottom);
}

function collectForm() {
  return {
    title: els.fTitle.value ?? '',
    url: els.fUrl.value ?? '',
    tags: normalizeTagsInput(els.fTags.value ?? ''),
    body: els.fBody.value ?? '',
    done: !!els.fDone.checked
    // commentはUI非表示のため送らない
  };
}

async function firstLoad() {
  clearList();
  setQueryOptions({ pageSize: 200 }); // 初回200件
  await fetchInitial();
  setupList();
  applyFilter(); // 表示反映
}

function clearList() {
  els.listContainer.innerHTML = '';
  vlist = null;
}

let vlist = null;
function setupList() {
  vlist = createVirtualList({
    container: els.listContainer,
    rowHeight: 92, // 目安。実高さは可変だが簡易でOK
    getCount: () => filteredItems.length,
    renderRow: (idx, rowEl) => {
      const item = filteredItems[idx];
      renderRowEl(item, rowEl);
    },
    onRowClick: (idx) => {
      const item = filteredItems[idx];
      openEdit(item);
    }
  });
}

function renderRowEl(item, rowEl) {
  const hasUrl = !!(item.url && isUrl(item.url));
  // 行本体
  rowEl.className = 'memo-row';
  rowEl.innerHTML = `
    <div>
      <div class="memo-title ${hasUrl ? '' : 'no-link'}">${item.title ? escapeHtml(item.title) : '(無題)'}</div>
      <div class="memo-tags mt-1">${(item.tags||[]).map(t=>`<span class="badge text-bg-light memo-tag">${escapeHtml(t)}</span>`).join('')}</div>
      <div class="memo-body mt-1">${escapeHtml((item.body||'')).slice(0, 800)}</div>
    </div>
    <div class="memo-actions">
      <div class="form-check form-switch mt-1">
        <input class="form-check-input" type="checkbox" ${item.done ? 'checked':''} data-action="toggle-done">
      </div>
      <span class="badge ${item.done ? 'badge-done' : 'badge-undone'} mt-1">${item.done ? '完了' : '未完'}</span>
    </div>
  `;

  // タイトルクリックで新規タブ（URLはUI非表示）
  const titleEl = rowEl.querySelector('.memo-title');
  if (hasUrl) {
    titleEl.style.cursor = 'pointer';
    titleEl.addEventListener('click', (e) => {
      e.stopPropagation();
      window.open(item.url, '_blank', 'noopener');
    });
  }

  // 完了トグル（Undoはなし）
  rowEl.querySelector('[data-action="toggle-done"]').addEventListener('click', async (e) => {
    e.stopPropagation();
    try {
      await updateMemo(item.id, { done: !item.done });
      item.done = !item.done; // ローカル即時反映
      refreshVisible();
    } catch (err) {
      console.error(err);
      alert('更新に失敗しました');
    }
  });
}

function openEdit(item) {
  state.selectedId = item?.id ?? null;
  els.fTitle.value = item?.title ?? '';
  els.fUrl.value = item?.url ?? '';
  els.fTags.value = formatTagsLine(item?.tags ?? []);
  els.fBody.value = item?.body ?? '';
  els.fDone.checked = !!item?.done;

  els.btnDelete.classList.toggle('disabled', !state.selectedId);
  els.editModal.show();
}

function handleScrollBottom() {
  const el = els.listContainer;
  const nearBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 200;
  if (!nearBottom || state.loadingMore) return;
  // 追加ロード
  loadMore();
}
async function loadMore() {
  state.loadingMore = true;
  const added = await fetchMore(); // 200件ずつ
  if (added > 0) {
    applyFilter(); // 反映
  }
  state.loadingMore = false;
}

// ——— フィルタリング ———
let filteredItems = [];
let filterTimer = null;
function applyFilterDebounced() {
  clearTimeout(filterTimer);
  filterTimer = setTimeout(applyFilter, 150);
}
function applyFilter() {
  const q = (els.q.value || '').trim().toLowerCase();
  const scope = document.querySelector('#search-scope input[name="scope"]:checked').value;
  const doneFilter = els.doneFilter.value;

  const items = allLoadedItems();
  filteredItems = items.filter(it => {
    // 完了フィルタ
    if (doneFilter === 'done' && !it.done) return false;
    if (doneFilter === 'undone' && it.done) return false;
    // 検索
    if (!q) return true;
    return matchByScope(it, scope, q);
  });

  refreshVisible();
}

function matchByScope(it, scope, q) {
  const inStr = (s) => (s||'').toString().toLowerCase().includes(q);
  if (scope === 'all') {
    return inStr(it.title) || inStr(it.url) || (it.tags||[]).some(t => inStr(t)) || inStr(it.body);
  }
  if (scope === 'titleurl') {
    return inStr(it.title) || inStr(it.url);
  }
  if (scope === 'tags') {
    return (it.tags||[]).some(t => inStr(t));
  }
  if (scope === 'body') {
    return inStr(it.body);
  }
  return false;
}

function refreshVisible() {
  if (!vlist) return;
  vlist.refresh();
}

// HTMLエスケープ
function escapeHtml(s) {
  return s.replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
}
