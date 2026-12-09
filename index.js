// `maxSize` is a count, so a fraction is never meaningful. `Infinity` is allowed as an unbounded cache.
// A `maxSize` past `Number.MAX_SAFE_INTEGER` is a count the cache can never reach. It is accepted today, so the check stays `Number.isInteger` instead of narrowing the values `maxSize` accepts.
const isValidMaxSize = value => typeof value === 'number'
	&& value > 0
	// eslint-disable-next-line unicorn/prefer-number-is-safe-integer
	&& (Number.isInteger(value) || value === Infinity);

// A per-item `maxAge` of `NaN` stores a `NaN` expiry, which means no expiry. Zero is a real expiry, so this must not be a truthiness check.
const hasExpiry = item => item.expiry !== undefined && !Number.isNaN(item.expiry);

const INVALID_MAX_SIZE_MESSAGE = '`maxSize` must be a whole number greater than 0 or `Infinity`';

export default class QuickLRU extends Map {
	#cache = new Map();
	#maxSize;
	#maxAge;
	#onEviction;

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
	}

	#notifyEviction(key, value) {
		if (typeof this.#onEviction === 'function') {
			this.#onEviction(key, value);
		}
	}

	#isExpired(item) {
		return hasExpiry(item) && item.expiry <= Date.now();
	}

	#removeExpired(key, item) {
		if (!this.#isExpired(item)) {
			return false;
		}

		this.#cache.delete(key);
		this.#notifyEviction(key, item.value);
		return true;
	}

	#moveToEnd(key, item) {
		this.#cache.delete(key);
		this.#cache.set(key, item);
	}

	* #items(isDescending = false) {
		const keys = this.#cache.keys().toArray();
		if (isDescending) {
			keys.reverse();
		}

		for (const key of keys) {
			const item = this.#cache.get(key);
			if (item === undefined || this.#removeExpired(key, item)) {
				continue;
			}

			yield [key, item];
		}
	}

	* #entriesPairs(isDescending) {
		for (const [key, item] of this.#items(isDescending)) {
			yield [key, item.value];
		}
	}

	get(key) {
		const item = this.#cache.get(key);
		if (item === undefined || this.#removeExpired(key, item)) {
			return undefined;
		}

		this.#moveToEnd(key, item);
		return item.value;
	}

	getOrInsert(key, value) {
		const item = this.#cache.get(key);
		if (item !== undefined && !this.#removeExpired(key, item)) {
			this.#moveToEnd(key, item);
			return item.value;
		}

		this.set(key, value);
		return value;
	}

	getOrInsertComputed(key, callback) {
		const item = this.#cache.get(key);
		if (item !== undefined && !this.#removeExpired(key, item)) {
			this.#moveToEnd(key, item);
			return item.value;
		}

		const value = callback(key);
		this.set(key, value);
		return value;
	}

	set(key, value, {maxAge = this.#maxAge} = {}) {
		const expiry = typeof maxAge === 'number' && maxAge !== Infinity
			? (Date.now() + maxAge)
			: undefined;
		const item = {value, expiry};
		const existing = this.#cache.get(key);

		if (existing !== undefined) {
			this.#moveToEnd(key, item);
			return this;
		}

		if (this.#maxSize !== Infinity && this.#cache.size >= this.#maxSize) {
			const oldestKey = this.#cache.keys().next().value;
			const oldestItem = this.#cache.get(oldestKey);

			this.#cache.delete(oldestKey);
			this.#cache.set(key, item);

			if (oldestItem !== undefined) {
				this.#notifyEviction(oldestKey, oldestItem.value);
			}

			return this;
		}

		this.#cache.set(key, item);
		return this;
	}

	has(key) {
		const item = this.#cache.get(key);
		return item !== undefined && !this.#removeExpired(key, item);
	}

	peek(key) {
		const item = this.#cache.get(key);
		return item === undefined || this.#removeExpired(key, item)
			? undefined
			: item.value;
	}

	expiresIn(key) {
		const item = this.#cache.get(key);
		if (item) {
			return hasExpiry(item) ? item.expiry - Date.now() : Infinity;
		}
	}

	delete(key) {
		return this.#cache.delete(key);
	}

	clear() {
		this.#cache.clear();
	}

	resize(newSize) {
		if (!isValidMaxSize(newSize)) {
			throw new TypeError(INVALID_MAX_SIZE_MESSAGE);
		}

		const items = [...this.#items()];
		this.#maxSize = newSize;

		if (newSize === Infinity) {
			return;
		}

		const removeCount = Math.max(0, items.length - newSize);
		if (removeCount === 0) {
			return;
		}

		const evictions = [];
		for (const [key] of items.slice(0, removeCount)) {
			const item = this.#cache.get(key);
			if (item === undefined) {
				continue;
			}

			this.#cache.delete(key);
			evictions.push([key, item]);
		}

		for (const [key, item] of evictions) {
			this.#notifyEviction(key, item.value);
		}
	}

	evict(count = 1) {
		const requested = Number(count);
		if (!requested || requested <= 0) {
			return;
		}

		const live = [...this.#items()];
		const evictCount = Math.min(Math.trunc(requested), Math.max(live.length - 1, 0));
		if (evictCount === 0) {
			return;
		}

		const evictions = [];
		for (const [key] of live.slice(0, evictCount)) {
			const item = this.#cache.get(key);
			if (item === undefined) {
				continue;
			}

			this.#cache.delete(key);
			evictions.push([key, item]);
		}

		for (const [key, item] of evictions) {
			this.#notifyEviction(key, item.value);
		}
	}

	* keys() {
		for (const [key] of this.#items()) {
			yield key;
		}
	}

	* values() {
		for (const [, item] of this.#items()) {
			yield item.value;
		}
	}

	[Symbol.iterator]() {
		return this.entriesAscending();
	}

	entriesDescending() {
		return this.#entriesPairs(true);
	}

	entriesAscending() {
		return this.#entriesPairs(false);
	}

	get size() {
		return this.#cache.size;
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
