use super::*;
use std::collections::{BTreeMap, BTreeSet};
type Map = BTreeMap<String, Value>;
fn insert(
    map: &mut Map,
    kind: &str,
    key: &str,
    name: &str,
    summary: &str,
    category: &str,
) -> String {
    let id = format!("{kind}:{key}");
    if valid(key) {
        map.insert(id.clone(),json!({"id":id,"kind":kind,"key":key,"name":name,"summary":summary.chars().take(320).collect::<String>(),"category":category,"images":[]}));
    }
    id
}
pub fn manifests(root: &Path) -> Map {
    let mut map = Map::new();
    for repo in fs::read_dir(root).unwrap().flatten() {
        if !repo.file_type().is_ok_and(|t| t.is_dir()) {
            continue;
        }
        let dir = repo.path();
        let slug = repo.file_name().to_string_lossy().to_string();
        if !valid(&slug) || slug.contains("before-") || slug.contains("backup") {
            continue;
        }
        for (file, section, field, kind) in [
            ("cell.toml", "cell", "api", "cell"),
            ("ceapp.toml", "app", "name", "app"),
        ] {
            let Ok(s) = fs::read_to_string(dir.join(file)) else {
                continue;
            };
            let Ok(doc) = s.parse::<toml::Value>() else {
                continue;
            };
            let Some(data) = doc.get(section) else {
                continue;
            };
            let Some(key) = data.get(field).and_then(|v| v.as_str()) else {
                continue;
            };
            if !valid(key)
                || map.contains_key(&format!("{kind}:{key}")) && slug != key.replace('.', "-")
            {
                continue;
            }
            let meta = fs::read_to_string(dir.join("Cargo.toml"))
                .unwrap_or_default()
                .parse::<toml::Value>()
                .ok();
            let desc = data
                .get("summary")
                .or_else(|| data.get("description"))
                .or_else(|| meta.as_ref()?.get("package")?.get("description"))
                .and_then(|v| v.as_str())
                .unwrap_or(if kind == "app" {
                    "CE application"
                } else {
                    "Backend service"
                });
            let id = insert(
                &mut map,
                kind,
                key,
                key,
                desc,
                if kind == "app" {
                    "CE apps"
                } else {
                    "Backend cells"
                },
            );
            let item = map.get_mut(&id).unwrap();
            item["repo"] = json!(slug);
            if kind == "app" {
                item["ops"] = serde_json::to_value(data.get("provides")).unwrap_or(Value::Null);
            } else {
                let mut ops = BTreeSet::new();
                if let Ok(entries) = fs::read_dir(dir.join("crates")) {
                    for entry in entries
                        .flatten()
                        .filter(|e| e.file_name().to_string_lossy().ends_with("-api"))
                    {
                        let Ok(lib) = fs::read_to_string(entry.path().join("src/lib.rs")) else {
                            continue;
                        };
                        if !lib.contains(&format!("\"{key}\"")) {
                            continue;
                        }
                        for line in lib.lines() {
                            if let Some((n, tail)) = line.trim().split_once("=>") {
                                let op = tail.trim().split('(').next().unwrap_or("").trim();
                                if n.trim().parse::<u32>().is_ok() && valid(op) {
                                    ops.insert(op.to_owned());
                                }
                            }
                        }
                    }
                }
                item["ops"] = json!(ops);
            }
        }
    }
    if let Ok(descriptors) = fs::read_dir(root.join("artcraft-suite/descriptors")) {
        for file in descriptors.flatten() {
            let d = read(&file.path());
            let Some(api) = d["api"]
                .as_str()
                .filter(|a| valid(a) && a.starts_with("artcraft."))
            else {
                continue;
            };
            let id = insert(
                &mut map,
                "cell",
                api,
                api,
                "ArtCraft backend capability",
                "Backend cells",
            );
            let item = map.get_mut(&id).unwrap();
            item["repo"] = json!("artcraft-suite");
            item["ops"] = json!(d["ops"]
                .as_object()
                .map(|o| o.keys().collect::<Vec<_>>())
                .unwrap_or_default());
        }
    }
    map
}
fn clean(s: &str) -> String {
    quick_xml::escape::unescape(s.trim())
        .map(|s| s.split_whitespace().collect::<Vec<_>>().join(" "))
        .unwrap_or_default()
}
fn tag<'a>(xml: &'a str, k: &str) -> &'a str {
    xml.split_once(&format!("<{k}>"))
        .and_then(|(_, tail)| tail.split_once(&format!("</{k}>")))
        .map(|(x, _)| x)
        .unwrap_or("")
}
pub fn flathub(map: &mut Map, root: &Path) -> std::io::Result<()> {
    let xml = fs::read_to_string(root.join("appstream.xml"))?;
    for xml in xml.split("<component ").skip(1) {
        if !xml.starts_with("type=\"desktop-application\"") {
            continue;
        }
        let xml = xml.split("</component>").next().unwrap();
        let key = xml
            .split("<bundle ")
            .find_map(|b| {
                b.split_once(">app/")?
                    .1
                    .split_once("/x86_64/stable</bundle>")
                    .map(|x| x.0)
            })
            .unwrap_or("");
        let name = clean(tag(xml, "name"));
        if name.is_empty()
            || !valid(key)
            || !xml.contains(&format!(">app/{key}/x86_64/stable</bundle>"))
        {
            continue;
        }
        let summary = clean(tag(xml, "summary"));
        let categories = tag(xml, "categories")
            .split("<category>")
            .skip(1)
            .filter_map(|s| s.split_once('<').map(|p| p.0))
            .collect::<Vec<_>>();
        let cat = [
            "Graphics",
            "AudioVideo",
            "Development",
            "Science",
            "Education",
            "Office",
            "Game",
            "Network",
            "Utility",
            "System",
        ]
        .iter()
        .copied()
        .find(|c| categories.contains(c))
        .unwrap_or("Other");
        let id = insert(map, "flatpak", key, &name, &summary, cat);
        let a = map.get_mut(&id).unwrap();
        let repos = xml
            .split("<url ")
            .skip(1)
            .filter_map(|u| {
                let (attrs, v) = u.split_once('>')?;
                if !attrs.contains("type=\"vcs-browser\"") && !attrs.contains("type=\"homepage\"") {
                    return None;
                }
                v.strip_prefix("https://github.com/")
            })
            .filter_map(|s| {
                let mut parts = s.split(['/', '<', '#', '?']);
                let owner = parts.next()?;
                let repo = parts.next()?.trim_end_matches(".git");
                (valid(owner) && valid(repo) && owner != "flathub")
                    .then(|| format!("{owner}/{repo}").to_lowercase())
            })
            .collect::<BTreeSet<_>>();
        if !repos.is_empty() {
            a["github"] = json!(repos);
        }
        a["version"] = json!(xml
            .split("<release ")
            .nth(1)
            .and_then(|r| r.split('>').next())
            .and_then(|r| r.split("version=\"").nth(1))
            .and_then(|r| r.split('"').next())
            .unwrap_or(""));
        a["license"] = json!(clean(tag(xml, "project_license")));
        a["tags"] = json!(categories);
        let pics: Vec<_> = xml
            .split("<image ")
            .skip(1)
            .filter_map(|part| {
                let (attr, v) = part.split_once('>')?;
                let url = clean(v.split('<').next()?);
                (attr.contains("type=\"source\"")
                    && url.starts_with("https://dl.flathub.org/media/"))
                .then_some(url)
            })
            .take(6)
            .collect();
        a["images"] = json!(pics);
        a["url"] = json!(format!("https://flathub.org/apps/{key}"));
        if root.join(format!("icons/64x64/{key}.png")).is_file() {
            a["icon"] = json!(format!("/icon/{key}.png"));
        }
    }
    Ok(())
}
pub fn extras(map: &mut Map) {
    let game = super::root().join("games/ridgeworks");
    if game.join("host.mjs").is_file() && game.join("play/index.html").is_file() {
        let id = insert(
            map,
            "game",
            "ridgeworks",
            "Ridgeworks",
            "Ridgeworks island campaign and orbital workshop",
            "Games",
        );
        let a = map.get_mut(&id).unwrap();
        a["github"] = json!(["leif-rydenfalk/ridgeworks"]);
        a["url"] = json!("https://github.com/Leif-Rydenfalk/ridgeworks");
        a["license"] = json!("ISC");
    }
    for (key, name, sub) in [
        (
            "emberwild",
            "Emberwild",
            "Explore, build and survive in a world of forgotten empires.",
        ),
        (
            "spacegame",
            "Spacegame",
            "Build a factory on an alien planet and fly into orbit.",
        ),
    ] {
        if key=="emberwild" || ["spacegame","spacegame-4fb0cdf"].iter().any(|dir|super::root().join("games").join(dir).join("index.html").is_file()){
            let id=insert(map,"game",key,name,sub,"Games");
            let game=map.get_mut(&id).unwrap();
            game["github"]=json!([format!("leif-rydenfalk/{key}")]);
            game["url"]=json!(format!("https://github.com/Leif-Rydenfalk/{key}"));
            game["channel"]=json!(if key=="emberwild"{"live"}else{"4fb0cdf"});
            if key=="spacegame" && super::root().join("games/spacegame-4fb0cdf/index.html").is_file(){
                game["version"]=json!("0.7.0");
            }
            game["onlineOnly"]=json!(key=="emberwild"&&!["emberwild","emberwild-c191f62"].iter().any(|dir|super::root().join("games").join(dir).join("index.html").is_file()));
        }
    }
    for (key, summary) in [
        ("CadCraft", "Draft in 2D and model in 3D"),
        ("BimCraft", "Inspect and edit building models"),
        ("ModelCraft", "Explore a design in 3D"),
        ("MarkupCraft", "Annotate drawings and request changes"),
        ("TakeoffCraft", "Measure quantities from a drawing"),
        ("CivilCraft", "Lay out roads and sites"),
        ("DetailCraft", "Detail steel and reinforcement"),
        ("PartCraft", "Design parametric parts and assemblies"),
    ] {
        let slug = key.to_lowercase();
        let id = insert(
            map,
            "web",
            &slug,
            key,
            summary,
            "Architecture & engineering",
        );
        let a = map.get_mut(&id).unwrap();
        a["url"] = json!(format!("https://getcadcraft.com/use/{slug}"));
    }
    for (n, desc) in [
        ("AniCraft", "Animation"),
        ("CADCraft", "2D drafting"),
        ("Craft Anything", "Build creative tools"),
        ("DeckCraft", "Presentations"),
        ("DesignCraft", "Page layouts"),
        ("EffectCraft", "Visual effects"),
        ("FigCraft", "Interface prototyping"),
        ("FilmCraft", "Video editing"),
        ("GridCraft", "Spreadsheets"),
        ("LightCraft", "Photo development"),
        ("MaterialCraft", "Materials"),
        ("PCBCraft", "Circuit boards"),
        ("PDFCraft", "PDF editing"),
        ("PhotoCraft", "Photo editing"),
        ("SoundCraft", "Audio editing"),
        ("TextureCraft", "Texture painting"),
        ("VectorCraft", "Vector illustration"),
        ("WordCraft", "Documents"),
    ] {
        let slug = n.to_lowercase().replace(' ', "-");
        let id = insert(map, "craft", &slug, n, desc, "ArtCraft");
        let a = map.get_mut(&id).unwrap();
        a["url"] = json!(format!("https://getartcraft.com/apps/{slug}"));
        a["related"] = json!(format!("cell:artcraft.{}", slug.replace('-', "")));
    }
    for (key, name, desc) in [
        (
            "ops",
            "Device activity",
            "Monitor load, storage and services",
        ),
        ("files", "Files", "Explore local folders and search ce-net"),
        ("comms", "Comms", "Messages and shared conversations"),
        ("studio", "Studio", "Build an app or site as you type"),
        ("openclaw", "OpenClaw", "Work with an AI assistant"),
        (
            "code",
            "Visual Studio Code",
            "Edit code and run development tools",
        ),
    ] {
        insert(map, "system", key, name, desc, "On this device");
    }
    for (id, bin) in [
        ("org.gimp.GIMP", "gimp"),
        ("org.inkscape.Inkscape", "inkscape"),
        ("org.kde.kdenlive", "kdenlive"),
        ("org.audacityteam.Audacity", "audacity"),
        ("org.qbittorrent.qBittorrent", "qbittorrent"),
        ("org.onlyoffice.desktopeditors", "onlyoffice-desktopeditors"),
        ("io.appflowy.AppFlowy", "appflowy"),
        ("dev.zed.Zed", "zed"),
    ] {
        if let Some(a) = map.get_mut(&format!("flatpak:{id}")) {
            a["native"] = json!(bin);
        }
    }
}
