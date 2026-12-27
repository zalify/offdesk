//! Bot routines from the CLI: `offdesk routine list | add | rm | run | runs`.
//!
//! The owner creates and changes routines; a Bot may only `list` its own. A terminal that
//! belongs to a Bot always sends its id (the hub then refuses every write), a plain terminal
//! or no terminal acts as the owner. Times are local: `add` sends this machine's UTC offset,
//! and the hub does not follow daylight-saving changes (edit the routine after one).

use std::io::Read;

use clap::{ArgGroup, Args, Subcommand};
use reqwest::Method;
use serde::Deserialize;
use serde_json::{json, Value};

use super::terminal_bots::{bot_for_terminal, list_bots_raw, terminal_id_from_env, TerminalBot};
use crate::client::HubClient;
use crate::resolve::short_id;
use crate::CliError;

// --- clap definitions ----------------------------------------------------------------------

#[derive(Subcommand)]
pub enum RoutineAction {
    /// List routines (a Bot sees its own; the owner sees all, or one Bot's with --bot)
    #[command(visible_alias = "ls")]
    List {
        /// Only this Bot's routines (@handle, id or id prefix)
        #[arg(long)]
        bot: Option<String>,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Add a routine for a Bot (a Bot may add its own `remind` routines; owner may add any kind)
    Add(AddArgs),
    /// Delete a routine (a Bot may delete its own `remind` routines; owner may delete any)
    #[command(visible_alias = "remove")]
    Rm {
        /// Routine id
        id: String,
    },
    /// Run a routine now, as the current minute's slot
    Run {
        /// Routine id
        id: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
    /// Show a routine's latest runs
    Runs {
        /// Routine id
        id: String,
        /// Machine-readable JSON on stdout
        #[arg(long)]
        json: bool,
    },
}

/// `offdesk routine add [--bot @h] --name X --kind remind --daily 09:00 --prompt "..."`
#[derive(Args, Debug)]
#[command(group(ArgGroup::new("schedule").required(true).args(["daily", "every_hours", "every_minutes"])))]
pub struct AddArgs {
    /// The Bot (@handle, id or id prefix; optional inside a Bot terminal, defaults to self)
    #[arg(long)]
    pub bot: Option<String>,
    /// A short name, shown in the reminder line
    #[arg(long)]
    pub name: String,
    /// remind (type a line into the Bot's terminal), patrol (read-only headless run), tidy (memory tidy), or study (autonomous read-only research & lesson distillation)
    #[arg(long, value_parser = ["remind", "patrol", "tidy", "study"])]
    pub kind: String,
    /// Every day at this local time, HH:MM
    #[arg(long, value_name = "HH:MM")]
    pub daily: Option<String>,
    /// With --daily: only these days, e.g. `mon,tue,fri` (default: every day)
    #[arg(long, requires = "daily", value_name = "DAYS")]
    pub weekdays: Option<String>,
    /// Every N hours (1 to 24), counted from local midnight
    #[arg(long, value_name = "N")]
    pub every_hours: Option<i64>,
    /// Every N minutes (1 to 1440), counted from local midnight
    #[arg(long, value_name = "N")]
    pub every_minutes: Option<i64>,
    /// The text to remind with, what the patrol should check, or what study should research (`-` reads stdin; required for remind/patrol/study)
    #[arg(long, required_if_eq_any = [("kind", "remind"), ("kind", "patrol"), ("kind", "study")])]
    pub prompt: Option<String>,
    /// How late a run may still happen after a hub or machine outage, in minutes (default 120)
    #[arg(long, value_name = "MIN")]
    pub grace: Option<i64>,
    /// Machine-readable JSON on stdout
    #[arg(long)]
    pub json: bool,
}

// --- hub shapes ----------------------------------------------------------------------------

#[derive(Debug, Clone, Deserialize)]
struct Routine {
    id: String,
    #[serde(default)]
    bot_id: String,
    name: String,
    kind: String,
    schedule_kind: String,
    #[serde(default)]
    at_minute: i64,
    #[serde(default)]
    weekdays: Vec<i64>,
    #[serde(default)]
    every_hours: i64,
    #[serde(default)]
    every_minutes: i64,
    #[serde(default)]
    enabled: bool,
    #[serde(default)]
    missed_count: i64,
    #[serde(default)]
    last_result: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct Run {
    slot: i64,
    status: String,
    #[serde(default)]
    result: Option<String>,
}

// --- pure helpers --------------------------------------------------------------------------

const DAY_NAMES: [&str; 7] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

/// `mon,tue` / `mon-fri` / `weekdays` / `weekend` to weekday numbers (0 = Monday).
pub fn parse_weekdays(text: &str) -> Result<Vec<i64>, CliError> {
    let day = |name: &str| -> Result<i64, CliError> {
        let name = name.trim().to_ascii_lowercase();
        DAY_NAMES
            .iter()
            .position(|d| name.starts_with(d) && name.len() >= 3)
            .map(|i| i as i64)
            .ok_or_else(|| CliError::Usage(format!("`{name}` is not a weekday, use mon,tue,wed,thu,fri,sat,sun")))
    };
    let mut days: Vec<i64> = Vec::new();
    for part in text.split(',').map(str::trim).filter(|p| !p.is_empty()) {
        match part.to_ascii_lowercase().as_str() {
            "weekdays" => days.extend(0..5),
            "weekend" | "weekends" => days.extend(5..7),
            "daily" | "all" => days.extend(0..7),
            range if range.contains('-') => {
                let (from, to) = range.split_once('-').unwrap_or_default();
                let (from, to) = (day(from)?, day(to)?);
                if from > to {
                    return Err(CliError::Usage(format!("`{range}` runs backwards, write it as mon-fri order")));
                }
                days.extend(from..=to);
            }
            single => days.push(day(single)?),
        }
    }
    days.sort_unstable();
    days.dedup();
    if days.is_empty() {
        return Err(CliError::Usage("--weekdays needs at least one day".into()));
    }
    Ok(days)
}

fn format_weekdays(days: &[i64]) -> String {
    match days {
        [] | [0, 1, 2, 3, 4, 5, 6] => "daily".into(),
        [0, 1, 2, 3, 4] => "weekdays".into(),
        [5, 6] => "weekends".into(),
        _ => days.iter().filter_map(|d| DAY_NAMES.get(*d as usize)).copied().collect::<Vec<_>>().join(","),
    }
}

fn format_schedule(r: &Routine) -> String {
    if r.schedule_kind == "every_minutes" {
        format!("every {}m", r.every_minutes)
    } else if r.schedule_kind == "every_hours" {
        format!("every {}h", r.every_hours)
    } else {
        format!("{:02}:{:02} {}", r.at_minute / 60, r.at_minute % 60, format_weekdays(&r.weekdays))
    }
}

/// The request body of `routine add`. `offset_minutes` is this machine's UTC offset.
pub fn add_payload(args: &AddArgs, prompt: &str, offset_minutes: i64) -> Result<Value, CliError> {
    if args.kind != "tidy" && prompt.trim().is_empty() {
        return Err(CliError::Usage(format!("--prompt is required for `{}` routines", args.kind)));
    }
    let mut body = json!({
        "name": args.name,
        "kind": args.kind,
        "prompt": prompt,
        "utc_offset_minutes": offset_minutes,
    });
    match (&args.daily, args.every_hours, args.every_minutes) {
        (Some(at), None, None) => {
            body["schedule_kind"] = json!("daily");
            body["at"] = json!(at);
            if let Some(days) = &args.weekdays {
                body["weekdays"] = json!(parse_weekdays(days)?);
            }
        }
        (None, Some(hours), None) => {
            if args.weekdays.is_some() {
                return Err(CliError::Usage("--weekdays only works with --daily".into()));
            }
            body["schedule_kind"] = json!("every_hours");
            body["every_hours"] = json!(hours);
        }
        (None, None, Some(minutes)) => {
            if args.weekdays.is_some() {
                return Err(CliError::Usage("--weekdays only works with --daily".into()));
            }
            body["schedule_kind"] = json!("every_minutes");
            body["every_minutes"] = json!(minutes);
        }
        _ => return Err(CliError::Usage("pass exactly one of --daily HH:MM, --every-hours N, or --every-minutes N".into())),
    }
    if let Some(grace) = args.grace {
        body["grace_minutes"] = json!(grace);
    }
    Ok(body)
}

fn local_offset_minutes() -> i64 {
    use chrono::Offset;
    i64::from(chrono::Local::now().offset().fix().local_minus_utc()) / 60
}

fn read_prompt(prompt: &Option<String>) -> Result<String, CliError> {
    match prompt.as_deref() {
        None => Ok(String::new()),
        Some("-") => {
            let mut buf = String::new();
            std::io::stdin()
                .read_to_string(&mut buf)
                .map_err(|e| CliError::Usage(format!("failed to read stdin: {e}")))?;
            Ok(buf.trim().to_string())
        }
        Some(text) => Ok(text.trim().to_string()),
    }
}

fn from_value<T: for<'de> Deserialize<'de>>(value: Value) -> Result<T, CliError> {
    serde_json::from_value(value).map_err(|e| CliError::Protocol(format!("unexpected hub response: {e}")))
}

// --- hub access ----------------------------------------------------------------------------

/// The terminal id to send: only a Bot's, so the hub refuses its writes. A plain terminal
/// acts as the owner (the hub would answer `not a bot terminal` to its id).
async fn actor_terminal(client: &HubClient) -> Result<Option<String>, CliError> {
    let Some(terminal) = terminal_id_from_env() else { return Ok(None) };
    Ok(bot_for_terminal(client, &terminal).await?.map(|_| terminal))
}

async fn bots(client: &HubClient) -> Result<Vec<TerminalBot>, CliError> {
    Ok(list_bots_raw(client, None).await?.into_iter().filter_map(|v| from_value(v).ok()).collect())
}

fn pick_bot<'a>(query: &str, bots: &'a [TerminalBot]) -> Result<&'a TerminalBot, CliError> {
    let q = query.trim().trim_start_matches('@');
    if q.is_empty() {
        return Err(CliError::Usage("--bot is empty".into()));
    }
    if let Some(bot) = bots.iter().find(|b| b.id == q) {
        return Ok(bot);
    }
    let by_handle: Vec<_> = bots.iter().filter(|b| b.handle.eq_ignore_ascii_case(q)).collect();
    if by_handle.len() == 1 {
        return Ok(by_handle[0]);
    }
    let by_prefix: Vec<_> = bots.iter().filter(|b| q.len() >= 4 && b.id.starts_with(q)).collect();
    match by_prefix.as_slice() {
        [bot] => Ok(bot),
        [] => Err(CliError::Usage(format!("no Bot matches `{query}` (use @handle, id or id prefix)"))),
        _ => Err(CliError::Usage(format!("`{query}` matches several Bots, use more of the id"))),
    }
}

async fn routines_of(client: &HubClient, bot_id: &str, terminal: Option<&str>) -> Result<Vec<Routine>, CliError> {
    let raw: Value = client
        .call_bot(Method::GET, &format!("/terminal-bots/{bot_id}/routines"), None, terminal)
        .await?;
    from_value(raw)
}

/// Every routine the caller may see, with the owning Bot's handle.
async fn all_routines(client: &HubClient, terminal: Option<&str>) -> Result<Vec<(String, Routine)>, CliError> {
    if terminal.is_some() {
        let raw: Value =
            client.call_bot(Method::GET, "/terminal-bots/me/routines", None, terminal).await?;
        let routines: Vec<Routine> = from_value(raw)?;
        let handle = bot_for_terminal(client, terminal.unwrap_or_default())
            .await?
            .map(|b| b.handle)
            .unwrap_or_default();
        return Ok(routines.into_iter().map(|r| (handle.clone(), r)).collect());
    }
    let mut out = Vec::new();
    for bot in bots(client).await? {
        for routine in routines_of(client, &bot.id, None).await? {
            out.push((bot.handle.clone(), routine));
        }
    }
    Ok(out)
}

/// A routine by full id or unique id prefix.
async fn resolve_routine(client: &HubClient, key: &str, terminal: Option<&str>) -> Result<Routine, CliError> {
    let key = key.trim();
    if key.is_empty() {
        return Err(CliError::Usage("give a routine id".into()));
    }
    let all = all_routines(client, terminal).await?;
    if let Some((_, r)) = all.iter().find(|(_, r)| r.id == key) {
        return Ok(r.clone());
    }
    let hits: Vec<_> = all.iter().filter(|(_, r)| r.id.starts_with(key)).collect();
    match hits.as_slice() {
        [(_, r)] => Ok(r.clone()),
        [] => Err(CliError::Usage(format!("no routine matches `{key}` (see `offdesk routine list`)"))),
        _ => Err(CliError::Usage(format!("`{key}` matches several routines, use more of the id"))),
    }
}

fn routine_line(handle: &str, r: &Routine) -> String {
    let state = if r.enabled { "on" } else { "off" };
    let mut line = format!(
        "{}  @{:<12} {:<8} {:<20} {:<3} {}",
        short_id(&r.id),
        handle,
        r.kind,
        format_schedule(r),
        state,
        r.name
    );
    if r.missed_count > 0 {
        line.push_str(&format!("  [missed {}]", r.missed_count));
    }
    if let Some(result) = r.last_result.as_deref().filter(|s| !s.is_empty()) {
        line.push_str(&format!("  (last: {result})"));
    }
    line
}

// --- commands ------------------------------------------------------------------------------

pub async fn run(client: &HubClient, action: RoutineAction) -> Result<(), CliError> {
    match action {
        RoutineAction::List { bot, json } => list(client, bot, json).await,
        RoutineAction::Add(args) => add(client, args).await,
        RoutineAction::Rm { id } => {
            let terminal = actor_terminal(client).await?;
            let routine = resolve_routine(client, &id, terminal.as_deref()).await?;
            client
                .call_bot::<Value>(Method::DELETE, &format!("/bot-routines/{}", routine.id), None, terminal.as_deref())
                .await?;
            super::out_line(&format!("Deleted routine {} ({}).", short_id(&routine.id), routine.name));
            Ok(())
        }
        RoutineAction::Run { id, json } => {
            let terminal = actor_terminal(client).await?;
            let routine = resolve_routine(client, &id, terminal.as_deref()).await?;
            let raw: Value = client
                .call_bot(Method::POST, &format!("/bot-routines/{}/run", routine.id), None, terminal.as_deref())
                .await?;
            if json {
                super::out_line(&super::json_pretty(&raw)?);
            } else {
                let run: Run = from_value(raw)?;
                super::out_line(&format!(
                    "{}: {} ({})",
                    routine.name,
                    run.status,
                    run.result.as_deref().unwrap_or("-")
                ));
            }
            Ok(())
        }
        RoutineAction::Runs { id, json } => {
            let terminal = actor_terminal(client).await?;
            let routine = resolve_routine(client, &id, terminal.as_deref()).await?;
            let raw: Value = client
                .call_bot(Method::GET, &format!("/bot-routines/{}/runs", routine.id), None, terminal.as_deref())
                .await?;
            if json {
                super::out_line(&super::json_pretty(&raw)?);
                return Ok(());
            }
            let runs: Vec<Run> = from_value(raw)?;
            if runs.is_empty() {
                super::out_line("(no runs yet)");
            }
            for run in runs {
                super::out_line(&format!("{}  {:<8} {}", format_slot(run.slot), run.status, run.result.as_deref().unwrap_or("-")));
            }
            Ok(())
        }
    }
}

fn format_slot(slot: i64) -> String {
    use chrono::TimeZone;
    chrono::Local
        .timestamp_opt(slot, 0)
        .single()
        .map(|t| t.format("%Y-%m-%d %H:%M").to_string())
        .unwrap_or_else(|| slot.to_string())
}

async fn list(client: &HubClient, bot: Option<String>, json: bool) -> Result<(), CliError> {
    let terminal = actor_terminal(client).await?;
    let rows: Vec<(String, Routine)> = match (&bot, terminal.as_deref()) {
        (Some(query), _) => {
            let all = bots(client).await?;
            let target = pick_bot(query, &all)?;
            routines_of(client, &target.id, terminal.as_deref())
                .await?
                .into_iter()
                .map(|r| (target.handle.clone(), r))
                .collect()
        }
        (None, t) => all_routines(client, t).await?,
    };
    if json {
        let values: Vec<Value> = {
            // Re-read as JSON for scripts: same data the hub sent.
            let mut out = Vec::new();
            for (handle, r) in &rows {
                out.push(json!({
                    "id": r.id, "bot_id": r.bot_id, "handle": handle, "name": r.name, "kind": r.kind,
                    "schedule": format_schedule(r), "enabled": r.enabled, "missed_count": r.missed_count,
                    "last_result": r.last_result,
                }));
            }
            out
        };
        super::out_line(&super::json_pretty(&values)?);
        return Ok(());
    }
    if rows.is_empty() {
        super::out_line("(no routines)");
    }
    for (handle, r) in &rows {
        super::out_line(&routine_line(handle, r));
    }
    Ok(())
}

async fn add(client: &HubClient, args: AddArgs) -> Result<(), CliError> {
    let terminal = actor_terminal(client).await?;
    let (target_path, target_handle) = match (args.bot.as_deref(), terminal.as_deref()) {
        (None, Some(term)) => {
            let handle = bot_for_terminal(client, term)
                .await?
                .map(|b| b.handle)
                .unwrap_or_else(|| "me".into());
            ("/terminal-bots/me/routines".to_string(), handle)
        }
        (Some(q), Some(term)) if matches!(q.trim().to_ascii_lowercase().as_str(), "me" | "@me" | "self" | "@self") => {
            let handle = bot_for_terminal(client, term)
                .await?
                .map(|b| b.handle)
                .unwrap_or_else(|| "me".into());
            ("/terminal-bots/me/routines".to_string(), handle)
        }
        (Some(query), _) => {
            let all = bots(client).await?;
            let target = pick_bot(query, &all)?.clone();
            (format!("/terminal-bots/{}/routines", target.id), target.handle)
        }
        (None, None) => {
            return Err(CliError::Usage("pass --bot @handle (only optional inside a Bot terminal)".into()));
        }
    };
    let prompt = read_prompt(&args.prompt)?;
    let body = add_payload(&args, &prompt, local_offset_minutes())?;
    let raw: Value = client
        .call_bot(Method::POST, &target_path, Some(&body), terminal.as_deref())
        .await?;
    if args.json {
        super::out_line(&super::json_pretty(&raw)?);
        return Ok(());
    }
    let routine: Routine = from_value(raw)?;
    super::out_line(&format!(
        "Added routine {} for @{}: {} ({}, {}).",
        short_id(&routine.id),
        target_handle,
        routine.name,
        routine.kind,
        format_schedule(&routine)
    ));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(daily: Option<&str>, every: Option<i64>, weekdays: Option<&str>) -> AddArgs {
        AddArgs {
            bot: Some("@probe".into()),
            name: "Standup".into(),
            kind: "remind".into(),
            daily: daily.map(str::to_string),
            weekdays: weekdays.map(str::to_string),
            every_hours: every,
            every_minutes: None,
            prompt: None,
            grace: None,
            json: false,
        }
    }

    #[test]
    fn weekdays_parse_names_ranges_and_groups() {
        assert_eq!(parse_weekdays("mon,tue").unwrap(), vec![0, 1]);
        assert_eq!(parse_weekdays("Fri, mon, FRI").unwrap(), vec![0, 4]);
        assert_eq!(parse_weekdays("mon-fri").unwrap(), vec![0, 1, 2, 3, 4]);
        assert_eq!(parse_weekdays("weekdays").unwrap(), vec![0, 1, 2, 3, 4]);
        assert_eq!(parse_weekdays("weekend").unwrap(), vec![5, 6]);
        assert_eq!(parse_weekdays("sat,sun,mon").unwrap(), vec![0, 5, 6]);
        assert_eq!(parse_weekdays("tuesday,thu").unwrap(), vec![1, 3]);
        for bad in ["", ",", "funday", "fri-mon", "mo"] {
            assert!(parse_weekdays(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn add_payload_carries_schedule_offset_and_options() {
        let mut a = args(Some("09:00"), None, Some("mon-fri"));
        a.grace = Some(30);
        let body = add_payload(&a, "stand up", 480).unwrap();
        assert_eq!(
            body,
            json!({
                "name": "Standup", "kind": "remind", "prompt": "stand up", "utc_offset_minutes": 480,
                "schedule_kind": "daily", "at": "09:00", "weekdays": [0, 1, 2, 3, 4], "grace_minutes": 30
            })
        );
        let body = add_payload(&args(None, Some(4), None), "x", -300).unwrap();
        assert_eq!(body["schedule_kind"], "every_hours");
        assert_eq!((body["every_hours"].as_i64(), body["utc_offset_minutes"].as_i64()), (Some(4), Some(-300)));
        assert!(body.get("weekdays").is_none() && body.get("grace_minutes").is_none());
        assert!(add_payload(&args(None, None, None), "x", 0).is_err());
        assert!(add_payload(&args(Some("09:00"), Some(2), None), "x", 0).is_err());
        assert!(add_payload(&args(Some("09:00"), None, Some("someday")), "x", 0).is_err());
        assert!(add_payload(&args(None, Some(2), Some("mon")), "x", 0).is_err());

        let mut study = args(Some("08:00"), None, None);
        study.kind = "study".into();
        let study_body = add_payload(&study, "调研 B2B SEO 案例", 480).unwrap();
        assert_eq!(study_body["kind"], "study");
        assert_eq!(study_body["prompt"], "调研 B2B SEO 案例");
        assert!(add_payload(&study, "   ", 480).is_err());

        let mut mins = args(None, None, None);
        mins.every_minutes = Some(5);
        let mins_body = add_payload(&mins, "patrol", 480).unwrap();
        assert_eq!(mins_body["schedule_kind"], "every_minutes");
        assert_eq!(mins_body["every_minutes"].as_i64(), Some(5));

        let mut tidy = args(Some("03:00"), None, None);
        tidy.kind = "tidy".into();
        assert_eq!(add_payload(&tidy, "", 480).unwrap()["kind"], "tidy");
    }

    #[test]
    fn schedule_is_shown_in_one_short_phrase() {
        let mut r = Routine {
            id: "abcdef123456".into(),
            bot_id: "b".into(),
            name: "Standup".into(),
            kind: "remind".into(),
            schedule_kind: "daily".into(),
            at_minute: 540,
            weekdays: vec![0, 1, 2, 3, 4],
            every_hours: 0,
            every_minutes: 0,
            enabled: true,
            missed_count: 2,
            last_result: Some("done: queued".into()),
        };
        assert_eq!(format_schedule(&r), "09:00 weekdays");
        r.weekdays = vec![0, 1, 2, 3, 4, 5, 6];
        assert_eq!(format_schedule(&r), "09:00 daily");
        r.weekdays = vec![0, 2];
        assert_eq!(format_schedule(&r), "09:00 mon,wed");
        r.schedule_kind = "every_hours".into();
        r.every_hours = 4;
        assert_eq!(format_schedule(&r), "every 4h");
        let line = routine_line("probe", &r);
        assert!(line.starts_with("abcdef12  @probe"), "{line}");
        assert!(line.contains("[missed 2]") && line.contains("(last: done: queued)"), "{line}");
    }

    #[test]
    fn bots_are_picked_by_id_handle_or_prefix() {
        let bot = |id: &str, handle: &str| TerminalBot {
            id: id.into(),
            space_id: None,
            terminal_id: String::new(),
            machine_id: String::new(),
            name: handle.into(),
            handle: handle.into(),
            role: String::new(),
            group: None,
            due_at: None,
            due_label: None,
            status_text: None,
            is_manager: false,
            engine: None,
            runtime_mode: None,
            structured_session_id: None,
        };
        let all = vec![bot("aaaa1111", "probe"), bot("aaaa2222", "mate")];
        assert_eq!(pick_bot("@probe", &all).unwrap().id, "aaaa1111");
        assert_eq!(pick_bot("MATE", &all).unwrap().id, "aaaa2222");
        assert_eq!(pick_bot("aaaa2", &all).unwrap().id, "aaaa2222");
        assert!(pick_bot("aaaa", &all).is_err(), "ambiguous prefix");
        assert!(pick_bot("@ghost", &all).is_err());
        assert!(pick_bot("@", &all).is_err());
    }
}
