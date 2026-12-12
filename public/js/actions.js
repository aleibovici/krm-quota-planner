import { $ } from './constants.js';
import { h, icon, ask } from './dom.js';
import { api } from './api.js';
import { paint } from './sync.js';
import { setEdit } from './controls.js';
import {
  session, plan, edits, additions, typed, mirrorChoice, payload, payloadKey, pending, fromCluster,
  setSession, baseValue, resetAllState, committing, setCommitting, setLastCommitted,
  canonicalBranch, canonicalMessage, isCommitHeld,
} from './state.js';
import { buildPools } from './pools-view.js';
import { removeAddition } from './add-form.js';
import { renderStatus } from './status.js';
import { banner, replan, renderPlan } from './plan-view.js';
import { hooks } from './hooks.js';

function download(name, text) {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/plain' })), download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const flashState = new WeakMap();

async function flash(button, work) {
  let state = flashState.get(button);
  if (!state) {
    state = { label: [...button.childNodes], timer: 0 };
    flashState.set(button, state);
  }
  clearTimeout(state.timer);
  button.disabled = true;
  let succeeded = false;
  try {
    await work();
    succeeded = true;
    button.replaceChildren(icon('check'), 'Done');
  } catch (err) {
    banner(err.message);
    window.scrollTo({ top: 0 });
  }
  button.disabled = false;
  if (succeeded) {
    state.timer = setTimeout(() => {
      button.replaceChildren(...state.label);
      state.timer = 0;
    }, 1200);
  } else {
    button.replaceChildren(...state.label);
  }
}

export async function draw(data) {
  setSession(data);
  for (const id of [...edits.keys()]) if (baseValue(id) === undefined || baseValue(id) === edits.get(id)) edits.delete(id);
  renderStatus();
  buildPools();
  if (pending()) await replan();
  else renderPlan();
}

async function open(method = 'GET', path = '/api/state') {
  $('main').classList.add('busy');
  try {
    await draw(await api(method, path));
  } finally {
    $('main').classList.remove('busy');
  }
}

const baseTag = () => session.source.sha.slice(0, 7);
async function movedSince() {
  const fresh = await api('POST', '/api/fresh');
  return fresh.moved ? fresh.message : '';
}

export function initActions() {
  hooks.draw = draw;
  hooks.afterStructuralChange = () => { buildPools(); renderPlan(); };
  hooks.replan = replan;
  hooks.removeAddition = removeAddition;
  hooks.undoChange = (id) => setEdit(id, baseValue(id));
  hooks.setEdit = setEdit;

  $('reload').addEventListener('click', (e) => flash(e.currentTarget, () => open('POST', '/api/reload')));
  $('reset-all').addEventListener('click', async () => {
    const count = pending();
    const mirrorCount = Object.keys(mirrorChoice).length;
    const hasTyped = typed.message || typed.branch;
    if (count > 1 || additions.length > 0 || mirrorCount > 0 || hasTyped) {
      const extras = [];
      if (additions.length) extras.push(`${additions.length} addition${additions.length === 1 ? '' : 's'}`);
      if (mirrorCount) extras.push(`${mirrorCount} ResourceQuota choice${mirrorCount === 1 ? '' : 's'}`);
      if (hasTyped) extras.push('custom commit text');
      const detail = extras.length ? ` (including ${extras.join(', ')})` : '';
      const ok = await ask(
        'Reset all changes?',
        `This discards all ${count} planned change${count === 1 ? '' : 's'}${detail} and restores the original values.`,
        'Reset all',
      );
      if (!ok) return;
    }
    resetAllState();
    $('dry-run-output').hidden = true;
    paint();
    replan();
  });

  $('mobile-plan-cta')?.addEventListener('click', () => {
    if (fromCluster()) $('apply')?.click();
    else $('commit-open')?.click();
  });

  $('copy-diff').addEventListener('click', (e) => flash(e.currentTarget, async () => {
    const moved = await movedSince();
    await navigator.clipboard.writeText(plan.diff);
    banner(moved ? `Copied, but note: ${moved}. The checks did not see the newer commit.` : '');
  }));
  $('download-patch').addEventListener('click', (e) => flash(e.currentTarget, async () => {
    const moved = await movedSince();
    download(`${plan.branch.replaceAll('/', '-') || 'quota'}@${baseTag()}.patch`, plan.diff);
    banner(moved ? `Downloaded, but note: ${moved}. The checks did not see the newer commit.` : '');
  }));
  $('download-tenancy').addEventListener('click', (e) => flash(e.currentTarget, async () => {
    const moved = await movedSince();
    if (moved) throw new Error(`Not downloaded: ${moved}. A whole file from the old base would overwrite what landed since.`);
    const file = plan.files.find((f) => f.role === 'tenancy');
    if (file) download(`${fromCluster() ? `krm-${session.source.context.replace(/[^\w.-]+/g, '-')}` : 'tenancy'}@${baseTag()}.yaml`, file.content);
    banner('');
  }));
  $('message').addEventListener('input', () => {
    typed.message = $('message').value !== plan.message;
    $('commit').disabled = committing || !plan?.canCommit || isCommitHeld($('branch').value, $('message').value);
  });
  $('branch').addEventListener('input', () => {
    typed.branch = $('branch').value !== plan.branch;
    $('commit').disabled = committing || !plan?.canCommit || isCommitHeld($('branch').value, $('message').value);
  });

  $('dry-run').addEventListener('click', async () => {
    const out = $('dry-run-output');
    out.hidden = false;
    out.className = 'output';
    out.textContent = 'asking…';
    out.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    try {
      const r = await api('POST', '/api/dry-run', payload());
      const waived = r.dependent.length > 0;
      out.classList.toggle('bad', !r.ok && !waived);
      const verdict = r.ok ? 'Accepted' : waived ? 'Accepted, except for what refers to something this plan adds,' : 'Rejected';
      const why = waived ? '\nA dry-run stores nothing, so the API server cannot see a pool or department this plan adds when it looks at what refers to it. The refusals below are all of that kind and are expected: they go away once the new object exists.\n' : '';
      out.textContent = `${verdict} by ${r.context} (dry-run, nothing stored)\n${why}\n${r.lines.join('\n')}`;
    } catch (err) {
      out.classList.add('bad');
      out.textContent = err.message;
    }
    out.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });

  $('apply').addEventListener('click', async () => {
    const out = $('apply-output');
    $('apply-dialog').showModal();
    out.hidden = false;
    out.className = 'output';
    out.textContent = 'checking the cluster…';
    try {
      const r = await api('POST', '/api/apply', payload());
      const commands = r.commands.join('\n');
      const copy = (text) => (e) => flash(e.currentTarget, () => navigator.clipboard.writeText(text));
      const about = (command) => {
        const patch = / patch (\w+?)s\.kai\.resources (\S+)/.exec(command);
        if (patch) return `Change ${patch[1]} ${patch[2]}`;
        const quota = / -n (\S+) patch resourcequota (\S+)/.exec(command);
        if (quota) return `Change the ResourceQuota ${quota[2]} in namespace ${quota[1]}`;
        const kind = /^kind: (\w+)$/m.exec(command)?.[1] ?? 'object';
        return `Create ${kind === 'NodePool' ? 'node pool' : kind.toLowerCase()} ${/^  name: (\S+)$/m.exec(command)?.[1] ?? ''}`;
      };
      out.replaceChildren(
        h('p', {}, `${r.commands.length} command${r.commands.length === 1 ? '' : 's'} for `, h('code', {}, r.context), '. Nothing has been changed yet — run them yourself, in this order.'),
        h('ol', { class: 'steps' }, r.commands.map((command, i) => h('li', {},
          h('div', { class: 'step-head' }, h('span', { class: 'n' }, String(i + 1)), h('strong', {}, about(command)),
            h('button', { type: 'button', class: 'btn small quiet', onclick: copy(command) }, 'Copy')),
          h('pre', {}, command)))),
        h('p', { class: 'hint' }, 'What a later command relies on comes first, and objects that give cards up come before objects that gain them. If kubectl answers "The request is invalid" or "already exists", something changed after this page read it — press Reload and look again.'),
        h('div', { class: 'actions end' }, h('button', { type: 'button', class: 'btn primary', onclick: copy(commands) }, 'Copy all commands')));
    } catch (err) {
      out.classList.add('bad');
      out.textContent = err.message;
    }
  });

  $('commit').addEventListener('click', async () => {
    const out = $('commit-output');
    const btn = $('commit');
    if (committing || isCommitHeld($('branch').value, $('message').value)) {
      btn.disabled = true;
      return;
    }
    setCommitting(true);
    btn.disabled = true;
    out.hidden = false;
    out.className = 'output';
    out.textContent = 'creating…';
    const body = payload();
    const reqBaseSha = session?.source?.sha ?? '';
    const reqKey = payloadKey();
    const reqMessage = $('message').value;
    const reqBranch = $('branch').value;
    const reqBranchKey = canonicalBranch(reqBranch, typed.branch);
    const reqMessageKey = canonicalMessage(reqMessage, typed.message);
    try {
      const r = await api('POST', '/api/commit', { ...body, message: reqMessage, branch: reqBranch });
      const push = `git -C ${r.repo} push -u origin ${r.branch}`;
      const commands = `${push}\ncd ${r.repo} && gh pr create --head ${r.branch} --fill`;
      out.replaceChildren(
        h('p', {}, 'Branch ', h('code', {}, r.branch), ' created at ', h('code', {}, r.sha.slice(0, 7)), ` on top of ${r.base.ref} (${r.base.sha.slice(0, 7)}). ${r.files.length} file${r.files.length === 1 ? '' : 's'}; nothing checked out, nothing pushed.`),
        h('p', {}, 'To publish it:'),
        h('pre', {}, commands),
        h('div', { class: 'actions end' }, h('button', { type: 'button', class: 'btn primary', onclick: (e) => flash(e.currentTarget, () => navigator.clipboard.writeText(commands)) }, 'Copy commands')));
      setLastCommitted({
        baseSha: reqBaseSha,
        payloadKey: reqKey,
        branch: reqBranchKey,
        resolvedBranch: String(r.branch ?? '').trim(),
        message: reqMessageKey,
      });
    } catch (err) {
      out.classList.add('bad');
      out.textContent = err.message;
    } finally {
      setCommitting(false);
      btn.disabled = !plan?.canCommit || isCommitHeld($('branch').value, $('message').value);
    }
  });

  open().catch((err) => banner(`Could not load: ${err.message}`));
}
