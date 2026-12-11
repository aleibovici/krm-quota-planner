import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  edits, typed, setSession, resetAllState,
  payloadKey, setLastCommitted, canonicalBranch, canonicalMessage, isCommitHeld,
} from '../public/js/state.js';

function resetFixture(sha = 'aaaa1111', plan = { branch: 'quota/app', message: 'Update app' }) {
  resetAllState();
  setLastCommitted(null);
  setSession({ source: { kind: 'git', sha }, plan });
}

test('isCommitHeld holds the committed plan across reloads and regenerated text, and unlocks on real changes', () => {
  resetFixture('aaaa1111', { branch: 'quota/app-1', message: 'Update app (old draft)' });
  edits.set('Project/app/app-rtx/gpu/deserved', 2);

  // Commit with generated (non-typed) branch and message.
  setLastCommitted({
    baseSha: 'aaaa1111',
    payloadKey: payloadKey(),
    branch: canonicalBranch('quota/app-1', false),
    resolvedBranch: 'quota/app-1',
    message: canonicalMessage('Update app (old draft)', false),
  });

  // 1. Late replan / programmatic regeneration of branch & message while !typed keeps hold.
  assert.equal(isCommitHeld('quota/app-2', 'Update app (regenerated)'), true);

  // 2. Reload / cluster refresh with unchanged base SHA and payload keeps hold.
  setSession({ source: { kind: 'git', sha: 'aaaa1111' }, plan: { branch: 'quota/app-2', message: 'Update app (regenerated)' } });
  assert.equal(isCommitHeld('quota/app-2', 'Update app (regenerated)'), true);

  // 3. Reload when upstream repo SHA moved unlocks.
  setSession({ source: { kind: 'git', sha: 'bbbb2222' }, plan: { branch: 'quota/app-2', message: 'Update app (regenerated)' } });
  assert.equal(isCommitHeld('quota/app-2', 'Update app (regenerated)'), false);

  // Restore base SHA to test user edits.
  setSession({ source: { kind: 'git', sha: 'aaaa1111' }, plan: { branch: 'quota/app-2', message: 'Update app (regenerated)' } });
  assert.equal(isCommitHeld('quota/app-2', 'Update app (regenerated)'), true);

  // 4. User typing a custom branch unlocks.
  typed.branch = true;
  assert.equal(isCommitHeld('my/custom-branch', 'Update app (regenerated)'), false);

  // 5. Typing the exact resolved branch that was just created keeps hold.
  assert.equal(isCommitHeld('quota/app-1', 'Update app (regenerated)'), true);

  // 6. Quota edit unlocks.
  typed.branch = false;
  assert.equal(isCommitHeld('quota/app-2', 'Update app (regenerated)'), true);
  edits.set('Project/app/app-rtx/gpu/deserved', 3);
  assert.equal(isCommitHeld('quota/app-2', 'Update app (regenerated)'), false);
});

test('isCommitHeld normalizes blank branch/message fields identically to generated defaults', () => {
  resetFixture('aaaa1111', { branch: 'quota/app', message: 'Update app' });
  edits.set('Project/app/app-rtx/gpu/deserved', 2);

  // User clears both fields and submits: /api/commit falls back to plan.branch / plan.message.
  typed.branch = true;
  typed.message = true;
  setLastCommitted({
    baseSha: 'aaaa1111',
    payloadKey: payloadKey(),
    branch: canonicalBranch('', true),
    resolvedBranch: 'quota/app',
    message: canonicalMessage('', true),
  });

  // Still held while blank.
  assert.equal(isCommitHeld('', ''), true);

  // Restoring generated defaults (either via typed=false or typing exact default) stays held.
  typed.branch = false;
  typed.message = false;
  assert.equal(isCommitHeld('quota/app', 'Update app'), true);

  // Clearing branch back to blank after a default commit stays held.
  typed.branch = true;
  assert.equal(isCommitHeld('', 'Update app'), true);

  // Typing a genuinely distinct branch or message unlocks.
  assert.equal(isCommitHeld('quota/app-v2', 'Update app'), false);
  typed.branch = false;
  typed.message = true;
  assert.equal(isCommitHeld('quota/app', 'Custom commit message'), false);
});

test('isCommitHeld tracks custom typed branch/message and re-holds if reverted to committed value', () => {
  resetFixture('aaaa1111', { branch: 'quota/app', message: 'Update app' });
  edits.set('Project/app/app-rtx/gpu/deserved', 2);
  typed.branch = true;

  setLastCommitted({
    baseSha: 'aaaa1111',
    payloadKey: payloadKey(),
    branch: canonicalBranch('team/custom', true),
    resolvedBranch: 'team/custom',
    message: canonicalMessage('Update app', false),
  });

  assert.equal(isCommitHeld('team/custom', 'Update app'), true);
  assert.equal(isCommitHeld(' team/custom ', 'Update app'), true);
  assert.equal(isCommitHeld('team/custom-2', 'Update app'), false);
  // Clearing custom branch to blank now targets the generated default, so it unlocks.
  assert.equal(isCommitHeld('', 'Update app'), false);
  // Reverting branch back to the exact committed name re-holds.
  assert.equal(isCommitHeld('team/custom', 'Update app'), true);
});
