//! An installation grant covers exactly one catalog app on the receiving device.
use super::*;

// Only an explicit ping can mark app-control online. Cell registry entries
// remain selectable using their stable ID even when discovery times out.
pub fn targets(registry: &Value, presence: &Value) -> Vec<Value> {
    let mut rows = BTreeMap::new();
    let local = text(presence, "local");
    for n in registry.as_array().into_iter().flatten() {
        let id = text(n, "id");
        if n["local"] == false && id != local && node(id) {
            rows.insert(id, json!({"id":id,"name":n["name"],"registered":true}));
        }
    }
    for p in presence["devices"].as_array().into_iter().flatten() {
        let id = text(p, "id");
        if !node(local) || !node(id) || id == local {
            continue;
        }
        let row = rows.entry(id).or_insert_with(|| json!({"id":id,"name":"Device"}));
        row["online"] = json!(p["online"] == true);
        if p["online"] == true {
            row["platform"] = p["platform"].clone();
            if row["registered"] != true && valid(text(p,"host")) {
                row["name"] = p["host"].clone();
            }
        }
    }
    rows.into_values().collect()
}

#[test]
fn discovery_keeps_identity_separate_from_labels() {
    let (here, a, b) = ("0".repeat(64), "1".repeat(64), "2".repeat(64));
    let registry = json!([{"id":here,"local":true},{"id":a,"local":false,"name":"Studio"}]);
    let presence = json!({"local":here,"devices":[
        {"id":here,"online":true},{"id":a,"online":true,"host":"Untrusted"},
        {"id":b,"online":false,"host":"Studio"},{"id":"bad","online":true}
    ]});
    let rows = targets(&registry, &presence);
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0]["name"], "Studio");
    assert_eq!(rows[0]["online"], true);
    assert_eq!(rows[1]["name"], "Device");
    assert_eq!(rows[1]["online"], false);
    assert_eq!(targets(&registry, &Value::Null).len(), 1);
}
pub fn node(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}
fn check(data: &Value) -> Result<(&str, &str, &str), String> {
    let id = text(data, "id");
    let op = text(data, "action");
    let ticket = text(data, "ticket");
    if !id
        .strip_prefix("flatpak:")
        .or_else(|| id.strip_prefix("craft:"))
        .is_some_and(valid)
    {
        return Err("Select a supported published application".into());
    }
    match op {
        "estimate" | "install" if ticket.is_empty() => (),
        "status" | "cancel"
            if !ticket.is_empty()
                && ticket.len() <= 32
                && ticket.bytes().all(|c| c.is_ascii_digit()) =>
        {
            ()
        }
        _ => return Err("Invalid deployment request".into()),
    }
    Ok((id, op, ticket))
}
pub fn send(data: &Value) -> Result<Value, String> {
    let (id, op, ticket) = check(data)?;
    let dest = text(data, "node");
    if !node(dest) {
        return Err("Choose a device or enter its complete ce-net ID".into());
    }
    let mut cmd = Command::new("timeout");
    cmd.args([
        "42s",
        "app-control",
        "market",
        "deploy",
        "--on",
        dest,
        "--arg",
        &format!("id={id}"),
        "--arg",
        &format!("action={op}"),
    ]);
    if !ticket.is_empty() {
        cmd.args(["--arg", &format!("ticket={ticket}")]);
    }
    let output = cmd
        .stdin(Stdio::null())
        .output()
        .map_err(|_| "ce-net app control is unavailable")?;
    let v: Value = serde_json::from_slice(&output.stdout)
        .map_err(|_| "Destination did not answer. Check its Market before retrying.")?;
    if !output.status.success() || v["ok"] == false {
        return Err(text(&v, "error").chars().take(240).collect());
    }
    if v["id"] != id || v["node"] != dest || (!ticket.is_empty() && v["ticket"] != ticket) {
        return Err("The destination did not confirm the requested app and task".into());
    }
    Ok(v)
}
fn owned(job: &Value, data: &Value) -> bool {
    !text(data, "sender").is_empty()
        && job["owner"] == data["sender"]
        && job["id"] == data["id"]
        && job["ticket"] == data["ticket"]
        && job["op"] == "install"
}
pub fn receive(apps: &Apps, data: &Value) -> Result<Value, String> {
    let (id, op, _) = check(data)?;
    let owner = text(data, "sender");
    if !node(owner) || !node(text(data, "destination")) {
        return Err("Missing ce-net identity".into());
    }
    let a = apps
        .get(id)
        .filter(|a| {
            (a["kind"] == "flatpak" || (a["kind"] == "craft" && a["nativeBytes"].is_number()))
                && format!("{}:{}", text(a, "kind"), text(a, "key")) == id
        })
        .ok_or("App unavailable on this device")?;
    let mut out = json!({"id":id,"node":data["destination"]});
    if a["kind"] == "craft" && op == "estimate" {
        out["download"] = json!(format!(
            "{} MB",
            a["nativeBytes"]
                .as_u64()
                .unwrap_or_default()
                .div_ceil(1000000)
        ));
        out["reference"] = json!(format!("{} {}", id, text(a, "version")));
        out["installed"] = json!(workshop::installed(a));
        return Ok(out);
    }
    if a["kind"] == "flatpak" && matches!(op, "estimate" | "install") {
        handling::check_source()?
    }
    if op == "estimate" {
        let plan = handling::details(a, "estimate")?;
        for k in ["download", "disk", "runtime", "installed", "reference"] {
            out[k] = plan[k].clone()
        }
        return Ok(out);
    }
    let job = if op == "install" {
        handling::start_for(a, "install", owner)?
    } else {
        let j = handling::job();
        if !owned(&j, data) {
            return Err("No matching active or recent deployment".into());
        }
        if op == "cancel" {
            handling::cancel(data)?
        } else {
            j
        }
    };
    out["ticket"] = job["ticket"].clone();
    out["state"] = job["state"].clone();
    if job["state"] == "running" {
        if let Ok(progress) = handling::details(a, "progress") {
            out["percent"] = progress["percent"].clone();
            out["phase"] = progress["phase"].clone();
        }
    }
    Ok(out)
}
#[test]
fn scoped() {
    let j = json!({"owner":"one","id":"flatpak:app.example.One","op":"install","ticket":"32"});
    let mut d = json!({"sender":"one","id":j["id"],"action":"cancel","ticket":"32"});
    assert!(owned(&j, &d) && check(&d).is_ok());
    for field in ["sender", "id", "ticket"] {
        let mut x = d.clone();
        x[field] = json!("two");
        assert!(!owned(&j, &x));
    }
    d["action"] = json!("terminal");
    assert!(check(&d).is_err());
    assert!(!node("local") && !node(&"z".repeat(64)));
}
pub fn compute() -> Result<Value, String> {
    let url = run("ce-resolve", &["ce://econ/exchange"])?;
    let port = url
        .trim_end_matches('/')
        .strip_prefix("http://127.0.0.1:")
        .and_then(|s| s.parse::<u16>().ok())
        .ok_or("Local exchange unavailable")?;
    let state: Value = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout(Duration::from_secs(3))
        .build()
        .get(&format!("http://127.0.0.1:{port}/v1/state"))
        .call()
        .map_err(|_| "Exchange is offline")?
        .into_json()
        .map_err(|_| "Invalid exchange response")?;
    let p = &state["policy"];
    let mut rates = json!({});
    for (kind, field) in [
        ("llm_infer", "price_per_1k_tokens_kes"),
        ("build_task", "price_per_cpu_min_kes"),
        ("rpc_slice", "price_per_rpc_gb_hr_kes"),
    ] {
        rates[kind] = json!(p[field]
            .as_f64()
            .filter(|n| *n >= 0.)
            .ok_or("Missing exchange rate")?);
    }
    Ok(
        json!({"rates":rates,"mode":p["approval_mode"],"currency":"KES","updated":p["updated_unix"]}),
    )
}
