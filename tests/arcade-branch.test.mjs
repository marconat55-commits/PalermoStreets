import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, mkdirSync, copyFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

test('arcade startup syncs only its own branch and refuses the original branch', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'palermo-branch-test-'));
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  try {
    git('init', '-b', 'final-fight-rebuild');
    git('config', 'user.name', 'Branch Test');
    git('config', 'user.email', 'test@example.invalid');
    mkdirSync(path.join(root, 'scripts'));
    copyFileSync('scripts/sync-before-dev.mjs', path.join(root, 'scripts/sync-before-dev.mjs'));
    writeFileSync(path.join(root, 'baseline.txt'), 'original');
    git('add', '.');
    git('commit', '-m', 'baseline');
    git('branch', 'crowdfunding-rebuild');
    const original = git('rev-parse', 'crowdfunding-rebuild');
    git('clone', '--bare', '.', 'remote.git');
    git('remote', 'add', 'origin', path.join(root, 'remote.git'));
    const run = () => spawnSync(process.execPath, ['scripts/sync-before-dev.mjs'], { cwd: root, encoding: 'utf8', windowsHide: true });
    assert.equal(run().status, 0);
    assert.equal(git('rev-parse', 'refs/remotes/origin/final-fight-rebuild'), original);
    git('switch', 'crowdfunding-rebuild');
    assert.equal(run().status, 1);
    assert.equal(git('branch', '--show-current'), 'crowdfunding-rebuild');
    assert.equal(git('rev-parse', 'crowdfunding-rebuild'), original);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
