//! The phone's one route decision. Cold start, a dropped session, the app
//! coming to the front and a network change all go through `choose_route` (or,
//! on a relay, `connect_lan`); `secure.rs` only connects, checks that nothing
//! changed meanwhile, and swaps sessions.
//!
//! Rules:
//! - Whether the phone shares a network with the Hub is read from addresses,
//!   not from a race: for each LAN route, a UDP socket is "connected" to the
//!   Hub's address and its `local_addr()` says which address the phone would
//!   send from. That sends no packet and needs no permission.
//! - Same network (see `reach_of_ip`): only the LAN routes are tried, for
//!   `LAN_CONNECT_WAIT`; the relays only if none of them connects.
//! - Otherwise every remote route (and every Tailscale address, which may be
//!   reachable from anywhere) is tried at once and the first to connect, the
//!   fastest, wins. LAN routes on another network are a last resort, for a
//!   Hub with no relay or a network wider than the rule below.
//! - Network changes are read the same way, every `NETWORK_POLL` while the app
//!   is in front (`Fingerprint`, `Watch`).
use offdesk_secure::routes::{Route, RouteKind};
use std::{
    future::Future,
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, UdpSocket},
    pin::Pin,
    time::Duration,
};

/// How long the LAN routes have, on the Hub's network, before a relay is
/// tried. Opening a session is four round trips, at 50–120 ms each on a
/// phone's Wi-Fi; this leaves room for a Wi-Fi waking from power saving.
pub const LAN_CONNECT_WAIT: Duration = Duration::from_secs(2);
/// How long a relay (or a Tailscale address) has to connect.
pub const REMOTE_CONNECT_WAIT: Duration = Duration::from_secs(8);
/// How often the phone's own addresses are read while the app is in front.
pub const NETWORK_POLL: Duration = Duration::from_secs(3);
/// After a failed move from a relay to the LAN, the next try waits this long,
/// doubling up to `UPGRADE_BACKOFF_MAX`. A network change starts over.
const UPGRADE_BACKOFF: Duration = Duration::from_secs(15);
const UPGRADE_BACKOFF_MAX: Duration = Duration::from_secs(300);
/// Resolving a `.local` or `.ts.net` name never holds up a choice longer.
const RESOLVE_WAIT: Duration = Duration::from_millis(800);

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;
pub type Attempt<'a, C> = BoxFuture<'a, Result<C, String>>;

/// The phone's view of its own network. Injected so tests choose the answers.
pub trait Network: Send + Sync {
    /// The address this phone would send from to reach `target`, or None when
    /// there is no route. Must not send anything.
    fn source_toward(&self, target: SocketAddr) -> Option<IpAddr>;
    /// The addresses a host name stands for; empty when it doesn't resolve.
    fn resolve<'a>(&'a self, host: &'a str, port: u16) -> BoxFuture<'a, Vec<IpAddr>>;
}

/// The operating system's answers.
pub struct SystemNetwork;
impl Network for SystemNetwork {
    fn source_toward(&self, target: SocketAddr) -> Option<IpAddr> {
        // connect() on a UDP socket only picks a route and a source address.
        let any: SocketAddr = match target {
            SocketAddr::V4(_) => (Ipv4Addr::UNSPECIFIED, 0).into(),
            SocketAddr::V6(_) => (Ipv6Addr::UNSPECIFIED, 0).into(),
        };
        let socket = UdpSocket::bind(any).ok()?;
        socket.connect(target).ok()?;
        let ip = socket.local_addr().ok()?.ip();
        (!ip.is_unspecified()).then_some(ip)
    }
    fn resolve<'a>(&'a self, host: &'a str, port: u16) -> BoxFuture<'a, Vec<IpAddr>> {
        Box::pin(async move {
            match tokio::time::timeout(RESOLVE_WAIT, tokio::net::lookup_host((host, port))).await {
                Ok(Ok(addresses)) => addresses.map(|a| a.ip()).collect(),
                _ => Vec::new(),
            }
        })
    }
}

/// How a saved route relates to the network the phone is on now. Ordered from
/// least to most direct.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Reach {
    /// A LAN route on a network the phone is not on (or a name that doesn't
    /// resolve): tried only when nothing else connects.
    OtherNetwork,
    /// A relay.
    Remote,
    /// A Tailscale address: reachable from anywhere the tailnet is, so it races
    /// the relays.
    Maybe,
    /// A LAN route on the phone's own network.
    SameNetwork,
}

fn is_tailscale(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    o[0] == 100 && (o[1] & 0xc0) == 64
}

/// The same-network rule, for a Hub at `ip`:
/// - loopback: same network (a simulator, or the Hub's own machine);
/// - Tailscale (100.64.0.0/10): `Maybe`;
/// - private or link-local IPv4: same network when the address the phone would
///   send from to reach it is IPv4 and in the same /24;
/// - unique-local or link-local IPv6: same network when that address is in the
///   same /64;
/// - anything else: another network.
///
/// A LAN wider than /24 (a /16 office network, say) reads as another network:
/// its routes are then tried after the relays, not before.
pub fn reach_of_ip(net: &dyn Network, ip: IpAddr, port: u16) -> Reach {
    let source = || net.source_toward(SocketAddr::new(ip, port));
    match ip {
        IpAddr::V4(v4) if v4.is_loopback() => Reach::SameNetwork,
        IpAddr::V4(v4) if is_tailscale(v4) => Reach::Maybe,
        IpAddr::V4(v4) if v4.is_private() || v4.is_link_local() => match source() {
            Some(IpAddr::V4(mine)) if mine.octets()[..3] == v4.octets()[..3] => Reach::SameNetwork,
            _ => Reach::OtherNetwork,
        },
        IpAddr::V6(v6) if v6.is_loopback() => Reach::SameNetwork,
        IpAddr::V6(v6) if v6.is_unique_local() || v6.is_unicast_link_local() => match source() {
            Some(IpAddr::V6(mine)) if mine.segments()[..4] == v6.segments()[..4] => {
                Reach::SameNetwork
            }
            _ => Reach::OtherNetwork,
        },
        _ => Reach::OtherNetwork,
    }
}

enum Host {
    Ip(IpAddr),
    Name(String),
}

/// A route's host and port. Reads the URL `Route` already validated; builds none.
fn host_and_port(route: &Route) -> Option<(Host, u16)> {
    let url = tauri::Url::parse(&route.hub_url).ok()?;
    let port = url.port_or_known_default()?;
    let host = url.host_str()?;
    let host = match host.trim_matches(['[', ']']).parse::<IpAddr>() {
        Ok(ip) => Host::Ip(ip),
        Err(_) => Host::Name(host.to_string()),
    };
    Some((host, port))
}

/// Where a route stands from here. Which routes are LAN routes at all comes
/// from `Route::from_url`; this only places the LAN ones.
/// `resolve_names: false` places a route given by name as on another network
/// without asking: the periodic check must not send mDNS or DNS queries.
pub async fn classify(net: &dyn Network, route: &Route, resolve_names: bool) -> Reach {
    if route.kind == RouteKind::Remote {
        return Reach::Remote;
    }
    let Some((host, port)) = host_and_port(route) else {
        return Reach::OtherNetwork;
    };
    match host {
        Host::Ip(ip) => reach_of_ip(net, ip, port),
        // `.local`, `.ts.net`, localhost: a name that doesn't resolve here is
        // on another network.
        Host::Name(_) if !resolve_names => Reach::OtherNetwork,
        Host::Name(name) => net
            .resolve(&name, port)
            .await
            .into_iter()
            .map(|ip| reach_of_ip(net, ip, port))
            .max()
            .unwrap_or(Reach::OtherNetwork),
    }
}

pub async fn classify_all(net: &dyn Network, routes: &[Route], resolve_names: bool) -> Vec<Reach> {
    futures::future::join_all(
        routes
            .iter()
            .map(|route| classify(net, route, resolve_names)),
    )
    .await
}

/// The first attempt to connect, each within its own wait. Attempts still
/// running are dropped. On failure: each attempt's index and error.
async fn first_ok<'a, C>(
    attempts: Vec<(usize, Duration, Attempt<'a, C>)>,
) -> Result<(usize, C), Vec<(usize, String)>> {
    use futures::stream::{FuturesUnordered, StreamExt};
    let mut pending: FuturesUnordered<_> = attempts
        .into_iter()
        .map(|(index, wait, attempt)| async move {
            let result = tokio::time::timeout(wait, attempt)
                .await
                .unwrap_or_else(|_| {
                    Err(
                        "This connection is not reachable. Check your network and try again."
                            .into(),
                    )
                });
            (index, result)
        })
        .collect();
    let mut errors = Vec::new();
    while let Some((index, result)) = pending.next().await {
        match result {
            Ok(client) => return Ok((index, client)),
            Err(error) => errors.push((index, error)),
        }
    }
    Err(errors)
}

fn stage<'a, C>(
    reaches: &[Reach],
    take: impl Fn(Reach) -> Option<Duration>,
    connect: &mut impl FnMut(usize) -> Attempt<'a, C>,
) -> Vec<(usize, Duration, Attempt<'a, C>)> {
    reaches
        .iter()
        .enumerate()
        .filter_map(|(index, reach)| take(*reach).map(|wait| (index, wait, connect(index))))
        .collect()
}

/// The one route decision (see the module notes). `reaches[i]` places route
/// `i`; `connect(i)` opens a session on it. Returns the route used, or every
/// error.
pub async fn choose_route<'a, C>(
    reaches: &[Reach],
    mut connect: impl FnMut(usize) -> Attempt<'a, C>,
) -> Result<(usize, C), Vec<(usize, String)>> {
    let mut errors = Vec::new();
    let stages: [fn(Reach) -> Option<Duration>; 3] = [
        |reach| (reach == Reach::SameNetwork).then_some(LAN_CONNECT_WAIT),
        |reach| matches!(reach, Reach::Remote | Reach::Maybe).then_some(REMOTE_CONNECT_WAIT),
        |reach| (reach == Reach::OtherNetwork).then_some(LAN_CONNECT_WAIT),
    ];
    for take in stages {
        let attempts = stage(reaches, take, &mut connect);
        if attempts.is_empty() {
            continue;
        }
        match first_ok(attempts).await {
            Ok(won) => return Ok(won),
            Err(failed) => errors.extend(failed),
        }
    }
    Err(errors)
}

/// A move from a relay to the LAN: only the LAN routes on the phone's own
/// network, and nothing else when they don't connect.
pub async fn connect_lan<'a, C>(
    reaches: &[Reach],
    mut connect: impl FnMut(usize) -> Attempt<'a, C>,
) -> Option<(usize, C)> {
    let attempts = stage(
        reaches,
        |reach| (reach == Reach::SameNetwork).then_some(LAN_CONNECT_WAIT),
        &mut connect,
    );
    if attempts.is_empty() {
        return None;
    }
    first_ok(attempts).await.ok()
}

/// What the phone's addresses look like now: the address it would send from
/// toward the internet over IPv4, and over IPv6 cut to its /64 so a rotating
/// privacy address isn't a change. Joining another Wi-Fi, moving between Wi-Fi
/// and mobile data, coming home or losing the network changes it. It depends on
/// the phone alone, so neither another Hub nor a refreshed route list reads as
/// a change. Reads only; sends nothing.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Fingerprint([Option<IpAddr>; 2]);

fn prefix(ip: IpAddr) -> IpAddr {
    match ip {
        IpAddr::V6(v6) => {
            let s = v6.segments();
            IpAddr::V6(Ipv6Addr::new(s[0], s[1], s[2], s[3], 0, 0, 0, 0))
        }
        v4 => v4,
    }
}

pub fn fingerprint(net: &dyn Network) -> Fingerprint {
    // Public resolvers, used only to pick a route: nothing is sent to them.
    let v4: SocketAddr = (Ipv4Addr::new(8, 8, 8, 8), 53).into();
    let v6: SocketAddr = (
        Ipv6Addr::new(0x2001, 0x4860, 0x4860, 0, 0, 0, 0, 0x8888),
        53,
    )
        .into();
    Fingerprint([v4, v6].map(|target| net.source_toward(target).map(prefix)))
}

/// What to do with the session, from `Watch::decide`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Move {
    Stay,
    /// No session is open: open one (through `choose_route`).
    Connect,
    /// On a relay with the Hub's LAN at hand: try `connect_lan`, and keep the
    /// relay when it doesn't connect.
    Upgrade,
    /// The network changed: choose again from every route.
    Choose,
}

/// The router's memory between checks: the addresses it last acted on, a route
/// picked by hand, and when to try the LAN again from a relay.
#[derive(Debug)]
pub struct Watch<I> {
    last: Option<Fingerprint>,
    /// A route picked by hand stays until the network changes.
    pinned: bool,
    next_upgrade: Option<I>,
    backoff: Option<Duration>,
}

impl<I: Copy + PartialOrd + std::ops::Add<Duration, Output = I>> Default for Watch<I> {
    fn default() -> Self {
        Self::new()
    }
}

impl<I: Copy + PartialOrd + std::ops::Add<Duration, Output = I>> Watch<I> {
    pub fn new() -> Self {
        Self {
            last: None,
            pinned: false,
            next_upgrade: None,
            backoff: None,
        }
    }
    /// Whether `now` differs from the addresses last acted on. The first
    /// reading is not a change: a session opened on it is already right.
    pub fn changed(&self, now: &Fingerprint) -> bool {
        self.last.as_ref().is_some_and(|last| last != now)
    }
    /// The router acted on (or connected on) these addresses. A new network
    /// ends a pin and the upgrade backoff.
    pub fn settle(&mut self, now: Fingerprint) {
        if self.last.as_ref() != Some(&now) {
            if self.last.is_some() {
                self.pinned = false;
            }
            self.next_upgrade = None;
            self.backoff = None;
        }
        self.last = Some(now);
    }
    /// Someone picked the route by hand, on these addresses.
    pub fn pin(&mut self, now: Fingerprint) {
        self.last = Some(now);
        self.pinned = true;
    }
    pub fn unpin(&mut self) {
        self.pinned = false;
    }
    pub fn pinned(&self) -> bool {
        self.pinned
    }
    /// `current`: where the open session is, None without one. `lan_here`:
    /// whether any route is on this network. `asked`: the app just came to the
    /// front, which skips the upgrade backoff.
    pub fn decide(
        &self,
        current: Option<Reach>,
        lan_here: bool,
        changed: bool,
        asked: bool,
        now: I,
    ) -> Move {
        let Some(current) = current else {
            return Move::Connect;
        };
        if self.pinned && !changed {
            return Move::Stay;
        }
        if current == Reach::SameNetwork {
            return Move::Stay;
        }
        if changed {
            return Move::Choose;
        }
        let due = asked || self.next_upgrade.is_none_or(|at| now >= at);
        if lan_here && due {
            Move::Upgrade
        } else {
            Move::Stay
        }
    }
    pub fn upgrade_failed(&mut self, now: I) {
        let wait = self
            .backoff
            .map_or(UPGRADE_BACKOFF, |b| (b * 2).min(UPGRADE_BACKOFF_MAX));
        self.backoff = Some(wait);
        self.next_upgrade = Some(now + wait);
    }
}

/// An open session as the swap rules see it.
pub trait Session {
    fn is_open(&self) -> bool;
    /// Nothing queued or half sent (an upload, a paste).
    fn idle(&self) -> bool;
    fn same_session(&self, other: &Self) -> bool;
    fn close(&self);
}

/// Put `new` in place of the session that was open when the move started
/// (`seen`), closing the old one only now that the new one is open. Refused,
/// handing `new` back to be closed, when the Hub or its address changed
/// meanwhile, another session took its place, or the old one is sending.
pub fn swap_in<S: Session>(
    slot: &mut Option<S>,
    seen: Option<&S>,
    new: S,
    hub_unchanged: bool,
) -> Result<(), S> {
    if !hub_unchanged {
        return Err(new);
    }
    // An open session must be the one the move started from, and quiet. One
    // that is closed or gone (it died while the new one opened) just goes.
    if let Some(current) = slot.as_ref().filter(|current| current.is_open()) {
        if !seen.is_some_and(|seen| current.same_session(seen)) || !current.idle() {
            return Err(new);
        }
    }
    if let Some(previous) = slot.replace(new) {
        previous.close();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        collections::HashMap,
        sync::{Arc, Mutex},
    };
    use tokio::time::Instant;

    /// Answers chosen by the test: the phone's address toward each target
    /// address, and which names resolve.
    #[derive(Default)]
    struct FakeNetwork {
        sources: Mutex<HashMap<IpAddr, IpAddr>>,
        names: HashMap<String, Vec<IpAddr>>,
        default_source: Mutex<Option<IpAddr>>,
    }
    impl FakeNetwork {
        /// A phone at `mine`, which every target address is reached from.
        fn at(mine: &str) -> Self {
            let net = Self::default();
            net.move_to(mine);
            net
        }
        fn move_to(&self, mine: &str) {
            *self.default_source.lock().unwrap() = Some(mine.parse().unwrap());
        }
        fn offline(&self) {
            *self.default_source.lock().unwrap() = None;
        }
    }
    impl Network for FakeNetwork {
        fn source_toward(&self, target: SocketAddr) -> Option<IpAddr> {
            let specific = self.sources.lock().unwrap().get(&target.ip()).copied();
            let default = *self.default_source.lock().unwrap();
            specific
                .or(default)
                .filter(|mine| mine.is_ipv4() == target.is_ipv4())
        }
        fn resolve<'a>(&'a self, host: &'a str, _port: u16) -> BoxFuture<'a, Vec<IpAddr>> {
            let found = self.names.get(host).cloned().unwrap_or_default();
            Box::pin(async move { found })
        }
    }

    fn route(url: &str) -> Route {
        Route::from_url(url).unwrap()
    }
    const LAN: &str = "http://192.168.1.20:4317";
    const RELAY_HK: &str = "https://ryanz.hk.relay.offdesk.cloud";
    const RELAY_KR: &str = "https://ryanz.kr.relay.offdesk.cloud";
    const TAILSCALE: &str = "http://100.88.12.34:4317";

    /// Fake sessions: each route connects as its own name after `ms`, or
    /// fails then. Records which routes were tried.
    #[derive(Clone)]
    struct Plan {
        outcomes: Vec<(u64, bool)>,
        tried: Arc<Mutex<Vec<usize>>>,
    }
    impl Plan {
        fn new(outcomes: &[(u64, bool)]) -> Self {
            Self {
                outcomes: outcomes.to_vec(),
                tried: Arc::default(),
            }
        }
        fn connect(&self) -> impl FnMut(usize) -> Attempt<'static, usize> + '_ {
            move |index| {
                self.tried.lock().unwrap().push(index);
                let (ms, ok) = self.outcomes[index];
                Box::pin(async move {
                    tokio::time::sleep(Duration::from_millis(ms)).await;
                    if ok {
                        Ok(index)
                    } else {
                        Err(format!("route {index} unreachable"))
                    }
                })
            }
        }
        fn tried(&self) -> Vec<usize> {
            let mut tried = self.tried.lock().unwrap().clone();
            tried.sort_unstable();
            tried
        }
    }

    async fn choose(
        net: &FakeNetwork,
        urls: &[&str],
        outcomes: &[(u64, bool)],
    ) -> (Result<usize, Vec<(usize, String)>>, Vec<usize>, u128) {
        let routes: Vec<Route> = urls.iter().map(|u| route(u)).collect();
        let reaches = classify_all(net, &routes, true).await;
        let plan = Plan::new(outcomes);
        let started = Instant::now();
        let won = choose_route(&reaches, plan.connect()).await;
        (
            won.map(|(index, _)| index),
            plan.tried(),
            started.elapsed().as_millis(),
        )
    }

    #[tokio::test]
    async fn the_same_network_rule_reads_the_phones_own_address() {
        let home = FakeNetwork::at("192.168.1.57");
        assert_eq!(classify(&home, &route(LAN), true).await, Reach::SameNetwork);
        assert_eq!(classify(&home, &route(RELAY_HK), true).await, Reach::Remote);
        assert_eq!(classify(&home, &route(TAILSCALE), true).await, Reach::Maybe);
        assert_eq!(
            classify(&home, &route("http://127.0.0.1:4317"), true).await,
            Reach::SameNetwork
        );
        // Another /24, mobile data, no network at all.
        for away in ["192.168.2.57", "10.88.1.4"] {
            let net = FakeNetwork::at(away);
            assert_eq!(classify(&net, &route(LAN), true).await, Reach::OtherNetwork);
        }
        let offline = FakeNetwork::default();
        assert_eq!(
            classify(&offline, &route(LAN), true).await,
            Reach::OtherNetwork
        );
        // IPv6 unique-local: the same /64.
        let v6 = FakeNetwork::at("fd12:3456:789a:1::57");
        assert_eq!(
            classify(&v6, &route("http://[fd12:3456:789a:1::20]:4317"), true).await,
            Reach::SameNetwork
        );
        assert_eq!(
            classify(&v6, &route("http://[fd12:3456:789a:2::20]:4317"), true).await,
            Reach::OtherNetwork
        );
    }

    #[tokio::test]
    async fn host_names_count_only_when_they_resolve() {
        let mut net = FakeNetwork::at("192.168.1.57");
        net.names
            .insert("studio.local".into(), vec!["192.168.1.20".parse().unwrap()]);
        net.names.insert(
            "studio.tail1234.ts.net".into(),
            vec!["100.88.12.34".parse().unwrap()],
        );
        assert_eq!(
            classify(&net, &route("http://studio.local:4317"), true).await,
            Reach::SameNetwork
        );
        assert_eq!(
            classify(&net, &route("https://studio.tail1234.ts.net"), true).await,
            Reach::Maybe
        );
        assert_eq!(
            classify(&net, &route("http://gone.local:4317"), true).await,
            Reach::OtherNetwork
        );
        assert_eq!(
            classify(&net, &route("https://other.tail9.ts.net"), true).await,
            Reach::OtherNetwork
        );
        // The periodic check never asks.
        assert_eq!(
            classify(&net, &route("http://studio.local:4317"), false).await,
            Reach::OtherNetwork
        );
    }

    #[tokio::test(start_paused = true)]
    async fn on_the_same_network_the_lan_wins_even_when_a_relay_is_faster() {
        let home = FakeNetwork::at("192.168.1.57");
        // Four round trips over a phone's Wi-Fi: 480 ms. The relay would take 60.
        let (won, tried, took) = choose(&home, &[LAN, RELAY_HK], &[(480, true), (60, true)]).await;
        assert_eq!(won.unwrap(), 0);
        assert_eq!(tried, [0], "the relay is not even opened");
        assert_eq!(took, 480);
    }

    #[tokio::test(start_paused = true)]
    async fn on_the_same_network_a_lan_that_does_not_connect_falls_back_to_the_relays() {
        let home = FakeNetwork::at("192.168.1.57");
        // Silent LAN (a sleeping Hub, AP isolation): the relays after the full wait.
        let (won, tried, took) = choose(
            &home,
            &[LAN, RELAY_HK, RELAY_KR],
            &[(60_000, true), (90, true), (40, true)],
        )
        .await;
        assert_eq!(won.unwrap(), 2, "the faster relay");
        assert_eq!(tried, [0, 1, 2]);
        assert_eq!(took, LAN_CONNECT_WAIT.as_millis() + 40);
        // A LAN that refuses at once doesn't hold the relays up.
        let (won, _, took) = choose(&home, &[LAN, RELAY_HK], &[(30, false), (90, true)]).await;
        assert_eq!(won.unwrap(), 1);
        assert_eq!(took, 30 + 90);
    }

    #[tokio::test(start_paused = true)]
    async fn on_another_network_the_relays_go_first_without_waiting_for_the_lan() {
        let away = FakeNetwork::at("10.88.1.4");
        let (won, tried, took) = choose(
            &away,
            &[LAN, RELAY_HK, RELAY_KR, TAILSCALE],
            &[(5, true), (90, true), (40, true), (300, true)],
        )
        .await;
        assert_eq!(won.unwrap(), 2);
        assert_eq!(tried, [1, 2, 3], "the LAN is not tried");
        assert_eq!(took, 40);
        // Tailscale races the relays, and wins when it is faster.
        let (won, _, _) = choose(
            &away,
            &[LAN, RELAY_HK, TAILSCALE],
            &[(5, true), (90, true), (30, true)],
        )
        .await;
        assert_eq!(won.unwrap(), 2);
    }

    #[tokio::test(start_paused = true)]
    async fn lan_routes_on_another_network_are_a_last_resort() {
        // A /16 office network reads as another network; with no relay its LAN is still used.
        let office = FakeNetwork::at("10.0.9.4");
        let lan = "http://10.0.1.5:4317";
        let (won, tried, _) = choose(&office, &[lan], &[(120, true)]).await;
        assert_eq!(won.unwrap(), 0);
        assert_eq!(tried, [0]);
        // And after relays that fail; every error is reported.
        let (won, tried, _) =
            choose(&office, &[lan, RELAY_HK], &[(60_000, true), (50, false)]).await;
        assert_eq!(tried, [0, 1]);
        let errors = won.unwrap_err();
        assert_eq!(
            errors.iter().map(|(index, _)| *index).collect::<Vec<_>>(),
            [1, 0]
        );
    }

    #[tokio::test(start_paused = true)]
    async fn moving_from_a_relay_tries_only_the_lan_here() {
        let home = FakeNetwork::at("192.168.1.57");
        let routes = [
            route(RELAY_HK),
            route(LAN),
            route("http://192.168.5.9:4317"),
        ];
        let reaches = classify_all(&home, &routes, true).await;
        let plan = Plan::new(&[(10, true), (480, true), (10, true)]);
        let won = connect_lan(&reaches, plan.connect()).await;
        assert_eq!(won.map(|(index, _)| index), Some(1));
        assert_eq!(plan.tried(), [1]);
        // Nothing here: nothing tried.
        let away = FakeNetwork::at("10.88.1.4");
        let reaches = classify_all(&away, &routes, true).await;
        let plan = Plan::new(&[(10, true), (10, true), (10, true)]);
        assert!(connect_lan(&reaches, plan.connect()).await.is_none());
        assert!(plan.tried().is_empty());
    }

    #[test]
    fn a_change_of_address_makes_the_router_choose_again() {
        let net = FakeNetwork::at("192.168.1.57");
        let mut watch: Watch<Instant> = Watch::new();
        let now = Instant::now();
        let home = fingerprint(&net);
        // The first reading is where the session was opened: not a change.
        assert!(!watch.changed(&home));
        watch.settle(home.clone());
        assert_eq!(fingerprint(&net), home, "a steady network reads the same");
        assert_eq!(
            watch.decide(Some(Reach::SameNetwork), true, false, false, now),
            Move::Stay
        );
        // Wi-Fi → mobile data: the LAN session must go.
        net.move_to("10.88.1.4");
        let cellular = fingerprint(&net);
        assert!(watch.changed(&cellular));
        assert_eq!(
            watch.decide(Some(Reach::OtherNetwork), false, true, false, now),
            Move::Choose
        );
        watch.settle(cellular.clone());
        assert!(!watch.changed(&cellular));
        // Losing the network is a change too, and so is coming home.
        net.offline();
        assert!(watch.changed(&fingerprint(&net)));
        net.move_to("192.168.1.57");
        assert!(watch.changed(&fingerprint(&net)));
        assert_eq!(
            watch.decide(Some(Reach::Remote), true, true, false, now),
            Move::Choose
        );
        // No session at all: open one.
        assert_eq!(watch.decide(None, true, false, false, now), Move::Connect);
    }

    #[test]
    fn a_rotating_ipv6_privacy_address_is_not_a_change() {
        let net = FakeNetwork::default();
        net.move_to("2408:8207:1:2:aaaa::1");
        let before = fingerprint(&net);
        net.move_to("2408:8207:1:2:bbbb::7");
        assert_eq!(fingerprint(&net), before);
    }

    #[test]
    fn on_a_relay_at_home_the_lan_is_retried_with_backoff() {
        let mut watch: Watch<Instant> = Watch::new();
        let start = Instant::now();
        let at = |s: u64| start + Duration::from_secs(s);
        assert_eq!(
            watch.decide(Some(Reach::Remote), true, false, false, at(0)),
            Move::Upgrade
        );
        watch.upgrade_failed(at(0));
        assert_eq!(
            watch.decide(Some(Reach::Remote), true, false, false, at(3)),
            Move::Stay
        );
        // Coming to the front tries again at once.
        assert_eq!(
            watch.decide(Some(Reach::Remote), true, false, true, at(3)),
            Move::Upgrade
        );
        assert_eq!(
            watch.decide(Some(Reach::Remote), true, false, false, at(15)),
            Move::Upgrade
        );
        watch.upgrade_failed(at(15));
        assert_eq!(
            watch.decide(Some(Reach::Remote), true, false, false, at(30)),
            Move::Stay
        );
        assert_eq!(
            watch.decide(Some(Reach::Remote), true, false, false, at(45)),
            Move::Upgrade
        );
        // No LAN on this network: nothing to try.
        assert_eq!(
            Watch::<Instant>::new().decide(Some(Reach::Remote), false, false, false, at(0)),
            Move::Stay
        );
    }

    #[test]
    fn a_route_picked_by_hand_stays_until_the_network_changes() {
        let net = FakeNetwork::at("192.168.1.57");
        let mut watch: Watch<Instant> = Watch::new();
        let now = Instant::now();
        // At home, someone picks the relay.
        watch.pin(fingerprint(&net));
        assert!(watch.pinned());
        assert_eq!(
            watch.decide(Some(Reach::Remote), true, false, true, now),
            Move::Stay
        );
        watch.settle(fingerprint(&net));
        assert!(watch.pinned(), "the same network keeps the pin");
        // Leaving home ends it.
        net.move_to("10.88.1.4");
        let away = fingerprint(&net);
        assert!(watch.changed(&away));
        assert_eq!(
            watch.decide(Some(Reach::Remote), false, true, false, now),
            Move::Choose
        );
        watch.settle(away);
        assert!(!watch.pinned());
    }

    #[derive(Clone)]
    struct FakeSession {
        id: u32,
        open: Arc<Mutex<bool>>,
        idle: bool,
    }
    impl FakeSession {
        fn new(id: u32, idle: bool) -> Self {
            Self {
                id,
                open: Arc::new(Mutex::new(true)),
                idle,
            }
        }
    }
    impl Session for FakeSession {
        fn is_open(&self) -> bool {
            *self.open.lock().unwrap()
        }
        fn idle(&self) -> bool {
            self.idle
        }
        fn same_session(&self, other: &Self) -> bool {
            self.id == other.id
        }
        fn close(&self) {
            *self.open.lock().unwrap() = false;
        }
    }

    #[test]
    fn the_old_session_closes_only_once_the_new_one_is_in_place() {
        let relay = FakeSession::new(1, true);
        let mut slot = Some(relay.clone());
        let lan = FakeSession::new(2, true);
        assert!(swap_in(&mut slot, Some(&relay), lan.clone(), true).is_ok());
        assert_eq!(slot.as_ref().unwrap().id, 2);
        assert!(!relay.is_open());
        assert!(lan.is_open());
        // A session that died meanwhile is simply replaced.
        let dead = FakeSession::new(3, true);
        dead.close();
        let mut slot = Some(dead.clone());
        assert!(swap_in(&mut slot, Some(&dead), FakeSession::new(4, true), true).is_ok());
        let mut empty = None;
        assert!(swap_in(&mut empty, None, FakeSession::new(5, true), true).is_ok());
    }

    #[test]
    fn no_switch_during_a_transfer_or_after_anything_changed() {
        // An upload is still being sent on the relay.
        let sending = FakeSession::new(1, false);
        let mut slot = Some(sending.clone());
        let refused = swap_in(&mut slot, Some(&sending), FakeSession::new(2, true), true);
        assert_eq!(refused.err().map(|s| s.id), Some(2));
        assert!(sending.is_open());
        assert_eq!(slot.as_ref().unwrap().id, 1);
        // Another session took its place meanwhile (a manual switch).
        let seen = FakeSession::new(1, true);
        let mut slot = Some(FakeSession::new(9, true));
        assert!(swap_in(&mut slot, Some(&seen), FakeSession::new(2, true), true).is_err());
        assert_eq!(slot.as_ref().unwrap().id, 9);
        // The Hub or its saved address changed.
        let mut slot = Some(seen.clone());
        assert!(swap_in(&mut slot, Some(&seen), FakeSession::new(2, true), false).is_err());
        assert!(seen.is_open());
        // A session opened by a request while nothing was open is kept.
        let mut slot = Some(FakeSession::new(7, true));
        assert!(swap_in(&mut slot, None, FakeSession::new(2, true), true).is_err());
    }
}
