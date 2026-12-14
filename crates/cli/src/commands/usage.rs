use std::time::Duration;

use offdesk_protocol::{MachineModelUsageSnapshot, ProviderModelUsage, RunAgent};

use crate::client::HubClient;
use crate::CliError;

pub async fn run(
    client: &HubClient,
    refresh: bool,
    all: bool,
    json: bool,
) -> Result<(), CliError> {
    if refresh {
        let _ = client.refresh_machines_usage().await;
        tokio::time::sleep(Duration::from_millis(2500)).await;
    }

    let mut snapshots = client.machines_usage().await?;
    if !all {
        snapshots.retain(|s| s.online);
    }

    if json {
        super::out_line(&super::json_pretty(&snapshots)?);
        return Ok(());
    }

    if snapshots.is_empty() {
        super::out_line(if all {
            "(no machines registered)"
        } else {
            "(no machines online)"
        });
        return Ok(());
    }

    for (idx, snap) in snapshots.iter().enumerate() {
        if idx > 0 {
            super::out_line("");
        }
        print_machine(snap);
    }
    Ok(())
}

fn print_machine(snap: &MachineModelUsageSnapshot) {
    let status = if snap.online { "online" } else { "offline" };
    let ver = snap
        .node_version
        .as_deref()
        .map(|v| format!(" · v{v}"))
        .unwrap_or_default();
    super::out_line(&format!("{} ({status}{ver})", snap.machine_name));

    let Some(usage) = &snap.usage else {
        if snap.online {
            super::out_line("  (no usage reported yet — upgrade offdesk-node or run with --refresh)");
        } else {
            super::out_line("  (offline)");
        }
        return;
    };

    if usage.providers.is_empty() {
        super::out_line("  (no supported coding agents logged in)");
        return;
    }

    for provider in &usage.providers {
        super::out_line(&format_provider_line(provider));
    }
}

fn format_provider_line(provider: &ProviderModelUsage) -> String {
    let name = match provider.agent {
        RunAgent::Claude => "Claude Code",
        RunAgent::Codex => "Codex",
        RunAgent::Antigravity => "Antigravity",
        RunAgent::Other => "Other",
    };

    let meta = match (&provider.account, &provider.plan) {
        (Some(acct), Some(plan)) => format!("{acct} ({plan})"),
        (Some(acct), None) => acct.clone(),
        (None, Some(plan)) => plan.clone(),
        (None, None) => String::new(),
    };

    let mut parts: Vec<String> = provider
        .buckets
        .iter()
        .map(|b| format!("{} {:.0}%", b.label, b.remaining_percent))
        .collect();

    if let Some(credits) = &provider.credits_balance {
        parts.push(format!("Credits {credits}"));
    }
    if parts.is_empty() {
        if let Some(err) = &provider.error {
            parts.push(err.clone());
        } else {
            parts.push("no quota data".to_string());
        }
    }

    let summary = parts.join("  ·  ");
    if meta.is_empty() {
        format!("  {name:<12}  {summary}")
    } else {
        format!("  {name:<12}  {summary}   [{meta}]")
    }
}
