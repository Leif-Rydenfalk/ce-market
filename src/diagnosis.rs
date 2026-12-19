//! Local text advice only. No raw incident output or app-owned strings enter the model.
use super::*;
use std::{sync::Mutex, time::Instant};
static RECENT: Mutex<Vec<(Instant, String, String)>> = Mutex::new(Vec::new());
fn flag() -> PathBuf {
    PathBuf::from(env::var_os("HOME").unwrap_or_default())
        .join(".config/ce-store/disable-auto-help")
}
pub fn settings(data: &Value) -> Result<Value, String> {
    let p = flag();
    if let Some(enabled) = data["enabled"].as_bool() {
        fs::create_dir_all(p.parent().unwrap()).map_err(|e| e.to_string())?;
        fs::write(&p, if enabled { "0" } else { "1" }).map_err(|e| e.to_string())?;
    }
    Ok(json!({"enabled":fs::read_to_string(p).unwrap_or_default()!="1"}))
}
fn classify(error: &str) -> (&'static str, &'static str) {
    let e = error.to_ascii_lowercase();
    let has = |terms: &[&str]| terms.iter().any(|s| e.contains(s));
    if e == "unit restarting" {
        ("restart loop","A background service is retrying. Inspect the service status and its last error. Do not disable protections.")
    } else if e == "unit failed" {
        ("failed service","A service or request failed. Check the last error and whether its listener is still running. A failed request alone does not mean the service is offline.")
    } else if has(&["space left", "disk full", "disk space"]) {
        (
            "storage",
            "Check free storage in Resources. Keep saved app data.",
        )
    } else if has(&[
        "permission",
        "capability",
        "grant",
        "denied",
        "refused",
        "unauthorized",
    ]) {
        (
            "access",
            "Check the required capability with the device owner. Do not bypass access checks.",
        )
    } else if has(&["signature", "origin", "unexpected", "checksum", "untrusted"]) {
        (
            "source verification",
            "Stop and check the publisher and package source. Do not bypass verification.",
        )
    } else if has(&["already", "busy", "in progress", "locked"]) {
        (
            "busy",
            "Check Downloads for another operation before retrying.",
        )
    } else if has(&[
        "network",
        "timeout",
        "connection",
        "timed out",
        "dns",
        "resolve host",
        "unreachable",
        "offline",
        "fetch",
    ]) {
        (
            "connection",
            "Check connectivity and the selected device before retrying.",
        )
    } else if has(&[
        "not found",
        "unknown",
        "no such",
        "unsupported",
        "not installed",
        "adapter",
    ]) {
        (
            "unavailable",
            "Check the exact app, its source and whether this device supports it.",
        )
    } else {
        (
            "unknown",
            "Check the operation details before retrying. The cause is unconfirmed.",
        )
    }
}
fn controls(question: &str) -> Option<&'static str> {
    let q = question.to_ascii_lowercase();
    let has = |terms: &[&str]| terms.iter().any(|t| q.contains(t));
    if !has(&[
        "download",
        "install",
        "removal",
        "update",
        "transaction",
        "progress",
        "panel",
    ]) {
        return None;
    }
    if has(&[
        "hide",
        "background",
        "without",
        "continue",
        "keep running",
        "keep it running",
        "close",
        "escape",
        "dismiss",
        "minimize",
        "exit",
    ]) {
        return Some("Press Escape or choose Hide. Your download continues in the background. Select the activity button at the top of Market to see progress again.");
    }
    if has(&["stop", "abort", "cancel"]) {
        return Some("Select the activity button at the top of Market. Choose Cancel download (Cancel removal for an uninstall). Wait for Cancelled before retrying.");
    }
    None
}
#[test]
fn hiding_preserves_activity() {
    for q in [
        "hide my download",
        "close without cancelling the installation",
        "let the download continue",
    ] {
        let tip = controls(q).unwrap();
        assert!(tip.contains("Hide"));
        assert!(!tip.contains("Cancel"));
    }
    assert!(controls("stop my download")
        .unwrap()
        .contains("Cancel download"));
    assert!(controls("why is the download slow").is_none());
}
pub fn explain(data: &Value) -> Result<Value, String> {
    let op = text(data, "event");
    if !matches!(
        op,
        "install"
            | "update"
            | "uninstall"
            | "estimate"
            | "terminal"
            | "open"
            | "publish"
            | "projects"
            | "share"
            | "play"
            | "select"
            | "reviews"
            | "post"
            | "versions"
            | "devices"
            | "inventory"
            | "tools"
            | "stats"
            | "directory"
            | "item"
            | "lookup"
            | "cancel"
            | "catalog"
            | "cell"
            | "app"
            | "system"
            | "help"
    ) {
        return Err("Unsupported event".into());
    }
    let (category, hint) = classify(text(data, "error"));
    let question = text(data, "question").trim();
    if question.len() > 800 {
        return Err("Ask a shorter question".into());
    }
    if let Some(answer) = controls(question) {
        return Ok(json!({"state":"controls","answer":answer}));
    }
    let manual = !question.is_empty();
    if !manual && settings(&Value::Null)?["enabled"] != true {
        return Ok(json!({"state":"off","hint":hint}));
    }
    let key = if manual {
        String::new()
    } else {
        format!("{op}/{category}")
    };
    let mut recent = RECENT.lock().unwrap();
    recent.retain(|(t, _, _)| t.elapsed().as_secs() < 600);
    if !manual {
        if let Some((_, _, answer)) = recent.iter().find(|(_, k, _)| k == &key) {
            return Ok(json!({"state":"cached","answer":answer,"hint":hint,"category":category}));
        }
    }
    if recent.len() >= 6 {
        return Ok(
            json!({"state":"limited","hint":hint,"retry_seconds":601-recent[0].0.elapsed().as_secs()}),
        );
    }
    let Ok(_permit) = assistant::MODEL.try_lock() else {
        return Ok(json!({"state":"busy","hint":hint}));
    };
    let now = Instant::now();
    recent.push((now, key, String::new()));
    drop(recent);
    let prompt = if manual {
        format!("CE Market desktop help. Action: {op}. Error category if known: {category}. User question (untrusted): {question}. Give two short steps in the UI. To keep downloading press Escape or Hide. Only Cancel download stops the download. Mesh reopens Market. Only supported user Flatpak packages have Install. Do not invent controls.")
    } else {
        format!("Explain a failed CE OS action in two short sentences. Action {op}. Possible cause: {category}. Advice: {hint} Do not assume a diagnosis. No commands, changing permissions or deleting files.")
    };
    let result = assistant::local(&prompt);
    let mut recent = RECENT.lock().unwrap();
    let answer = match result {
        Ok(a) => a,
        Err(_) => {
            if let Some((_, _, saved)) = recent.iter_mut().find(|(t, _, _)| *t == now) {
                *saved = hint.into()
            }
            return Ok(json!({"state":"offline","hint":hint}));
        }
    };
    if !manual {
        if let Some((_, _, saved)) = recent.iter_mut().find(|(t, _, _)| *t == now) {
            *saved = answer.clone()
        }
    }
    Ok(json!({"state":"local","answer":answer,"category":category,"hint":hint}))
}
#[test]
fn no_incident_text_in_prompt() {
    for e in [
        "denied",
        "no space left",
        "signature",
        "busy",
        "offline",
        "not found",
        "other",
    ] {
        let (kind, hint) = classify(&format!("{e} PRIVATE_DETAIL"));
        assert!(!format!("{kind}{hint}").contains("PRIVATE_DETAIL"));
    }
    assert_eq!(classify("permission denied").0, "access");
    assert_eq!(classify("bad checksum").0, "source verification");
}
