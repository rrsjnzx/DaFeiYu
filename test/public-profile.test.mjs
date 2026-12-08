import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('an empty profile shares saved facts across local and QQ, survives reopening and stays isolated', async t => {
  const temp = mkdtempSync(join(tmpdir(), 'companion-public-profile-'));
  const first = join(temp, 'first');
  const second = join(temp, 'second');
  const previousHome = process.env.DAFEIYU_HOME;
  process.env.DAFEIYU_HOME = first;
  t.after(() => {
    if (previousHome === undefined) delete process.env.DAFEIYU_HOME;
    else process.env.DAFEIYU_HOME = previousHome;
    rmSync(temp, { recursive: true, force: true });
  });

  const { characterMemory } = await import('../src/chat/character-memory.ts');
  const { qqBindings } = await import('../src/connections/qq-bindings.ts');
  const { qqConnection } = await import('../src/connections/qq-login.ts');
  const network = t.mock.method(globalThis, 'fetch', () => { throw Error('unexpected network request'); });
  const local = characterMemory(first, 'local');
  const qq = characterMemory(first, 'qq');
  let entryId;
  const firstNote = '测试花盆贴着方形标签';
  const newNote = '测试花盆换成三角标签';
  try {
    assert.deepEqual(local.entries(), []);
    assert.deepEqual(qq.entries(), []);
    const at = new Date().toISOString();
    local.record('local-label', 'owner', firstNote, at);
    local.apply('local-label', [{
      action: 'remember', zone: 'ordinary', text: firstNote, sourceIds: ['local-label'],
    }], local.snapshot(firstNote, ['local-label']));
    const [remembered] = local.entries();
    entryId = remembered.id;
    assert.equal(qq.entry(entryId).text, firstNote);

    qq.record('qq-label', 'owner', newNote, at);
    qq.apply('qq-label', [{
      action: 'update', id: entryId, zone: 'ordinary', text: newNote, sourceIds: ['qq-label'],
    }], qq.snapshot(firstNote, ['qq-label']));
    assert.equal(local.entry(entryId).text, newNote);
  } finally {
    qq.close();
    local.close();
  }

  for (const channel of ['local', 'qq']) {
    const reopened = characterMemory(first, channel);
    try {
      assert.equal(reopened.entry(entryId).text, newNote);
      assert.equal(reopened.entry(entryId).revision, 2);
    } finally { reopened.close(); }
    const fresh = characterMemory(second, channel);
    try {
      assert.deepEqual(fresh.entries(), []);
      assert.equal(fresh.entry(entryId), undefined);
      assert.deepEqual(fresh.snapshot().history, []);
    } finally { fresh.close(); }
  }

  for (const profile of [first, second]) {
    assert.deepEqual(qqBindings(profile), { role: '', owner: '' });
    const connection = await qqConnection(profile, 'status', false);
    assert.equal(connection.state, 'binding_required');
    assert.equal(connection.qr, null);
  }
  assert.equal(network.mock.callCount(), 0);
});
