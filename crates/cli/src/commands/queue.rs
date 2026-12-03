use clap::Subcommand;
use offdesk_protocol::TerminalQueueSnapshot;

use crate::client::HubClient;
use crate::commands::{json_pretty, out_line, resolve_terminal};
use crate::resolve::short_id;
use crate::CliError;

#[derive(Debug, Subcommand)]
pub enum QueueAction {
    /// Add a prompt to a terminal's queue
    Add {
        /// Terminal id or prefix
        terminal: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
        /// Prompt text to enqueue
        #[arg(required = true)]
        prompt: Vec<String>,
    },
    /// List queued prompts and pause state for a terminal
    Ls {
        /// Terminal id or prefix
        terminal: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Remove a queued prompt by id or prefix
    Rm {
        /// Terminal id or prefix
        terminal: String,
        /// Queue item id or prefix
        item: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Inject a steering prompt immediately without mutating the queue
    Steer {
        /// Terminal id or prefix
        terminal: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
        /// Steering prompt text
        #[arg(required = true)]
        prompt: Vec<String>,
    },
    /// Stop the active turn (Ctrl+C) and immediately run a queued prompt
    Jump {
        /// Terminal id or prefix
        terminal: String,
        /// Queue item id or prefix
        item: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Resume a paused prompt queue
    Resume {
        /// Terminal id or prefix
        terminal: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Discard all queued prompts and clear pause state
    Discard {
        /// Terminal id or prefix
        terminal: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
}

fn resolve_item_id(snapshot: &TerminalQueueSnapshot, query: &str) -> Result<String, CliError> {
    let matches: Vec<&str> = snapshot
        .items
        .iter()
        .map(|i| i.id.as_str())
        .filter(|id| *id == query || id.starts_with(query))
        .collect();
    match matches.as_slice() {
        [exact] => Ok((*exact).to_string()),
        [] => Err(CliError::Usage(format!("no queued prompt matching '{query}'"))),
        _ => Err(CliError::Usage(format!(
            "ambiguous queue item prefix '{query}'"
        ))),
    }
}

fn print_snapshot(snapshot: &TerminalQueueSnapshot, json: bool) -> Result<(), CliError> {
    if json {
        out_line(&json_pretty(snapshot)?);
        return Ok(());
    }
    let state = if snapshot.paused {
        match snapshot.pause_reason.as_deref() {
            Some(reason) => format!("PAUSED ({reason})"),
            None => "PAUSED".to_string(),
        }
    } else {
        "active".to_string()
    };
    out_line(&format!(
        "Queue for {} [{}] ({} queued)",
        short_id(&snapshot.terminal_id),
        state,
        snapshot.items.len()
    ));
    for (idx, item) in snapshot.items.iter().enumerate() {
        out_line(&format!(
            "  {}. [{}] {}",
            idx + 1,
            short_id(&item.id),
            item.body
        ));
    }
    Ok(())
}

pub async fn run(client: &HubClient, action: QueueAction) -> Result<(), CliError> {
    match action {
        QueueAction::Add {
            terminal,
            json,
            prompt,
        } => {
            let term = resolve_terminal(client, &terminal).await?;
            let body = prompt.join(" ");
            let snap = client.enqueue_prompt(&term.id, &body).await?;
            print_snapshot(&snap, json)
        }
        QueueAction::Ls { terminal, json } => {
            let term = resolve_terminal(client, &terminal).await?;
            let snap = client.get_prompt_queue(&term.id).await?;
            print_snapshot(&snap, json)
        }
        QueueAction::Rm {
            terminal,
            item,
            json,
        } => {
            let term = resolve_terminal(client, &terminal).await?;
            let current = client.get_prompt_queue(&term.id).await?;
            let item_id = resolve_item_id(&current, &item)?;
            let snap = client.remove_queued_prompt(&term.id, &item_id).await?;
            print_snapshot(&snap, json)
        }
        QueueAction::Steer {
            terminal,
            json,
            prompt,
        } => {
            let term = resolve_terminal(client, &terminal).await?;
            let body = prompt.join(" ");
            let snap = client.steer_prompt(&term.id, &body).await?;
            print_snapshot(&snap, json)
        }
        QueueAction::Jump {
            terminal,
            item,
            json,
        } => {
            let term = resolve_terminal(client, &terminal).await?;
            let current = client.get_prompt_queue(&term.id).await?;
            let item_id = resolve_item_id(&current, &item)?;
            let snap = client.jump_queued_prompt(&term.id, &item_id).await?;
            print_snapshot(&snap, json)
        }
        QueueAction::Resume { terminal, json } => {
            let term = resolve_terminal(client, &terminal).await?;
            let snap = client.resume_prompt_queue(&term.id).await?;
            print_snapshot(&snap, json)
        }
        QueueAction::Discard { terminal, json } => {
            let term = resolve_terminal(client, &terminal).await?;
            let snap = client.discard_prompt_queue(&term.id).await?;
            print_snapshot(&snap, json)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use clap::Parser;

    #[derive(Parser)]
    struct TestCli {
        #[command(subcommand)]
        action: QueueAction,
    }

    #[test]
    fn parses_all_queue_subcommands() {
        let add = TestCli::try_parse_from(["queue", "add", "t1", "run", "tests", "--json"]).unwrap();
        assert!(matches!(add.action, QueueAction::Add { json: true, .. }));

        let ls = TestCli::try_parse_from(["queue", "ls", "t1"]).unwrap();
        assert!(matches!(ls.action, QueueAction::Ls { json: false, .. }));

        let steer = TestCli::try_parse_from(["queue", "steer", "t1", "focus", "on", "db"]).unwrap();
        assert!(matches!(steer.action, QueueAction::Steer { .. }));

        let jump = TestCli::try_parse_from(["queue", "jump", "t1", "q123"]).unwrap();
        assert!(matches!(jump.action, QueueAction::Jump { .. }));

        let resume = TestCli::try_parse_from(["queue", "resume", "t1"]).unwrap();
        assert!(matches!(resume.action, QueueAction::Resume { .. }));

        let discard = TestCli::try_parse_from(["queue", "discard", "t1"]).unwrap();
        assert!(matches!(discard.action, QueueAction::Discard { .. }));
    }
}
