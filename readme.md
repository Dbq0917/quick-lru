# quick-lru

> Simple [“Least Recently Used” (LRU) cache](https://en.m.wikipedia.org/wiki/Cache_replacement_policies#Least_Recently_Used_.28LRU.29)

Useful when you need to cache something and limit memory usage.

See the [algorithm section](#algorithm) for implementation details.

## Install

```sh
npm install quick-lru
```

## Usage

```js
import QuickLRU from 'quick-lru';

const lru = new QuickLRU({maxSize: 1000});

lru.set('🦄', '🌈');

lru.has('🦄');
//=> true

lru.get('🦄');
//=> '🌈'
```

## API

### new QuickLRU(options)

Returns a new instance.

It's a [`Map`](https://developer.mozilla.org/docs/Web/JavaScript/Reference/Global_Objects/Map) subclass.

Throws a `TypeError` if an option is invalid.

### options

Type: `object`

#### maxSize

*Required*\
Type: `number`

The exact maximum number of entries stored in the cache. Must be a whole number greater than `0`, or `Infinity`.

When a new key is inserted at capacity, the least recently used entry is evicted immediately and passed to [`onEviction`](#oneviction). Reads and writes refresh recency. The cache never contains more than `maxSize` entries, and [`.size`](#size-getter) always reports the actual number of stored entries.

#### maxAge

Type: `number`\
Default: `Infinity`

The maximum number of milliseconds an item should remain in the cache. Must be greater than `0`. A non-numeric value means no expiration.
By default, `maxAge` will be `Infinity`, which means that items will never expire.

Lazy expiration: an expired item is removed when it is next read, iterated, or evicted. Until then, [`.size`](#size-getter) counts it.

Individual expiration of an item can be specified by the `set(key, value, options)` method.

#### onEviction

*Optional*\
Type: `(key, value) => void`

Called when an item is evicted from the cache due to LRU pressure, TTL expiration, `resize()`, or `evict()`.

Useful for side effects or for items like object URLs that need explicit cleanup (`revokeObjectURL`).

> [!NOTE]
> This callback is **not** called for manual removals via `delete()` or `clear()`, or when `set()` overwrites an item. The item is already removed when the callback runs. The callback must be synchronous, and it must not write to the cache.

#### onEvictionBatch

*Optional*\
Type: `(entries: Array<[KeyType, ValueType]>) => void`

Receives evicted entries in removal order, grouped into batches of at most 10 entries. Use this when cleanup for a large bulk eviction needs bounded callback work per invocation. The per-item [`onEviction`](#oneviction) callback remains available and is called once per removed entry when supplied.

For ordinary capacity pressure, each `set()` removes at most one entry, so batch callbacks contain one entry unless entries were collected by `evict()` or `resize()`.

#### evictionBatchSize

*Optional*\
Type: `number`\
Default: `10`

Maximum number of entries passed to one [`onEvictionBatch`](#onevictionbatch) call. Must be a positive whole number. Values greater than `10` are capped at `10`.

#### pinnedKeys

*Optional*\
Type: `Iterable<KeyType>`

Initial keys protected from automatic capacity eviction. While an unpinned entry exists, capacity pressure chooses the oldest unpinned entry instead of a pinned hot key. Pinned keys still count toward `maxSize` and remain in the global recency order.

Explicit `evict()`, `resize()`, `delete()`, and `clear()` are administrative operations and are not blocked by pinning. Use [`.pin()`](#pinkey) and [`.unpin()`](#unpinkey) to change protection after construction.

### Instance

The instance is an [`Iterable`](https://developer.mozilla.org/en/docs/Web/JavaScript/Reference/Iteration_protocols) of `[key, value]` pairs so you can use it directly in a [`for…of`](https://developer.mozilla.org/en/docs/Web/JavaScript/Reference/Statements/for...of) loop, starting with the oldest (ascending in recency). Iterating removes the expired items it walks over. Keys added while iterating are not visited. Iteration copies the keys first, so it costs O(n) even when you stop early.

Both `key` and `value` can be of any type.

> [!TIP]
> In TypeScript, the key and value types can only be inferred from `onEviction`. Otherwise, specify them: `new QuickLRU<string, string>({maxSize: 1000})`.

#### .set(key, value, options?)

Set an item. Returns the instance.

Individual expiration of an item can be specified with the `maxAge` option. If not specified, the global `maxAge` value will be used in case it is specified in the constructor; otherwise, the item will never expire. A value of `0` or less makes the item expire immediately, and a non-numeric or `NaN` value means no expiration.

#### .get(key)

Get an item.

#### .getOrInsert(key, value)

Get an item, or set it to `value` if it does not exist.

```js
import QuickLRU from 'quick-lru';

const lru = new QuickLRU({maxSize: 1000});

lru.set('🦄', '🌈');

lru.getOrInsert('🦄', '💩');
//=> '🌈'

lru.getOrInsert('🦀', '🎀');
//=> '🎀'
```

#### .getOrInsertComputed(key, callback)

Get an item, or set it to the result of `callback(key)` if it does not exist. `callback` is only called when the item does not exist.

```js
import QuickLRU from 'quick-lru';

const lru = new QuickLRU({maxSize: 1000});

lru.getOrInsertComputed('🦄', () => '🌈');
//=> '🌈'
```

#### .has(key)

Check if an item exists.

#### .peek(key)

Get an item without marking it as recently used.

#### .delete(key)

Delete an item.

Returns `true` if the item is removed or `false` if the item doesn't exist.

#### .clear()

Delete all items.

#### .pin(key)

Mark a key as hot and protect it from automatic capacity eviction while an unpinned entry is available. Pinning an existing key also moves it to the newest end of the recency order. Returns the instance.

```js
const lru = new QuickLRU({maxSize: 50_000});

for (const route of routes) {
	lru.set(route.key, route);
}

for (const hotKey of hotRouteKeys) {
	lru.pin(hotKey);
}
```

#### .unpin(key)

Remove hot protection from a key. Returns the instance.

#### .isPinned(key)

Return whether a key is protected by `pin()` or the `pinnedKeys` option.

#### .expiresIn(key)

Get the remaining time to live (in milliseconds) for the given item, or `undefined` if the item is not in the cache.

- Does not mark the item as recently used.
- Does not trigger lazy expiration or remove the entry when it’s expired.
- Returns `Infinity` if the item has no expiration (`maxAge` not set for the item and no global `maxAge`).
- May return a negative number if the item has already expired but has not yet been lazily removed.

#### .resize(maxSize)

Update the `maxSize`, discarding items as necessary. Insertion order is mostly preserved, though this is not a strong guarantee.

Useful for on-the-fly tuning of cache sizes in live systems.

#### .evict(count?)

Evict the least recently used items from the cache.

The `count` parameter specifies how many items to evict. Defaults to 1.

It will always keep at least one item in the cache, unless all items have expired. It walks the whole cache whatever `count` is, so it is for occasional use, not for a loop.

```js
import QuickLRU from 'quick-lru';

const lru = new QuickLRU({maxSize: 10});

lru.set('a', 1);
lru.set('b', 2);
lru.set('c', 3);

lru.evict(2); // Evicts 'a' and 'b'

console.log(lru.has('a'));
//=> false

console.log(lru.has('c'));
//=> true
```

#### .keys()

Iterable for all the keys, starting with the oldest (ascending in recency).

#### .values()

Iterable for all the values, starting with the oldest (ascending in recency).

#### .entriesAscending()

Iterable for all entries, starting with the oldest (ascending in recency).

#### .entriesDescending()

Iterable for all entries, starting with the newest (descending in recency).

#### .entries()

Iterable for all entries, starting with the oldest (ascending in recency).

**This method exists for `Map` compatibility. Prefer [.entriesAscending()](#entriesascending) instead.**

#### .forEach(callbackFunction, thisArgument)

Loop over entries calling the `callbackFunction` for each entry (ascending in recency).

The callback is called with the value, the key, and the instance. `thisArgument` is used as `this`, and defaults to the instance.

**This method exists for `Map` compatibility. Prefer [.entriesAscending()](#entriesascending) instead.**

#### .size *(getter)*

The number of entries currently stored. For non-expired entries, this is always at most `maxSize` and matches the number of entries returned by iteration. Expired entries can remain physically stored until a read, iteration, eviction, or resize lazily removes them.

#### .maxSize *(getter)*

The set max size.

#### .maxAge *(getter)*

The set max age.

## Algorithm

The cache keeps a [`Map`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Map) from keys to internal nodes and a doubly linked list that stores global recency order, oldest first. The `Map` gives O(1) key lookup; the linked list gives O(1) access to the oldest victim and O(1) promotion of a read or rewritten key.

### How it works

- Each key has exactly one entry, so re-setting a key replaces the old value and cannot leave a stale duplicate.
- New keys are appended at the newest end.
- `get()`, `getOrInsert()`, and `getOrInsertComputed()` move an accessed key to the newest end. `peek()` and `has()` do not change recency.
- `set()` on an existing key replaces its value and moves it to the newest end.
- When inserting a new key would make the cache larger than `maxSize`, the head of the linked list—the least recently used unpinned key—is removed. Exactly one entry is evicted per overflowing write, and `onEviction` is called synchronously after the cache state is updated.
- Pinned hot keys are skipped during automatic victim selection when an unpinned victim exists.
- Iteration snapshots the linked-list nodes before walking them, so writes made from a callback or consumer do not make an iterator revisit a key or loop forever.

With `maxSize` 3 and ten unique inserts:

```js
const evicted = [];
const lru = new QuickLRU({maxSize: 3, onEviction: key => evicted.push(key)});

for (const key of Array.from({length: 10}, (_, index) => String(index + 1))) {
	lru.set(key, key);
}

console.log([...lru.keys()]);
//=> ['8', '9', '10']

console.log(evicted);
//=> ['1', '2', '3', '4', '5', '6', '7']

console.log(lru.size);
//=> 3
```

Each overflowing insert removes exactly one oldest entry, so the stored count and `.size` stay aligned with the configured capacity. The map operations are O(1), and the implementation handles 100,000 inserts with per-insert count and iteration checks in about 35ms in the local Node.js 24 environment.

The route-refresh regression in `route-refresh-regression.test.js` exercises the 50,000-entry / 5,000-hot-key workload: all hot keys remain available during 50,000 refresh writes, every write evicts at most one entry, batch callbacks contain at most 10 entries, export length matches `.size`, and 200,000 writes remain below the 68ms local budget.

### Benefits

- Exact memory bound: the cache never stores more than `maxSize` entries, including the entries reached by iteration or export.
- Accurate export count: `.size`, `keys()`, `values()`, and `entriesAscending()` all describe the same current entries.
- Global LRU order: exports and incremental cursors see one recency order instead of generation blocks.
- Bounded callback bursts: ordinary writes report one eviction; bulk callbacks can be grouped into batches of at most 10.
- Hot-key protection: explicit pins keep a small hot set out of automatic eviction during a full refresh.
- Fast write path: linked-list victim and promotion operations avoid scanning a `Map` iterator or rotating large generation caches.

## Related

- [yocto-queue](https://github.com/sindresorhus/yocto-queue) - Tiny queue data structure
