import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, Store } from '../../src/state/save.ts';

function memory(init: Record<string, string> = {}): Storage {
  const m = new Map(Object.entries(init));
  return {
    get length() { return m.size; }, clear: () => m.clear(), key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); },
  };
}

test('hit sounds default to 60%; an old save on the old default moves up once', () => {
  assert.equal(new Store(memory()).settings.sfx, DEFAULT_SETTINGS.sfx);
  assert.equal(DEFAULT_SETTINGS.sfx, 0.6);
  const old = new Store(memory({ 'beatfrets.v3': JSON.stringify({ version: 3, settings: { sfx: 0.35 } }) }));
  assert.equal(old.settings.sfx, 0.6);
  const chosen = new Store(memory({ 'beatfrets.v3': JSON.stringify({ version: 3, settings: { sfx: 0.2 } }) }));
  assert.equal(chosen.settings.sfx, 0.2, 'a volume the player picked stays');
  const migrated = new Store(memory({ 'beatfrets.v3': JSON.stringify({ version: 3, sfx21: true, settings: { sfx: 0.35 } }) }));
  assert.equal(migrated.settings.sfx, 0.35, 'only once');
});
