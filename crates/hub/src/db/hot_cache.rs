//! Bounded, TTL-scoped, thread-safe in-memory hot read cache for Hub routes.
//!
//! Designed for microsecond 0-SQL reads of hot per-user endpoints (`/api/spaces`,
//! `/api/terminal-bots`) with immediate atomic invalidation on mutations and
//! strict namespace isolation across `AppState` / DB pool instances so parallel
//! unit tests using separate `:memory:` SQLite databases never cross-contaminate.

use std::any::Any;
use std::collections::HashMap;
use std::hash::Hash;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock, RwLock, Weak};
use std::time::{Duration, Instant};

use offdesk_protocol::SpaceInfo;

use crate::db::terminal_bots::{SpaceScope, TerminalBotRow};
use crate::AppState;

/// Default TTL for cached per-user `/api/spaces` reads.
pub const SPACES_CACHE_TTL: Duration = Duration::from_secs(15);
/// Maximum cached entries for `/api/spaces`.
pub const SPACES_CACHE_MAX_ENTRIES: usize = 2048;

/// Default TTL for cached per-user `/api/terminal-bots` DB rows.
/// Kept short (3s) so background writes (hooks, routines, reaper) surface rapidly,
/// while route mutations invalidate immediately and live reachability/machine
/// overlays are always applied fresh on every request.
pub const TERMINAL_BOTS_CACHE_TTL: Duration = Duration::from_secs(3);
/// Maximum cached entries for `/api/terminal-bots`.
pub const TERMINAL_BOTS_CACHE_MAX_ENTRIES: usize = 4096;

#[derive(Debug, Clone)]
struct CacheEntry<V> {
    value: V,
    inserted_at: Instant,
}

/// Thread-safe, bounded, TTL-expiring in-memory cache.
pub struct HotCache<K, V> {
    entries: RwLock<HashMap<K, CacheEntry<V>>>,
    ttl: Duration,
    max_entries: usize,
}

impl<K, V> HotCache<K, V>
where
    K: Eq + Hash + Clone,
{
    pub fn new(ttl: Duration, max_entries: usize) -> Self {
        Self {
            entries: RwLock::new(HashMap::new()),
            ttl,
            max_entries,
        }
    }

    #[allow(dead_code)]
    pub fn ttl(&self) -> Duration {
        self.ttl
    }

    #[allow(dead_code)]
    pub fn max_entries(&self) -> usize {
        self.max_entries
    }

    #[allow(dead_code)]
    pub fn len(&self) -> usize {
        self.entries
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .len()
    }

    #[allow(dead_code)]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// Return a cloned value if present and within TTL.
    pub fn get(&self, key: &K) -> Option<V>
    where
        V: Clone,
    {
        if self.ttl.is_zero() || self.max_entries == 0 {
            return None;
        }
        let guard = self.entries.read().unwrap_or_else(|e| e.into_inner());
        let entry = guard.get(key)?;
        if entry.inserted_at.elapsed() < self.ttl {
            Some(entry.value.clone())
        } else {
            None
        }
    }

    /// Insert or refresh an entry, sweeping expired entries and evicting the oldest
    /// entry if the cache is at `max_entries`.
    pub fn insert(&self, key: K, value: V) {
        if self.ttl.is_zero() || self.max_entries == 0 {
            return;
        }
        let now = Instant::now();
        let mut guard = self.entries.write().unwrap_or_else(|e| e.into_inner());
        if !guard.contains_key(&key) && guard.len() >= self.max_entries {
            guard.retain(|_, entry| now.saturating_duration_since(entry.inserted_at) < self.ttl);
            while guard.len() >= self.max_entries {
                let oldest_key = guard
                    .iter()
                    .min_by_key(|(_, entry)| entry.inserted_at)
                    .map(|(k, _)| k.clone());
                match oldest_key {
                    Some(k) => {
                        guard.remove(&k);
                    }
                    None => break,
                }
            }
        }
        guard.insert(
            key,
            CacheEntry {
                value,
                inserted_at: now,
            },
        );
    }

    /// Remove a single key. Returns `true` if an entry was removed.
    #[allow(dead_code)]
    pub fn invalidate(&self, key: &K) -> bool {
        let mut guard = self.entries.write().unwrap_or_else(|e| e.into_inner());
        guard.remove(key).is_some()
    }

    /// Remove all keys matching `predicate`. Returns the number of entries removed.
    pub fn invalidate_where<P>(&self, predicate: P) -> usize
    where
        P: Fn(&K) -> bool,
    {
        let mut guard = self.entries.write().unwrap_or_else(|e| e.into_inner());
        let before = guard.len();
        guard.retain(|k, _| !predicate(k));
        before.saturating_sub(guard.len())
    }

    /// Remove all entries from the cache.
    #[allow(dead_code)]
    pub fn clear(&self) {
        let mut guard = self.entries.write().unwrap_or_else(|e| e.into_inner());
        guard.clear();
    }
}

impl<V> HotCache<String, V> {
    /// Remove all string-keyed entries whose key starts with `prefix`.
    #[allow(dead_code)]
    pub fn invalidate_prefix(&self, prefix: &str) -> usize {
        self.invalidate_where(|k| k.starts_with(prefix))
    }
}

/// Composite cache key isolated by `(db_scope, user_id, filter_key)`.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct ScopedCacheKey<F = String> {
    pub db_scope: u64,
    pub user_id: String,
    pub filter_key: F,
}

impl<F, V> HotCache<ScopedCacheKey<F>, V>
where
    F: Eq + Hash + Clone,
{
    pub fn get_scoped(&self, db_scope: u64, user_id: &str, filter_key: F) -> Option<V>
    where
        V: Clone,
    {
        let key = ScopedCacheKey {
            db_scope,
            user_id: user_id.to_string(),
            filter_key,
        };
        self.get(&key)
    }

    pub fn insert_scoped(
        &self,
        db_scope: u64,
        user_id: impl Into<String>,
        filter_key: F,
        value: V,
    ) {
        let key = ScopedCacheKey {
            db_scope,
            user_id: user_id.into(),
            filter_key,
        };
        self.insert(key, value);
    }

    /// Invalidate every cached entry for `(db_scope, user_id)` across all filters.
    pub fn invalidate_user(&self, db_scope: u64, user_id: &str) -> usize {
        self.invalidate_where(|k| k.db_scope == db_scope && k.user_id == user_id)
    }

    /// Invalidate every cached entry belonging to a DB scope namespace.
    pub fn invalidate_scope(&self, db_scope: u64) -> usize {
        self.invalidate_where(|k| k.db_scope == db_scope)
    }
}

impl<V> HotCache<ScopedCacheKey<String>, V> {
    /// Invalidate entries for `(db_scope, user_id)` whose `filter_key` starts with `prefix`.
    #[allow(dead_code)]
    pub fn invalidate_prefix(&self, db_scope: u64, user_id: &str, prefix: &str) -> usize {
        self.invalidate_where(|k| {
            k.db_scope == db_scope && k.user_id == user_id && k.filter_key.starts_with(prefix)
        })
    }
}

// --- DB / AppState scope isolation -------------------------------------------------------

struct ScopeEntry {
    scope_id: u64,
    weak: Weak<dyn Any + Send + Sync>,
}

static NEXT_SCOPE_ID: AtomicU64 = AtomicU64::new(1);
static SCOPE_REGISTRY: OnceLock<RwLock<HashMap<usize, ScopeEntry>>> = OnceLock::new();

fn scope_registry() -> &'static RwLock<HashMap<usize, ScopeEntry>> {
    SCOPE_REGISTRY.get_or_init(|| RwLock::new(HashMap::new()))
}

/// Derive a process-unique, ABA-safe `u64` cache scope ID for any heap-allocated `Arc<T>`.
///
/// Clones of the same `Arc` always return the same scope ID. Holding a `Weak` handle in the
/// registry prevents allocator address reuse while the entry is registered, and dead scopes
/// (`strong_count() == 0`) are automatically pruned and evicted when new scopes register.
pub fn scope_id_for_arc<T: Send + Sync + 'static>(arc: &Arc<T>) -> u64 {
    let ptr = Arc::as_ptr(arc) as *const () as usize;
    let reg = scope_registry();

    // Fast path: read-only lookup without allocating.
    {
        let guard = reg.read().unwrap_or_else(|e| e.into_inner());
        if let Some(entry) = guard.get(&ptr) {
            if entry.weak.strong_count() > 0 {
                return entry.scope_id;
            }
        }
    }

    // Slow path: register new scope and prune any dead scopes from dropped test states.
    let mut dead_scopes = Vec::new();
    let scope_id = {
        let mut guard = reg.write().unwrap_or_else(|e| e.into_inner());
        if let Some(entry) = guard.get(&ptr) {
            if entry.weak.strong_count() > 0 {
                return entry.scope_id;
            }
        }
        guard.retain(|_, entry| {
            if entry.weak.strong_count() == 0 {
                dead_scopes.push(entry.scope_id);
                false
            } else {
                true
            }
        });
        let scope_id = NEXT_SCOPE_ID.fetch_add(1, Ordering::Relaxed);
        let weak = Arc::downgrade(arc);
        guard.insert(ptr, ScopeEntry { scope_id, weak });
        scope_id
    };

    if !dead_scopes.is_empty() {
        evict_dead_scopes(&dead_scopes);
    }

    scope_id
}

/// Stable cache namespace ID for an `AppState` (tied 1:1 to its `Arc<MachineManager>` / DB pool).
pub fn state_scope_id(state: &AppState) -> u64 {
    scope_id_for_arc(&state.manager)
}

fn evict_dead_scopes(dead_scopes: &[u64]) {
    if let Some(cache) = SPACES_CACHE.get() {
        for &scope_id in dead_scopes {
            cache.invalidate_scope(scope_id);
        }
    }
    if let Some(cache) = TERMINAL_BOTS_CACHE.get() {
        for &scope_id in dead_scopes {
            cache.invalidate_scope(scope_id);
        }
    }
}

// --- Route-level hot caches --------------------------------------------------------------

static SPACES_CACHE: OnceLock<HotCache<ScopedCacheKey<()>, Vec<SpaceInfo>>> = OnceLock::new();
static TERMINAL_BOTS_CACHE: OnceLock<HotCache<ScopedCacheKey<String>, Vec<TerminalBotRow>>> =
    OnceLock::new();

fn spaces_cache() -> &'static HotCache<ScopedCacheKey<()>, Vec<SpaceInfo>> {
    SPACES_CACHE.get_or_init(|| HotCache::new(SPACES_CACHE_TTL, SPACES_CACHE_MAX_ENTRIES))
}

fn terminal_bots_cache() -> &'static HotCache<ScopedCacheKey<String>, Vec<TerminalBotRow>> {
    TERMINAL_BOTS_CACHE
        .get_or_init(|| HotCache::new(TERMINAL_BOTS_CACHE_TTL, TERMINAL_BOTS_CACHE_MAX_ENTRIES))
}

/// Look up cached `SpaceInfo` list for `(state, user_id)`.
pub fn get_spaces(state: &AppState, user_id: &str) -> Option<Vec<SpaceInfo>> {
    spaces_cache().get_scoped(state_scope_id(state), user_id, ())
}

/// Cache `SpaceInfo` list for `(state, user_id)`.
pub fn put_spaces(state: &AppState, user_id: &str, spaces: Vec<SpaceInfo>) {
    spaces_cache().insert_scoped(state_scope_id(state), user_id, (), spaces);
}

/// Immediately invalidate cached spaces for `(state, user_id)`.
pub fn invalidate_spaces(state: &AppState, user_id: &str) {
    spaces_cache().invalidate_user(state_scope_id(state), user_id);
}

/// Canonical cache filter key for a `SpaceScope` on `/api/terminal-bots`.
pub fn bot_scope_key(scope: SpaceScope<'_>) -> String {
    match scope {
        SpaceScope::All => "all".to_string(),
        SpaceScope::Unscoped => "unscoped".to_string(),
        SpaceScope::Space(id) => format!("space:{id}"),
    }
}

/// Look up cached `TerminalBotRow` list for `(state, user_id, scope_key)`.
pub fn get_terminal_bots(
    state: &AppState,
    user_id: &str,
    scope_key: &str,
) -> Option<Vec<TerminalBotRow>> {
    terminal_bots_cache().get_scoped(state_scope_id(state), user_id, scope_key.to_string())
}

/// Cache `TerminalBotRow` list for `(state, user_id, scope_key)`.
pub fn put_terminal_bots(
    state: &AppState,
    user_id: &str,
    scope_key: String,
    bots: Vec<TerminalBotRow>,
) {
    terminal_bots_cache().insert_scoped(state_scope_id(state), user_id, scope_key, bots);
}

/// Immediately invalidate all cached bot list scopes for `(state, user_id)`.
pub fn invalidate_terminal_bots(state: &AppState, user_id: &str) {
    terminal_bots_cache().invalidate_user(state_scope_id(state), user_id);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::thread;

    #[test]
    fn hit_miss_and_overwrite() {
        let cache = HotCache::new(Duration::from_secs(5), 16);
        assert!(cache.is_empty());
        assert_eq!(cache.get(&"k1".to_string()), None);

        cache.insert("k1".to_string(), vec![1, 2, 3]);
        assert_eq!(cache.len(), 1);
        assert_eq!(cache.get(&"k1".to_string()), Some(vec![1, 2, 3]));

        cache.insert("k1".to_string(), vec![4, 5]);
        assert_eq!(cache.len(), 1);
        assert_eq!(cache.get(&"k1".to_string()), Some(vec![4, 5]));
    }

    #[test]
    fn ttl_expiry_and_sweep() {
        let cache = HotCache::new(Duration::from_millis(25), 2);
        cache.insert("a".to_string(), 10);
        assert_eq!(cache.get(&"a".to_string()), Some(10));

        thread::sleep(Duration::from_millis(40));
        assert_eq!(cache.get(&"a".to_string()), None);

        // Inserting fresh keys sweeps expired entries instead of evicting live ones.
        cache.insert("b".to_string(), 20);
        cache.insert("c".to_string(), 30);
        assert_eq!(cache.len(), 2);
        assert_eq!(cache.get(&"b".to_string()), Some(20));
        assert_eq!(cache.get(&"c".to_string()), Some(30));
    }

    #[test]
    fn bounded_eviction_drops_oldest_entry() {
        let cache = HotCache::new(Duration::from_secs(10), 2);
        cache.insert("oldest".to_string(), 1);
        thread::sleep(Duration::from_millis(5));
        cache.insert("newer".to_string(), 2);
        thread::sleep(Duration::from_millis(5));

        // Updating an existing key does not evict the other live key.
        cache.insert("newer".to_string(), 22);
        assert_eq!(cache.len(), 2);
        assert_eq!(cache.get(&"oldest".to_string()), Some(1));
        assert_eq!(cache.get(&"newer".to_string()), Some(22));

        // Inserting a third distinct key evicts `oldest`.
        cache.insert("newest".to_string(), 3);
        assert_eq!(cache.len(), 2);
        assert_eq!(cache.get(&"oldest".to_string()), None);
        assert_eq!(cache.get(&"newer".to_string()), Some(22));
        assert_eq!(cache.get(&"newest".to_string()), Some(3));
    }

    #[test]
    fn invalidate_key_prefix_user_and_clear() {
        let str_cache = HotCache::new(Duration::from_secs(10), 16);
        str_cache.insert("u1:all".to_string(), 1);
        str_cache.insert("u1:space:a".to_string(), 2);
        str_cache.insert("u2:all".to_string(), 3);

        assert!(str_cache.invalidate(&"u1:all".to_string()));
        assert!(!str_cache.invalidate(&"u1:all".to_string()));
        assert_eq!(str_cache.invalidate_prefix("u1:"), 1);
        assert_eq!(str_cache.get(&"u1:space:a".to_string()), None);
        assert_eq!(str_cache.get(&"u2:all".to_string()), Some(3));

        str_cache.clear();
        assert!(str_cache.is_empty());

        let scoped = HotCache::<ScopedCacheKey<String>, &'static str>::new(
            Duration::from_secs(10),
            16,
        );
        scoped.insert_scoped(1, "u1", "all".into(), "a");
        scoped.insert_scoped(1, "u1", "space:s1".into(), "b");
        scoped.insert_scoped(1, "u1", "space:s2".into(), "c");
        scoped.insert_scoped(1, "u2", "all".into(), "d");

        assert_eq!(scoped.invalidate_prefix(1, "u1", "space:"), 2);
        assert_eq!(scoped.get_scoped(1, "u1", "all".into()), Some("a"));
        assert_eq!(scoped.get_scoped(1, "u1", "space:s1".into()), None);

        assert_eq!(scoped.invalidate_user(1, "u1"), 1);
        assert_eq!(scoped.get_scoped(1, "u1", "all".into()), None);
        assert_eq!(scoped.get_scoped(1, "u2", "all".into()), Some("d"));
    }

    #[test]
    fn multi_db_scope_isolation_and_drop_cleanup() {
        let cache = HotCache::<ScopedCacheKey<String>, String>::new(Duration::from_secs(30), 64);

        let db_a = Arc::new(String::from("db-a"));
        let db_a_clone = Arc::clone(&db_a);
        let db_b = Arc::new(String::from("db-b"));

        let scope_a1 = scope_id_for_arc(&db_a);
        let scope_a2 = scope_id_for_arc(&db_a_clone);
        let scope_b = scope_id_for_arc(&db_b);

        assert_eq!(scope_a1, scope_a2, "clones of the same Arc share a scope ID");
        assert_ne!(scope_a1, scope_b, "distinct Arcs get isolated scope IDs");

        cache.insert_scoped(scope_a1, "user-1", "all".into(), "from-db-a".into());
        cache.insert_scoped(scope_b, "user-1", "all".into(), "from-db-b".into());

        assert_eq!(
            cache.get_scoped(scope_a2, "user-1", "all".into()).as_deref(),
            Some("from-db-a")
        );
        assert_eq!(
            cache.get_scoped(scope_b, "user-1", "all".into()).as_deref(),
            Some("from-db-b")
        );

        // Invalidating user-1 in DB A must never affect user-1 in DB B.
        cache.invalidate_user(scope_a1, "user-1");
        assert_eq!(cache.get_scoped(scope_a1, "user-1", "all".into()), None);
        assert_eq!(
            cache.get_scoped(scope_b, "user-1", "all".into()).as_deref(),
            Some("from-db-b")
        );

        // Dropping db_a and allocating a fresh db_c yields a brand new scope ID (no ABA reuse).
        drop(db_a_clone);
        drop(db_a);
        let db_c = Arc::new(String::from("db-c"));
        let scope_c = scope_id_for_arc(&db_c);
        assert_ne!(scope_c, scope_a1);
        assert_ne!(scope_c, scope_b);
        assert_eq!(cache.get_scoped(scope_c, "user-1", "all".into()), None);
    }

    #[test]
    fn concurrent_reads_writes_and_invalidations_are_thread_safe() {
        let cache = Arc::new(HotCache::<ScopedCacheKey<String>, usize>::new(
            Duration::from_secs(5),
            64,
        ));
        let mut handles = Vec::new();
        for t in 0..8usize {
            let c = Arc::clone(&cache);
            handles.push(thread::spawn(move || {
                for i in 0..100usize {
                    let user = format!("u-{}", i % 4);
                    let filter = format!("f-{}", (t + i) % 8);
                    c.insert_scoped(1, user.clone(), filter.clone(), i);
                    let _ = c.get_scoped(1, &user, filter);
                    if i % 10 == 0 {
                        c.invalidate_user(1, &user);
                    }
                }
            }));
        }
        for h in handles {
            h.join().unwrap();
        }
        assert!(cache.len() <= 64);
    }
}
