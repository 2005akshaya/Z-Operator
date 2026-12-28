const el = id => document.getElementById(id);
const [tab] = await chrome.tabs.query({active:true, currentWindow:true});
const origin = tab?.url?.startsWith('https://') ? new URL(tab.url).origin : '';
el('task-origin').textContent = origin || 'Open an authorized HTTPS page to begin.';
const messages = {
  idle: '', starting: 'Starting isolated Chromium…', navigating: 'Following requested paths…',
  filling: 'Checking and filling fields…', review: 'Review destination and all values before approval.',
  submitting: 'Sending once and checking confirmation…', confirmed: 'Submitted. Success heading verified.',
  unknown: 'Outcome unknown. Check the site before attempting another submission.',
  cancelled: 'Cancelled or expired. No submission.', interrupted: 'Task interrupted before approval.',
  blocked: 'Could not complete task.'
};
let serial = 0;
let digest;
let timer;
async function send(action, params = {}) {
  const id = ++serial;
  clearTimeout(timer);
  const result = await chrome.runtime.sendMessage({type:'task.' + action + '.v2', ...params});
  if (id !== serial) return;
  const {state, proposal} = result;
  const running = ['starting','navigating','filling','review','submitting'].includes(state);
  if (running || state === 'unknown') el('task').open = true;
  el('progress').textContent = state === 'unknown' ? messages.unknown : result.reason || messages[state] || '';
  el('start-task').disabled = running || !origin || state === 'unknown';
  el('steps').disabled = el('expected').disabled = running;
  el('cancel').hidden = !running || state === 'submitting';
  el('reconciled').hidden = state !== 'unknown';
  digest = result.digest;
  el('review').hidden = el('approve').hidden = state !== 'review';
  el('review').textContent = proposal ? JSON.stringify(proposal, null, 2) + '\nSHA-256 ' + digest : '';
  if (running) timer = setTimeout(() => send('status'), 450);
}
el('start-task').onclick = () => {
  const instructions = el('steps').value.trim();
  const confirmation = el('expected').value.trim();
  if (!instructions || !confirmation || new TextEncoder().encode(JSON.stringify({instructions,confirmation,origin})).length > 3900) {
    el('progress').textContent = 'Enter concise instructions and the expected heading.';
    return;
  }
  void send('start', {origin, instructions, confirmation});
};
el('approve').onclick = () => send('approve', {digest});
el('cancel').onclick = () => send('cancel');
el('reconciled').onclick = () => send('reconciled');
await send('status');
