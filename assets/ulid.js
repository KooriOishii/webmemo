// 簡易ULID（Monotonicでなく通常ULID）
export function ulid() {
  const t = Date.now();
  const timePart = encodeTime(t, 10);
  const randPart = encodeRandom(16);
  return timePart + randPart;
}

const CROCK = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford Base32
function encodeTime(time, len) {
  let out = '';
  for (let i = len - 1; i >= 0; i--) {
    out = CROCK[time % 32] + out;
    time = Math.floor(time / 32);
  }
  return out;
}
function encodeRandom(len) {
  let out = '';
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  for (let i = 0; i < len; i++) {
    out += CROCK[bytes[i] % 32];
  }
  return out;
}
