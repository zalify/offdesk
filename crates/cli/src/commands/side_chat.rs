//! `offdesk chat`: the agent in a side chat (支线对话) looks after it. `title` names it in a
//! few words a phone's list row can show; `done` hands it back ("done, please check") with a
//! one-line result. Only the person confirms and closes it.

use clap::Subcommand;
use reqwest::Method;
use serde_json::{json, Value};

use super::terminal_bots::terminal_id_from_env;
use crate::client::HubClient;
use crate::CliError;

#[derive(Subcommand, Debug)]
pub enum ChatAction {
    /// Name this side chat by what it's for: at most 12 Chinese characters or 24 letters,
    /// no quotes or emoji (e.g. `offdesk chat title 查 OTA 失败原因`)
    Title {
        #[arg(required = true, num_args = 1..)]
        text: Vec<String>,
    },
    /// Say this side chat is done and hand it back to the user to confirm, with what it
    /// delivered in one line. The user closes it; this doesn't.
    Done {
        #[arg(required = true, num_args = 1..)]
        summary: Vec<String>,
    },
    /// Back to work after the user sent it back (or you handed it back too early)
    Reopen,
}

fn this_terminal() -> Result<String, CliError> {
    terminal_id_from_env().ok_or_else(|| {
        CliError::Usage(
            "`offdesk chat` must run inside the side chat's own terminal ($OFFDESK_TERMINAL_ID is not set)"
                .into(),
        )
    })
}

/// The request body for an action.
fn body(action: &ChatAction) -> Value {
    match action {
        ChatAction::Title { text } => json!({ "title": text.join(" ") }),
        ChatAction::Done { summary } => json!({ "state": "review", "summary": summary.join(" ") }),
        ChatAction::Reopen => json!({ "state": "active" }),
    }
}

pub async fn run(client: &HubClient, action: ChatAction) -> Result<(), CliError> {
    let terminal = this_terminal()?;
    let path = format!("/side-chats/{}", super::terminal_bots::urlencode(&terminal));
    let _: Value = client
        .call_bot(Method::PATCH, &path, Some(&body(&action)), Some(&terminal))
        .await?;
    super::out_line(match action {
        ChatAction::Title { .. } => "Renamed this side chat.",
        ChatAction::Done { .. } => {
            "Handed back: the user sees it as waiting for them and confirms or sends it back."
        }
        ChatAction::Reopen => "Back to work on this side chat.",
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_action_asks_for_only_what_an_agent_may_change() {
        let title = ChatAction::Title {
            text: vec!["查".into(), "OTA".into(), "失败原因".into()],
        };
        assert_eq!(body(&title), json!({ "title": "查 OTA 失败原因" }));
        let done = ChatAction::Done {
            summary: vec!["Token 过期，已换新".into()],
        };
        assert_eq!(
            body(&done),
            json!({ "state": "review", "summary": "Token 过期，已换新" })
        );
        assert_eq!(body(&ChatAction::Reopen), json!({ "state": "active" }));
        // There is no way to close it from here
        assert!(
            !serde_json::to_string(&[body(&title), body(&done), body(&ChatAction::Reopen)])
                .unwrap()
                .contains("\"done\"")
        );
    }
}
