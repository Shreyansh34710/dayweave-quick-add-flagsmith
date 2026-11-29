import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSaveGate, startAssignment } from './taskAttempt.ts';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

test('delayed assignment settles once with its variant', async () => {
  const request = deferred<string | null>();
  const values: (string | null)[] = [];
  startAssignment(() => request.promise, (value) => values.push(value), 1000);
  assert.deepEqual(values, []);
  request.resolve('presets');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(values, ['presets']);
});

test('timeout stays manual when assignment arrives late', async () => {
  const request = deferred<string | null>();
  const values: (string | null)[] = [];
  startAssignment(() => request.promise, (value) => values.push(value), 5);
  await new Promise((resolve) => setTimeout(resolve, 20));
  request.resolve('presets');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(values, [null]);
});

test('closing during loading ignores response, including after reopening', async () => {
  const oldRequest = deferred<string | null>();
  const values: (string | null)[] = [];
  const cancel = startAssignment(() => oldRequest.promise, (v) => values.push(v), 1000);
  cancel();
  startAssignment(async () => 'manual', (v) => values.push(v), 1000);
  oldRequest.resolve('presets');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(values, ['manual']);
});

test('duplicate saves run persistence and success callback once', async () => {
  const gate = createSaveGate();
  const request = deferred<boolean>();
  let saves = 0;
  let successes = 0;
  const save = () => { saves++; return request.promise; };
  const success = () => { successes++; };
  const first = gate(save, success);
  assert.equal(await gate(save, success), false);
  request.resolve(true);
  assert.equal(await first, true);
  assert.equal(await gate(save, success), false);
  assert.equal(saves, 1);
  assert.equal(successes, 1);
});
