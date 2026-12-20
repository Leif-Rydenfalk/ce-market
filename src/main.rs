mod agent;
mod sandbox;
mod library;
mod assistant;
mod catalog;
mod directory;
mod diagnosis;
mod games;
mod handling;
mod health;
mod preview;
mod remote;
mod recipes;
mod workshop;
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    env, fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::Duration,
};
type Apps = BTreeMap<String, Value>;
fn valid(id: &str) -> bool {
    !id.is_empty()
        && id.len() < 200
        && id.as_bytes()[0].is_ascii_alphanumeric()
        && id
            .bytes()
            .all(|x| x.is_ascii_alphanumeric() || b"-_.".contains(&x))
        && !id.contains("..")
}
fn read(p: &Path) -> Value {
    fs::read(p)
        .ok()
        .and_then(|v| serde_json::from_slice(&v).ok())
        .unwrap_or_default()
}
fn root() -> PathBuf {
    env::var_os("CE_STORE_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| "/usr/local/share/ce-store".into())
}
fn appstream() -> PathBuf {
    PathBuf::from("/var/lib/flatpak/appstream/flathub/x86_64/active")
}
fn text<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or("")
}
fn index() -> Apps {
    let mut map: Apps = serde_json::from_value(read(&root().join("ce.json"))).unwrap_or_default();
    if let Err(err) = catalog::flathub(&mut map, &appstream()) {
        eprintln!("Flathub unavailable: {err}");
    }
    catalog::extras(&mut map);
    preview::discover(&mut map);
    for a in map.values_mut() {
        let key = text(a, "key").to_string();
        let kind = text(a, "kind");
        let stem = match kind {
            "craft" | "game" => key.clone(),
            "web" => format!("suite-{key}"),
            "system" => format!("desktop-{key}"),
            _ => continue,
        };
        if root().join(format!("images/{stem}-icon.webp")).is_file() {
            a["icon"] = json!(format!("/images/{stem}-icon.webp"));
        }
        for ext in ["hero.webp", "studio.png", "screen.png", "detail.png"] {
            let file = format!("{stem}-{ext}");
            if root().join("images").join(&file).is_file() {
                a["images"]
                    .as_array_mut()
                    .unwrap()
                    .push(json!(format!("/images/{file}")));
            }
        }
    }
    map
}
fn run(program: &str, args: &[&str]) -> Result<String, String> {
    let out = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("{program}: {e}"))?;
    if !out.status.success() {
        if program == "app-control" {
            if let Ok(v) = serde_json::from_slice::<Value>(&out.stdout) {
                if let Some(e) = v["error"].as_str() {
                    return Err(e.chars().take(200).collect());
                }
            }
        }
        return Err(String::from_utf8_lossy(&out.stderr)
            .lines()
            .last()
            .unwrap_or("Action was not completed")
            .chars()
            .take(200)
            .collect());
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_owned())
}
fn ce(args: &[&str]) -> Value {
    run("ce", args)
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}
fn add_sites(apps: &mut Apps) {
    for e in fs::read_dir("/run/ce-os/cell-registry")
        .into_iter()
        .flatten()
        .flatten()
    {
        let p = e.path();
        let file = p.file_name().and_then(|f| f.to_str()).unwrap_or("");
        if !file.starts_with("site.") || !file.ends_with(".cell.json") {
            continue;
        }
        let v = read(&p);
        let Some(slug) = text(&v, "ce_uri")
            .strip_prefix("ce://site/")
            .filter(|s| valid(s))
        else {
            continue;
        };
        let id = format!("site:{slug}");
        apps.insert(id.clone(),json!({"id":id,"kind":"site","key":slug,"name":slug.replace('-', " "),"category":"Hosted sites","summary":v["ce_uri"],"images":[]}));
    }
}
fn local_name() -> String {
    run("hostname", &[]).unwrap_or_else(|_| "This device".into())
}
fn installed(bin: &str) -> bool {
    env::split_paths(&env::var_os("PATH").unwrap_or_default()).any(|s| s.join(bin).is_file())
}
fn system_bin(key: &str) -> &str {
    match key {
        "files" => "ce-files-app",
        "studio" => "ce-studio",
        "openclaw" => "ce-ai-openclaw",
        "ops" => "ce-ops",
        "comms" => "ce-chat",
        "projects" => "ce-market-app",
        "code" => "code",
        _ => "ce-store-unknown",
    }
}
fn inventory(apps: &Apps) -> Value {
    let discovery = thread::spawn(|| {
        run("timeout", &["10", "app-control", "devices", "--inventory"])
            .ok().and_then(|s| serde_json::from_str::<Value>(&s).ok()).unwrap_or_default()
    });
    let host = local_name();
    let mut found = BTreeMap::<String, Vec<String>>::new();
    let mut record = |id: String, n: &str| {
        let hosts = found.entry(id).or_default();
        if !hosts.iter().any(|h| h == n) {
            hosts.push(n.to_owned());
        }
    };
    for (id, a) in apps {
        let native = text(a, "native");
        if a["kind"]=="craft" && workshop::installed(a) || !native.is_empty() && installed(native)
            || a["kind"] == "system" && installed(system_bin(text(a, "key")))
        {
            record(id.clone(), &host);
        }
    }
    for name in run("flatpak", &["list", "--app", "--columns=application"])
        .unwrap_or_default()
        .lines()
    {
        record(format!("flatpak:{name}"), &host);
    }
    let local = ce(&["cell", "ls", "--json"]);
    for item in local["cells"].as_array().into_iter().flatten() {
        record(format!("cell:{}", text(item, "api")), &host);
    }
    let rows = ce(&["app", "ls", "--json"]);
    for item in rows.as_array().into_iter().flatten() {
        record(format!("app:{}", text(item, "name")), &host);
    }
    for a in apps
        .values()
        .filter(|v| v["kind"] == "site" || (v["kind"] == "game"&&v["onlineOnly"]!=true))
    {
        record(text(a, "id").into(), &host);
    }
    let nodes = ce(&["cell", "nodes", "--json"]);
    let mut missed = vec![];
    let by_cap = apps
        .keys()
        .filter(|id| id.starts_with("flatpak:")||id.starts_with("craft:"))
        .map(|id| (control_name(id), id))
        .collect::<BTreeMap<_, _>>();
    for node in nodes
        .as_array()
        .into_iter()
        .flatten()
        .filter(|n| n["local"] == false)
    {
        let name = text(node, "name");
        if !valid(name) {
            continue;
        }
        if installed("app-control") {
            let address = text(node, "id");
            if let Ok(raw) = run("app-control", &["list", "--on", if remote::node(address) {address} else {name}]) {
                let v: Value = serde_json::from_str(&raw).unwrap_or_default();
                for item in v["apps"].as_array().into_iter().flatten().filter(|_| !remote::node(address) || v["node"] == address) {
                    let key = text(item, "name");
                    if valid(key) {
                        if let Some(id) = by_cap.get(key) {
                            record((*id).clone(), if remote::node(address) {address} else {name});
                        }
                        for prefix in ["app", "system"] {
                            let id = format!("{prefix}:{key}");
                            if apps.contains_key(&id) {
                                record(id, name);
                            }
                        }
                    }
                }
            }
        }
        let reply = ce(&["cell", "ls", "--on", name, "--json"]);
        if let Some(list) = reply["cells"].as_array() {
            for item in list {
                record(format!("cell:{}", text(item, "api")), name);
            }
        } else {
            missed.push(name);
        }
    }
    let managed = run("flatpak", &["list", "--user", "--app", "--columns=application,origin,branch"])
        .unwrap_or_default()
        .lines()
        .filter_map(|line| match line.split_whitespace().collect::<Vec<_>>().as_slice() {
            [name, "flathub", "stable"] => Some(format!("flatpak:{name}")),
            _ => None,
        })
        .collect::<Vec<_>>();
    let presence = discovery.join().unwrap_or_default();
    let targets = remote::targets(&nodes, &presence);
    for device in presence["devices"].as_array().into_iter().flatten() {
        let id = text(device, "id");
        if !targets.iter().any(|t| t["id"] == id && t["online"] == true) {
            continue;
        }
        for name in device["apps"].as_array().into_iter().flatten().filter_map(Value::as_str) {
            if let Some(app) = by_cap.get(name) {
                record((*app).clone(), id);
            }
        }
    }
    json!({"targets":targets,"local":host,"localId":presence["local"],"remaining":presence["remaining"],"installed":found,"managed":managed,"unavailable":missed,"door":local["cells"].is_array()})
}
fn github(s: &str) -> Option<String> {
    let s = s.trim().trim_end_matches('/').trim_end_matches(".git");
    let s = s
        .strip_prefix("https://github.com/")
        .or_else(|| s.strip_prefix("github.com/"))
        .unwrap_or(s);
    let (owner, repo) = s.split_once('/')?;
    (valid(owner) && valid(repo)).then(|| s.to_lowercase())
}
fn find<'a>(apps: &'a Apps, q: &str) -> Vec<&'a Value> {
    let query = q.to_lowercase();
    let gh = github(&query);
    apps.values()
        .filter(|a| {
            if let Some(repo) = &gh {
                a["github"]
                    .as_array()
                    .is_some_and(|items| items.iter().any(|x| x.as_str() == Some(repo)))
            } else {
                let words = format!(
                    "{} {} {} {} {} {}",
                    text(a, "name"),
                    text(a, "id"),
                    text(a, "category"),
                    text(a, "summary"),
                    a["ops"],
                    a["tags"]
                )
                .to_lowercase();
                query.split_whitespace().all(|word| words.contains(word))
            }
        })
        .collect()
}

fn spawn(cmd: &str, args: &[&str]) -> Result<String, String> {
    Command::new(cmd)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| "Launch requested".into())
        .map_err(|e| format!("{cmd}: {e}"))
}
fn open_local(a: &Value) -> Result<String, String> {
    let key = text(a, "key");
    match text(a, "kind") {
        "system" => match key {
            "studio" => spawn("ce-studio", &["0"]),
            "projects" => spawn("ce-market-app", &["--projects"]),
            "ops" | "comms" | "openclaw" | "code" => spawn(
                "ce-studio",
                &[match key {
                    "ops" => "1",
                    "comms" => "3",
                    "openclaw" => "5",
                    _ => "2",
                }],
            ),
            _ => spawn(system_bin(key), &[]),
        },
        "game" => games::launch(key),
        "site" => spawn("ce-net-browser", &[&format!("ce://site/{key}")]),
        "craft" if workshop::installed(a) => run("app-control", &["open",&control_name(text(a,"id")),"--desktop"]),
        "web" | "craft" => spawn("xdg-open", &[text(a, "url")]),
        "flatpak" => run("app-control", &["open", &control_name(text(a, "id")), "--desktop"]),
        "app" => spawn("ce", &["app", "run", key]),
        "cell" => run("ce", &["cell", "ops", key, "--json"]),
        _ => Err("No launch adapter".into()),
    }
}
fn resolve<'a>(apps: &'a Apps, target: &str) -> Result<&'a Value, String> {
    let id = if let Some(path) = target.strip_prefix("ce://app/") {
        path.replacen('/', ":", 1)
    } else {
        target.to_string()
    };
    if let Some(a) = apps.get(&id) {
        return Ok(a);
    }
    if github(target).is_some() {
        let list = find(apps, target);
        if list.len() == 1 {
            return Ok(list[0]);
        }
        return Err(format!("Found {} matching packages. Choose a specific published package ID. Unpackaged source requires a build and capability definition.",list.len()));
    }
    Err("Unknown catalog ID".into())
}
fn act(apps: &Apps, op: &str, target: &str, node: &str) -> Result<String, String> {
    let a = resolve(apps, target)?;
    let key = text(a, "key");
    let kind = text(a, "kind");
    if !valid(key) {
        return Err("Invalid package ID".into());
    }
    if matches!(op, "install" | "uninstall" | "update") && !node.is_empty() && node != local_name()
    {
        if op=="install" && matches!(kind,"flatpak"|"craft") {
            return remote::send(&json!({"action":"install","node":node,"id":a["id"]})).map(|v|v.to_string());
        }
        return Err("This action requires a separate destination capability.".into());
    }
    if kind=="craft" && matches!(op,"install"|"uninstall") {
        return workshop::run_job(a,op)
    }
    if matches!(op, "uninstall" | "update") {
        return handling::perform(a, op);
    }
    if op == "install" {
        return match kind {
            "flatpak" => install_package(a),
            "cell" | "app" => {
                Err("No isolated adapter verified for this package. Installation blocked.".into())
            }
            _ => Err("No compatible install package".into()),
        };
    }
    if kind == "repo" {
        return Err("Source listing only. No published adapter.".into());
    }
    if matches!(kind,"flatpak"|"craft") && op=="open" && remote::node(node) {
        // app-control verifies the separate launch grant at the destination.
        return run("app-control", &["open", &control_name(text(a,"id")), "--on", node]);
    }
    let auto = node.is_empty()
        && target.starts_with("ce://app/")
        && matches!(kind, "flatpak" | "app" | "cell");
    let inv = if auto || (!node.is_empty() && node != local_name()) {
        inventory(apps)
    } else {
        Value::Null
    };
    let node = if auto {
        inv["installed"][text(a, "id")]
            .as_array()
            .and_then(|list| list.first())
            .and_then(Value::as_str)
            .ok_or("No installation found on reachable devices")?
    } else {
        node
    };
    if !node.is_empty() && node != local_name() {
        if !valid(node) {
            return Err("Invalid device name".into());
        }
        let id = text(a, "id");
        if !inv["installed"][id]
            .as_array()
            .is_some_and(|list| list.iter().any(|host| host == node))
        {
            return Err("Device unavailable. Refresh the device list.".into());
        }
        if kind == "cell" {
            return Err(
                "Remote schema inspection is unavailable. Use ce-store call with --on.".into(),
            );
        }
        let name = if matches!(kind,"flatpak"|"craft") {
            control_name(text(a, "id"))
        } else {
            key.into()
        };
        return run("app-control", &["open", &name, "--on", node]);
    }
    open_local(a)
}
fn feedback(input: &Value, write: bool) -> Result<Value, String> {
    let id = text(input, "id");
    let client = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(4))
        .build();
    let path = "http://127.0.0.1:19740/v1/db/store-discussion/records";
    let response=if write{
    let title=text(input,"body").trim();let name=text(input,"by").trim();let parent=text(input,"parent");
    let stars=input["stars"].as_u64().unwrap_or(0);
    if title.is_empty()||title.chars().count()>200||name.is_empty()||name.chars().count()>48||stars>5||(!parent.is_empty()&&(!valid(parent)||stars>0)){return Err("Check your name, rating and message.".into())}
    let post=json!({"title":title,"category":if stars>0{"review"}else{"discussion"},"data":{"app":id,"by":name,"parent":parent,"stars":stars,"version":text(input,"version").chars().take(48).collect::<String>()}});
    client.post(path).send_json(&post)
 }else{client.get(path).query("q",id).call()}.map_err(|_|"The shared board is unavailable")?;
    let v: Value = response.into_json().map_err(|_| "Invalid board reply")?;
    if write {
        return if v["record"]["applied"] == true {
            Ok(json!({"saved":true}))
        } else {
            Err("Post not confirmed".into())
        };
    }
    Ok(Value::Array(
        v["records"]
            .as_array()
            .ok_or("Missing records")?
            .iter()
            .filter(|r| r["data"]["app"] == id)
            .cloned()
            .collect(),
    ))
}

fn control_name(id: &str) -> String {
    let mut out = String::from("market.");
    for b in id.bytes() {
        match b {
            b'a'..=b'z' | b'0'..=b'9' | b'.' | b'-' => out.push(char::from(b)),
            b':' => out.push('.'),
            _ => out.push_str(&format!("_{b:02x}")),
        }
    }
    if out.len() > 64 {
        // Long public package IDs need a short stable name. Collisions are checked before writing.
        let n = id.bytes().fold(0xcbf29ce484222325u64, |x, c| {
            (x ^ u64::from(c)).wrapping_mul(0x100000001b3)
        });
        out.truncate(44);
        out.push_str(&format!(".{n:016x}"));
    }
    out
}
fn declaration(a: &Value) -> Value {
    let id = text(a, "id");
    json!({"platform":"linux","name":control_name(id),"summary":format!("Open {} from Market",text(a,"name")),
        "open":["/usr/local/bin/ce-store","contain",id],"close":["/usr/bin/false"],"market_id":id})
}
fn bind(a: &Value) -> Result<String, String> {
    let key = text(a, "key");
    if a["kind"] != "flatpak" || !valid(key) {
        return Err("Expected a Flatpak application".into());
    }
    let reference = run("flatpak", &["info", "--user", "--show-ref", key])?;
    if reference != format!("app/{key}/{}/stable", env::consts::ARCH) {
        return Err("Installed reference did not match".into());
    }
    register_action(a,&reference)
}
fn register_action(a:&Value, reference:&str)->Result<String,String>{
    let id=text(a,"id");
    let dir = PathBuf::from(env::var_os("HOME").ok_or("Missing home directory")?)
        .join(".config/app-control/apps");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let name = control_name(id);
    let p = dir.join(format!("{name}.json"));
    let d = declaration(a);
    if p.exists() {
        let mut old = d.clone();
        old["open"][1] = json!("open");
        if read(&p) == old {
            let tmp = p.with_extension("migration");
            fs::write(&tmp, d.to_string())
                .and_then(|_| fs::rename(&tmp, &p))
                .map_err(|e| e.to_string())?;
        } else if read(&p) != d {
            return Err("App is installed. An existing capability declaration differs.".into());
        }
    } else {
        use std::io::Write;
        let tmp = dir.join(format!(".{name}.{}.new", std::process::id()));
        let mut f = fs::File::create_new(&tmp).map_err(|e| e.to_string())?;
        f.write_all(d.to_string().as_bytes())
            .and_then(|_| f.sync_all())
            .and_then(|_| fs::hard_link(&tmp, &p))
            .map_err(|e| e.to_string())?;
        let _ = fs::remove_file(tmp);
    }
    Ok(format!("{reference} • app.control:open:{name}"))
}
fn install_package(a: &Value) -> Result<String, String> {
    let key = text(a, "key");
    if run("flatpak", &["info", "--user", "--show-ref", key]).is_err() {
        let remotes = run("flatpak", &["remotes", "--user", "--columns=name,url"])?;
        if let Some(entry) = remotes
            .lines()
            .find(|s| s.split_whitespace().next() == Some("flathub"))
        {
            if !matches!(
                entry.split_whitespace().nth(1),
                Some("https://dl.flathub.org/repo/" | "https://dl.flathub.org/repo")
            ) {
                return Err("Unexpected user Flathub source".into());
            }
        } else {
            run(
                "timeout",
                &[
                    "20s",
                    "flatpak",
                    "remote-add",
                    "--user",
                    "--if-not-exists",
                    "flathub",
                    "https://dl.flathub.org/repo/flathub.flatpakrepo",
                ],
            )?;
        }
        return handling::perform(a, "install");
    }
    if run("flatpak", &["info", "--user", "--show-origin", key])? != "flathub" {
        return Err("Unknown origin".into());
    }
    bind(a)
}

const ADDR: &str = "127.0.0.1:19743";
fn route(
    req: &mut tiny_http::Request,
    apps: &Apps,
    body: &[u8],
) -> Result<(&'static str, Vec<u8>), String> {
    let json_type = "application/json";
    let header = |key: &'static str| {
        req.headers()
            .iter()
            .find(|h| h.field.equiv(key))
            .map(|h| h.value.as_str())
            .unwrap_or_default()
    };
    if header("Host") != ADDR {
        return Err("Open the local store".into());
    }
    let url = req.url().to_string();
    if req.method() == &tiny_http::Method::Get {
        let page = match url.as_str() {
            "/" => Some(("text/html; charset=utf-8", "index.html")),
            "/style.css" => Some(("text/css", "style.css")),
            "/ui.js" => Some(("text/javascript", "ui.js")),
            _ => None,
        };
        if let Some((mime, file)) = page {
            return Ok((
                mime,
                fs::read(root().join(file)).map_err(|_| "Store resources unavailable")?,
            ));
        }
        match url.as_str() {
            "/catalog" => return Ok((json_type, body.to_vec())),
            "/inventory" => {
                agent::owner(req)?;
                return Ok((json_type, inventory(apps).to_string().into_bytes()));
            }
            "/health" => {
                return Ok((
                    json_type,
                    json!({"count":apps.len(),"packages":directory::count()}).to_string().into_bytes(),
                ))
            }
            _ => {}
        }
        if let Some(name) = url.strip_prefix("/readme/") {
            return Ok(("image/png", preview::picture(name)?));
        }
        if let Some(name) = url.strip_prefix("/images/").filter(|s| valid(s)) {
            let mime = if name.ends_with(".webp") {
                "image/webp"
            } else {
                "image/png"
            };
            return Ok((
                mime,
                fs::read(root().join("images").join(name)).map_err(|_| "No preview")?,
            ));
        }
        if let Some(icon) = url
            .strip_prefix("/icon/")
            .filter(|s| valid(s) && s.ends_with(".png"))
        {
            return Ok((
                "image/png",
                fs::read(appstream().join("icons/64x64").join(icon)).map_err(|_| "No icon")?,
            ));
        }
        return Err("Not found".into());
    }
    if req.method() != &tiny_http::Method::Post
        || header("Origin") != format!("http://{ADDR}")
        || header("Content-Type") != "application/json"
        || req.body_length().unwrap_or(9999) > 4096
    {
        return Err("Use the local application".into());
    }
    if matches!(url.as_str(),"/library"|"/install"|"/receive"|"/deployment"|"/build"|"/edit"|"/open"|"/cancel"|"/update"|"/uninstall"|"/terminal"){agent::owner(req)?;}
    let data: Value = serde_json::from_reader(req.as_reader()).map_err(|_| "Invalid input")?;
    let id = text(&data, "id");
    let result = match url.as_str() {
        "/board" => {
            agent::owner(req)?;
            library::board(&data)?
        },
        "/library" => library::library(&data)?,
        "/recipe" => recipes::plan(apps,id)?,
        "/compute" => remote::compute()?,
        "/deployment" => remote::send(&data)?,
        "/receive" => remote::receive(apps,&data)?,
        "/lookup" => {
            let q = text(&data, "query");
            let start = data["offset"].as_u64().unwrap_or_default() as usize;
            json!(find(apps, q)
                .into_iter()
                .skip(start)
                .take(24)
                .collect::<Vec<_>>())
        }
        "/directory" => directory::page(text(&data, "query"), data["offset"].as_u64().unwrap_or_default() as usize, 48),
        "/item" if id.starts_with("pkg:") => directory::get(id).ok_or("Unknown package")?,
        "/item" => resolve(apps, id)?.clone(),
        "/devices" => {
            agent::owner(req)?;
            inventory(apps)
        },
        "/projects" => {
            let url = "http://127.0.0.1:19740/v1/db/ce-projects/records";
            let client = ureq::AgentBuilder::new()
                .timeout(Duration::from_secs(4))
                .build();
            let reply = if id == "post" {
                let project = text(&data, "project").trim();
                let by = text(&data, "by").trim();
                let body = text(&data, "body").trim();
                let category = text(&data, "category");
                if !matches!(category, "request" | "offer")
                    || [(by, 48), (project, 80), (body, 200)]
                        .iter()
                        .any(|(v, max)| v.is_empty() || v.chars().count() > *max)
                {
                    return Err("Check the project and message".into());
                }
                client.post(url).send_json(
                    json!({"title":body,"category":category,"data":{"by":by,"project":project}}),
                )
            } else {
                client.get(url).call()
            }
            .map_err(|_| "Project board unavailable")?;
            let v: Value = reply.into_json().map_err(|_| "Invalid board response")?;
            if id == "post" && v["record"]["applied"] != true {
                return Err("Save not confirmed. Refresh before retrying.".into());
            }
            v
        }
        "/incidents" => health::report(),
        "/stats" => {
            let v = ce(&["cell", "call", "machine.stats", "Read", "null", "--json"]);
            if !v["cpus"].is_number() {
                return Err("Device readings unavailable".into());
            }
            v
        }
        "/publish" => {
            let slug = text(&data, "slug");
            if !valid(slug)
                || slug.len() > 60
                || !slug
                    .bytes()
                    .all(|x| x.is_ascii_lowercase() || x.is_ascii_digit() || x == b'-')
            {
                return Err("Use a lowercase site name with numbers or hyphens.".into());
            }
            let replicas = data["replicas"]
                .as_u64()
                .filter(|n| (1..=12).contains(n))
                .ok_or("Select 1 to 12 replicas")?
                .to_string();
            let folder = run(
                "zenity",
                &[
                    "--file-selection",
                    "--directory",
                    "--title=Select a public site folder",
                ],
            )
            .map_err(|_| "No folder selected")?;
            let folder = PathBuf::from(folder)
                .canonicalize()
                .map_err(|_| "Invalid directory")?;
            let path = folder.to_str().ok_or("Invalid path")?;
            if !folder.join("index.html").is_file()
                || folder.join(".git").exists()
                || folder.join(".env").exists()
            {
                return Err(
                    "Choose the built site folder with index.html. Exclude .git and .env.".into(),
                );
            }
            run("zenity",&["--question","--no-markup","--title=Publish site","--ok-label=Publish","--text",&format!("Publish all files in {path} to ce://site/{slug} on {replicas} device(s)? Check that every file can be shared.")]).map_err(|_|"Publish cancelled")?;
            run(
                "/usr/local/bin/ce-deploy",
                &[path, "--name", slug, "--replicas", &replicas],
            )?;
            json!({"result":format!("Deployment submitted for ce://site/{slug}")})
        }
        "/tools" => match id {
            "tile" => json!({"result":run("ce-grid-tile",&["--manual"])?}),
            "agents" => {
                let v: Value = serde_json::from_str(&run("ce-agent", &["ls"])?)
                    .map_err(|_| "Agent list unavailable")?;
                json!({"result":v.as_array().into_iter().flatten().take(30).map(|t|format!("{}   ·   {}   ·   {}",text(t,"mode"),text(t,"status"),text(t,"model"))).collect::<Vec<_>>().join("\n")})
            }
            _ => return Err("Unknown tool".into()),
        },
        "/versions" | "/play" | "/select" => {
            let a = resolve(apps, id)?;
            if a["kind"] != "game" {
                return Err("Not a game".into());
            }
            games::versions(text(a, "key"), &url[1..], text(&data, "version"))?
        }
        "/diagnose" => diagnosis::explain(&data)?,
        "/auto-help" => diagnosis::settings(&data)?,
        "/copilot" => {
            agent::owner(req)?;
            let pkg=directory::get(id);
            let app=apps.get(id).or(pkg.as_ref()).ok_or("Select an app")?;
            agent::chat(apps,app,text(&data,"question"),text(&data,"grant"))?
        },
        "/assist" => assistant::help(apps, &data)?,
        "/estimate" | "/progress" | "/terminal" => {
            handling::details(resolve(apps, id)?, &url[1..])?
        }
        "/job" => handling::job(),
        "/cancel" => handling::cancel(&data)?,
        "/install" if text(&data,"node").is_empty() => library::start(resolve(apps,id)?,"install")?,
        "/install" | "/uninstall" | "/update" | "/edit" | "/build" => {
            handling::start(resolve(apps, id)?, &url[1..], text(&data, "node"))?
        }
        "/open" => {
            json!({"result":act(apps,&url[1..],id,text(&data,"node"))?.chars().take(2500).collect::<String>()})
        }
        "/reviews" | "/post" if apps.contains_key(id) || directory::get(id).is_some() => feedback(&data, url == "/post")?,
        _ => return Err("Unknown action".into()),
    };
    Ok((json_type, result.to_string().into_bytes()))
}
fn serve(apps: Apps) {
    games::start();
    use tiny_http::{Header, Response, Server};
    let server = Server::http(ADDR).expect("start CE store");
    health::start();
    let body = serde_json::to_vec(&apps.values().collect::<Vec<_>>()).unwrap();
    thread::scope(|s| {
        for _ in 0..6 {
            s.spawn(||{
    for mut r in server.incoming_requests(){
       let (code,mime,bytes)=match route(&mut r,&apps,&body){Ok((m,b))=>(200,m,b),Err(e)=>(400,"application/json",json!({"error":e}).to_string().into_bytes())};
       let mut resp=Response::from_data(bytes).with_status_code(code);
       for (k,v) in [("Content-Type",mime),("Cache-Control",if mime.starts_with("image/"){"private,max-age=3600"}else{"no-store"}),("Referrer-Policy","no-referrer"),("X-Content-Type-Options","nosniff"),("Content-Security-Policy","default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; img-src 'self' https://dl.flathub.org; style-src 'self' 'unsafe-inline'")]{
          resp.add_header(Header::from_bytes(k,v).unwrap());
       }
       let _=r.respond(resp);
    }
 });
        }
    });
}

fn main() {
    let args: Vec<_> = env::args().skip(1).collect();
    let op = args.first().map(String::as_str).unwrap_or("help");
    let target = args.get(1).map(String::as_str).unwrap_or("");
    if op == "pi-turn" {
        if let Err(e) = agent::run(target) { eprintln!("{e}"); std::process::exit(1) }
        return;
    }
    if op == "syntax" {
        if let Err(e) = workshop::syntax(target) {
            eprintln!("{e}");
            std::process::exit(1)
        }
        return;
    }
    if op == "prepare-game" {
        games::prepare(target).expect("prepare release");
        return;
    }
    if op == "packages" {
        if let Err(e) = directory::compile(target) {
            eprintln!("{e}");
            std::process::exit(1)
        }
        return;
    }
    if op == "directory" {
        println!("{}",directory::page(target,args.get(2).and_then(|s|s.parse().ok()).unwrap_or(0),48));
        return;
    }
    if op == "show" && target.starts_with("pkg:") {
        println!("{}",directory::get(target).unwrap_or_default());
        return;
    }
    if op == "manifests" {
        println!("{}", json!(catalog::manifests(Path::new(target))));
        return;
    }
    if op == "index" {
        println!("{}", json!(index()));
        return;
    }
    let mut apps: Apps =
        serde_json::from_value(read(&root().join("catalog.json"))).unwrap_or_default();
    add_sites(&mut apps);
    workshop::enrich(&mut apps);
    match op {
 "serve"=>serve(apps),
 "capture"=>if let Err(e)=preview::scrape(&apps,target){eprintln!("{e}");std::process::exit(1)},
 "call"=>{
   let Some(a)=apps.get(target).filter(|a|a["kind"]=="cell")else{eprintln!("Select a cell ID");std::process::exit(2)};
   let operation=args.get(2).map(String::as_str).unwrap_or("");let input=args.get(3).map(String::as_str).unwrap_or("null");
   if !valid(operation)||serde_json::from_str::<Value>(input).is_err(){eprintln!("Expected an operation and JSON");std::process::exit(2)}
   let mut cmd=Command::new("ce");cmd.args(["cell","call",text(a,"key"),operation,input,"--json"]);
   if let Some(node)=args.windows(2).find(|p|p[0]=="--on"){if !valid(&node[1]){std::process::exit(2)}cmd.args(["--on",&node[1]]);}
   std::process::exit(cmd.status().ok().and_then(|x|x.code()).unwrap_or(1))
 },
 "assist"=>{let mut data:Value=serde_json::from_str(target).unwrap_or_default();if target=="-"{data=serde_json::from_reader(std::io::stdin()).unwrap_or_default()}match assistant::help(&apps,&data){Ok(v)=>println!("{v}"),Err(e)=>{eprintln!("{e}");std::process::exit(1)}}},
 "contain"=>{match resolve(&apps,target).and_then(handling::contain){Ok(_)=>(),Err(e)=>{eprintln!("{e}");std::process::exit(1)}}},
 "open"|"install"|"uninstall"|"update"=>{
   let result=resolve(&apps,target).and_then(|v|{
     if op!="open"&&!args.iter().any(|s|s=="--yes"){return Ok(format!("Plan only. {op} {} via {} with --yes",text(v,"id"),text(v,"kind")))}
     act(&apps,op,target,args.windows(2).find(|x|x[0]=="--on").map(|x|x[1].as_str()).unwrap_or(""))
   });
   match result{Ok(msg)=>println!("{}",json!({"result":msg})),Err(e)=>{eprintln!("{}",json!({"error":e}));std::process::exit(1)}}
 },
 "search"|"list"=>println!("{}",json!(find(&apps,target).into_iter().take(if op=="list"{usize::MAX}else{100}).collect::<Vec<_>>())),
 "inventory"=>println!("{}",inventory(&apps)),
 "show"=>println!("{}",apps.get(target).unwrap_or(&Value::Null)),
 _=>println!("ce-store search <words> | directory <words> [offset] | list | show <id> | inventory | call <cell:id> <op> <json> [--on device] | open <id> [--on device] | install <id or GitHub URL> [--yes]")
 }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn github_uses_an_exact_published_mapping() {
        let mut apps = Apps::new();
        apps.insert(
            "flatpak:org.freecad.FreeCAD".into(),
            json!({"id":"flatpak:org.freecad.FreeCAD","github":["freecad/freecad"]}),
        );
        assert!(resolve(&apps, "https://github.com/FreeCAD/FreeCAD.git").is_ok());
        assert!(resolve(&apps, "https://github.com/FreeCAD/FreeCAD/other").is_err());
        assert!(resolve(&apps, "other/freecad").is_err());
        assert!(resolve(&apps, "ce://app/flatpak/org.freecad.FreeCAD").is_ok());
        apps.insert("other".into(), json!({"github":["freecad/freecad"]}));
        assert!(resolve(&apps, "freecad/freecad").is_err());
    }
    #[test]
    fn distinct_capabilities() {
        let id = "flatpak:org.freecad.FreeCAD";
        let name = control_name(id);
        assert!(name.len() <= 64 && valid(&name));
        assert_ne!(name, control_name("flatpak:org.freecad.freecad"));
        let d = declaration(&json!({"name":"FreeCAD","id":id}));
        assert_eq!(d["open"], json!(["/usr/local/bin/ce-store", "contain", id]));
        assert!(d.get("args").is_none());
        assert!(control_name(&"a".repeat(130)).len() <= 64);
    }
}

#[test]
fn brand_is_lowercase(){
    for file in ["ui/ui.js","editor/extension.js","editor/package.json","src/agent.rs","src/market-agent.mjs","src/assistant.rs","src/catalog.rs","src/health.rs","src/recipes.rs","src/remote.rs","src/workshop.rs"] {
        let s=std::fs::read_to_string(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(file)).unwrap();
        for word in s.as_bytes().windows(6){
            if word.eq_ignore_ascii_case(b"ce-net"){assert_eq!(word,b"ce-net","{file}");}
        }
    }
}
