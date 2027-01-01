const byId = (id) => document.getElementById(id);
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const storageKey = `qingchao-pages-test-key:${new URL('./', location.href).pathname}`;
const releaseFormat = 'qingchao-pages-release-1';
const receiptFormat = 'qingchao-pages-receipt-1';

let manifest;
let activeKey;
let activeContent;
let receiptUrl;

const fromBase64 = (text) => Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
const toBase64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const aad = (...fields) => encoder.encode(JSON.stringify(fields));
const note = (message) => { byId('notice').textContent = message; };

function rememberKey(epoch, key) {
  try {
    localStorage.setItem(storageKey, JSON.stringify({ epoch, key: toBase64(key) }));
    return true;
  } catch {
    return false;
  }
}

function forgetKey() {
  try {
    localStorage.removeItem(storageKey);
  } catch {
    // Storage can be disabled in an embedded browser.
  }
}

function readKey(epoch) {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (saved?.epoch === epoch) return fromBase64(saved.key);
    if (saved) forgetKey();
  } catch {
    forgetKey();
  }
  return null;
}

async function deriveKey(password, access) {
  const material = await crypto.subtle.importKey(
    'raw', encoder.encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits({
    name: 'PBKDF2', hash: 'SHA-256', salt: fromBase64(access.salt), iterations: access.iterations,
  }, material, 256);
  return new Uint8Array(bits);
}

async function openRelease(release, rawKey) {
  const key = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['decrypt']);
  const content = await crypto.subtle.decrypt({
    name: 'AES-GCM',
    iv: fromBase64(release.iv),
    additionalData: aad(release.format, release.version, release.id, release.access.epoch),
  }, key, fromBase64(release.content));
  return JSON.parse(decoder.decode(content));
}

function clearReceipt() {
  if (receiptUrl) URL.revokeObjectURL(receiptUrl);
  receiptUrl = null;
  byId('receipt-result').hidden = true;
  byId('download').removeAttribute('href');
  byId('receipt-text').value = '';
  byId('receipt-message').textContent = '';
  byId('fallback').open = false;
}

function lock() {
  activeKey = null;
  activeContent = null;
  clearReceipt();
  byId('activity').hidden = true;
  byId('logout').hidden = true;
  byId('gate').hidden = false;
  byId('password').value = '';
  byId('unlock-message').textContent = '';
  byId('example').replaceChildren();
  byId('preview').replaceChildren();
  for (const id of ['release-note', 'activity-title', 'activity-copy']) byId(id).textContent = '';
}

function renderExample() {
  clearReceipt();
  const form = activeContent.examples[byId('example').selectedIndex];
  const rows = [
    ['姓名', form.name], ['队名', form.team], ['作品名称', form.project],
  ];
  if (form.teammate) rows.push(['虚构队员', form.teammate]);
  byId('preview').replaceChildren(...rows.map(([label, value]) => {
    const row = document.createElement('div');
    const name = document.createElement('dt');
    const detail = document.createElement('dd');
    name.textContent = label;
    detail.textContent = value;
    row.append(name, detail);
    return row;
  }));
}

function showActivity(content, key) {
  activeContent = content;
  activeKey = key;
  byId('gate').hidden = true;
  byId('activity').hidden = false;
  byId('logout').hidden = false;
  byId('release-note').textContent = content.note;
  byId('activity-title').textContent = content.title;
  byId('activity-copy').textContent = content.description;
  byId('example').replaceChildren(...content.examples.map((form) => new Option(form.label)));
  renderExample();
}

async function checkRelease() {
  const start = performance.now();
  const initial = !manifest;
  const previous = manifest;
  byId('check').disabled = true;
  byId('unlock').disabled = true;
  note('正在检查发布版本…');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const url = new URL('./release.json', location.href);
    url.searchParams.set('_', String(Date.now()));
    const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
    if (!response.ok) throw new Error('release fetch');
    const next = await response.json();
    if (next.format !== releaseFormat || !/^v[123]$/.test(next.version)) throw new Error('release format');
    byId('version').textContent = next.version;
    if (initial) byId('load-time').textContent = `${Math.round(performance.now())} ms`;
    if (!window.crypto?.subtle) {
      note('此环境无法使用本地加密。请通过 HTTPS 访问，或在本机用预览工具打开。');
      return;
    }
    const elapsed = `${Math.round(performance.now() - start)} ms`;
    if (previous?.id === next.id) {
      note(`${next.version} 已是当前发布版本 · 检查 ${elapsed}`);
      return;
    }
    manifest = next;
    const changedPassword = previous && previous.access.epoch !== next.access.epoch;
    const key = changedPassword ? null : activeKey || readKey(next.access.epoch);
    lock();
    if (changedPassword) forgetKey();
    if (key) {
      try {
        showActivity(await openRelease(next, key), key);
        note(initial ? '已用此设备的记忆打开活动。' : `已更新到 ${next.version} · 检查 ${elapsed}`);
        return;
      } catch {
        forgetKey();
      }
    }
    note(changedPassword ? `已更新到 ${next.version}，请输入新密码。` : `已读取 ${next.version}，请输入测试密码。`);
  } catch {
    note(previous ? '检查未完成。可继续使用当前页面，或稍后重试。' : '暂时读不到发布版本，请重试。');
  } finally {
    clearTimeout(timeout);
    byId('check').disabled = false;
    byId('unlock').disabled = false;
  }
}

byId('unlock-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (byId('unlock').disabled) return;
  const start = performance.now();
  const password = byId('password').value;
  byId('password').value = '';
  byId('unlock').disabled = true;
  byId('check').disabled = true;
  byId('unlock-message').textContent = '正在本地解锁…';
  try {
    const derived = await deriveKey(password, manifest.access);
    const content = await openRelease(manifest, derived);
    const wantsRemember = byId('remember').checked;
    if (!wantsRemember) forgetKey();
    const saved = wantsRemember && rememberKey(manifest.access.epoch, derived);
    showActivity(content, derived);
    const state = saved ? '已记住此设备' : wantsRemember ? '此浏览器未能保存记忆' : '仅本次打开';
    note(`${state} · 解锁 ${Math.round(performance.now() - start)} ms`);
  } catch {
    byId('unlock-message').textContent = '密码不正确或版本有变，请检查版本后重试。';
    byId('password').focus();
  } finally {
    byId('unlock').disabled = false;
    byId('check').disabled = false;
  }
});

byId('receipt-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const content = activeContent;
  const release = manifest;
  const index = byId('example').selectedIndex;
  if (!content || byId('generate').disabled) return;
  clearReceipt();
  byId('generate').disabled = true;
  try {
    const id = toBase64(crypto.getRandomValues(new Uint8Array(12))).replace(/[+/]/g, (character) => character === '+' ? '-' : '_');
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
    const receiver = await crypto.subtle.importKey(
      'jwk', release.receipt.publicKey, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']
    );
    const data = encoder.encode(JSON.stringify({
      id, version: release.version, activity: content.title, ...content.examples[index],
    }));
    const additionalData = aad(receiptFormat, release.receipt.keyId, id);
    const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, key, data);
    const wrapped = await crypto.subtle.encrypt('RSA-OAEP', receiver, await crypto.subtle.exportKey('raw', key));
    if (activeContent !== content || byId('example').selectedIndex !== index) return;
    const text = JSON.stringify({
      format: receiptFormat, keyId: release.receipt.keyId, id,
      iv: toBase64(iv), wrapped: toBase64(wrapped), encrypted: toBase64(encrypted),
    });
    receiptUrl = URL.createObjectURL(new Blob([text + '\n'], { type: 'text/plain;charset=utf-8' }));
    byId('download').href = receiptUrl;
    byId('download').download = `qingchao-${id}.txt`;
    byId('receipt-text').value = text;
    byId('receipt-result').hidden = false;
    byId('receipt-message').textContent = '已生成，待发送。';
  } catch {
    if (activeContent === content) byId('receipt-message').textContent = '暂时无法生成回执，请在系统浏览器重试。';
  } finally {
    byId('generate').disabled = false;
  }
});

byId('copy').addEventListener('click', async () => {
  const field = byId('receipt-text');
  try {
    await navigator.clipboard.writeText(field.value);
    byId('receipt-message').textContent = '已复制加密回执。';
  } catch {
    field.focus();
    field.select();
    byId('receipt-message').textContent = '请长按文本，选择全选并复制。';
  }
});
byId('check').addEventListener('click', checkRelease);
byId('example').addEventListener('change', renderExample);
byId('logout').addEventListener('click', () => {
  forgetKey();
  lock();
  byId('remember').checked = true;
  note('已退出并清除此设备的记忆。');
  byId('password').focus();
});
byId('wechat').textContent = /MicroMessenger/i.test(navigator.userAgent) ? '检测到' : '未检测到';
checkRelease();
