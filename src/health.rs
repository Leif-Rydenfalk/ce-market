//! Desktop health monitoring. Never forward unit names, log text, or instance identifiers.
use super::*;
use std::{
    sync::Mutex,
    time::{Instant, SystemTime, UNIX_EPOCH},
};
type Groups = BTreeMap<(&'static str, &'static str), usize>;
static SNAPSHOT: Mutex<Option<Value>> = Mutex::new(None);
pub fn report() -> Value {
    SNAPSHOT
        .lock()
        .unwrap()
        .clone()
        .unwrap_or_else(|| json!({"state":"checking","events":[]}))
}
fn collect(s: &str, out: &mut Groups) {
    for line in s.lines() {
        let mut parts = line.split_whitespace();
        let Some(unit) = parts.next() else { continue };
        if !unit.ends_with(".service") {
            continue;
        }
        let _loaded = parts.next();
        let state = match (parts.next(), parts.next()) {
            (Some("failed"), _) => "failed",
            (Some("activating"), Some("auto-restart" | "auto-restart-queued")) => "restarting",
            _ => continue,
        };
        let group = match unit
            .split('@')
            .next()
            .unwrap_or("")
            .trim_end_matches(".service")
        {
            "ce-publish" => "Site publishing",
            "defab-power" | "ce-thermal-guard" => "Device power",
            "ce-market" | "ce-market-control" | "ce-store" => "Market",
            "ce-llama-local" | "ce-office-ai" | "ce-llm-mesh" | "ce-agent" => "CE-Net AI",
            "ce-node" | "ce-door" | "ce-cap-exec" | "ce-cluster" | "ce-mesh-db" => "Mesh",
            "ce-gpu-fabric" | "ce-economy" | "defab-inference" => "Compute",
            "ce-comms" | "ce-comms-workspace" => "Comms",
            "ce-ops-dashboard" => "Ops",
            s if s.starts_with("ce-") || s.starts_with("defab-") => "Other CE services",
            _ => continue,
        };
        *out.entry((group, state)).or_default() += 1
    }
}
fn scan() -> Result<Groups, String> {
    let mut groups = Groups::new();
    for scope in ["--system", "--user"] {
        let lines = run(
            "timeout",
            &[
                "4s",
                "systemctl",
                scope,
                "list-units",
                "--no-pager",
                "--plain",
                "--no-legend",
                "--type=service",
                "--state=failed,activating",
            ],
        )?;
        collect(&lines, &mut groups);
    }
    Ok(groups)
}
pub fn start() {
    thread::spawn(|| {
        let mut known = BTreeMap::new();
        let mut last_alert: Option<Instant> = None;
        let mut initial = true;
        loop {
            let Ok(current) = scan() else {
                *SNAPSHOT.lock().unwrap() = Some(json!({"state":"unavailable","events":[]}));
                thread::sleep(Duration::from_secs(30));
                continue;
            };
            known.retain(|k, _| current.contains_key(k));
            let mut events = Vec::new();
            let mut pending = None;
            for (&(group, state), &count) in &current {
                let prior = known.get(&(group, state));
                if prior.is_none() && pending.is_none() {
                    pending = Some((group, state))
                }
                events.push(json!({"group":group,"state":state,"count":count,"advice":prior}));
            }
            let now = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs();
            *SNAPSHOT.lock().unwrap() =
                Some(json!({"state":"ready","checked":now,"events":events}));
            let enabled = diagnosis::settings(&Value::Null).is_ok_and(|s| s["enabled"] == true);
            if enabled {
                if let Some((group, state)) = pending {
                    if !initial && last_alert.is_none_or(|t| t.elapsed().as_secs() > 300) {
                        let _ = run(
                            "timeout",
                            &[
                                "3s",
                                "notify-send",
                                "-a",
                                "CE Market",
                                "Service needs attention",
                                &format!("{group} · {state}. See Resources in Market."),
                            ],
                        );
                        last_alert = Some(Instant::now());
                    }
                    let service = if group == "Site publishing" {
                        "publish"
                    } else {
                        "system"
                    };
                    if let Ok(v) = diagnosis::explain(
                        &json!({"event":service,"error":format!("unit {state}")}),
                    ) {
                        if !matches!(text(&v, "state"), "busy" | "limited" | "off") {
                            known.insert((group, state), v);
                            continue;
                        }
                    }
                }
            }
            initial = false;
            thread::sleep(Duration::from_secs(20));
        }
    });
}
#[test]
fn grouping_excludes_private_instances() {
    let mut g = Groups::new();
    collect("ce-publish@private.service loaded failed failed whatever\nce-publish@another.service loaded failed failed\ndefab-power.service loaded activating auto-restart\nce-office.service loaded activating start\nprivate.service loaded failed failed",&mut g);
    assert_eq!(g.len(), 2);
    assert_eq!(g[&("Site publishing", "failed")], 2);
    assert_eq!(g[&("Device power", "restarting")], 1);
    assert!(!format!("{g:?}").contains("private"))
}
