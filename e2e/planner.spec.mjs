import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const e2eDir = dirname(fileURLToPath(import.meta.url));
const fixtureEnv = () => JSON.parse(readFileSync(join(e2eDir, '.fixture-env.json'), 'utf8'));

async function waitForPlan(page) {
  await page.waitForResponse((r) => r.url().includes('/api/plan') && r.request().method() === 'POST' && r.ok());
}

test.describe('GPU quota planner (git mode)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'GPU quota planner', level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'rtx-pro-6000', level: 2 })).toBeVisible();
    await expect(page.getByRole('heading', { name: /Department platform/i })).toBeVisible();
  });

  test('loads tenancy and shows an empty plan', async ({ page }) => {
    await expect(page.locator('#changes')).toContainText('No changes yet');
    await expect(page.getByRole('button', { name: 'Review and commit' })).toBeDisabled();
    await expect(page.locator('#diff')).toContainText('The files are unchanged');
  });

  test('editing a quota updates changes, diff, and enables commit', async ({ page }) => {
    const guaranteed = page.getByRole('spinbutton', { name: /Guaranteed for benchmark-rtx/i });
    await guaranteed.fill('0.5');
    await waitForPlan(page);

    await expect(page.locator('#changes')).not.toContainText('No changes yet');
    await expect(page.locator('#diff')).toContainText('benchmark-rtx');
    await expect(page.getByRole('button', { name: 'Review and commit' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Copy diff' })).toBeEnabled();
  });

  test('oversubscribing the department shows an error and blocks commit', async ({ page }) => {
    await page.getByRole('spinbutton', { name: /Guaranteed for workspace-rtx/i }).fill('4');
    await waitForPlan(page);
    await page.getByRole('spinbutton', { name: /Guaranteed for benchmark-rtx/i }).fill('2');
    await waitForPlan(page);

    await expect(page.locator('#findings')).toContainText(/error/i);
    await expect(page.getByRole('button', { name: 'Review and commit' })).toBeDisabled();
    // The department says so on its own line, and so does the pool it is on.
    await expect(page.locator('.dept[data-dept="platform"] .dept-flags')).toContainText('2 over');
    await expect(page.locator('.pool[data-pool="rtx-pro-6000"] .pool-flags')).toContainText(/error/);
    await expect(page.locator('.ov[data-ov="rtx-pro-6000"]')).toContainText(/error/);
  });

  test('a closed department still shows its numbers and can be changed', async ({ page }) => {
    const department = page.locator('.dept[data-dept="platform"]');
    await page.getByRole('button', { name: /Department platform/i }).click();
    await expect(department.locator('.dept-body')).toBeHidden();
    await expect(department.locator('.meter-text')).toContainText('to 3 projects');

    await page.getByRole('spinbutton', { name: /Guaranteed for platform-rtx/i }).fill('6');
    await waitForPlan(page);
    await expect(page.locator('#changes')).toContainText('platform-rtx');
    await expect(department.locator('.dept-body')).toBeHidden();
  });

  test('"Only issues" leaves what needs attention', async ({ page }) => {
    const pool = page.locator('.pool[data-pool="rtx-pro-6000"]');
    await page.getByRole('button', { name: 'Only issues' }).click();
    await expect(pool).toBeHidden();
    await expect(page.locator('#no-issues')).toBeVisible();

    await page.getByRole('button', { name: 'Only issues' }).click();
    await page.getByRole('spinbutton', { name: /Guaranteed for workspace-rtx/i }).fill('4');
    await waitForPlan(page);
    await page.getByRole('button', { name: 'Only issues' }).click();
    await expect(pool).toBeVisible();
    await expect(page.locator('#no-issues')).toBeHidden();
    await expect(page.locator('.row[data-queue="workspace-rtx"] .row-flag')).toBeVisible();

    // Typing the fix must not take the row away mid-number.
    const guaranteed = page.getByRole('spinbutton', { name: /Guaranteed for workspace-rtx/i });
    await guaranteed.focus();
    await guaranteed.press('ControlOrMeta+a');
    await guaranteed.pressSequentially('3');
    await waitForPlan(page);
    await expect(page.locator('#findings')).toContainText('Nothing in the way');
    await expect(guaranteed).toBeVisible();
    await expect(guaranteed).toBeFocused();
  });

  test('creates a local commit from the UI', async ({ page }) => {
    const { repo } = fixtureEnv();
    await page.getByRole('spinbutton', { name: /Guaranteed for benchmark-rtx/i }).fill('0.5');
    await waitForPlan(page);

    await page.getByRole('button', { name: 'Review and commit' }).click();
    await expect(page.getByRole('heading', { name: 'Commit to a new branch' })).toBeVisible();

    await page.locator('#branch').fill('e2e/quota-test');
    await page.getByRole('button', { name: 'Create local commit' }).click();
    await expect(page.locator('#commit-output')).toContainText('e2e/quota-test');
    await expect(page.locator('#commit-output')).toContainText('created at');

    const sha = execFileSync('git', ['-C', repo, 'rev-parse', 'e2e/quota-test'], { encoding: 'utf8' }).trim();
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
    const tenancy = execFileSync('git', ['-C', repo, 'show', `${sha}:services/kai-scheduler/manifests/tenancy.yaml`], { encoding: 'utf8' });
    expect(tenancy).toMatch(/deserved: 0\.5/);

    // Commit stays disabled for the committed plan across Reload, and unlocks after a new edit.
    await expect(page.locator('#commit')).toBeDisabled();
    await page.locator('#commit-dialog [data-close]').click();
    const reloaded = page.waitForResponse((r) => r.url().includes('/api/reload') && r.ok());
    const replanned = waitForPlan(page);
    await page.getByRole('button', { name: 'Reload' }).click();
    await reloaded;
    await replanned;
    await page.getByRole('button', { name: 'Review and commit' }).click();
    await expect(page.locator('#commit')).toBeDisabled();
    await page.locator('#commit-dialog [data-close]').click();

    await page.getByRole('spinbutton', { name: /Guaranteed for benchmark-rtx/i }).fill('0.75');
    await waitForPlan(page);
    await page.getByRole('button', { name: 'Review and commit' }).click();
    await expect(page.locator('#commit')).toBeEnabled();
  });

  test('reload keeps edits and replans', async ({ page }) => {
    await page.getByRole('spinbutton', { name: /Guaranteed for benchmark-rtx/i }).fill('0.75');
    await waitForPlan(page);
    const plan = page.waitForResponse((r) => r.url().includes('/api/reload') && r.ok());
    await page.getByRole('button', { name: 'Reload' }).click();
    await plan;
    await expect(page.locator('#changes')).not.toContainText('No changes yet');
    await expect(page.getByRole('button', { name: 'Review and commit' })).toBeEnabled();
  });

  test('a project picks the node pools it is on', async ({ page }) => {
    const dialog = page.locator('#add-dialog');
    const row = page.locator('.row[data-queue="workspace-rtx"]');
    await row.getByRole('button', { name: 'node pools…' }).click();
    await expect(dialog.getByRole('heading', { name: 'Node pools of project workspace' })).toBeVisible();
    // Its queue in the source cannot be taken away here.
    const onRtx = dialog.getByRole('checkbox', { name: 'workspace on rtx-pro-6000' });
    await expect(onRtx).toBeChecked();
    await expect(onRtx).toBeDisabled();
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    // A second pool, which the department is given a queue on first.
    await page.locator('#add-menu-btn').click();
    await page.locator('#add-menu-list [data-add="NodePool"]').click();
    await dialog.locator('[name="name"]').fill('h100');
    await dialog.locator('[name="labelValue"]').fill('h100');
    await dialog.getByRole('button', { name: 'Add to the plan' }).click();
    await expect(dialog).toBeHidden();
    await page.locator('#add-menu-btn').click();
    await page.getByRole('menuitem', { name: 'Queue on another pool' }).click();
    await dialog.locator('[name="owner"]').selectOption('Department/platform');
    await dialog.locator('[name="pool"]').selectOption('h100');
    await dialog.getByRole('button', { name: 'Add to the plan' }).click();
    await expect(dialog).toBeHidden();

    // Now the project can be put on it from its own row.
    await row.getByRole('button', { name: 'node pools…' }).click();
    const onH100 = dialog.getByRole('checkbox', { name: 'workspace on h100' });
    await expect(onH100).toBeEnabled();
    await onH100.check();
    await expect(dialog.locator('[name="queue/h100"]')).toHaveValue('workspace-h100');
    await dialog.locator('[name="deserved/h100"]').fill('2');
    await dialog.getByRole('button', { name: 'Update the plan' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('#changes')).toContainText('new queue for project workspace: workspace-h100');
    await expect(page.locator('.row[data-queue="workspace-h100"]')).toBeVisible();

    // And taken off it again: the planned queue goes, the source one stays.
    await row.getByRole('button', { name: 'node pools…' }).click();
    await expect(dialog.getByRole('checkbox', { name: 'workspace on h100' })).toBeChecked();
    await dialog.getByRole('checkbox', { name: 'workspace on h100' }).uncheck();
    await dialog.getByRole('button', { name: 'Update the plan' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('#changes')).not.toContainText('workspace-h100');
    await expect(page.locator('.row[data-queue="workspace-h100"]')).toHaveCount(0);
    await expect(page.locator('.row[data-queue="workspace-rtx"]')).toBeVisible();
  });

  test('theme toggle switches color scheme', async ({ page }) => {
    const root = page.locator('html');
    const before = await root.evaluate((el) => el.dataset.theme ?? '');
    await page.getByRole('button', { name: 'Switch between light and dark' }).click();
    const after = await root.evaluate((el) => el.dataset.theme ?? '');
    expect(after).not.toBe(before);
  });

  test('hiding the plan shows the floating reopen pill with edit count', async ({ page }) => {
    await page.getByRole('spinbutton', { name: /Guaranteed for benchmark-rtx/i }).fill('0.5');
    await waitForPlan(page);

    await page.locator('#hide-plan').click();
    await expect(page.locator('#side')).toBeHidden();
    const reopen = page.locator('#show-plan');
    await expect(reopen).toBeVisible();
    await expect(page.locator('#show-plan-badge')).toBeVisible();
    await expect(page.locator('#show-plan-badge')).toContainText('1');

    await reopen.click();
    await expect(page.locator('#side')).toBeVisible();
    await expect(reopen).toBeHidden();
  });

  test('"Only issues" combined with a non-matching filter shows an empty-state note with Clear filter', async ({ page }) => {
    await page.getByRole('spinbutton', { name: /Guaranteed for workspace-rtx/i }).fill('4');
    await waitForPlan(page);
    await page.getByRole('button', { name: 'Only issues' }).click();
    await page.locator('#browse-filter').fill('does-not-exist');

    await expect(page.locator('#no-match')).toBeVisible();
    await expect(page.locator('#no-issues')).toBeHidden();
    await page.locator('#clear-filter').click();
    await expect(page.locator('#browse-filter')).toHaveValue('');
    await expect(page.locator('#no-match')).toBeHidden();
    await expect(page.locator('.row[data-queue="workspace-rtx"]')).toBeVisible();
  });

  test('inline row issues and quick-fit actions resolve errors in one click', async ({ page }) => {
    // Set benchmark-rtx limit to 1 and guarantee to 2 to trigger guarantee > limit error.
    await page.getByRole('spinbutton', { name: /Limit for benchmark-rtx/i }).fill('1');
    await waitForPlan(page);
    await page.getByRole('spinbutton', { name: /Guaranteed for benchmark-rtx/i }).fill('2');
    await waitForPlan(page);

    const rowIssues = page.locator('.row[data-queue="benchmark-rtx"] .row-issues');
    await expect(rowIssues).toBeVisible();
    await expect(rowIssues).toContainText(/limit/i);

    await rowIssues.getByRole('button', { name: /Raise limit to 2/i }).click();
    await waitForPlan(page);
    await expect(rowIssues).toBeHidden();

    // Oversubscribe department platform and resolve via the department quick-fit button.
    await page.getByRole('spinbutton', { name: /Guaranteed for workspace-rtx/i }).fill('4');
    await waitForPlan(page);
    const deptFit = page.locator('.dept[data-dept="platform"] .quick-fit').first();
    await expect(deptFit).toBeVisible();
    await deptFit.click();
    await waitForPlan(page);
    await expect(page.locator('.dept[data-dept="platform"] .dept-flags')).not.toContainText('over');
  });

  test('reset all asks for confirmation before discarding multiple edits', async ({ page }) => {
    await page.getByRole('spinbutton', { name: /Guaranteed for benchmark-rtx/i }).fill('0.5');
    await waitForPlan(page);
    await page.getByRole('spinbutton', { name: /Guaranteed for workspace-rtx/i }).fill('2');
    await waitForPlan(page);
    await expect(page.locator('#changes')).not.toContainText('No changes yet');

    const dialog = page.locator('#confirm-dialog');
    await page.locator('#reset-all').click();
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Reset all changes?');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('#changes')).not.toContainText('No changes yet');

    await page.locator('#reset-all').click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Reset all' }).click();
    await waitForPlan(page);
    await expect(page.locator('#changes')).toContainText('No changes yet');
  });

  test('plan tabs support keyboard arrow navigation', async ({ page }) => {
    const diff = page.locator('#tab-diff');
    const dry = page.locator('#tab-dry');

    await diff.focus();
    await diff.press('ArrowRight');
    await expect(dry).toBeFocused();
    await expect(dry).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#panel-dry')).toBeVisible();
    await expect(page.locator('#panel-diff')).toBeHidden();

    await dry.press('Home');
    await expect(diff).toBeFocused();
    await expect(diff).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#panel-diff')).toBeVisible();
  });

  test('narrow viewport uses the slide-over plan drawer without horizontal overflow', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'rtx-pro-6000', level: 2 })).toBeVisible();

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);

    // Make an edit so Review and commit is enabled inside the drawer.
    await page.getByRole('spinbutton', { name: /Guaranteed for benchmark-rtx/i }).fill('0.5');
    await waitForPlan(page);

    const trigger = page.locator('#open-plan-drawer');
    await expect(trigger).toBeVisible();
    await trigger.click();
    await expect(page.locator('main')).toHaveClass(/plan-drawer-open/);
    await expect(page.locator('#side')).toBeVisible();
    await expect(page.locator('#side')).toHaveAttribute('aria-modal', 'true');
    await expect(page.locator('#left')).toHaveJSProperty('inert', true);
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');

    // Escape closes a modal opened from the drawer without closing the drawer behind it.
    await page.locator('#commit-open').click();
    await expect(page.locator('#commit-dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#commit-dialog')).toBeHidden();
    await expect(page.locator('main')).toHaveClass(/plan-drawer-open/);

    await page.keyboard.press('Escape');
    await expect(page.locator('main')).not.toHaveClass(/plan-drawer-open/);
    await expect(page.locator('#left')).toHaveJSProperty('inert', false);
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await expect(trigger).toBeFocused();

    // Activating a finding from inside the drawer closes it and moves focus to the revealed target.
    await page.getByRole('spinbutton', { name: /Guaranteed for workspace-rtx/i }).fill('4');
    await waitForPlan(page);
    await trigger.click();
    await expect(page.locator('main')).toHaveClass(/plan-drawer-open/);
    await page.locator('#findings .finding-btn').first().click();
    await expect(page.locator('main')).not.toHaveClass(/plan-drawer-open/);
    const activeTag = await page.evaluate(() => document.activeElement?.tagName ?? '');
    expect(activeTag).not.toBe('BODY');
  });
});
