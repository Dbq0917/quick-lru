// `maxSize` is a count, so a fraction is never meaningful. `Infinity` is allowed as an unbounded cache.
const isValidMaxSize = value => typeof value === 'number'
	&& value > 0
	// eslint-disable-next-line unicorn/prefer-number-is-safe-integer
	&& (Number.isInteger(value) || value === Infinity);

// A per-item `maxAge` of `NaN` stores a `NaN` expiry, which means no expiration. Zero is a real expiry, so this must not be a truthiness check.
const hasExpiry = node => node.expiry !== undefined && !Number.isNaN(node.expiry);

const INVALID_MAX_SIZE_MESSAGE = '`maxSize` must be a whole number greater than 0 or `Infinity`';
const MAX_EVICTION_BATCH_SIZE = 10;

class LRUNode {
	constructor(key, value, expiry) {
		this.key = key;
		this.value = value;
		this.expiry = expiry;
		this.previous = null;
		this.next = null;
	}
}

const normalizeEvictionBatchSize = value => {
	if (value === undefined) {
		return MAX_EVICTION_BATCH_SIZE;
	}

	if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
		throw new TypeError('`evictionBatchSize` must be a positive whole number');
	}

	return Math.min(value, MAX_EVICTION_BATCH_SIZE);
};

export default class QuickLRU extends Map {
	#index = new Map();
	#head = new LRUNode(undefined, undefined, undefined);
	#tail = new LRUNode(undefined, undefined, undefined);
	#size = 0;
	#maxSize;
	#maxAge;
	#onEviction;
	#onEvictionBatch;
	#evictionBatchSize;
	#pinnedKeys;

	constructor(options = {}) {
		super();

		if (!isValidMaxSize(options.maxSize)) {
			throw new TypeError(INVALID_MAX_SIZE_MESSAGE);
		}

		if (typeof options.maxAge === 'number' && !(options.maxAge > 0)) {
			throw new TypeError('`maxAge` must be a number greater than 0');
		}

		this.#maxSize = options.maxSize;
		this.#maxAge = typeof options.maxAge === 'number' ? options.maxAge : Infinity;
		this.#onEviction = options.onEviction;
		this.#onEvictionBatch = options.onEvictionBatch;
		this.#evictionBatchSize = normalizeEvictionBatchSize(options.evictionBatchSize);
		this.#pinnedKeys = new Set(options.pinnedKeys);

		this.#head.next = this.#tail;
		this.#tail.previous = this.#head;
	}

	#appendToTail(node) {
		const previousTail = this.#tail.previous;
		previousTail.next = node;
		node.previous = previousTail;
		node.next = this.#tail;
		this.#tail.previous = node;
	}

	#unlink(node) {
		node.previous.next = node.next;
		node.next.previous = node.previous;
		node.previous = null;
		node.next = null;
	}

	#moveToTail(node) {
		if (node.next === this.#tail) {
			return;
		}

		this.#unlink(node);
		this.#appendToTail(node);
	}

	#isExpired(node) {
		return hasExpiry(node) && node.expiry <= Date.now();
	}

	#notifyEvictions(evicted) {
		if (evicted.length === 0) {
			return;
		}

		if (typeof this.#onEviction === 'function') {
			for (const [key, value] of evicted) {
				this.#onEviction(key, value);
			}
		}

		if (typeof this.#onEvictionBatch === 'function') {
			for (let start = 0; start < evicted.length; start += this.#evictionBatchSize) {
				this.#onEvictionBatch(evicted.slice(start, start + this.#evictionBatchSize));
			}
		}
	}

	#removeNode(node, notify) {
		this.#unlink(node);
		this.#index.delete(node.key);
		this.#size -= 1;

		const eviction = [node.key, node.value];
		if (notify) {
			this.#notifyEvictions([eviction]);
		}

		return eviction;
	}

	#removeIfExpired(node) {
		if (!this.#isExpired(node)) {
			return false;
		}

		this.#removeNode(node, true);
		return true;
	}

	#selectVictim() {
		let node = this.#head.next;
		while (node !== this.#tail && this.#pinnedKeys.has(node.key)) {
			node = node.next;
		}

		return node === this.#tail ? this.#head.next : node;
	}

	#snapshotNodes() {
		const nodes = [];
		for (let node = this.#head.next; node !== this.#tail; node = node.next) {
			nodes.push(node);
		}

		return nodes;
	}

	#collectLiveNodes() {
		const nodes = this.#snapshotNodes();
		const liveNodes = [];

		for (const node of nodes) {
			if (this.#index.get(node.key) !== node || this.#removeIfExpired(node)) {
				continue;
			}

			liveNodes.push(node);
		}

		return liveNodes;
	}

	* #entries(descending) {
		const nodes = this.#snapshotNodes();
		if (descending) {
			nodes.reverse();
		}

		for (const node of nodes) {
			if (this.#index.get(node.key) !== node || this.#removeIfExpired(node)) {
				continue;
			}

			yield [node.key, node];
		}
	}

	get(key) {
		const node = this.#index.get(key);
		if (node === undefined || this.#removeIfExpired(node)) {
			return undefined;
		}

		this.#moveToTail(node);
		return node.value;
	}

	getOrInsert(key, value) {
		const node = this.#index.get(key);
		if (node !== undefined && !this.#removeIfExpired(node)) {
			this.#moveToTail(node);
			return node.value;
		}

		this.set(key, value);
		return value;
	}

	getOrInsertComputed(key, callback) {
		const node = this.#index.get(key);
		if (node !== undefined && !this.#removeIfExpired(node)) {
			this.#moveToTail(node);
			return node.value;
		}

		const value = callback(key);
		this.set(key, value);
		return value;
	}

	set(key, value, {maxAge = this.#maxAge} = {}) {
		const expiry = typeof maxAge === 'number' && maxAge !== Infinity
			? Date.now() + maxAge
			: undefined;
		const existing = this.#index.get(key);

		if (existing !== undefined) {
			existing.value = value;
			existing.expiry = expiry;
			this.#moveToTail(existing);
			return this;
		}

		let eviction;
		if (this.#maxSize !== Infinity && this.#size >= this.#maxSize) {
			eviction = this.#removeNode(this.#selectVictim(), false);
		}

		const node = new LRUNode(key, value, expiry);
		this.#appendToTail(node);
		this.#index.set(key, node);
		this.#size += 1;

		if (eviction !== undefined) {
			this.#notifyEvictions([eviction]);
		}

		return this;
	}

	has(key) {
		const node = this.#index.get(key);
		return node !== undefined && !this.#removeIfExpired(node);
	}

	peek(key) {
		const node = this.#index.get(key);
		return node === undefined || this.#removeIfExpired(node)
			? undefined
			: node.value;
	}

	expiresIn(key) {
		const node = this.#index.get(key);
		if (node) {
			return hasExpiry(node) ? node.expiry - Date.now() : Infinity;
		}
	}

	delete(key) {
		const node = this.#index.get(key);
		if (node === undefined) {
			return false;
		}

		this.#removeNode(node, false);
		return true;
	}

	clear() {
		this.#index.clear();
		this.#head.next = this.#tail;
		this.#tail.previous = this.#head;
		this.#size = 0;
	}

	pin(key) {
		this.#pinnedKeys.add(key);
		const node = this.#index.get(key);
		if (node !== undefined) {
			this.#moveToTail(node);
		}

		return this;
	}

	unpin(key) {
		this.#pinnedKeys.delete(key);
		return this;
	}

	isPinned(key) {
		return this.#pinnedKeys.has(key);
	}

	resize(newSize) {
		if (!isValidMaxSize(newSize)) {
			throw new TypeError(INVALID_MAX_SIZE_MESSAGE);
		}

		const liveNodes = this.#collectLiveNodes();
		this.#maxSize = newSize;

		if (newSize === Infinity) {
			return;
		}

		const removeCount = Math.max(0, liveNodes.length - newSize);
		const evicted = [];
		for (let index = 0; index < removeCount; index += 1) {
			const capturedNode = liveNodes[index];
			const currentNode = this.#index.get(capturedNode.key);
			if (currentNode === undefined) {
				continue;
			}

			evicted.push(this.#removeNode(currentNode, false));
		}

		this.#notifyEvictions(evicted);
	}

	evict(count = 1) {
		const requested = Number(count);
		if (!requested || requested <= 0) {
			return;
		}

		const liveNodes = this.#collectLiveNodes();
		const evictCount = Math.min(Math.trunc(requested), Math.max(liveNodes.length - 1, 0));
		if (evictCount === 0) {
			return;
		}

		const evicted = [];
		for (let index = 0; index < evictCount; index += 1) {
			const capturedNode = liveNodes[index];
			const currentNode = this.#index.get(capturedNode.key);
			if (currentNode === undefined) {
				continue;
			}

			evicted.push(this.#removeNode(currentNode, false));
		}

		this.#notifyEvictions(evicted);
	}

	* keys() {
		for (const [key] of this.#entries(false)) {
			yield key;
		}
	}

	* values() {
		for (const [, node] of this.#entries(false)) {
			yield node.value;
		}
	}

	[Symbol.iterator]() {
		return this.entriesAscending();
	}

	* entriesDescending() {
		for (const [key, node] of this.#entries(true)) {
			yield [key, node.value];
		}
	}

	* entriesAscending() {
		for (const [key, node] of this.#entries(false)) {
			yield [key, node.value];
		}
	}

	get size() {
		return this.#size;
	}

	get maxSize() {
		return this.#maxSize;
	}

	get maxAge() {
		return this.#maxAge;
	}

	entries() {
		return this.entriesAscending();
	}

	forEach(callbackFunction, thisArgument = this) {
		for (const [key, value] of this.entriesAscending()) {
			callbackFunction.call(thisArgument, value, key, this);
		}
	}

	get [Symbol.toStringTag]() {
		return 'QuickLRU';
	}

	toString() {
		return `QuickLRU(${this.size}/${this.maxSize})`;
	}

	[Symbol.for('nodejs.util.inspect.custom')]() {
		return this.toString();
	}
}
