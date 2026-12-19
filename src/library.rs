//! The desktop requests one right per operation. Remote calls use the CE wallet.
use super::*;
use std::io::Write;

fn call(op: &str, node: &str, data: Value) -> Result<Value, String> {
    let mut cmd = Command::new("timeout");
    cmd.args(["45", "app-control", "market", op, "--input"]);
    if node.is_empty() {
        cmd.arg("--desktop");
    } else if remote::node(node) {
        cmd.args(["--on", node]);
    } else {
        return Err("Invalid library device".into());
    }
    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    child
        .stdin
        .take()
        .unwrap()
        .write_all(data.to_string().as_bytes())
        .map_err(|e| e.to_string())?;
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    let v: Value = serde_json::from_slice(&out.stdout)
        .map_err(|_| "App control unavailable. Check the device and its grants.")?;
    if !out.status.success() || v["ok"] == false {
        return Err(text(&v, "error").chars().take(240).collect());
    }
    if !node.is_empty() && v["node"] != node {
        return Err("Library identity mismatch".into());
    }
    Ok(v)
}

pub fn start(a: &Value, op: &str) -> Result<Value, String> {
    if op == "install" {
        let v = call("deploy", "", json!({"id":a["id"],"action":"install"}))?;
        let j = handling::job();
        if j["id"] != a["id"] || j["ticket"] != v["ticket"] || !j["ticket"].is_string() {
            return Err("Check Downloads for the current install".into());
        }
        return Ok(j);
    }
    if !matches!(op, "build" | "edit") {
        return Err("Unknown app operation".into());
    }
    call(op, "", json!({"id":a["id"]}))
}

fn find_entry(node: &str, space: &str, key: &str) -> Result<Value, String> {
    if !remote::node(key) {
        return Err("Invalid app reference".into());
    }
    let rows = call("library", node, json!({"op":"list","space":space}))?;
    rows["apps"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|a| a["key"] == key)
        .cloned()
        .ok_or("App unavailable. Refresh this library.".into())
}

fn link(s: &str) -> Result<(&str, &str, &str), String> {
    let parts: Vec<_> = s
        .strip_prefix("ce://library/")
        .unwrap_or_default()
        .split('/')
        .collect();
    match parts.as_slice() {
        [n, s, k] if remote::node(n) && remote::node(k) && valid(s) => Ok((n, s, k)),
        _ => Err("Invalid library link".into()),
    }
}
fn open(node: &str, app: &Value) -> Result<Value, String> {
    let target = text(app, "target");
    if let Some(name) = target.strip_prefix("ce://app/").filter(|n| valid(n)) {
        if node.is_empty() {
            run("app-control", &["open", name, "--desktop"])?;
        } else {
            run("app-control", &["open", name, "--on", node])?;
        }
    } else if target.starts_with("https://")
        && target.len() <= 512
        && target
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b":/._-~".contains(&b))
    {
        let key = text(app, "key");
        if !remote::node(key) {
            return Err("Missing private app identity".into());
        }
        let root = PathBuf::from(env::var_os("HOME").ok_or("No desktop")?)
            .join(".local/share/ce-store/web-apps")
            .join(key);
        spawn(
            "google-chrome",
            &[
                "--no-first-run",
                "--no-default-browser-check",
                "--disable-sync",
                &format!("--user-data-dir={}", root.display()),
                &format!("--app={target}"),
            ],
        )?;
    } else {
        return Err("This app needs a direct CE app name or HTTPS address".into());
    }
    Ok(json!({"result":"Launch requested"}))
}
pub fn board(data: &Value) -> Result<Value, String> {
    let mut payload = data.clone();
    let node = data["node"].as_str().ok_or("Choose a device")?;
    payload.as_object_mut().ok_or("Invalid board")?.remove("node");
    let target = if !node.is_empty() && run("ce-iam", &["whoami"])? == node {
        ""
    } else {
        node
    };
    let result = call("board", target, payload)?;
    if result["space"] != data["space"] || !remote::node(text(&result, "node"))
        || (!node.is_empty() && result["node"] != node)
    {
        return Err("Board identity mismatch".into());
    }
    Ok(result)
}

pub fn library(data: &Value) -> Result<Value, String> {
    let node = text(data, "node");
    let space = text(data, "space");
    if !valid(space) || (!node.is_empty() && !remote::node(node)) {
        return Err("Choose a library".into());
    }
    match text(data, "op") {
        "spaces" if node.is_empty() && space=="personal"=>call("library","",json!({"op":"spaces","space":"personal"})),
        "list" => call("library", node, json!({"op":"list","space":space})),
        "add" if node.is_empty() => call(
            "library",
            "",
            json!({"op":"add","space":space,"name":data["name"],"target":data["target"]}),
        ),
        "remove" if node.is_empty() => call(
            "library",
            "",
            json!({"op":"remove","space":space,"key":data["key"]}),
        ),
        "install" | "open" => {
            let key = text(data, "key");
            let entry = find_entry(node, space, key)?;
            let target = text(&entry, "target");
            let local = run("ce-iam", &["whoami"])?;
            if data["op"] == "install" {
                if target.starts_with("ce://library/") {
                    return Err("Choose the original app in its library".into());
                }
                let src = if node.is_empty() {
                    local.as_str()
                } else {
                    node
                };
                return call(
                    "library",
                    "",
                    json!({"op":"add","name":entry["name"],"space":"personal","target":format!("ce://library/{src}/{space}/{key}")}),
                );
            }
            if target.starts_with("ce://library/") {
                if !node.is_empty() {
                    return Err("Open the original shared library".into());
                }
                let (n, s, k) = link(target)?;
                let source = if n == local { "" } else { n };
                return open(source, &find_entry(source, s, k)?);
            }
            open(node, &entry)
        }
        _ => Err("Only the owner can edit a library here".into()),
    }
}
#[test]
fn no_nested_or_unscoped_links() {
    let id = "a".repeat(64);
    assert!(link(&format!("ce://library/{id}/team/{id}")).is_ok());
    for s in [
        "ce://library/me/team/pkg",
        "ce://library/../../evil",
        "file:///tmp",
    ] {
        assert!(link(s).is_err());
    }
}
