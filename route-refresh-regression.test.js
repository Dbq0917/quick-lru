import {test} from 'node:test';
import assert from 'node:assert/strict';
import QuickLRU from './index.js';

const CAPACITY = 50_000;
const HOT_COUNT = 5000;
const REFRESH_COUNT = 50_000;

test('full route refresh keeps every hot route and exports exactly the reported rows', () => {
	const evictionCountByWrite = [];
	const batchSizes = [];
	let callbacksForCurrentWrite = 0;

	const cache = new QuickLRU({
		maxSize: CAPACITY,
		onEviction() {
			callbacksForCurrentWrite += 1;
		},
		onEvictionBatch(batch) {
			batchSizes.push(batch.length);
		},
	});

	for (let index = 0; index < CAPACITY; index += 1) {
		cache.set(`route-old-${index}`, {id: index, generation: 1});
	}

	const hotKeys = [];
	for (let index = 0; index < HOT_COUNT; index += 1) {
		const key = `route-old-${index}`;
		hotKeys.push(key);
		cache.pin(key);
	}

	let hotAttempts = 0;
	let hotHits = 0;
	for (let index = 0; index < REFRESH_COUNT; index += 1) {
		callbacksForCurrentWrite = 0;
		cache.set(`route-new-${index}`, {id: CAPACITY + index, generation: 2});
		evictionCountByWrite.push(callbacksForCurrentWrite);

		if ((index + 1) % 1000 === 0) {
			for (const key of hotKeys) {
				hotAttempts += 1;
				if (cache.get(key) !== undefined) {
					hotHits += 1;
				}
			}
		}
	}

	const rows = [...cache.entriesAscending()];
	const exportedKeys = rows.map(([key]) => key);

	assert.equal(cache.size, CAPACITY);
	assert.equal(rows.length, CAPACITY);
	assert.equal([...cache.keys()].length, CAPACITY);
	assert.deepEqual([...cache.keys()], exportedKeys);
	assert.equal(evictionCountByWrite.reduce((sum, count) => sum + count, 0), REFRESH_COUNT);
	assert.ok(evictionCountByWrite.every(count => count <= 1));
	assert.equal(Math.max(...evictionCountByWrite), 1);
	assert.equal(batchSizes.reduce((sum, size) => sum + size, 0), REFRESH_COUNT);
	assert.ok(batchSizes.every(size => size <= 10));
	assert.equal(hotHits, hotAttempts);
	assert.ok(hotHits / hotAttempts >= 0.9);
	for (const key of hotKeys) {
		assert.ok(cache.has(key), `hot route ${key} was lost`);
		assert.equal(cache.get(key)?.generation, 1);
	}
});

test('eviction batches never report more than ten entries and stay fast', () => {
	const batches = [];
	const batchMilliseconds = [];
	const cache = new QuickLRU({
		maxSize: 100,
		onEvictionBatch(batch) {
			const started = performance.now();
			batches.push(batch.map(([key]) => key));
			batchMilliseconds.push(performance.now() - started);
		},
	});

	for (let index = 0; index < 30; index += 1) {
		cache.set(`k${index}`, index);
	}

	cache.evict(25);

	assert.deepEqual(batches.map(batch => batch.length), [10, 10, 5]);
	assert.deepEqual(batches[0], Array.from({length: 10}, (_, index) => `k${index}`));
	assert.deepEqual(batches[1], Array.from({length: 10}, (_, index) => `k${index + 10}`));
	assert.deepEqual(batches[2], Array.from({length: 5}, (_, index) => `k${index + 20}`));
	assert.ok(batchMilliseconds.every(milliseconds => milliseconds < 5));
	assert.deepEqual([...cache.keys()], ['k25', 'k26', 'k27', 'k28', 'k29']);
});

test('export order is global recency rather than generation blocks', () => {
	const cache = new QuickLRU({maxSize: 5});
	for (const [key, value] of [['a', 0], ['b', 1], ['c', 2], ['d', 3], ['e', 4]]) {
		cache.set(key, value);
	}

	cache.get('a');
	cache.set('f', 5);

	assert.deepEqual([...cache.keys()], ['c', 'd', 'e', 'a', 'f']);
	assert.deepEqual([...cache.entriesAscending()], [
		['c', 2],
		['d', 3],
		['e', 4],
		['a', 0],
		['f', 5],
	]);
	assert.deepEqual([...cache.entriesDescending().map(([key]) => key)], ['f', 'a', 'e', 'd', 'c']);
});

test('a boundary write does not make export count exceed the reported size', () => {
	const cache = new QuickLRU({maxSize: CAPACITY});
	for (let index = 0; index < CAPACITY; index += 1) {
		cache.set(`old-${index}`, index);
	}

	cache.set('new-generation', 'current');

	assert.equal(cache.size, CAPACITY);
	assert.equal([...cache].length, CAPACITY);
	assert.equal([...cache.entriesAscending()].length, CAPACITY);
	assert.equal(cache.has('old-0'), false);
	assert.equal(cache.get('new-generation'), 'current');
});

test('200000 writes stay inside the 68ms route write budget', {timeout: 30_000}, () => {
	const samples = [];
	for (let round = 0; round < 3; round += 1) {
		const cache = new QuickLRU({maxSize: CAPACITY});
		const started = performance.now();
		for (let index = 0; index < 200_000; index += 1) {
			cache.set(index, index);
		}

		samples.push(performance.now() - started);
		assert.equal(cache.size, CAPACITY);
	}

	const best = Math.min(...samples);
	console.log(`route write benchmark samples=${samples.map(value => value.toFixed(2)).join(', ')}ms best=${best.toFixed(2)}ms gate=68ms`);
	assert.ok(best <= 68, `best 200k-write time ${best.toFixed(2)}ms exceeds 68ms`);
});
