import {test} from 'node:test';
import assert from 'node:assert/strict';
import QuickLRU from './index.js';

test('capacity is exactly maxSize after arbitrary inserts', () => {
	const evicted = [];
	const lru = new QuickLRU({
		maxSize: 3,
		onEviction(key, value) {
			evicted.push([key, value]);
		},
	});

	for (let index = 1; index <= 10; index++) {
		lru.set(String(index), `value-${index}`);
	}

	assert.equal(lru.size, 3);
	assert.equal([...lru].length, 3);
	assert.deepEqual([...lru.keys()], ['8', '9', '10']);
	assert.deepEqual([...lru.entries()], [
		['8', 'value-8'],
		['9', 'value-9'],
		['10', 'value-10'],
	]);
	assert.deepEqual(evicted, [
		['1', 'value-1'],
		['2', 'value-2'],
		['3', 'value-3'],
		['4', 'value-4'],
		['5', 'value-5'],
		['6', 'value-6'],
		['7', 'value-7'],
	]);

	for (const key of ['1', '2', '3', '4', '5', '6', '7']) {
		assert.equal(lru.has(key), false);
		assert.equal(lru.peek(key), undefined);
		assert.equal(lru.get(key), undefined);
	}
});

test('re-setting a key keeps exactly one current value and refreshes recency', () => {
	const lru = new QuickLRU({maxSize: 3});

	lru.set('same', 'old');
	lru.set('second', 2);
	lru.set('same', 'new');

	assert.equal(lru.size, 2);
	assert.deepEqual([...lru.keys()], ['second', 'same']);
	assert.equal(lru.get('same'), 'new');
	assert.deepEqual([...lru.entries()], [['second', 2], ['same', 'new']]);

	lru.set('third', 3);
	lru.set('fourth', 4);

	assert.equal(lru.size, 3);
	assert.deepEqual([...lru.keys()], ['same', 'third', 'fourth']);
	assert.equal(lru.get('second'), undefined);
});

test('reads make the least recently used order observable', () => {
	const cleaned = [];
	const lru = new QuickLRU({
		maxSize: 3,
		onEviction(key, value) {
			cleaned.push({key, value});
		},
	});

	lru.set('a', {resource: 1});
	lru.set('b', {resource: 2});
	lru.set('c', {resource: 3});
	lru.get('a');
	lru.peek('b');
	lru.set('d', {resource: 4});

	assert.deepEqual([...lru.keys()], ['c', 'a', 'd']);
	assert.deepEqual(cleaned, [{key: 'b', value: {resource: 2}}]);

	lru.set('e', {resource: 5});
	assert.deepEqual([...lru.keys()], ['a', 'd', 'e']);
	assert.deepEqual(cleaned.map(item => item.key), ['b', 'c']);
});

test('100000 inserts keep size and iteration count aligned', () => {
	let evictionCount = 0;
	const lru = new QuickLRU({
		maxSize: 3,
		onEviction() {
			evictionCount++;
		},
	});
	let countMismatches = 0;
	let iterationMismatches = 0;

	const started = performance.now();
	for (let index = 0; index < 100_000; index++) {
		lru.set(index, index);
		const expectedSize = Math.min(index + 1, 3);
		if (lru.size !== expectedSize) {
			countMismatches++;
		}

		if ([...lru].length !== lru.size) {
			iterationMismatches++;
		}
	}

	const elapsed = performance.now() - started;

	assert.equal(countMismatches, 0);
	assert.equal(iterationMismatches, 0);
	assert.equal(lru.size, 3);
	assert.equal(evictionCount, 99_997);
	assert.deepEqual([...lru.keys()], [99_997, 99_998, 99_999]);
	assert.ok(elapsed < 1000, `100000 inserts took ${elapsed.toFixed(2)}ms`);
});

test('eviction callback receives the removed value synchronously for resource cleanup', () => {
	const released = [];
	const lru = new QuickLRU({
		maxSize: 2,
		onEviction(key, value) {
			released.push([key, value.objectUrl]);
			assert.equal(lru.has(key), false);
		},
	});

	const first = {objectUrl: 'blob:first'};
	const second = {objectUrl: 'blob:second'};
	const third = {objectUrl: 'blob:third'};
	lru.set('first', first);
	lru.set('second', second);
	lru.set('third', third);

	assert.deepEqual(released, [['first', 'blob:first']]);
	assert.equal(lru.get('second'), second);
	assert.equal(lru.get('third'), third);
});
