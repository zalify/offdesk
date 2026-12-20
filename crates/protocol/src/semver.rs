//! Semver precedence for release versions (`0.23.0`, `0.23.0-rc.1`), shared by
//! the hub's release check and the managed binaries' "never downgrade" rule.

use std::cmp::Ordering as Order;

/// Whether `candidate` is a newer release than `current`, by semver
/// precedence: a pre-release (`0.23.0-rc.1`) sorts before its release,
/// `rc.10` after `rc.9`, and `+build` metadata is ignored. Anything
/// unparseable is never newer, so a strange tag can't nag anyone.
pub fn is_newer(candidate: &str, current: &str) -> bool {
    match (parse(candidate), parse(current)) {
        (Some(candidate), Some(current)) => compare(&candidate, &current) == Order::Greater,
        _ => false,
    }
}

pub struct Version<'a> {
    core: (u64, u64, u64),
    pre: Vec<&'a str>,
}

pub fn parse(version: &str) -> Option<Version<'_>> {
    let version = version
        .split_once('+')
        .map_or(version, |(version, _build)| version);
    let (core, pre) = match version.split_once('-') {
        Some((core, pre)) => (core, pre.split('.').collect()),
        None => (version, Vec::new()),
    };
    let mut parts = core.split('.').map(|part| part.parse::<u64>().ok());
    let core = (parts.next()??, parts.next()??, parts.next()??);
    if parts.next().is_some() {
        return None;
    }
    Some(Version { core, pre })
}

fn compare(a: &Version, b: &Version) -> Order {
    a.core
        .cmp(&b.core)
        .then_with(|| match (a.pre.is_empty(), b.pre.is_empty()) {
            (true, true) => Order::Equal,
            (true, false) => Order::Greater,
            (false, true) => Order::Less,
            (false, false) => {
                for (x, y) in a.pre.iter().zip(&b.pre) {
                    let order = match (x.parse::<u64>(), y.parse::<u64>()) {
                        (Ok(x), Ok(y)) => x.cmp(&y),
                        (Ok(_), Err(_)) => Order::Less,
                        (Err(_), Ok(_)) => Order::Greater,
                        (Err(_), Err(_)) => x.cmp(y),
                    };
                    if order != Order::Equal {
                        return order;
                    }
                }
                a.pre.len().cmp(&b.pre.len())
            }
        })
}
