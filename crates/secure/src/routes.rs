//! Non-secret entry points for a single QR-pinned Hub identity.
use crate::pairing::{path_prefix, validate_origin};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RouteKind {
    Local,
    Remote,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Route {
    pub kind: RouteKind,
    pub hub_url: String,
}

impl Route {
    pub fn from_url(raw: &str) -> Result<Self, String> {
        let url = url::Url::parse(raw).map_err(|_| "Invalid connection address")?;
        // Reuse the pairing rules: an origin, or a relay's `/h/<id>` prefix; never
        // credentials or any other path.
        validate_origin(raw)?;
        let host = url.host_str().ok_or("Missing connection host")?;
        // Local or remote by the host alone: a path never makes an address local
        let local = host == "localhost"
            || host.ends_with(".local")
            || host.ends_with(".ts.net")
            || host
                .trim_matches(['[', ']'])
                .parse::<std::net::IpAddr>()
                .is_ok_and(|ip| match ip {
                    std::net::IpAddr::V4(ip) => {
                        let o = ip.octets();
                        let is_cgnat_tailscale = o[0] == 100 && (o[1] & 0xc0) == 64;
                        ip.is_private()
                            || ip.is_loopback()
                            || ip.is_link_local()
                            || is_cgnat_tailscale
                    }
                    std::net::IpAddr::V6(ip) => {
                        ip.is_loopback() || ip.is_unique_local() || ip.is_unicast_link_local()
                    }
                });
        Ok(Self {
            kind: if local {
                RouteKind::Local
            } else {
                RouteKind::Remote
            },
            // Origin plus prefix, without a trailing slash, so equal addresses compare equal
            hub_url: format!(
                "{}{}",
                url.origin().ascii_serialization(),
                path_prefix(&url)
            ),
        })
    }
}

/// Bound discovery and discard duplicate/invalid origins. Never accepts a key
/// from discovery: all routes must still prove the original QR-pinned identity.
pub fn normalize(routes: Vec<Route>, current: &str) -> Vec<Route> {
    let mut result = Vec::new();
    for raw in std::iter::once(current.to_string()).chain(routes.into_iter().map(|r| r.hub_url)) {
        if let Ok(route) = Route::from_url(&raw) {
            if !result.iter().any(|r: &Route| r.hub_url == route.hub_url) {
                result.push(route);
            }
        }
        if result.len() == 8 {
            break;
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_and_classifies_origins_without_trusting_advertised_labels() {
        assert_eq!(
            Route::from_url("http://192.168.1.2:4317/").unwrap().kind,
            RouteKind::Local
        );
        assert_eq!(
            Route::from_url("http://100.88.12.34:4317/").unwrap().kind,
            RouteKind::Local
        );
        assert_eq!(
            Route::from_url("https://nas.tail1234.ts.net/")
                .unwrap()
                .kind,
            RouteKind::Local
        );
        assert_eq!(
            Route::from_url("https://hub.example").unwrap().kind,
            RouteKind::Remote
        );
        assert!(Route::from_url("https://user:secret@hub.example").is_err());
        assert!(Route::from_url("https://hub.example/path").is_err());
        let routes = normalize(
            vec![Route {
                kind: RouteKind::Remote,
                hub_url: "http://192.168.1.2:4317/".into(),
            }],
            "http://192.168.1.2:4317",
        );
        assert_eq!(routes.len(), 1);
        assert_eq!(routes[0].kind, RouteKind::Local);
    }

    #[test]
    fn keeps_a_relay_prefix_and_classifies_by_host_only() {
        let id = "0b6f3c2e-8d4a-4f1e-9c7b-2a5d6e8f0a1b";
        let route = Route::from_url(&format!("https://HK.relay.offdesk.cloud:443/h/{id}")).unwrap();
        assert_eq!(route.kind, RouteKind::Remote);
        assert_eq!(
            route.hub_url,
            format!("https://hk.relay.offdesk.cloud/h/{id}")
        );
        // A prefix on a LAN or Tailscale host is still local
        let route = Route::from_url(&format!("http://192.168.1.2:4317/h/{id}")).unwrap();
        assert_eq!(route.kind, RouteKind::Local);
        assert_eq!(route.hub_url, format!("http://192.168.1.2:4317/h/{id}"));
        assert_eq!(
            Route::from_url(&format!("https://nas.tail1234.ts.net/h/{id}"))
                .unwrap()
                .kind,
            RouteKind::Local
        );
        for bad in [
            format!("https://hk.relay.offdesk.cloud/h/{id}/"),
            format!("https://hk.relay.offdesk.cloud/h/{id}/ws/secure"),
            format!("https://hk.relay.offdesk.cloud/h/{id}?token=x"),
            "https://hk.relay.offdesk.cloud/h/short".to_string(),
        ] {
            assert!(Route::from_url(&bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn normalize_counts_the_prefix_when_removing_duplicates() {
        let hk = "https://hk.relay.offdesk.cloud/h/0b6f3c2e-8d4a-4f1e-9c7b-2a5d6e8f0a1b";
        let other = "https://hk.relay.offdesk.cloud/h/11111111-2222-3333-4444-555555555555";
        let route = |hub_url: &str| Route {
            kind: RouteKind::Local,
            hub_url: hub_url.into(),
        };
        let routes = normalize(
            vec![
                route(hk),
                route("https://HK.relay.offdesk.cloud:443/h/0b6f3c2e-8d4a-4f1e-9c7b-2a5d6e8f0a1b"),
                route(other),
                route("https://hk.relay.offdesk.cloud"),
                route("https://hk.relay.offdesk.cloud/"),
                route(&format!("{hk}/ws/secure")),
            ],
            "https://ryanz.relay.offdesk.cloud",
        );
        let urls: Vec<_> = routes.iter().map(|r| r.hub_url.as_str()).collect();
        assert_eq!(
            urls,
            [
                "https://ryanz.relay.offdesk.cloud",
                hk,
                other,
                "https://hk.relay.offdesk.cloud"
            ]
        );
        // Kinds come from the host, never from what was advertised
        assert!(routes.iter().all(|r| r.kind == RouteKind::Remote));
    }
}
