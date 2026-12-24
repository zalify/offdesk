//! Per-Bot skills RPCs between Hub and Node (`BOT_SKILLS_CAPABILITY`).

use offdesk_protocol::{
    BotSkillSyncEntry, HubToMachine, MachineSkillInfo, BOT_SKILLS_CAPABILITY,
};

use super::{MachineManager, PendingResult};

/// Why a machine's skills could not be listed or synced.
#[derive(Debug, PartialEq, Eq)]
pub enum BotSkillsRpcError {
    /// Offline, unauthorized machine, or a node too old to advertise `bot-skills-v1`.
    Unavailable(&'static str),
    /// The node refused or failed with its own error message.
    Refused(String),
}

impl std::fmt::Display for BotSkillsRpcError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            BotSkillsRpcError::Unavailable(msg) => f.write_str(msg),
            BotSkillsRpcError::Refused(msg) => f.write_str(msg),
        }
    }
}

impl MachineManager {
    pub async fn list_machine_skills(
        &self,
        user_id: &str,
        machine_id: &str,
    ) -> Result<Vec<MachineSkillInfo>, BotSkillsRpcError> {
        if !self.user_can_access_machine(user_id, machine_id).await {
            return Err(BotSkillsRpcError::Unavailable("The machine is offline"));
        }
        if !self
            .machine_supports(machine_id, BOT_SKILLS_CAPABILITY)
            .await
        {
            return Err(BotSkillsRpcError::Unavailable(
                "Update Offdesk on that machine to manage per-Bot skills",
            ));
        }

        let request_id = uuid::Uuid::new_v4().to_string();
        let rx = self.register_pending(&request_id).await;
        let msg = HubToMachine::ListMachineSkills {
            request_id: request_id.clone(),
        };
        if self.send_to_machine(machine_id, msg).await.is_err() {
            self.remove_pending(&request_id).await;
            return Err(BotSkillsRpcError::Unavailable("The machine is offline"));
        }

        match tokio::time::timeout(std::time::Duration::from_secs(15), rx).await {
            Ok(Ok(Ok(PendingResult::MachineSkills(skills)))) => Ok(skills),
            Ok(Ok(Ok(_))) => Err(BotSkillsRpcError::Refused("Unexpected answer".into())),
            Ok(Ok(Err(error))) => Err(BotSkillsRpcError::Refused(error)),
            Ok(Err(_)) | Err(_) => {
                self.remove_pending(&request_id).await;
                Err(BotSkillsRpcError::Unavailable(
                    "The machine didn't answer in time",
                ))
            }
        }
    }

    pub async fn sync_bot_skills(
        &self,
        user_id: &str,
        machine_id: &str,
        cwd: String,
        skills: Vec<BotSkillSyncEntry>,
    ) -> Result<u32, BotSkillsRpcError> {
        if !self.user_can_access_machine(user_id, machine_id).await {
            return Err(BotSkillsRpcError::Unavailable("The machine is offline"));
        }
        if !self
            .machine_supports(machine_id, BOT_SKILLS_CAPABILITY)
            .await
        {
            return Err(BotSkillsRpcError::Unavailable(
                "Update Offdesk on that machine to sync per-Bot skills",
            ));
        }

        let request_id = uuid::Uuid::new_v4().to_string();
        let rx = self.register_pending(&request_id).await;
        let msg = HubToMachine::SyncBotSkills {
            request_id: request_id.clone(),
            cwd,
            skills,
        };
        if self.send_to_machine(machine_id, msg).await.is_err() {
            self.remove_pending(&request_id).await;
            return Err(BotSkillsRpcError::Unavailable("The machine is offline"));
        }

        match tokio::time::timeout(std::time::Duration::from_secs(30), rx).await {
            Ok(Ok(Ok(PendingResult::BotSkillsSynced(synced_count)))) => Ok(synced_count),
            Ok(Ok(Ok(_))) => Err(BotSkillsRpcError::Refused("Unexpected answer".into())),
            Ok(Ok(Err(error))) => Err(BotSkillsRpcError::Refused(error)),
            Ok(Err(_)) | Err(_) => {
                self.remove_pending(&request_id).await;
                Err(BotSkillsRpcError::Unavailable(
                    "The machine didn't answer in time",
                ))
            }
        }
    }
}
