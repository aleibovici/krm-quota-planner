import { $ } from './constants.js';
import { icon } from './dom.js';
import { paint } from './sync.js';
import { hooks } from './hooks.js';

const PLAN_KEY = 'planner-plan-collapsed';
const ADVANCED_KEY = 'planner-show-advanced';

const openPools = new Map();
const openDepts = new Map();
const narrowMq = matchMedia('(max-width: 1240px)');
let drawerOpen = false;

export function poolShouldOpen(name, index, count) {
  if (openPools.has(name)) return openPools.get(name);
  return count <= 1 || index === 0;
}

export function deptShouldOpen(key, childCount) {
  if (openDepts.has(key)) return openDepts.get(key);
  return childCount <= 4;
}

export function watchDisclosure(el, kind, key) {
  el.addEventListener('toggle', () => {
    const map = kind === 'pool' ? openPools : openDepts;
    map.set(key, el.open);
  });
}

/**
 * A department is not a <details>: its header carries the numbers that fix an
 * over-committed pool, and those have to stay editable while it is closed.
 */
export function setDeptOpen(section, open, { remember = true } = {}) {
  section.classList.toggle('open', open);
  section.querySelector('.dept-body').hidden = !open;
  section.querySelector('.dept-toggle').setAttribute('aria-expanded', String(open));
  if (remember && section.dataset.deptKey) openDepts.set(section.dataset.deptKey, open);
}

/** Open whatever is closed around an element, bring it on screen, and flash it. */
export function reveal(el, { focus = false } = {}) {
  const pool = el.closest('.pool');
  const dept = el.closest('.dept');
  if (pool && !pool.open) pool.open = true;
  if (dept && !dept.classList.contains('open')) setDeptOpen(dept, true);
  paint();
  el.scrollIntoView({ behavior: 'smooth', block: el.closest('.row') ? 'center' : 'start' });
  const target = el.closest('.row, .dept-head, .pool > summary') ?? el;
  target.classList.remove('flash');
  requestAnimationFrame(() => target.classList.add('flash'));
  if (focus) {
    const isVisible = (node) => !node.hidden && !node.closest('[hidden]') && node.getClientRects().length > 0;
    const selector = 'summary, button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)';
    const focusable = target.matches(selector) && isVisible(target)
      ? target
      : [...target.querySelectorAll(selector)].find(isVisible);
    if (focusable) {
      focusable.focus({ preventScroll: true });
    } else if (isVisible(target)) {
      const hadTabIndex = target.hasAttribute('tabindex');
      if (!hadTabIndex) target.setAttribute('tabindex', '-1');
      target.focus({ preventScroll: true });
      if (!hadTabIndex) target.addEventListener('blur', () => target.removeAttribute('tabindex'), { once: true });
    } else {
      const fallback = narrowMq.matches ? $('open-plan-drawer') : $('browse-filter');
      if (fallback && isVisible(fallback)) fallback.focus({ preventScroll: true });
    }
  }
}

function syncSideInert() {
  const side = $('side');
  if (!side) return;
  const bg = [document.querySelector('.appbar'), $('banner'), $('left'), $('mobile-plan-bar'), $('show-plan')].filter(Boolean);
  if (narrowMq.matches) {
    side.inert = !drawerOpen;
    if (drawerOpen) {
      side.setAttribute('role', 'dialog');
      side.setAttribute('aria-modal', 'true');
    } else {
      side.removeAttribute('role');
      side.removeAttribute('aria-modal');
    }
    for (const el of bg) el.inert = drawerOpen;
  } else {
    side.inert = false;
    side.removeAttribute('role');
    side.removeAttribute('aria-modal');
    for (const el of bg) el.inert = false;
  }
}

function focusable(root) {
  if (!root) return [];
  return [...root.querySelectorAll('a[href], button, input, textarea, select, summary, [tabindex]')]
    .filter((el) => !el.disabled && el.tabIndex >= 0 && !el.hidden && !el.closest('[hidden]') && el.getClientRects().length > 0);
}

function trapDrawerFocus(e) {
  if (document.querySelector('dialog[open]')) return;
  const side = $('side');
  const items = focusable(side);
  if (!items.length) {
    e.preventDefault();
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  const inside = Boolean(active && side.contains(active));
  if ((e.shiftKey && (!inside || active === first)) || (!e.shiftKey && (!inside || active === last))) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
  }
}

export function setPlanDrawer(open, { restoreFocus = false } = {}) {
  drawerOpen = narrowMq.matches ? Boolean(open) : false;
  $('main').classList.toggle('plan-drawer-open', drawerOpen);
  const backdrop = $('plan-backdrop');
  if (backdrop) backdrop.hidden = !drawerOpen;
  $('open-plan-drawer')?.setAttribute('aria-expanded', String(drawerOpen));
  syncSideInert();
  if (drawerOpen) {
    const closeBtn = $('hide-plan');
    closeBtn?.focus();
    // visibility can still be hidden for this frame; land on the close button once it is shown.
    if (closeBtn && document.activeElement !== closeBtn) {
      requestAnimationFrame(() => { if (drawerOpen) closeBtn.focus(); });
    }
  } else if (restoreFocus) {
    $('open-plan-drawer')?.focus();
  }
}

function setPlanCollapsed(collapsed) {
  $('main').classList.toggle('plan-collapsed', collapsed);
  try { localStorage.setItem(PLAN_KEY, collapsed ? '1' : '0'); } catch { /* private window */ }
  paint();
}

function setAdvanced(on) {
  document.body.classList.toggle('show-advanced', on);
  const btn = $('toggle-advanced');
  if (btn) btn.setAttribute('aria-pressed', String(on));
  try { localStorage.setItem(ADVANCED_KEY, on ? '1' : '0'); } catch { /* private window */ }
}

function setOnlyIssues(on) {
  document.body.classList.toggle('only-issues', on);
  $('only-issues')?.setAttribute('aria-pressed', String(on));
  // What is left on screen is what needs attention, so show it opened.
  if (on) {
    for (const pool of document.querySelectorAll('#pools .pool.has-issue')) pool.open = true;
    for (const dept of document.querySelectorAll('#pools .dept.over, #pools .dept:has(.row.has-error, .row.has-warning)')) setDeptOpen(dept, true);
  } else {
    for (const el of document.querySelectorAll('#pools .issue-kept')) el.classList.remove('issue-kept');
  }
  paint();
  syncBrowseEmptyStates();
}

export function syncBrowseEmptyStates() {
  const pools = [...document.querySelectorAll('#pools .pool')];
  if (!pools.length) {
    if ($('no-match')) $('no-match').hidden = true;
    if ($('no-issues')) $('no-issues').hidden = true;
    return;
  }
  const q = ($('browse-filter')?.value ?? '').trim();
  const onlyIssues = document.body.classList.contains('only-issues');
  const visible = pools.filter((p) => !p.hidden && (!onlyIssues || p.classList.contains('issue-kept'))).length;

  const noMatch = $('no-match');
  const noIssues = $('no-issues');
  if (q && visible === 0) {
    if ($('no-match-text')) {
      $('no-match-text').textContent = onlyIssues
        ? `No pools with issues match "${q}".`
        : `Nothing matches "${q}".`;
    }
    if (noMatch) noMatch.hidden = false;
    if (noIssues) noIssues.hidden = true;
  } else if (onlyIssues && visible === 0) {
    if (noMatch) noMatch.hidden = true;
    if (noIssues) noIssues.hidden = false;
  } else {
    if (noMatch) noMatch.hidden = true;
    if (noIssues) noIssues.hidden = true;
  }
}

export function applyBrowseFilter() {
  const q = ($('browse-filter')?.value ?? '').trim().toLowerCase();
  for (const pool of document.querySelectorAll('#pools .pool')) {
    const poolName = (pool.dataset.pool ?? '').toLowerCase();
    let visible = false;
    for (const dept of pool.querySelectorAll('.dept')) {
      const blob = (dept.dataset.search ?? '').toLowerCase();
      const deptName = (dept.dataset.dept ?? '').toLowerCase();
      const deptMatch = !q || deptName.includes(q) || poolName.includes(q);
      dept.hidden = Boolean(q) && !blob.includes(q) && !poolName.includes(q);
      if (!dept.hidden) visible = true;
      let rowMatch = false;
      for (const row of dept.querySelectorAll('.row:not(.head)')) {
        const text = (row.dataset.search ?? '').toLowerCase();
        row.hidden = Boolean(q) && !deptMatch && !text.includes(q);
        if (q && !row.hidden && text.includes(q)) rowMatch = true;
      }
      // Only a match on a project needs the department opened to be seen.
      if (rowMatch && !dept.hidden) setDeptOpen(dept, true);
    }
    pool.hidden = Boolean(q) && !poolName.includes(q) && !visible;
    if (q && !pool.hidden) pool.open = true;
  }
  syncBrowseEmptyStates();
  if (q) paint();
}

function setAll(open) {
  for (const el of document.querySelectorAll('#pools .pool')) {
    el.open = open;
    if (el.dataset.pool) openPools.set(el.dataset.pool, open);
  }
  for (const el of document.querySelectorAll('#pools .dept')) setDeptOpen(el, open);
  paint();
}

export function closeAddMenu({ restoreFocus = false } = {}) {
  const list = $('add-menu-list');
  const btn = $('add-menu-btn');
  if (!list || list.hidden) return;
  list.hidden = true;
  btn?.setAttribute('aria-expanded', 'false');
  if (restoreFocus) btn?.focus();
}

export function initBrowse() {
  hooks.syncEmptyNotes = syncBrowseEmptyStates;
  hooks.closePlanDrawer = (opts) => setPlanDrawer(false, opts);

  try {
    if (localStorage.getItem(PLAN_KEY) === '1') setPlanCollapsed(true);
    if (localStorage.getItem(ADVANCED_KEY) === '1') setAdvanced(true);
  } catch { /* private window */ }

  syncSideInert();
  narrowMq.addEventListener('change', () => {
    if (!narrowMq.matches && drawerOpen) setPlanDrawer(false);
    syncSideInert();
  });

  $('hide-plan')?.addEventListener('click', () => {
    if (narrowMq.matches) setPlanDrawer(false, { restoreFocus: true });
    else {
      setPlanCollapsed(true);
      $('show-plan')?.focus();
    }
  });
  $('show-plan')?.addEventListener('click', () => {
    setPlanCollapsed(false);
    $('hide-plan')?.focus();
  });
  $('show-plan')?.prepend(icon('chevron'));
  $('open-plan-drawer')?.addEventListener('click', () => setPlanDrawer(!drawerOpen));
  $('plan-backdrop')?.addEventListener('click', () => setPlanDrawer(false, { restoreFocus: true }));
  document.addEventListener('keydown', (e) => {
    if (!drawerOpen) return;
    if (e.key === 'Tab') {
      trapDrawerFocus(e);
      return;
    }
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    // A dialog, the add menu, or a tooltip is the layer Escape should dismiss.
    if (document.querySelector('dialog[open]')) return;
    if ($('tip') && !$('tip').hidden) return;
    const menu = $('add-menu-list');
    if (menu && !menu.hidden && menu.contains(e.target)) return;
    e.preventDefault();
    setPlanDrawer(false, { restoreFocus: true });
  });

  $('browse-filter')?.addEventListener('input', applyBrowseFilter);
  $('clear-filter')?.addEventListener('click', () => {
    const input = $('browse-filter');
    if (input) {
      input.value = '';
      applyBrowseFilter();
      input.focus();
    }
  });
  $('only-issues')?.addEventListener('click', () => setOnlyIssues(!document.body.classList.contains('only-issues')));
  $('expand-all')?.addEventListener('click', () => setAll(true));
  $('collapse-all')?.addEventListener('click', () => setAll(false));
  $('toggle-advanced')?.addEventListener('click', () => setAdvanced(!document.body.classList.contains('show-advanced')));

  // Compact "+ Add" dropdown menu in the browse bar
  const menuBtn = $('add-menu-btn');
  const menuList = $('add-menu-list');
  const enabledMenuItems = () => [...(menuList?.querySelectorAll('[role="menuitem"]:not(:disabled)') ?? [])];
  menuBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    const opening = menuList.hidden;
    menuList.hidden = !opening;
    menuBtn.setAttribute('aria-expanded', String(opening));
    if (opening) enabledMenuItems()[0]?.focus();
  });
  menuBtn?.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && menuList.hidden) {
      e.preventDefault();
      menuList.hidden = false;
      menuBtn.setAttribute('aria-expanded', 'true');
      enabledMenuItems()[0]?.focus();
    }
  });
  menuList?.addEventListener('keydown', (e) => {
    const items = enabledMenuItems();
    const idx = items.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); closeAddMenu({ restoreFocus: true }); }
    else if (e.key === 'ArrowDown' && items.length) { e.preventDefault(); items[(idx + 1) % items.length].focus(); }
    else if (e.key === 'ArrowUp' && items.length) { e.preventDefault(); items[(idx - 1 + items.length) % items.length].focus(); }
    else if (e.key === 'Home' && items.length) { e.preventDefault(); items[0].focus(); }
    else if (e.key === 'End' && items.length) { e.preventDefault(); items[items.length - 1].focus(); }
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#add-menu')) closeAddMenu();
  });
}
