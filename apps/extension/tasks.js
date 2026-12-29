const el = id => document.getElementById(id);
const [tab] = await chrome.tabs.query({active:true, currentWindow:true});
const origin = tab?.url?.startsWith('https://') ? new URL(tab.url).origin : '';
el('task-origin').textContent = origin || 'Open an authorized HTTPS page to begin.';
const messages = {
  login: 'Sign in in the separate window. Reopen here within three minutes.',
  handoff: 'Check the login result in Chromium. Resume only after a successful login.',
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
  const version = action === 'resume' || 'login' in params ? '.v3' : '.v2';
  const result = await chrome.runtime.sendMessage({type:'task.' + action + version, ...params});
  if (id !== serial) return;
  const {state, proposal} = result;
  const running = ['login','handoff','starting','navigating','filling','review','submitting'].includes(state);
  el('resume').hidden = state !== 'handoff';
  el('dynamic').disabled = running;
  el('login-path').disabled = running || !el('dynamic').checked;
  el('draft-task').disabled = running;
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
  const options = el('dynamic').checked ? {login:el('login-path').value.trim()} : {};
  void send('start', {origin, instructions, confirmation, ...options});
};
el('dynamic').onchange = () => {el('login-path').disabled = !el('dynamic').checked;};
el('resume').onclick = () => send('resume');
el('draft-task').onclick = async () => {
  el('draft-task').disabled = el('start-task').disabled = true;
  el('draft-result').textContent = 'Drafting locally. Keep this popup open…';
  el('steps').value = el('expected').value = '';
  try {
    const draft = await chrome.runtime.sendNativeMessage('com.z3connect.zoperator.planner',
      {type:'task.plan.v3', goal:el('natural').value.trim()});
    if (draft?.ok && draft.instructions) {
      el('steps').value = draft.instructions;
      el('expected').value = draft.confirmation;
      el('draft-result').textContent = 'Check every step, label and value before starting.';
    } else el('draft-result').textContent = draft?.reason || 'Update the companion and run setup.cmd.';
  } catch {
    el('draft-result').textContent = 'Check your companion installation and Ollama.';
  } finally { await send('status'); }
};
el('approve').onclick = () => send('approve', {digest});
el('cancel').onclick = () => send('cancel');
el('reconciled').onclick = () => send('reconciled');
await send('status');
