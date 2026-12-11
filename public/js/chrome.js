import { $ } from './constants.js';
import { icon } from './dom.js';
import { paint } from './sync.js';

export function initChrome() {
  const stored = (() => { try { return localStorage.getItem('planner-theme'); } catch { return null; } })();
  if (stored === 'light' || stored === 'dark') document.documentElement.dataset.theme = stored;
  const isDark = () => (document.documentElement.dataset.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark';
  const paintTheme = () => $('theme').replaceChildren(icon(isDark() ? 'sun' : 'moon'));
  $('theme').addEventListener('click', () => {
    document.documentElement.dataset.theme = isDark() ? 'light' : 'dark';
    try { localStorage.setItem('planner-theme', document.documentElement.dataset.theme); } catch { /* private window */ }
    paintTheme();
  });
  paintTheme();
  $('reload').prepend(icon('refresh'));
  $('hide-plan')?.append(icon('x'));
  $('banner-close')?.append(icon('x'));
  $('banner-close')?.addEventListener('click', () => { $('banner').hidden = true; });
  $('add-menu-btn')?.prepend(icon('plus'));

  const tabs = [...document.querySelectorAll('[role="tab"]')];
  const activateTab = (tab, { focus = false } = {}) => {
    for (const other of tabs) {
      const selected = other === tab;
      other.setAttribute('aria-selected', String(selected));
      other.setAttribute('tabindex', selected ? '0' : '-1');
      $(other.getAttribute('aria-controls')).hidden = !selected;
    }
    if (focus) tab.focus();
  };
  for (const tab of tabs) {
    tab.addEventListener('click', () => activateTab(tab));
    tab.addEventListener('keydown', (e) => {
      const i = tabs.indexOf(tab);
      if (i === -1) return;
      if (e.key === 'ArrowRight') { e.preventDefault(); activateTab(tabs[(i + 1) % tabs.length], { focus: true }); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); activateTab(tabs[(i - 1 + tabs.length) % tabs.length], { focus: true }); }
      else if (e.key === 'Home') { e.preventDefault(); activateTab(tabs[0], { focus: true }); }
      else if (e.key === 'End') { e.preventDefault(); activateTab(tabs[tabs.length - 1], { focus: true }); }
    });
  }

  for (const dialog of document.querySelectorAll('dialog.modal')) {
    dialog.querySelector('[data-close]')?.append(icon('x'));
    dialog.addEventListener('click', (e) => {
      if (e.target.closest('[data-close]')) { dialog.close(); return; }
      const r = dialog.getBoundingClientRect();
      if (e.target === dialog && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) dialog.close();
    });
  }
  $('add-dialog').addEventListener('close', () => $('add-form').replaceChildren());
  $('commit-open').addEventListener('click', () => {
    $('commit-output').hidden = true;
    $('commit-dialog').showModal();
  });
  window.addEventListener('resize', () => paint());

  const bar = document.querySelector('.appbar');
  const ov = $('overview');
  const syncStickyHeights = () => {
    document.documentElement.style.setProperty('--appbar-h', `${bar.offsetHeight}px`);
    document.documentElement.style.setProperty('--ov-h', `${ov.hidden ? 0 : ov.offsetHeight}px`);
  };
  const ro = new ResizeObserver(syncStickyHeights);
  ro.observe(bar);
  ro.observe(ov);
  syncStickyHeights();
}
