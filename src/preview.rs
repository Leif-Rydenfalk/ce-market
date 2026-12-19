//! Repository discovery and offline captures. No checkouts or build commands.
use super::*;
use std::collections::BTreeSet;
use std::io::{BufRead, BufReader, Write};
fn repos(a: &Value) -> impl Iterator<Item = &str> {
    a["github"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
}
pub fn discover(apps: &mut Apps) {
    let Ok(file) = fs::File::open(
        "/var/lib/apt/lists/deb.debian.org_debian_dists_trixie_main_binary-amd64_Packages",
    ) else {
        return;
    };
    let mut seen: BTreeSet<_> = apps.values().flat_map(repos).map(str::to_owned).collect();
    let mut fields = BTreeMap::new();
    for line in BufReader::new(file).lines().map_while(Result::ok) {
        if !line.is_empty() {
            if let Some((k, v)) = line.split_once(": ") {
                if matches!(k, "Homepage" | "Description" | "Package" | "Section") {
                    fields.insert(k.to_owned(), v.to_owned());
                }
            }
            continue;
        }
        let record = std::mem::take(&mut fields);
        let Some(raw) = record
            .get("Homepage")
            .and_then(|s| s.strip_prefix("https://github.com/"))
        else {
            continue;
        };
        let Some(repo) = github(raw) else { continue };
        if !seen.insert(repo.clone()) {
            continue;
        }
        let key = repo.replace('/', "__");
        let id = format!("repo:{key}");
        if !valid(&key) || apps.contains_key(&id) {
            continue;
        }
        let name = raw
            .trim_end_matches('/')
            .trim_end_matches(".git")
            .rsplit('/')
            .next()
            .unwrap();
        apps.insert(id.clone(),json!({"id":id,"kind":"repo","name":name,"key":key,"github":[repo],"category":"GitHub","summary":record.get("Description").unwrap_or(&repo),"tags":[record.get("Section"),record.get("Package")],"images":[],"url":format!("https://github.com/{repo}")}));
    }
}
fn cache() -> PathBuf {
    PathBuf::from(env::var_os("HOME").unwrap_or_default()).join(".cache/ce-store/readme")
}
fn filename(repo: &str) -> String {
    format!("{}.png", repo.replace('/', "__"))
}
pub fn picture(name: &str) -> Result<Vec<u8>, String> {
    if !valid(name) || !name.ends_with(".png") {
        return Err("Bad preview".into());
    }
    fs::read(cache().join(name)).map_err(|_| "Not captured yet".into())
}
const LAYER: &[&str] = &[
    "--unshare-all",
    "--die-with-parent",
    "--clearenv",
    "--setenv",
    "PATH",
    "/usr/bin",
    "--setenv",
    "HOME",
    "/tmp",
    "--ro-bind",
    "/usr",
    "/usr",
    "--symlink",
    "usr/lib64",
    "/lib64",
    "--symlink",
    "usr/lib",
    "/lib",
    "--symlink",
    "usr/bin",
    "/bin",
    "--ro-bind",
    "/etc/fonts",
    "/etc/fonts",
    "--tmpfs",
    "/tmp",
    "--dir",
    "/run",
    "--proc",
    "/proc",
    "--dev",
    "/dev",
];
fn capture(repo: &str) -> Result<(), String> {
    if github(repo).as_deref() != Some(repo) {
        return Err("Invalid repository".into());
    }
    let dir = cache();
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(filename(repo));
    let stage = dir.join(format!(".work-{}-{}", std::process::id(), filename(repo)));
    fs::create_dir(&stage).map_err(|e| e.to_string())?;
    let html = run(
        "curl",
        &[
            "-q",
            "-fsS",
            "--proto",
            "=https",
            "--max-time",
            "15",
            "--max-filesize",
            "1048576",
            "-H",
            "Accept: application/vnd.github.html+json",
            &format!("https://api.github.com/repos/{repo}/readme"),
        ],
    )?;
    if !html.contains("<article") {
        return Err("Expected rendered README".into());
    }
    let doc = format!(
        r#"<!doctype html><meta charset=utf-8><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><style>body{{margin:0;background:#f6f8fa;font:21px/1.55 sans-serif;color:#20262c}}header{{padding:22px 64px;background:white;border-bottom:1px solid #d1d9e0}}article{{background:white;border:1px solid #d1d9e0;border-radius:12px;padding:20px 48px;margin:32px 64px}}h1,h2{{border-bottom:1px solid #ddd}}a{{color:#1463bb}}img,svg,video,iframe{{display:none}}pre,code{{background:#eff2f5;padding:4px}}</style><header>GitHub　 /　 {repo}　　 ·　　 README</header>{html}"#
    );
    fs::File::create(stage.join("index.html"))
        .and_then(|mut f| f.write_all(doc.as_bytes()))
        .map_err(|e| e.to_string())?;
    let status = Command::new("timeout")
        .args(["-k", "3", "35", "bwrap"])
        .args(LAYER)
        .arg("--bind")
        .arg(&stage)
        .args(["/out", "--", "bwrap"])
        .args(LAYER)
        .args([
            "--bind",
            "/out",
            "/out",
            "--",
            "/usr/bin/firefox",
            "--headless",
            "--screenshot",
            "/out/screen.png",
            "--window-size",
            "1200,750",
            "file:///out/index.html",
        ])
        .stdin(Stdio::null())
        .status()
        .map_err(|e| e.to_string())?;
    if !status.success() {
        return Err("Isolated render failed".into());
    }
    let file = stage.join("screen.png");
    let meta = fs::symlink_metadata(&file).map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.len() > 4000000 {
        return Err("Invalid output".into());
    }
    let bytes = fs::read(&file).map_err(|e| e.to_string())?;
    if !bytes.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\x04\xb0\0\0\x02\xee") {
        return Err("Invalid capture".into());
    }
    fs::rename(file, path).map_err(|e| e.to_string())?;
    let _ = fs::remove_file(stage.join("index.html"));
    let _ = fs::remove_dir(stage);
    Ok(())
}
pub fn scrape(apps: &Apps, target: &str) -> Result<(), String> {
    let mut queue = Vec::new();
    if !target.is_empty() {
        let repo = github(target).ok_or("Expected owner/repo")?;
        if !apps.values().flat_map(repos).any(|s| s == repo) {
            return Err("Repository is not indexed".into());
        }
        queue.push(repo)
    } else {
        // Prioritize published apps, then the source directory. Resume across timer runs.
        let mut seen = BTreeSet::new();
        for a in apps.values() {
            for repo in repos(a) {
                let path = cache().join(filename(repo));
                if path.exists() || !seen.insert(repo) {
                    continue;
                }
                if path
                    .with_extension("retry")
                    .metadata()
                    .and_then(|m| m.modified())
                    .ok()
                    .and_then(|t| t.elapsed().ok())
                    .is_some_and(|t| t.as_secs() < 86400)
                {
                    continue;
                }
                queue.push(repo.to_owned());
                if queue.len() == 4 {
                    break;
                }
            }
            if queue.len() == 4 {
                break;
            }
        }
    }
    for repo in queue {
        match capture(&repo) {
            Ok(()) => println!("Captured {repo}"),
            Err(e) => {
                if !target.is_empty() {
                    return Err(e);
                }
                eprintln!("{repo}: {e}");
                let _ = fs::write(cache().join(filename(&repo)).with_extension("retry"), b"");
                if !e.contains("404") {
                    return Err(e);
                }
            }
        }
    }
    Ok(())
}
