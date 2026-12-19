use super::*;
use std::io::Write;
use std::sync::Mutex;
static TRANSACTION: Mutex<()> = Mutex::new(());
fn record(key: &str) -> PathBuf {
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
pub fn details(a: &Value, verb: &str) -> Result<Value, String> {
    let key = text(a, "key");
    if !valid(key) || a["kind"] != "flatpak" {
        return Err("A container adapter is required".into());
    }
    let log = record(key);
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
        let pct = lines.iter().find_map(|s| {
            s.split_once('%')?
                .0
                .split_whitespace()
                .next_back()?
                .parse::<u8>()
                .ok()
        });
        return Ok(json!({"percent":pct,"lines":lines.into_iter().rev().collect::<Vec<_>>()}));
    }
    let reference = reference(key);
    let installed = run("flatpak", &["info", "--user", "--show-origin", &reference]).as_deref()
        == Ok("flathub");
    let meta = run("flatpak", &["remote-info", "--user", "flathub", &reference]).or_else(|_| {
        run(
            "flatpak",
            &["remote-info", "--system", "flathub", &reference],
        )
    })?;
    let runtime = size(&meta, "Runtime:");
    let extra = if !runtime.is_empty() && run("flatpak", &["info", &runtime]).is_err() {
        run("flatpak", &["remote-info", "flathub", &runtime])
            .map(|r| size(&r, "Download:"))
            .unwrap_or_default()
    } else {
        String::new()
    };
    Ok(
        json!({"download":size(&meta,"Download:"),"disk":size(&meta,"Installed:"),"runtime":extra,"installed":installed,"right":format!("app.control:open:{}",control_name(text(a,"id"))),"reference":reference}),
    )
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
    let done = Command::new("flatpak")
        .args(&args)
        .env("LC_ALL", "C")
        .stdin(Stdio::null())
        .stdout(stdout)
        .stderr(stderr)
        .status()
        .map_err(|e| e.to_string())?;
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
    if a["kind"] != "flatpak" || !valid(key) || run("id", &["-u"])? == "0" {
        return Err("Non-root Flatpak required".into());
    }
    if run(
        "flatpak",
        &["info", "--user", "--show-origin", &reference(key)],
    )? != "flathub"
    {
        return Err("Missing user installation".into());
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
