//! A machine's coding agents' own MCP servers (`HubToMachine::McpServers`): the node
//! reads and edits their config files; the hub only passes the request on.

use offdesk_protocol::{
    HubToMachine, McpServersOp, McpServersSnapshot, MCP_EDIT_CAPABILITY, MCP_LOGIN_CAPABILITY,
    MCP_SERVERS_CAPABILITY,
};

use super::{MachineManager, PendingResult};

/// Why a machine's MCP servers couldn't be read or changed.
#[derive(Debug, PartialEq, Eq)]
pub enum McpServersError {
    /// Offline, not this person's, or a node too old to know the request.
    Unavailable(&'static str),
    /// The node refused or failed: its own words (a bad server, a CLI error).
    Refused(String),
}

impl MachineManager {
    pub async fn mcp_servers(
        &self,
        user_id: &str,
        machine_id: &str,
        op: McpServersOp,
    ) -> Result<McpServersSnapshot, McpServersError> {
        if !self.user_can_access_machine(user_id, machine_id).await {
            return Err(McpServersError::Unavailable("The machine is offline"));
        }
        if !self
            .machine_supports(machine_id, MCP_SERVERS_CAPABILITY)
            .await
        {
            return Err(McpServersError::Unavailable(
                "Update Offdesk on that machine to manage its MCP servers here",
            ));
        }
        let login = matches!(
            op,
            McpServersOp::LoginStart { .. } | McpServersOp::LoginFinish { .. }
        );
        if login && !self.machine_supports(machine_id, MCP_LOGIN_CAPABILITY).await {
            return Err(McpServersError::Unavailable(
                "Update Offdesk on that machine to sign in to MCP servers from here",
            ));
        }
        let edit = matches!(
            op,
            McpServersOp::Edit { .. }
                | McpServersOp::SetEnabled { .. }
                | McpServersOp::LoginStart { fresh: true, .. }
        );
        if edit && !self.machine_supports(machine_id, MCP_EDIT_CAPABILITY).await {
            return Err(McpServersError::Unavailable(
                "Update Offdesk on that machine to change its MCP servers from here",
            ));
        }
        // Checking starts every server; adding runs the agent's CLI; signing in waits
        // for the CLI to print its page, or to trade the code for tokens
        let wait = match op {
            McpServersOp::List => 15,
            McpServersOp::LoginStart { .. } | McpServersOp::LoginFinish { .. } => 60,
            _ => 75,
        };
        let request_id = uuid::Uuid::new_v4().to_string();
        let rx = self.register_pending(&request_id).await;
        let message = HubToMachine::McpServers {
            request_id: request_id.clone(),
            op,
        };
        if self.send_to_machine(machine_id, message).await.is_err() {
            self.remove_pending(&request_id).await;
            return Err(McpServersError::Unavailable("The machine is offline"));
        }
        match tokio::time::timeout(std::time::Duration::from_secs(wait), rx).await {
            Ok(Ok(Ok(PendingResult::McpServers(snapshot)))) => Ok(snapshot),
            Ok(Ok(Ok(_))) => Err(McpServersError::Refused("Unexpected answer".into())),
            Ok(Ok(Err(error))) => Err(McpServersError::Refused(error)),
            Ok(Err(_)) | Err(_) => {
                self.remove_pending(&request_id).await;
                Err(McpServersError::Unavailable(
                    "The machine didn't answer in time",
                ))
            }
        }
    }
}
