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
// Resolve only an explicitly named, visible link. Never pass DOM content to the planner.
async function discover(goal) {
  if (/(?:^|\s)\//.test(goal)) return {goal};
  const requested = goal.match(/^(?:open|visit|go to|follow)\s+(?:the\s+)?([^.,\n]{1,70})[.,\n]\s*/i);
  const target = requested?.[1].replace(/\s+(link|page|form)$/i, '').trim();
  const [active] = await chrome.tabs.query({active:true, currentWindow:true});
  if (!active?.url || active.id !== tab.id || active.url !== tab.url || !origin) {
    throw new Error('Reopen the extension on the starting page.');
  }
  const [{result}] = await chrome.scripting.executeScript({
    target:{tabId:active.id}, args:[tab.url, target || ''],
    func:(url, name) => {
      const simple = path => /^\/[A-Za-z0-9/_-]*$/.test(path) && !path.includes('//') && path.length <= 200;
      if (location.href !== url || location.search || location.hash || !simple(location.pathname)
          || new URL(url).username || new URL(url).password) return null;
      if (!name) return [location.pathname];
      const norm = s => s.toLowerCase().replace(/\s+/g,' ').trim();
      const matches = Array.from(document.querySelectorAll('a[href]')).filter(a =>
        a.checkVisibility({opacityProperty:true, visibilityProperty:true}) && a.getClientRects().length
        && norm(a.innerText) === norm(name));
      if (matches.length !== 1) return null;
      const link = matches[0];
      const path = link.getAttribute('href');
      if (link.target || link.hasAttribute('download') || !simple(path) || link.href !== location.origin + path
          || path === location.pathname || /(?:^|\/)(?:logout|delete|signout|unsubscribe|confirm)(?:\/|$)/i.test(path)) return null;
      return [location.pathname, path];
    },
  });
  if (!result) throw new Error('Use a simple page URL and one unique visible same-site link, or specify explicit paths.');
  const description = requested ? goal.slice(requested[0].length) : goal;
  // The placeholder is replaced locally only after validating the model response.
  return {goal:'Start at /. ' + description, paths:result};
}

el('draft-task').onclick = async () => {
  el('draft-task').disabled = el('start-task').disabled = true;
  el('draft-result').textContent = 'Drafting locally. Keep this popup open…';
  el('steps').value = el('expected').value = '';
  try {
    let input;
    try { input = await discover(el('natural').value.trim()); }
    catch (error) {
      el('draft-result').textContent = error.message || 'Open the extension on the starting page.';
      return;
    }
    const draft = await chrome.runtime.sendNativeMessage('com.z3connect.zoperator.planner',
      {type:'task.plan.v3', goal:input.goal});
    if (draft?.ok && draft.instructions) {
      if (input.paths) {
        const [start, ...fills] = draft.instructions.split('\n');
        if (start !== 'Open /' || !fills.length || fills.some(line => !line.startsWith('Fill '))) {
          el('draft-result').textContent = 'Unexpected navigation. Review the goal and try again.';
          return;
        }
        const steps = input.paths.map((path,i) => (i ? 'Follow ' : 'Open ') + path);
        el('steps').value = [...steps, ...fills].join('\n');
      } else el('steps').value = draft.instructions;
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
