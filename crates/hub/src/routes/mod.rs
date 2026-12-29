mod action_approvals;
mod agent_browser;
pub(crate) mod agent_runs;
pub(crate) mod agent_sessions;
mod api_tokens;
mod auth;
mod side_chats;
mod bot_shares;
mod bot_skills;
mod bookmarks;
mod cloud_cache;
mod bootstrap;
mod bots;
mod consult;
mod dispatcher;
mod draft_databases;
mod draft_shares;
mod drafts;
pub(crate) mod embed;
mod embed_ops;
mod focus;
mod integrations;
mod local_task_refs;
mod mcp_servers;
mod messages;
mod mode;
pub(crate) mod onboarding;
mod onepassword;
pub(crate) mod open_artifacts;
mod orchestrations;
mod prompt_queue;
mod registration;
mod settings;
pub(crate) mod share_public;
mod space_coordinator;
mod space_members;
mod space_mise;
pub(crate) mod spaces;
pub(crate) mod sso;
pub(crate) mod bot_asks;
mod bot_dossier;
mod botfather;
mod bot_groups;
mod bot_improvements;
mod bot_learning;
pub(crate) mod bot_messages;
mod bot_routines;
mod terminal_bots;
mod terminal_rewind;
mod terminal_transcript;
pub(crate) mod terminals;
mod todos;
mod vault;
mod version;

use axum::Router;

use crate::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .merge(crate::secure::management_router())
        .merge(auth::router())
        .merge(sso::router())
        .merge(embed::router())
        .merge(embed_ops::router())
        .merge(terminals::router())
        .merge(terminal_transcript::router())
        .merge(terminal_rewind::router())
        .merge(agent_browser::router())
        .merge(agent_sessions::router())
        .merge(agent_runs::router())
        .merge(action_approvals::router())
        .merge(integrations::router())
        .merge(local_task_refs::router())
        .merge(mcp_servers::router())
        .merge(bootstrap::router())
        .merge(bots::router())
        .merge(consult::router())
        .merge(terminal_bots::router())
        .merge(dispatcher::router())
        .merge(bot_asks::router())
        .merge(side_chats::router())
        .merge(bot_shares::router())
        .merge(bot_skills::router())
        .merge(bot_dossier::router())
        .merge(botfather::router())
        .merge(bot_learning::router())
        .merge(bot_improvements::router())
        .merge(bot_groups::router())
        .merge(bot_messages::router())
        .merge(bot_routines::router())
        .merge(focus::router())
        .merge(registration::router())
        .merge(bookmarks::router())
        .merge(cloud_cache::router())
        .merge(draft_databases::router())
        .merge(drafts::router())
        .merge(draft_shares::router())
        .merge(messages::router())
        .merge(open_artifacts::router())
        .merge(orchestrations::router())
        .merge(prompt_queue::router())
        .merge(api_tokens::router())
        .merge(mode::router())
        .merge(settings::router())
        .merge(space_coordinator::router())
        .merge(space_members::router())
        .merge(space_mise::router())
        .merge(spaces::router())
        .merge(todos::router())
        .merge(onepassword::router())
        .merge(vault::router())
        .merge(version::router())
}
