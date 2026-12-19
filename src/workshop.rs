#[path = "builder.rs"]
mod builder;
// Local installation and editable checkouts. The model never supplies commands or URLs.
use super::*;
use std::{io::Write, os::unix::process::CommandExt};
type Result<T> = std::result::Result<T, String>;
const KEY: &str = "8e6925a173d6a7134118da099948de4d9eeec7c1c0770998aec33c9d3f484740";
fn home() -> PathBuf {
    PathBuf::from(env::var_os("HOME").expect("desktop home"))
}
fn apps_dir() -> PathBuf {
    home().join(".local/share/ce-store/artcraft")
}
fn plans() -> Value {
    serde_json::from_str(include_str!("artcraft.json")).expect("ArtCraft release manifest")
}
fn plan(a: &Value) -> Result<Value> {
    let key = text(a, "key");
    let r = plans()[key].clone();
    if a["kind"] != "craft"
        || !r.is_object()
        || !valid(key)
        || a["id"] != format!("craft:{key}")
        || env::consts::ARCH != "x86_64"
    {
        return Err("No verified Linux release available".into());
    }
    Ok(r)
}
pub fn enrich(apps: &mut Apps) {
    let market = "repo:leif-rydenfalk__ce-market";
    apps.entry(market.to_string()).or_insert_with(||json!({
        "id":market,"kind":"repo","name":"CE Market","category":"GitHub",
        "key":"leif-rydenfalk__ce-market","tags":["rust","development"],"images":[],
        "github":["leif-rydenfalk/ce-market"],"url":"https://github.com/Leif-Rydenfalk/ce-market",
        "summary":"Source for the Market catalog, installer and ce-net AI assistant."
    }));
    let releases = plans();
    for (name, r) in releases.as_object().unwrap() {
        if let Some(a) = apps.get_mut(&format!("craft:{name}")) {
            a["github"] = json!([format!("storytold/{name}")]);
            a["version"] = r["tag"].clone();
            a["nativeBytes"] = r["bytes"].clone();
            a["digest"] = r["sha256"].clone()
        }
    }
}
pub fn installed(a: &Value) -> bool {
    let key = text(a, "key");
    plan(a).is_ok_and(|r| {
        apps_dir()
            .join(key)
            .join(text(&r, "tag"))
            .join("usr/bin")
            .join(key)
            .is_file()
    })
}
fn err(e: std::io::Error) -> String {
    e.to_string()
}
fn log(file: &mut fs::File, s: &str) -> Result<()> {
    writeln!(file, "{s}").map_err(err)
}
fn check() -> Result<()> {
    if handling::cancelled() {
        return Err("Cancelled".into());
    }
    Ok(())
}
fn exec(c: &mut Command, file: &mut fs::File, step: &str) -> Result<()> {
    check()?;
    log(file, step)?;
    let bounded = c.get_program() == "/usr/bin/systemd-run";
    let cache = c
        .get_args()
        .skip_while(|a| *a != "--overlay")
        .nth(1)
        .map(PathBuf::from);
    let mut measured = std::time::Instant::now();
    let mut proc = c
        .process_group(0)
        .stdin(Stdio::null())
        .stdout(if bounded {
            Stdio::null()
        } else {
            file.try_clone().map_err(err)?.into()
        })
        .stderr(if bounded {
            Stdio::piped()
        } else {
            file.try_clone().map_err(err)?.into()
        })
        .spawn()
        .map_err(err)?;
    let mut reader = if let Some(mut pipe) = proc.stderr.take() {
        let mut out = file.try_clone().map_err(err)?;
        Some(thread::spawn(move || {
            use std::io::Read;
            let mut buf = [0u8; 8192];
            let mut left = 4 * 1024 * 1024;
            while let Ok(n) = pipe.read(&mut buf) {
                if n == 0 {
                    break;
                }
                if left == 0 {
                    continue;
                }
                let safe: String = String::from_utf8_lossy(&buf[..n])
                    .chars()
                    .filter(|c| !c.is_control() || matches!(c, '\n' | '\t'))
                    .collect();
                let _ = out.write_all(safe.as_bytes());
                left = usize::saturating_sub(left, n);
                if left == 0 {
                    let _ = writeln!(out, "\nBuild log limit reached.");
                }
            }
        }))
    } else {
        None
    };
    loop {
        if let Some(s) = proc.try_wait().map_err(err)? {
            if let Some(t) = reader.take() {
                let _ = t.join();
            }
            if s.success() {
                return check();
            }
            if bounded {
                let reason = match s.code() {
                    Some(124) => {
                        "The 30-minute time limit expired. Locked downloads are still cached."
                            .to_owned()
                    }
                    Some(137) | None => {
                        "The system stopped the worker. Check available memory and try again."
                            .to_owned()
                    }
                    Some(code) => {
                        format!("Build worker exited with code {code}. See command details.")
                    }
                };
                log(file, &reason)?;
                return Err(reason);
            }
            return Err(format!("{step} failed. See command details."));
        }
        let limit = if measured.elapsed() >= Duration::from_secs(5) {
            measured = std::time::Instant::now();
            cache.as_deref().and_then(|p| builder::space(p).err())
        } else {
            None
        };
        if handling::cancelled() || limit.is_some() {
            let _ = Command::new("/bin/kill")
                .args(["-TERM", "--", &format!("-{}", proc.id())])
                .status();
            let _ = proc.wait();
            if let Some(t) = reader.take() {
                let _ = t.join();
            }
            if let Some(msg) = limit {
                log(file, &msg)?;
                return Err(msg);
            }
            return Err("Cancelled".into());
        }
        thread::sleep(Duration::from_millis(150))
    }
}
fn hash(path: &Path, digest: &str) -> Result<()> {
    let got = run("sha256sum", &[path.to_str().ok_or("Bad artifact path")?])?;
    if got.split_whitespace().next() != Some(digest) {
        return Err("Digest mismatch. Package was not installed.".into());
    }
    Ok(())
}
fn clean_room() -> Command {
    let mut c = Command::new("/usr/bin/bwrap");
    c.args([
        "--unshare-all",
        "--new-session",
        "--die-with-parent",
        "--cap-drop",
        "ALL",
        "--clearenv",
        "--ro-bind",
        "/usr",
        "/usr",
        "--symlink",
        "usr/bin",
        "/bin",
        "--symlink",
        "usr/lib",
        "/lib",
        "--symlink",
        "usr/lib64",
        "/lib64",
        "--dev",
        "/dev",
        "--proc",
        "/proc",
        "--tmpfs",
        "/tmp",
        "--setenv",
        "PATH",
        "/usr/bin:/bin",
        "--setenv",
        "LANG",
        "C.UTF-8",
    ]);
    c
}
// The editor streams the unsaved buffer on stdin. No project, host home or
// project configuration is mounted. Only fixed parsers are allowed here.
pub fn syntax(language: &str) -> Result<()> {
    let mut c = clean_room();
    sandbox::apply(&mut c, true)?;
    c.env_clear()
        .args(["--chdir", "/tmp", "--setenv", "HOME", "/tmp"]);
    let kit =
        home().join(".local/share/ce-store/rustup/toolchains/1.100.0-x86_64-unknown-linux-gnu");
    let mut parser = match language {
        "rust" => {
            if kit.join("bin/rustfmt").is_file() {
                c.arg("--ro-bind").arg(&kit).arg("/kit");
                vec!["/kit/bin/rustfmt"]
            } else if Path::new("/usr/bin/rustfmt").is_file() {
                vec!["/usr/bin/rustfmt"]
            } else {
                return Err("Rust formatter unavailable".into());
            }
        }
        "python" => vec![
            "/usr/bin/python3",
            "-I",
            "-S",
            "-B",
            "-c",
            r#"import json, sys
try:
    compile(sys.stdin.read(), '<stdin>', 'exec', dont_inherit=True)
except SyntaxError as e:
    print(json.dumps(dict(line=e.lineno or 1,column=e.offset or 1,message=e.msg)),file=sys.stderr)
    sys.exit(1)"#,
        ],
        "javascript" | "commonjs" => {
            let node = if Path::new("/usr/bin/node").is_file() {
                "/usr/bin/node"
            } else {
                c.args(["--ro-bind", "/opt/node22/bin/node", "/node"]);
                "/node"
            };
            vec![
                node,
                "--check",
                if language == "commonjs" {
                    "--input-type=commonjs"
                } else {
                    "--input-type=module"
                },
            ]
        }
        _ => return Err("Unsupported syntax checker".into()),
    };
    if language == "rust" {
        parser.extend([
            "--edition",
            "2024",
            "--emit",
            "stdout",
            "--config",
            "skip_children=true",
        ]);
    }
    let error = c
        .args([
            "/usr/bin/timeout",
            "-k",
            "1",
            "4",
            "/usr/bin/prlimit",
            "--cpu=3",
            "--core=0",
            "--",
        ])
        .args(parser)
        .stdout(Stdio::null())
        .exec();
    Err(err(error))
}
#[test]
fn syntax_only_accepts_known_languages() {
    assert!(syntax("custom").is_err());
}

fn craft(a: &Value, op: &str, file: &mut fs::File) -> Result<String> {
    let key = text(a, "key");
    let r = plan(a)?;
    let tag = text(&r, "tag");
    let asset = text(&r, "file");
    let dir = apps_dir().join(key);
    fs::create_dir_all(&dir).map_err(err)?;
    let dest = dir.join(tag);
    if op == "uninstall" {
        log(
            file,
            "Archiving the app. Your projects and data stay in place.",
        )?;
        let trash = home().join(".local/state/trash/ce-market");
        fs::create_dir_all(&trash).map_err(err)?;
        fs::rename(
            dest,
            trash.join(format!("{key}-{tag}-{}", text(&handling::job(), "ticket"))),
        )
        .map_err(err)?;
        return Ok("Application archived. Saved data kept.".into());
    }
    if installed(a) {
        return register_action(a, tag);
    }
    let cache = home().join(".cache/ce-store/releases").join(key).join(tag);
    fs::create_dir_all(&cache).map_err(err)?;
    let sig = format!("{asset}.asc");
    for (f, limit) in [
        ("release-signing-key.asc", 4096),
        (&*sig, 8192),
        (asset, r["bytes"].as_u64().unwrap()),
    ] {
        let path = cache.join(f);
        let expected = if f == asset {
            text(&r, "sha256")
        } else if f == "release-signing-key.asc" {
            KEY
        } else {
            ""
        };
        if !expected.is_empty() && path.is_file() && hash(&path, expected).is_ok() {
            log(file, &format!("Verified cached {f}"))?;
            continue;
        }
        let url = format!("https://github.com/storytold/{key}/releases/download/{tag}/{f}");
        let tmp = cache.join(format!("{f}.part"));
        exec(
            Command::new("/usr/bin/curl")
                .args([
                    "-q",
                    "--fail",
                    "--location",
                    "--proto",
                    "=https",
                    "--proto-redir",
                    "=https",
                    "--progress-bar",
                    "--max-time",
                    "1800",
                    "--connect-timeout",
                    "20",
                    "--retry",
                    "2",
                    "--max-filesize",
                    &limit.to_string(),
                    "-o",
                ])
                .arg(&tmp)
                .arg(url),
            file,
            &format!("Download {f}"),
        )?;
        if !expected.is_empty() {
            hash(&tmp, expected)?
        }
        fs::rename(tmp, path).map_err(err)?;
    }
    exec(
        Command::new("/usr/bin/sqv").current_dir(&cache).args([
            "--keyring",
            "release-signing-key.asc",
            "--signature-file",
            &sig,
            asset,
        ]),
        file,
        "Check ArtCraft signature with sqv",
    )?;
    let staging = dir.join(format!(".install-{}", text(&handling::job(), "ticket")));
    fs::create_dir(&staging).map_err(err)?;
    let mut unpack = clean_room();
    sandbox::apply(&mut unpack, true)?;
    exec(
        unpack
            .arg("--ro-bind")
            .arg(cache.join(asset))
            .arg("/package.deb")
            .arg("--bind")
            .arg(&staging)
            .args([
                "/output",
                "/usr/bin/dpkg-deb",
                "--extract",
                "/package.deb",
                "/output",
            ]),
        file,
        "Unpack inside a private container without running setup scripts",
    )?;
    let binary = staging.join("usr/bin").join(key);
    if !binary.is_file()
        || !fs::canonicalize(&binary)
            .map_err(err)?
            .starts_with(&staging)
    {
        return Err("Expected app executable was not found".into());
    }
    check()?;
    fs::rename(staging, dest).map_err(err)?;
    log(file, "100% · Installed in your user account")?;
    register_action(a, tag)?;
    Ok(format!("Installed {key} {tag}"))
}
pub fn launch(a: &Value, socket: &Path) -> Result<()> {
    let key = text(a, "key");
    let r = plan(a)?;
    let base = apps_dir().join(key).join(text(&r, "tag"));
    if !installed(a) {
        return Err("Install this app first".into());
    }
    let data = apps_dir().join(key).join("data");
    fs::create_dir_all(&data).map_err(err)?;
    let mut c = clean_room();
    sandbox::apply(&mut c, true)?;
    c.arg("--ro-bind")
        .arg(base)
        .arg("/app")
        .arg("--bind")
        .arg(data)
        .arg("/home/app")
        .args(["--dir", "/run/market", "--ro-bind"])
        .arg(socket)
        .args([
            "/run/market/wayland-0",
            "--ro-bind",
            "/etc/fonts",
            "/etc/fonts",
            "--setenv",
            "XDG_RUNTIME_DIR",
            "/run/market",
            "--setenv",
            "WAYLAND_DISPLAY",
            "wayland-0",
            "--setenv",
            "HOME",
            "/home/app",
            "--setenv",
            "XDG_DATA_DIRS",
            "/app/usr/share:/usr/share",
            "--setenv",
            "WGPU_BACKEND",
            "vulkan",
            "--chdir",
            "/home/app",
        ])
        .arg(format!("/app/usr/bin/{key}"));
    let status = c.status().map_err(err)?;
    if !status.success() {
        return Err("Native app exited. Kept the sandbox enabled.".into());
    }
    Ok(())
}
fn source(a: &Value) -> Result<String> {
    let mut candidates = a["github"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|s| github(s.as_str()?));
    let repo = candidates
        .next()
        .ok_or("No public source is linked to this app")?;
    if candidates.next().is_some() {
        return Err("Several repositories are linked. Choose a specific source project.".into());
    }
    Ok(repo)
}
fn checkout(a: &Value, file: &mut fs::File, build: bool) -> Result<String> {
    let repo = source(a)?;
    let (owner, name) = repo.split_once('/').ok_or("Bad source")?;
    let parent = home().join("dev/Market").join(owner);
    fs::create_dir_all(&parent).map_err(err)?;
    let path = parent.join(name);
    let url = format!("https://github.com/{repo}.git");
    if path.exists() {
        if !path.join(".git").is_dir() || path.is_symlink() {
            return Err("Existing folder is not a Market checkout. Kept it intact.".into());
        }
        let origin = run(
            "git",
            &[
                "-C",
                path.to_str().unwrap(),
                "config",
                "--local",
                "--get",
                "remote.origin.url",
            ],
        )?;
        if !origin.eq_ignore_ascii_case(&url) {
            return Err("This checkout has a different origin. Kept it intact.".into());
        }
        log(
            file,
            "Reusing your working tree. No pull, reset or overwrite.",
        )?;
    } else {
        let temp = parent.join(format!(".{name}-{}", text(&handling::job(), "ticket")));
        let mut git = Command::new("/usr/bin/git");
        git.env_clear()
            .env("HOME", home())
            .env("PATH", "/usr/bin:/bin")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_TERMINAL_PROMPT", "0")
            .args([
                "-c",
                "core.hooksPath=/dev/null",
                "-c",
                "protocol.allow=never",
                "-c",
                "protocol.https.allow=always",
                "clone",
                "--progress",
                "--depth=1",
                "--single-branch",
                "--no-recurse-submodules",
            ]);
        if let Ok(r) = plan(a) {
            git.args(["--branch", text(&r, "tag")]);
        }
        git.arg(&url).arg(&temp);
        exec(&mut git, file, &format!("git clone --depth=1 {url}"))?;
        check()?;
        if path.exists() {
            return Err("A checkout appeared during download. Kept both copies.".into());
        }
        if plan(a).is_ok() {
            exec(
                Command::new("/usr/bin/git").arg("-C").arg(&temp).args([
                    "-c",
                    "core.hooksPath=/dev/null",
                    "switch",
                    "-c",
                    "local-edit",
                ]),
                file,
                "Create a private editing branch",
            )?;
        }
        fs::rename(temp, &path).map_err(err)?;
    }
    if build {
        return builder::compile(&path, file);
    }
    let mut tools = Vec::new();
    let toolchain =
        home().join(".local/share/ce-store/rustup/toolchains/1.100.0-x86_64-unknown-linux-gnu/bin");
    let kit = path.join("Cargo.toml").is_file() && toolchain.join("rustc").is_file();
    for (manifest, tool) in [
        ("Cargo.toml", "cargo"),
        ("package.json", "node"),
        ("CMakeLists.txt", "cmake"),
        ("pyproject.toml", "python3"),
        ("go.mod", "go"),
    ] {
        if path.join(manifest).is_file() {
            tools.push(format!(
                "{tool} {}",
                if super::installed(tool) {
                    "ready"
                } else {
                    "missing"
                }
            ))
        }
    }
    log(
        file,
        &format!(
            "Project tools · {}. Project scripts have not run.",
            tools.join(", ")
        ),
    )?;
    check()?;
    let editor = home().join(".local/share/ce-store/editor");
    fs::create_dir_all(&editor).map_err(err)?;
    log(
        file,
        "Open the checkout in VS Code with workspace trust checks enabled",
    )?;
    let extensions = editor.join("extensions/ce-net.market-tools-0.1.0");
    fs::create_dir_all(&extensions).map_err(err)?;
    for (name, data) in [
        ("package.json", include_str!("../editor/package.json")),
        ("extension.js", include_str!("../editor/extension.js")),
    ] {
        let target = extensions.join(name);
        if fs::read_to_string(&target).ok().as_deref() != Some(data) {
            let tmp = target.with_extension("next");
            fs::write(&tmp, data).map_err(err)?;
            fs::rename(&tmp, &target).map_err(err)?;
        }
    }
    let profile = editor.join(control_name(text(a, "id")));
    let settings = profile.join("User/settings.json");
    fs::create_dir_all(settings.parent().unwrap()).map_err(err)?;
    if !settings.exists() {
        let options = json!({"workbench.startupEditor":"none","workbench.colorTheme":"Default Light Modern","update.showReleaseNotes":false,"telemetry.telemetryLevel":"off","files.autoSave":"off","extensions.autoCheckUpdates":false,"extensions.ignoreRecommendations":true});
        fs::write(&settings, options.to_string()).map_err(err)?;
    }
    let mut code = Command::new("/usr/bin/code");
    code.args(["--new-window", "--user-data-dir"])
        .arg(&profile)
        .arg("--extensions-dir")
        .arg(editor.join("extensions"))
        .arg(&path)
        .env("CE_MARKET_PROJECT", text(a, "id"));
    if kit {
        let path_env = env::var("PATH").unwrap_or_default();
        code.env("PATH", format!("{}:{path_env}", toolchain.display()))
            .env("CARGO_HOME", home().join(".local/share/ce-store/cargo"));
        log(file, "Rust 1.100.0 · isolated project toolchain")?;
    }
    let entry = format!("apps/{name}/src/main.rs");
    for target in [
        &entry[..],
        "src/main.rs",
        "src/lib.rs",
        "src/main.ts",
        "index.html",
        "README.md",
    ] {
        let candidate = path.join(target);
        if candidate.is_file() && fs::canonicalize(&candidate).is_ok_and(|p| p.starts_with(&path)) {
            code.arg(candidate);
            break;
        }
    }
    exec(&mut code, file, "code --new-window · Market tools")?;
    Ok(format!("Opened {} in VS Code", path.display()))
}
pub fn run_job(a: &Value, op: &str) -> Result<String> {
    if run("id", &["-u"])? == "0" {
        return Err("Run as a desktop user".into());
    }
    let path = handling::record(&control_name(text(a, "id")));
    fs::create_dir_all(path.parent().unwrap()).map_err(err)?;
    let mut file = fs::File::create(path).map_err(err)?;
    log(&mut file, &format!("Market · {op} · {}", text(a, "id")))?;
    if matches!(op, "edit" | "build") {
        return checkout(a, &mut file, op == "build");
    }
    let result = craft(a, op, &mut file)?;
    if op == "uninstall" {
        let file = home()
            .join(".config/app-control/apps")
            .join(format!("{}.json", control_name(text(a, "id"))));
        if file.exists() && read(&file) == declaration(a) {
            fs::rename(
                &file,
                file.with_extension(format!("disabled-{}", text(&handling::job(), "ticket"))),
            )
            .map_err(err)?;
        }
    }
    Ok(result)
}
#[test]
fn release_policy() {
    let mut apps = Apps::new();
    for k in plans().as_object().unwrap().keys() {
        apps.insert(
            format!("craft:{k}"),
            json!({"id":format!("craft:{k}"),"kind":"craft","key":k}),
        );
    }
    enrich(&mut apps);
    let market = apps.remove("repo:leif-rydenfalk__ce-market").unwrap();
    assert_eq!(source(&market).unwrap(), "leif-rydenfalk/ce-market");
    assert!(plan(&market).is_err());
    assert_eq!(apps.len(), plans().as_object().unwrap().len());
    for a in apps.values() {
        let r = plan(a).unwrap();
        assert_eq!(text(&r, "sha256").len(), 64);
        assert!(source(a).unwrap().starts_with("storytold/"));
    }
    assert!(source(&json!({"github":["../../x"]})).is_err());
}

#[test]
#[ignore = "requires Linux Bubblewrap, unprivileged user namespaces and Python 3"]
fn filtered_runtime() {
    for scope in [false, true] {
        let mut cmd = if scope {
            let mut c = Command::new("/usr/bin/systemd-run");
            c.args(["--user","--quiet","--scope","/usr/bin/bwrap"]).args(clean_room().get_args());
            c
        } else { clean_room() };
        sandbox::apply(&mut cmd, true).unwrap();
        let result = cmd.args(["/usr/bin/python3","-I","-S","-c",r#"
import errno, socket, threading
status = dict(line.split(':',1) for line in open('/proc/self/status'))
assert status['Seccomp'].strip() == '2'
assert status['NoNewPrivs'].strip() == '1'
assert not int(status['CapEff'],16)
left,right = socket.socketpair()
t = threading.Thread(target=lambda:left.sendall(b'ok'))
t.start()
t.join()
assert right.recv(2) == b'ok'
try:
    socket.socket(socket.AF_INET, socket.SOCK_STREAM)
except PermissionError as e:
    assert e.errno == errno.EPERM
else:
    raise AssertionError('offline network socket available')
"#]).output().unwrap();
        assert!(result.status.success(),"scope={scope}: {}",String::from_utf8_lossy(&result.stderr));
    }
}
