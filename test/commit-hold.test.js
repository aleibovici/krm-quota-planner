import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  edits, typed, setSession, resetAllState,
  payloadKey, setLastCommitted, isCommitHeld,
} from '../public/js/state.js';

function resetFixture(sha = 'aaaa1111') {
  resetAllState();
  setLastCommitted(null);
  setSession({ source: { kind: 'git', sha }, plan: {} });
}

test('isCommitHeld holds the committed plan across reloads and regenerated text, and unlocks on real changes', () => {
  resetFixture('aaaa1111');
  edits.set('Project/app/app-rtx/gpu/deserved', 2);

  // Commit with generated (non-typed) branch and message.
  setLastCommitted({
    baseSha: 'aaaa1111',
    payloadKey: payloadKey(),
    branchTyped: false,
    branch: 'quota/app-1',
    messageTyped: false,
    message: 'Update app (old draft)',
  });

  // 1. Late replan / programmatic regeneration of branch & message while !typed keeps hold.
  assert.equal(isCommitHeld('quota/app-2', 'Update app (regenerated)'), true);

  // 2. Reload / cluster refresh with unchanged base SHA and payload keeps hold.
  setSession({ source: { kind: 'git', sha: 'aaaa1111' }, plan: {} });
  assert.equal(isCommitHeld('quota/app-2', 'Update app (regenerated)'), true);

  // 3. Reload when upstream repo SHA moved unlocks.
  setSession({ source: { kind: 'git', sha: 'bbbb2222' }, plan: {} });
  assert.equal(isCommitHeld('quota/app-2', 'Update app (regenerated)'), false);

  // Restore base SHA to test user edits.
  setSession({ source: { kind: 'git', sha: 'aaaa1111' }, plan: {} });
  assert.equal(isCommitHeld('quota/app-2', 'Update app (regenerated)'), true);

  // 4. User typing a custom branch unlocks.
  typed.branch = true;
  assert.equal(isCommitHeld('my/custom-branch', 'Update app (regenerated)'), false);

  // 5. Resetting typed.branch back to non-typed re-holds, then quota edit unlocks.
  typed.branch = false;
  assert.equal(isCommitHeld('quota/app-2', 'Update app (regenerated)'), true);
  edits.set('Project/app/app-rtx/gpu/deserved', 3);
  assert.equal(isCommitHeld('quota/app-2', 'Update app (regenerated)'), false);
});

test('isCommitHeld tracks custom typed branch/message and re-holds if reverted to committed value', () => {
  resetFixture('aaaa1111');
  edits.set('Project/app/app-rtx/gpu/deserved', 2);
  typed.branch = true;

  setLastCommitted({
    baseSha: 'aaaa1111',
    payloadKey: payloadKey(),
    branchTyped: true,
    branch: 'team/custom',
    messageTyped: false,
    message: 'Update app',
  });

  assert.equal(isCommitHeld('team/custom', 'Update app'), true);
  assert.equal(isCommitHeld('team/custom-2', 'Update app'), false);
  // Reverting branch back to the exact committed name re-holds.
  assert.equal(isCommitHeld('team/custom', 'Update app'), true);
});
