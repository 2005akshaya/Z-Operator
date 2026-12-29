// Executed only in the extension popup. The page has no messaging channel to the model.
const byId = (id) => document.getElementById(id);
const fields = [...document.querySelectorAll('#reader input')];
const controls = [byId('read')];
let current;
let busy = false;
byId('extension-id').textContent = chrome.runtime.id;
function clear() {
  byId('result').textContent = '';
  byId('result').hidden = byId('save').hidden = true;
  byId('summary').textContent = '';
}
function lock(value) {
  busy = value;
  for (const el of [...fields, ...controls]) el.disabled = value;
  byId('read').disabled = value || !current || !fields.some(el => el.checked);
}
async function activeTab() {
  const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
  if (!tab?.id || !tab.url) throw Error();
  const url = new URL(tab.url);
  if (url.protocol !== 'https:' || url.username || url.password) throw Error();
  return {id: tab.id, url: tab.url, origin: url.origin};
}
lock(true);
try {
  current = await activeTab();
  byId('site').textContent = current.origin;
} catch {
  byId('site').textContent = 'Open an authorized HTTPS page and click the extension icon again.';
} finally { lock(false); }
for (const el of fields) el.onchange = () => {clear();lock(false);};

// Self-contained isolated-world function. No clicks, navigation, storage, form values or page HTML.
function readPage(expectedUrl, selected) {
  if (location.href !== expectedUrl || window !== top || location.protocol !== 'https:') return null;
  const redact = text => text.replace(/\s+/g,' ').trim().slice(0,180)
    .replace(/[\w.+-]+@[\w.-]+/g,'[email]').replace(/[A-Za-z0-9_-]{24,}/g,'[redacted]')
    .replace(/(?:token|password|secret|authorization|api[_-]?key)\s*[:=]\s*\S+/gi,'[redacted]');
  const visible = el => !el.closest('[hidden],[aria-hidden=true],[contenteditable]') &&
    el.getClientRects().length && getComputedStyle(el).visibility === 'visible';
  const out = {origin:location.origin};
  if (selected.includes('title')) out.title = redact(document.title);
  if (selected.includes('headings')) {
    out.headings = [];
    for (const el of document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role=heading]')) {
      if (!el.closest('form') && visible(el) && el.innerText?.trim()) out.headings.push(redact(el.innerText));
      if (out.headings.length === 50) break;
    }
  }
  if (selected.includes('links')) {
    out.links = [];
    for (const el of document.querySelectorAll('a[href]')) {
      if (!visible(el) || el.querySelector('input, textarea, select, [contenteditable]')) continue;
      try {
        const u = new URL(el.href);
        if (u.protocol !== 'https:' || u.username || u.password) continue;
        const path = u.pathname.split('/').map(segment => segment.length > 23 || segment.includes('@') ||
          /%40|token|password|secret/i.test(segment) ? '[redacted]' : segment).join('/');
        out.links.push({label:redact(el.innerText || ''),url:u.origin + path.slice(0,200)});
      } catch {continue;}
      if (out.links.length === 100) break;
    }
  }
  return out;
}
byId('read').onclick = async () => {
  if (!current || busy) return;
  const selected = fields.filter(el => el.checked).map(el => el.value);
  if (!selected.length) return;
  clear();
  lock(true);
  try {
    const active = await activeTab();
    if (active.id !== current.id || active.url !== current.url) throw Error();
    const [frame] = await chrome.scripting.executeScript({
      target:{tabId:current.id,frameIds:[0]},world:'ISOLATED',func:readPage,args:[current.url,selected],
    });
    if (!frame.result || frame.result.origin !== current.origin) throw Error();
    byId('result').textContent = JSON.stringify(frame.result,null,2);
    byId('result').hidden = byId('save').hidden = false;
    byId('summary').textContent = selected.map(k => k + ' · ' + (k === 'title' ? (frame.result.title ? 1 : 0) : frame.result[k].length)).join(' / ');
  } catch {byId('summary').textContent = 'Page changed or access unavailable. Reopen the popup on the intended page.';}
  finally {lock(false);}
};
byId('save').onclick = () => {
  if (byId('result').hidden) return;
  const href = URL.createObjectURL(new Blob([byId('result').textContent],{type:'application/json'}));
  const a = document.createElement('a');
  a.href = href;
  a.download = 'page-summary.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(href),1000);
};
