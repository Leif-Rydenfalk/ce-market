use super::*;
use std::io::Write;
use std::sync::Mutex;
static TRANSACTION: Mutex<()> = Mutex::new(());
static JOB: Mutex<Option<Value>> = Mutex::new(None);
pub fn job() -> Value {
    JOB.lock().unwrap().clone().unwrap_or(Value::Null)
}
pub fn cancel(data: &Value) -> Result<Value, String> {
    let mut j = JOB.lock().unwrap();
    let v = j
        .as_mut()
        .filter(|v| {
            v["ticket"] == data["ticket"] && v["id"] == data["id"] && v["state"] == "running"
        })
        .ok_or("Task no longer running")?;
    v["state"] = json!("cancelling");
    Ok(v.clone())
}
pub fn cancelled() -> bool {
    job()["state"] == "cancelling"
}
pub fn start(a: &Value, op: &str, node: &str) -> Result<Value, String> {
    if !node.is_empty() && node != local_name() {
        return Err("Package changes are local only".into());
    }
    start_for(a, op, "")
}
pub fn start_for(a: &Value, op: &str, owner: &str) -> Result<Value, String> {
    let edit = matches!(op,"edit"|"build") && a["github"].as_array().is_some_and(|v| v.len() == 1);
    let native = a["kind"] == "craft"
        && a["nativeBytes"].is_number()
        && matches!(op, "install" | "uninstall");
    if !(edit
        || native
        || (a["kind"] == "flatpak"
            && valid(text(a, "key"))
            && matches!(op, "install" | "update" | "uninstall")))
    {
        return Err("Unsupported package transaction".into());
    }
    let ticket = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos()
        .to_string();
    let initial = json!({"owner":owner,"ticket":ticket,"id":a["id"],"op":op,"name":a["name"],"state":"running"});
    {
        let mut guard = JOB.lock().unwrap();
        if guard
            .as_ref()
            .is_some_and(|v| matches!(text(v, "state"), "running" | "cancelling"))
        {
            return Err("A package change is in progress. Open Downloads to manage it.".into());
        }
        *guard = Some(initial.clone())
    }
    let package = a.clone();
    let verb = op.to_owned();
    thread::spawn(move || {
        let result = if edit || native {
            workshop::run_job(&package, &verb)
        } else if verb == "install" {
            install_package(&package)
        } else {
            perform(&package, &verb)
        };
        let failure = result
            .as_ref()
            .err()
            .filter(|e| e.as_str() != "Cancelled")
            .cloned();
        if let Some(v) = JOB.lock().unwrap().as_mut() {
            match result {
                Ok(msg) => {
                    v["state"] = json!("done");
                    v["result"] = json!(msg)
                }
                Err(err) => {
                    v["state"] = json!(if err == "Cancelled" {
                        "cancelled"
                    } else {
                        "error"
                    });
                    v["result"] = json!(err)
                }
            }
        }
        if let Some(error) = failure {
            let data = json!({"event":verb,"error":error});
            if let Ok(advice) = diagnosis::explain(&data) {
                if let Some(task) = JOB
                    .lock()
                    .unwrap()
                    .as_mut()
                    .filter(|j| j["ticket"] == ticket)
                {
                    task["advice"] = advice;
                }
            }
        }
    });
    Ok(initial)
}
pub fn record(key: &str) -> PathBuf {
    PathBuf::from(env::var_os("HOME").unwrap_or_default())
        .join(".local/state/ce-store")
        .join(format!("{key}.log"))
}
fn reference(key: &str) -> String {
    format!("app/{key}/{}/stable", env::consts::ARCH)
}
fn size(meta: &str, field: &str) -> String {
    meta.lines()
        .find_map(|s| s.trim().strip_prefix(field))
        .unwrap_or("")
        .trim()
        .replace('\u{a0}', " ")
}
fn percentage(line: &str) -> Option<f64> {
    let value = line.split_once('%')?.0.split_whitespace().next_back()?;
    let n = value.parse::<f64>().ok()?;
    (0.0..=100.0).contains(&n).then_some(n)
}

// Curl writes each sample with a carriage return. Don't carry the last
// percentage of a tiny signature file into the archive or verification step.
fn transfer(raw: &str, craft: bool) -> (Option<&'static str>, Option<f64>) {
    let mut percent = None;
    for line in raw.rsplit(['\r', '\n']).filter(|s| !s.is_empty()) {
        if craft {
            if line.starts_with("Check ArtCraft signature") {
                return (Some("Verifying signature"), None);
            }
            if line.starts_with("Unpack inside") {
                return (Some("Unpacking"), None);
            }
            if line.starts_with("Download ") {
                return if line.ends_with(".asc") {
                    (Some("Fetching signature files"), None)
                } else {
                    (Some("Downloading"), percent)
                };
            }
            if line.starts_with("Verified cached ") {
                return (Some("Using verified download"), None);
            }
        }
        if percent.is_none() {
            percent = percentage(line);
            if !craft && percent.is_some() { break; }
        }
    }
    (None, percent)
}

#[test]
fn download_phases() {
    let mut log = "Download app.deb.asc\n#### 100.0%\r".to_owned();
    assert_eq!(transfer(&log,true), (Some("Fetching signature files"),None));
    log.push_str("\nDownload app.deb\n");
    assert_eq!(transfer(&log,true), (Some("Downloading"),None));
    log.push_str("## 41.7%\r### 62.8%\r");
    assert_eq!(transfer(&log,true), (Some("Downloading"),Some(62.8)));
    log.push_str("Check ArtCraft signature with sqv\nABC\n");
    assert_eq!(transfer(&log,true), (Some("Verifying signature"),None));
    log.push_str("Unpack inside a private container\n");
    assert_eq!(transfer(&log,true), (Some("Unpacking"),None));
    assert_eq!(transfer("1/2 27% 1 MB/s",false).1,Some(27.0));
    for invalid in ["101%", "NaN%", "-2%", ""] {
        assert_eq!(percentage(invalid),None);
    }
}

pub fn details(a: &Value, verb: &str) -> Result<Value, String> {
    let key = text(a, "key");
    let current = job();
    let custom = a["kind"] == "craft" || (current["id"] == a["id"] && matches!(text(&current,"op"),"edit"|"build"));
    if custom && verb == "estimate" {
        return Err("See the release size on this app".into());
    }
    if !custom && (!valid(key) || a["kind"] != "flatpak") {
        return Err("A container adapter is required".into());
    }
    let log = if custom {
        record(&control_name(text(a, "id")))
    } else {
        record(key)
    };
    if verb == "terminal" {
        if !log.is_file() {
            return Err("Start a transaction first".into());
        }
        return spawn(
            "xfce4-terminal",
            &[
                "--disable-server",
                "--title=Market installation",
                "--execute",
                "tail",
                "-n",
                "60",
                "-f",
                log.to_str().ok_or("Invalid log path")?,
            ],
        )
        .map(Value::String);
    }
    if verb == "progress" {
        let raw = fs::read_to_string(log).unwrap_or_default();
        let lines = raw
            .split(['\r', '\n'])
            .filter(|s| !s.is_empty())
            .rev()
            .take(15)
            .collect::<Vec<_>>();
        let (phase, pct) = transfer(&raw, a["kind"] == "craft" && current["op"] == "install");
        return Ok(json!({"phase":phase,"percent":pct,"lines":lines.into_iter().rev().collect::<Vec<_>>()}));
    }
    let reference = reference(key);
    let installed = run("flatpak", &["info", "--user", "--show-origin", &reference]).as_deref()
        == Ok("flathub");
    let remote_info = |package: &str| {
        let info = |scope: &str| {
            run(
                "timeout",
                &["7s", "flatpak", "remote-info", scope, "flathub", package],
            )
        };
        info("--user").or_else(|_| info("--system"))
    };
    let meta = remote_info(&reference)
        .map_err(|_| "Download size unavailable. Check the Flathub connection and retry.")?;
    let runtime = size(&meta, "Runtime:");
    let extra = if !runtime.is_empty() && run("flatpak", &["info", "--user", &runtime]).is_err() {
        remote_info(&runtime)
            .map(|r| size(&r, "Download:"))
            .unwrap_or_default()
    } else {
        String::new()
    };
    Ok(
        json!({"download":size(&meta,"Download:"),"disk":size(&meta,"Installed:"),"runtime":extra,"installed":installed,"right":format!("app.control:open:{}",control_name(text(a,"id"))),"reference":reference}),
    )
}
fn trusted_config(config: &str) -> bool {
    let mut selected = false;
    let mut matched = false;
    let mut values = BTreeMap::new();
    for line in config.lines().map(str::trim) {
        if line.starts_with('[') {
            selected = line == r#"[remote "flathub"]"#;
            if selected && matched {
                return false;
            }
            matched |= selected;
        } else if selected {
            if let Some((key, val)) = line.split_once('=') {
                if values.insert(key.trim(), val.trim()).is_some() {
                    return false;
                }
            }
        }
    }
    matches!(
        values.get("url"),
        Some(&"https://dl.flathub.org/repo/") | Some(&"https://dl.flathub.org/repo")
    ) && values.get("gpg-verify") == Some(&"true")
        && values.get("gpg-verify-summary") == Some(&"true")
}
pub fn check_source() -> Result<(), String> {
    let base = env::var_os("FLATPAK_USER_DIR")
        .map(PathBuf::from)
        .or_else(|| env::var_os("XDG_DATA_HOME").map(|v| PathBuf::from(v).join("flatpak")))
        .unwrap_or_else(|| {
            PathBuf::from(env::var_os("HOME").unwrap_or_default()).join(".local/share/flatpak")
        });
    if !trusted_config(&fs::read_to_string(base.join("repo/config")).unwrap_or_default()) {
        return Err("Installation blocked. Expected the Flathub user source with package and summary signature verification enabled.".into());
    }
    Ok(())
}
#[test]
fn strict_source() {
    let good="[remote \"flathub\"]\nurl=https://dl.flathub.org/repo/\ngpg-verify=true\ngpg-verify-summary=true";
    assert!(trusted_config(good));
    assert!(!trusted_config(&good.replace("true", "false")));
    assert!(!trusted_config(
        &good.replace("dl.flathub.org", "elsewhere.invalid")
    ));
    assert!(!trusted_config(&format!("{good}\ngpg-verify=false")));
}
pub fn perform(a: &Value, verb: &str) -> Result<String, String> {
    let _guard = TRANSACTION
        .try_lock()
        .map_err(|_| "Another package change is running.")?;
    let key = text(a, "key");
    if !valid(key) || a["kind"] != "flatpak" {
        return Err("No isolated package".into());
    }
    if run("id", &["-u"])? == "0" {
        return Err("Run Market as a desktop user".into());
    }
    let reference = reference(key);
    if verb != "uninstall" {
        check_source()?
    }
    let mut args = vec![verb, "--user", "--assumeyes"];
    if verb == "install" {
        args.push("flathub")
    } else if matches!(verb, "uninstall" | "update") {
        if run("flatpak", &["info", "--user", "--show-origin", &reference])? != "flathub" {
            return Err("Only local user Flathub packages can be changed".into());
        }
    } else {
        return Err("Unknown transaction".into());
    }
    args.push(&reference);
    let path = record(key);
    fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
    let mut log = fs::File::create(&path).map_err(|e| e.to_string())?;
    writeln!(log, "$ flatpak {}", args.join(" ")).map_err(|e| e.to_string())?;
    let stdout = log.try_clone().map_err(|e| e.to_string())?;
    let stderr = log.try_clone().map_err(|e| e.to_string())?;
    if cancelled() {
        return Err("Cancelled".into());
    }
    let mut child = Command::new("flatpak")
        .args(&args)
        .env("LC_ALL", "C.UTF-8")
        .stdin(Stdio::null())
        .stdout(stdout)
        .stderr(stderr)
        .spawn()
        .map_err(|e| e.to_string())?;
    let mut stopping = false;
    let done = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        if !stopping && cancelled() {
            // Interrupt only the child owned by this transaction. Let Flatpak unwind.
            Command::new("/bin/kill")
                .args(["-INT", &child.id().to_string()])
                .status()
                .map_err(|e| e.to_string())?;
            stopping = true;
        }
        thread::sleep(Duration::from_millis(180));
    };
    if !done.success() && stopping {
        return Err("Cancelled".into());
    }
    if !done.success() {
        return Err(fs::read_to_string(path)
            .unwrap_or_default()
            .lines()
            .next_back()
            .unwrap_or("Flatpak failed")
            .chars()
            .take(300)
            .collect());
    }
    if verb == "uninstall" {
        let file = PathBuf::from(env::var_os("HOME").ok_or("No home")?)
            .join(".config/app-control/apps")
            .join(format!("{}.json", control_name(text(a, "id"))));
        if file.exists() && read(&file) == declaration(a) {
            fs::rename(
                &file,
                file.with_extension(format!("disabled-{}", std::process::id())),
            )
            .map_err(|e| e.to_string())?
        }
        return Ok("Uninstalled locally. App data retained.".into());
    }
    bind(a)
}
pub fn contain(a: &Value) -> Result<String, String> {
    let key = text(a, "key");
    let craft = a["kind"] == "craft" && workshop::installed(a);
    if (!craft && a["kind"] != "flatpak") || !valid(key) || run("id", &["-u"])? == "0" {
        return Err("Non-root Flatpak required".into());
    }
    if !craft
        && run(
            "flatpak",
            &["info", "--user", "--show-origin", &reference(key)],
        )? != "flathub"
    {
        return Err("Missing user installation".into());
    }
    if !craft {
        check_source()?
    }
    let runtime = PathBuf::from(env::var_os("XDG_RUNTIME_DIR").ok_or("No desktop runtime")?);
    let socket = format!("market-{}", std::process::id());
    let mut display = Command::new("weston")
        .args([
            "--backend=x11",
            "--shell=kiosk-shell.so",
            "--no-config",
            "--idle-time=0",
            "--socket",
            &socket,
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    let result = (|| {
        for _ in 0..75 {
            if runtime.join(&socket).exists() {
                break;
            }
            thread::sleep(Duration::from_millis(80))
        }
        if !runtime.join(&socket).exists() {
            return Err("Private display unavailable".into());
        }
        if let Some(home)=env::var_os("HOME"){
            let studio=PathBuf::from(home).join(".local/bin/ce-studio");
            let _=Command::new(studio).args(["session",&display.id().to_string(),text(a,"id"),text(a,"name"),&control_name(text(a,"id"))]).status();
        }
        if craft {
            workshop::launch(a, &runtime.join(&socket))?;
            return Ok("Closed".into());
        }
        let s = Command::new("flatpak")
            .env("WAYLAND_DISPLAY", &socket)
            .env_remove("DISPLAY")
            .args([
                "run",
                "--user",
                "--sandbox",
                "--socket=wayland",
                "--unshare=network",
                "--unshare=ipc",
                "--nofilesystem=host:reset",
                "--nodevice=all",
                "--nosocket=x11",
                "--nosocket=fallback-x11",
                "--nosocket=session-bus",
                "--nosocket=system-bus",
                &reference(key),
            ])
            .status()
            .map_err(|e| e.to_string())?;
        if s.success() {
            Ok("Closed".into())
        } else {
            Err("App exited. No less restrictive fallback.".into())
        }
    })();
    let _ = display.kill();
    let _ = display.wait();
    result
}
