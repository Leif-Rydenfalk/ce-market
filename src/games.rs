use super::*;
const GAMES: [(&str, u16); 3] = [("emberwild", 19751), ("spacegame", 19752), ("spacegame-4fb0cdf", 19755)];
const LIVE_EMBERWILD:&str="https://play.ce-net.com/emberwild/";
pub fn launch(key: &str) -> Result<String, String> {
    // Ridgeworks serves its own WebSocket campaign on loopback.
    if key == "ridgeworks" {
        run("systemctl", &["--user", "start", "ridgeworks.service"])?;
        for _ in 0..50 {
            if std::net::TcpStream::connect(("127.0.0.1", 8946)).is_ok() {
                return spawn("xdg-open", &["http://127.0.0.1:8946/"]);
            }
            thread::sleep(std::time::Duration::from_millis(100));
        }
        return Err("Ridgeworks did not start".into());
    }
    let data = versions(key, "versions", "")?;
    let v = data["versions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|v| v["active"] == true)
        .ok_or("No active build")?;
    versions(key, "play", text(v, "version")).map(|v| v.to_string())
}
pub fn start() {
    for (id, port) in GAMES {
        if id == "emberwild" && Path::new("/usr/local/libexec/emberwild-serve").exists() {
            continue;
        }
        let Ok(dir) = root().join("games").join(id).canonicalize() else {
            continue;
        };
        let address = format!("127.0.0.1:{port}");
        let Ok(server) = tiny_http::Server::http(&address) else {
            eprintln!("{id}: game port unavailable");
            continue;
        };
        thread::spawn(move || {
            for r in server.incoming_requests() {
                let url = r
                    .url()
                    .split('?')
                    .next()
                    .unwrap_or("")
                    .trim_start_matches('/');
                let file = dir.join(if url.is_empty() { "index.html" } else { url });
                let path = file
                    .canonicalize()
                    .ok()
                    .filter(|p| p.starts_with(&dir) && p.is_file());
                if r.method() != &tiny_http::Method::Get
                    || !r
                        .headers()
                        .iter()
                        .any(|h| h.field.equiv("Host") && h.value.as_str() == address)
                    || path.is_none()
                {
                    let _ = r.respond(tiny_http::Response::empty(404));
                    continue;
                }
                let mime = match file.extension().and_then(|x| x.to_str()).unwrap_or("") {
                    "js" | "mjs" => "text/javascript",
                    "css" => "text/css",
                    "html" => "text/html",
                    "json" => "application/json",
                    "png" => "image/png",
                    "webp" => "image/webp",
                    "svg" => "image/svg+xml",
                    "wasm" => "application/wasm",
                    "opus" | "ogg" => "audio/ogg",
                    "woff2" => "font/woff2",
                    _ => "application/octet-stream",
                };
                if let Ok(f) = fs::File::open(path.unwrap()) {
                    let mut answer = tiny_http::Response::from_file(f);
                    for (key,value) in [("Content-Type",mime),("X-Content-Type-Options","nosniff"),("Cross-Origin-Resource-Policy","same-origin"),("Content-Security-Policy","default-src 'self' blob: data:; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' blob: data:; frame-ancestors 'none'; object-src 'none'")]{
 answer.add_header(tiny_http::Header::from_bytes(key,value).unwrap());
 }
                    let _ = r.respond(answer);
                }
            }
        });
    }
}

pub fn versions(key: &str, op: &str, version: &str) -> Result<Value, String> {
    let list = match key {
        "emberwild" => vec![
            (
                "local-20261216",
                "Desktop build · Dec 16",
                19751,
                "emberwild",
            ),
            ("c191f62", "0.53.45 · c191f62", 19754, "emberwild-c191f62"),
            ("live","Latest public game · Online",0,""),
        ],
        "spacegame" => vec![
            ("a3058f0", "0.1.0 · a3058f0", 19752, "spacegame"),
            ("4fb0cdf", "0.7.0 · 4fb0cdf", 19755, "spacegame-4fb0cdf"),
        ],
        _ => return Err("No packaged versions".into()),
    };
    let entries: Vec<_> = list
        .into_iter()
        .filter(|v| v.0=="live" || root().join("games").join(v.3).join("index.html").is_file())
        .collect();
    let pref = PathBuf::from(env::var_os("HOME").ok_or("No home")?)
        .join(".config/ce-store")
        .join(format!("{key}.json"));
    let saved = read(&pref);
    let active = entries
        .iter()
        .find(|v| v.0 == saved["version"])
        .or_else(|| entries.first())
        .ok_or("No local versions")?
        .0;
    if op == "versions" {
        return Ok(
            json!({"versions":entries.iter().map(|v|json!({"version":v.0,"label":v.1,"active":v.0==active,"online":v.0=="live"})).collect::<Vec<_>>()}),
        );
    }
    let build = entries
        .iter()
        .find(|v| v.0 == version)
        .ok_or("Version not installed")?;
    match op {
        "select" => {
            fs::create_dir_all(pref.parent().unwrap()).map_err(|e| e.to_string())?;
            let tmp = pref.with_extension(format!("{}.new", std::process::id()));
            fs::write(&tmp, json!({"version":version}).to_string())
                .and_then(|_| fs::rename(&tmp, pref))
                .map_err(|e| e.to_string())?;
            Ok(json!({"active":version}))
        }
        "play" => {
            let url = if build.0=="live"{LIVE_EMBERWILD.to_owned()}else{format!("http://127.0.0.1:{}/", build.2)};
            spawn("xdg-open", &[&url])?;
            Ok(json!({"version":version}))
        }
        _ => Err("Unknown release action".into()),
    }
}
pub fn prepare(port: &str) -> std::io::Result<()> {
    let game = match port {
        "19751" => "emberwild",
        "19754" => "emberwild-c191f62",
        _ => return Err(std::io::Error::other("Not an Emberwild version")),
    };
    let path = PathBuf::from(env::var_os("HOME").unwrap())
        .join(".local/share/ce-store/games")
        .join(port);
    fs::create_dir_all(path.join("saves"))?;
    for name in [
        "assets",
        "dist",
        "index.html",
        "mods",
        "style.css",
        "vendor",
    ] {
        let to = path.join(name);
        let from = root().join("games").join(game).join(name);
        if fs::read_link(&to).is_ok_and(|p| p == from) {
            continue;
        }
        #[cfg(unix)]
        std::os::unix::fs::symlink(from, to)?;
    }
    Ok(())
}

#[test]
fn public_game_channels(){
 let v=versions("emberwild","versions","").unwrap();
 assert!(v["versions"].as_array().unwrap().iter().any(|v|v["version"]=="live"&&v["online"]==true));
 assert!(versions("spacegame","play","live").is_err());
 assert!(versions("emberwild","play","https://example.org/").is_err());
 assert_ne!(GAMES[1].1,GAMES[2].1);
}
