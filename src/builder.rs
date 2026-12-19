//! Frozen builds. Only staged dependency manifests enter the online fetch step.
//! The actual checkout and all build scripts run offline with a disposable target.
use super::*;
const PHOTO: &str = "bcffebe568e5fcd5b9450b2e75bd52da63a85829f1b74dadd3ab8adc6e19790b";

fn registry_only(value: &toml::Value) -> bool {
    match value {
        toml::Value::Table(t) => t.iter().all(|(k, v)| {
            !matches!(
                k.as_str(),
                "git" | "registry" | "registry-index" | "replace"
            ) && registry_only(v)
        }),
        toml::Value::Array(a) => a.iter().all(registry_only),
        _ => true,
    }
}
fn target_file(path: &Path) -> bool {
    if !path.extension().is_some_and(|ext| ext == "rs") {
        return false;
    }
    let dir = path.parent().unwrap_or(Path::new(""));
    let auxiliary = |d: &Path| {
        d.ends_with("src/bin")
            || d.ends_with("examples")
            || d.ends_with("tests")
            || d.ends_with("benches")
    };
    auxiliary(dir)
        || path.ends_with("src/lib.rs")
        || path.ends_with("src/main.rs")
        || path.ends_with("build.rs")
        || (path.ends_with("main.rs") && dir.parent().is_some_and(auxiliary))
}
#[test]
fn discover_targets_without_copying_implementation() {
    for p in [
        "crates/algo/benches/blur.rs",
        "src/bin/runner/main.rs",
        "src/lib.rs",
        "tests/first.rs",
        "examples/sample.rs",
    ] {
        assert!(target_file(Path::new(p)));
    }
    for p in [
        "crates/algo/src/blur.rs",
        "src/bin/data.json",
        "tests/fixtures/model.rs",
    ] {
        assert!(!target_file(Path::new(p)));
    }
}
fn collect(
    root: &Path,
    dir: &Path,
    stage: &Path,
    items: &mut Vec<PathBuf>,
    count: &mut usize,
) -> Result<()> {
    for e in fs::read_dir(dir).map_err(err)? {
        let e = e.map_err(err)?;
        *count += 1;
        if *count > 100000 || items.len() > 512 {
            return Err("Workspace too large to stage".into());
        }
        let ty = e.file_type().map_err(err)?;
        let p = e.path();
        let name = e.file_name();
        if ty.is_dir()
            && !matches!(
                name.to_str(),
                Some(".git" | "target" | "node_modules" | ".cargo")
            )
        {
            if p.strip_prefix(root).unwrap().components().count() > 32 {
                return Err("Nested workspace limit".into());
            }
            collect(root, &p, stage, items, count)?;
        } else if ty.is_file() && matches!(name.to_str(), Some("Cargo.toml" | "Cargo.lock")) {
            items.push(p.strip_prefix(root).unwrap().to_path_buf());
        } else if ty.is_file() && target_file(&p) {
            let placeholder = stage.join(p.strip_prefix(root).unwrap());
            fs::create_dir_all(placeholder.parent().unwrap()).map_err(err)?;
            fs::write(placeholder, "").map_err(err)?;
        }
    }
    Ok(())
}
fn stage(root: &Path, stage: &Path) -> Result<String> {
    let mut items = vec![];
    collect(root, root, stage, &mut items, &mut 0)?;
    if !items.contains(&PathBuf::from("Cargo.toml"))
        || !items.contains(&PathBuf::from("Cargo.lock"))
    {
        return Err(
            "This build needs a Rust project with Cargo.toml and Cargo.lock at its root.".into(),
        );
    }
    items.sort_by(|a, b| a.as_os_str().cmp(b.as_os_str()));
    let mut allowed = true;
    let mut size = 0;
    for rel in &items {
        let src = root.join(rel);
        size += fs::metadata(&src).map_err(err)?.len();
        if size > 16 * 1024 * 1024 {
            return Err("Manifest size limit".into());
        }
        let data = fs::read_to_string(src).map_err(err)?;
        let doc = data
            .parse::<toml::Value>()
            .map_err(|_| format!("Cannot read {}", rel.display()))?;
        if rel.ends_with("Cargo.toml") {
            allowed &= registry_only(&doc);
        } else if rel == Path::new("Cargo.lock") {
            allowed &= doc
                .get("package")
                .and_then(|v| v.as_array())
                .is_some_and(|pkgs| {
                    pkgs.iter().all(|p| {
                        p.get("source").is_none()
                            || (p.get("source").and_then(|s| s.as_str())
                                == Some("registry+https://github.com/rust-lang/crates.io-index")
                                && p.get("checksum").and_then(|s| s.as_str()).is_some_and(|h| {
                                    h.len() == 64 && h.bytes().all(|x| x.is_ascii_hexdigit())
                                }))
                    })
                });
        }
        let dst = stage.join(rel);
        let parent = dst.parent().unwrap();
        fs::create_dir_all(parent.join("src")).map_err(err)?;
        fs::write(dst.as_path(), data).map_err(err)?;
    }
    let sums = Command::new("/usr/bin/sha256sum")
        .current_dir(stage)
        .arg("--")
        .args(items)
        .output()
        .map_err(err)?;
    if !sums.status.success() {
        return Err("Manifest digest failed".into());
    }
    let index = stage.join("manifest.index");
    fs::write(&index, sums.stdout).map_err(err)?;
    let digest = run("sha256sum", &[index.to_str().ok_or("Invalid cache path")?])?
        .split_whitespace()
        .next()
        .ok_or("Missing digest")?
        .to_owned();
    if !allowed && digest != PHOTO {
        return Err(
            "Unrecognized Git or custom registry manifest. No dependency network access granted."
                .into(),
        );
    }
    Ok(digest)
}
// A previously prepared local compiler cache can speed up cold starts. Its
// lower layer remains immutable. Cargo writes only to an anonymous upper layer.
fn checkpoint(src: &Path, cache: &Path) -> Option<PathBuf> {
    let repo = src.strip_prefix(home().join("dev/Market")).ok()?;
    if repo.components().count() != 2 || !repo.iter().all(|part| part.to_str().is_some_and(valid)) {
        return None;
    }
    let key = cache.file_name()?.to_str()?;
    if key.len() != 64 || !key.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let dir = home()
        .join(".local/share/ce-store/checkpoints/rust-1.100.0")
        .join(repo)
        .join(key);
    if dir.canonicalize().ok()? != dir || !dir.join("debug/build").is_dir() {
        return None;
    }
    Some(dir)
}
fn room(src: &Path, cache: &Path, kit: &Path, fetch: bool) -> Command {
    let heavy = !fetch
        && cache.file_name().and_then(|n| n.to_str()) == Some(PHOTO)
        && src == home().join("dev/Market/storytold/photocraft");
    let mut cmd = Command::new("/usr/bin/systemd-run");
    cmd.args([
        "--user",
        "--quiet",
        "--scope",
        "-p",
        "CPUQuota=150%",
        "-p",
        if heavy {
            "MemoryMax=5500M"
        } else {
            "MemoryMax=3G"
        },
        "-p",
        if heavy {
            "MemorySwapMax=1G"
        } else {
            "MemorySwapMax=2G"
        },
        "-p",
        "TasksMax=100",
        "/usr/bin/bwrap",
    ])
    .args(clean_room().get_args());
    cmd.args(["--ro-bind"])
        .arg(kit)
        .arg("/kit")
        .args(["--ro-bind"])
        .arg(src)
        .arg("/source")
        .args([
            "--chdir",
            "/tmp",
            "--setenv",
            "HOME",
            "/tmp",
            "--setenv",
            "PATH",
            "/kit/bin:/usr/bin:/bin",
            "--setenv",
            "CARGO_HOME",
            "/cargo",
            "--setenv",
            "CARGO_TARGET_DIR",
            "/tmp/target",
            "--setenv",
            "CARGO_PROFILE_DEV_DEBUG",
            "0",
            "--setenv",
            "CARGO_INCREMENTAL",
            "0",
            "--setenv",
            "GIT_TERMINAL_PROMPT",
            "0",
        ]);
    if fetch {
        cmd.args([
            "--share-net",
            "--ro-bind",
            "/etc/resolv.conf",
            "/etc/resolv.conf",
            "--ro-bind",
            "/etc/ssl/certs",
            "/etc/ssl/certs",
            "--bind",
        ])
        .arg(cache)
        .arg("/cargo");
    } else {
        if let Some(lower) = checkpoint(src, cache) {
            cmd.arg("--overlay-src")
                .arg(lower)
                .args(["--tmp-overlay", "/tmp/target"]);
        }
        cmd.args([
            "--symlink",
            "/usr/bin/gcc",
            "/etc/alternatives/cc",
            "--symlink",
            "/usr/bin/g++",
            "/etc/alternatives/c++",
            "--ro-bind",
        ])
        .arg(cache)
        .arg("/cargo");
    }
    cmd.args(["/usr/bin/timeout", "-k", "5", "1800", "/kit/bin/cargo"]);
    if fetch {
        cmd.args(["fetch", "--locked", "--target", "x86_64-unknown-linux-gnu"]);
    } else {
        // Test builds only need to compile and link. Override costly dev
        // optimizations on this invocation without modifying the checkout.
        cmd.args([
            "build",
            "--frozen",
            if heavy { "-j1" } else { "-j2" },
            "--config",
            r#"profile.dev.package."*".opt-level=0"#,
            "--config",
            "profile.dev.opt-level=0",
        ]);
    }
    cmd.args(["--manifest-path", "/source/Cargo.toml"]);
    cmd
}
pub(super) fn compile(path: &Path, file: &mut fs::File) -> Result<String> {
    let base = home().join(".local/share/ce-store");
    let kit = base.join("rustup/toolchains/1.100.0-x86_64-unknown-linux-gnu");
    if !kit.join("bin/cargo").is_file() {
        return Err("Market Rust toolchain missing".into());
    }
    if fs::canonicalize(path).map_err(err)? != path {
        return Err("Expected a local Market checkout".into());
    }
    let work = base.join("builds");
    fs::create_dir_all(&work).map_err(err)?;
    let manifest = work.join(format!("manifest-{}", text(&handling::job(), "ticket")));
    fs::create_dir(&manifest).map_err(err)?;
    log(file, "Checking Cargo.lock and staging dependency manifests")?;
    let key = stage(path, &manifest)?;
    let cache = work.join(&key);
    fs::create_dir_all(&cache).map_err(err)?;
    let ready = work.join(format!("{key}.ready"));
    if !ready.exists() {
        exec(
            &mut room(&manifest, &cache, &kit, true),
            file,
            "cargo fetch --locked · manifest only",
        )?;
        fs::write(ready, "x86_64-unknown-linux-gnu").map_err(err)?;
    } else {
        log(file, "Using cached dependencies for these exact manifests")?;
    }
    if checkpoint(path, &cache).is_some() {
        log(file, "Reusing a local compiler checkpoint · read-only")?;
    }
    let started = std::time::Instant::now();
    let mut command = room(path, &cache, &kit, false);
    let jobs = if command.get_args().any(|s| s == "-j1") {
        "1 job"
    } else {
        "2 jobs"
    };
    exec(
        &mut command,
        file,
        &format!("cargo build --frozen · offline · unoptimized · {jobs} · disposable output"),
    )?;
    Ok(format!(
        "Offline build passed in {:.1} s. Temporary output discarded.",
        started.elapsed().as_secs_f64()
    ))
}
#[test]
fn fetch_rejects_unapproved_sources() {
    for input in [
        "[dependencies]\nx={git='https://example.com'}",
        "[target.linux.dependencies]\nx={registry='other'}",
        "[workspace.dependencies]\nx={registry-index='custom'}",
    ] {
        assert!(!registry_only(&input.parse().unwrap()));
    }
    assert!(registry_only(&"[dependencies]\nserde='1'".parse().unwrap()));
}
#[test]
fn network_only_for_fetch() {
    for fetch in [false, true] {
        let cmd = room(
            Path::new("/source"),
            Path::new("/cache"),
            Path::new("/kit"),
            fetch,
        );
        let args: Vec<_> = cmd.get_args().map(|v| v.to_str().unwrap()).collect();
        assert_eq!(args.contains(&"--share-net"), fetch);
        assert_eq!(args.contains(&"--bind"), fetch);
        assert_eq!(args.contains(&"--frozen"), !fetch);
        assert_eq!(args.contains(&"build"), !fetch);
        assert_eq!(
            args.contains(&r#"profile.dev.package."*".opt-level=0"#),
            !fetch
        );
    }
}

#[test]
fn checkpoint_requires_a_scoped_checkout() {
    let key = "a".repeat(64);
    for path in [
        "outside",
        "dev/Market/owner",
        "dev/Market/owner/repo/nested",
        "dev/Market/owner/..",
    ] {
        assert!(checkpoint(&home().join(path), Path::new(&key)).is_none());
    }
    assert!(checkpoint(&home().join("dev/Market/owner/repo"), Path::new("invalid")).is_none());
}

#[test]
fn heavy_profile_requires_project_and_manifest() {
    let app = home().join("dev/Market/storytold/photocraft");
    for (src, cache, fetch, heavy) in [
        (&app, PHOTO, false, true),
        (&app, PHOTO, true, false),
        (&app, "other", false, false),
        (&home().join("dev/Market/other/app"), PHOTO, false, false),
    ] {
        let cmd = room(src, Path::new(cache), Path::new("/kit"), fetch);
        assert_eq!(cmd.get_args().any(|s| s == "MemoryMax=5500M"), heavy);
        assert_eq!(cmd.get_args().any(|s| s == "-j1"), heavy);
    }
}
