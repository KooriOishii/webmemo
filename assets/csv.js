// CSV補助・正規化・ハッシュ
export function normalizeTagsInput(line) {
  // ; と ；の両対応、空白trim、空要素除去、;含有は禁止
  const raw = (line || '').split(/[;；]/).map(s => s.trim()).filter(Boolean);
  // セミコロン含むタグは拒否
  if (raw.some(t => /[;；]/.test(t))) {
    alert('タグにセミコロンは使用できません');
    return raw.map(t => t.replace(/[;；]/g, '')); // 念のため除去
  }
  return raw;
}
export function formatTagsLine(arr) {
  return (arr || []).join(';');
}
export function tagsToArray(x) {
  if (Array.isArray(x)) return x;
  return normalizeTagsInput(String(x || ''));
}
export function arrayToTags(arr) {
  return (arr || []).join(';');
}

// URL正規化
export function normalizeUrl(u) {
  try {
    const url = new URL(u);
    // 1) https強制（http→https）
    url.protocol = 'https:';
    // 2) host小文字 + www.除去
    url.hostname = url.hostname.toLowerCase().replace(/^www\./, '');
    // 3) 末尾スラッシュ除去（ルート以外）
    url.pathname = url.pathname.replace(/\/+$/, '');
    // 4) 追跡系クエリ削除
    const drop = ['utm_source','utm_medium','utm_campaign','utm_term','utm_content','gclid','fbclid'];
    drop.forEach(k => url.searchParams.delete(k));
    // 5) hash削除
    url.hash = '';
    // 6) 可能な範囲でデコード（ここは最小限）
    return decodeURI(url.toString());
  } catch {
    return String(u || '');
  }
}

export function isUrl(s) {
  try { new URL(s); return true; } catch { return false; }
}

// SHA-256 → hex
export async function sha256Hex(str) {
  const enc = new TextEncoder().encode(str);
  const buf = await crypto.subtle.digest('SHA-256', enc);
  const view = new Uint8Array(buf);
  return [...view].map(b => b.toString(16).padStart(2,'0')).join('');
}
