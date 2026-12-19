//! Distribution metadata is never executable. Read the large index only on demand.
use super::*;
use serde::Deserialize;
use std::{
    io::{BufRead, BufReader, BufWriter, Write},
    sync::OnceLock,
};
type Line = (String, String, String, String, String, String);
fn line(
    origin: &str,
    key: &str,
    version: &str,
    summary: &str,
    category: &str,
    homepage: &str,
) -> Line {
    let repo = homepage
        .strip_prefix("https://github.com/")
        .and_then(github)
        .unwrap_or_default();
    (
        origin.into(),
        key.into(),
        version.into(),
        summary.chars().take(225).collect(),
        category.into(),
        repo,
    )
}
#[derive(Deserialize)]
struct Channel {
    #[serde(deserialize_with = "packages")]
    packages: Vec<Line>,
}
fn packages<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Vec<Line>, D::Error> {
    struct Collect;
    impl<'de> serde::de::Visitor<'de> for Collect {
        type Value = Vec<Line>;
        fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
            f.write_str("package map")
        }
        fn visit_map<M: serde::de::MapAccess<'de>>(self, mut m: M) -> Result<Vec<Line>, M::Error> {
            let mut rows = Vec::new();
            while let Some((key, p)) = m.next_entry::<String, Value>()? {
                let meta = &p["meta"];
                if meta["unfree"] != false
                    || meta["broken"] == true
                    || meta["available"] == false
                    || key.len() > 165
                {
                    continue;
                }
                rows.push(line(
                    "nix",
                    &key,
                    text(&p, "version"),
                    text(meta, "description"),
                    "Nixpkgs",
                    text(meta, "homepage"),
                ));
            }
            Ok(rows)
        }
    }
    d.deserialize_map(Collect)
}
pub fn compile(path: &str) -> Result<(), Box<dyn std::error::Error>> {
    let file = fs::File::open(path)?;
    let decoded = brotli::Decompressor::new(BufReader::new(file), 65536);
    let source: Channel = serde_json::from_reader(BufReader::new(decoded))?;
    let mut rows = source.packages;
    let file = fs::File::open(
        "/var/lib/apt/lists/deb.debian.org_debian_dists_trixie_main_binary-amd64_Packages",
    )?;
    let mut fields = BTreeMap::new();
    for line_in in BufReader::new(file).lines() {
        let l = line_in?;
        if !l.is_empty() {
            if let Some((k, v)) = l.split_once(": ") {
                if matches!(
                    k,
                    "Package" | "Version" | "Homepage" | "Description" | "Section"
                ) {
                    fields.insert(k.to_string(), v.to_string());
                }
            }
            continue;
        }
        let rec = std::mem::take(&mut fields);
        let get = |k: &str| rec.get(k).map(String::as_str).unwrap_or("");
        if !get("Package").is_empty() {
            rows.push(line(
                "deb",
                get("Package"),
                get("Version"),
                get("Description"),
                get("Section"),
                get("Homepage"),
            ))
        }
    }
    rows.sort_unstable();
    rows.dedup_by(|a, b| a.0 == b.0 && a.1 == b.1);
    let dir = root();
    let file = dir.join("packages.next");
    let mut out = BufWriter::new(fs::File::create(&file)?);
    for r in &rows {
        writeln!(out, "{}", json!(r))?
    }
    out.flush()?;
    out.get_ref().sync_all()?;
    fs::rename(file, dir.join("packages.jsonl"))?;
    println!(
        "{}",
        json!({"packages":rows.len(),"debian":rows.iter().filter(|r|r.0=="deb").count()})
    );
    Ok(())
}
struct Index {
    raw: String,
    lower: String,
    offsets: Vec<usize>,
}
fn index() -> &'static Index {
    static INDEX: OnceLock<Index> = OnceLock::new();
    INDEX.get_or_init(|| {
        let raw = fs::read_to_string(root().join("packages.jsonl")).unwrap_or_default();
        let lower = raw.to_ascii_lowercase();
        let offsets = std::iter::once(0)
            .chain(raw.match_indices('\n').map(|(n, _)| n + 1))
            .collect();
        Index {
            raw,
            lower,
            offsets,
        }
    })
}
pub fn count() -> usize {
    index().offsets.len() - 1
}
fn id(origin: &str, key: &str) -> String {
    let mut id = format!("pkg:{origin}-");
    for c in key.bytes() {
        if c.is_ascii_alphanumeric() || c == b'-' {
            id.push(c as char)
        } else {
            id.push_str(&format!("_{c:02x}"))
        }
    }
    id
}
fn item(r: Line) -> Value {
    let (origin, name, version, summary, section, repo) = r;
    let ident = id(&origin, &name);
    let url = if origin == "deb" {
        format!("https://packages.debian.org/trixie/{name}")
    } else {
        format!(
            "https://search.nixos.org/packages?channel=unstable&query={}",
            name.bytes()
                .map(|b| format!("%{b:02x}"))
                .collect::<String>()
        )
    };
    json!({"id":ident,"kind":"pkg","key":&ident[4..],"name":name,"version":version,"summary":summary,"category":if origin=="deb"{"Debian"}else{"Nixpkgs"},"tags":[section],"url":url,"images":[],"github":if repo.is_empty(){vec![]}else{vec![repo]}})
}
pub fn get(id: &str) -> Option<Value> {
    let (source, escaped) = id.strip_prefix("pkg:")?.split_once('-')?;
    let mut name = Vec::new();
    let mut bytes = escaped.bytes();
    while let Some(b) = bytes.next() {
        name.push(if b == b'_' {
            u8::from_str_radix(
                std::str::from_utf8(&[bytes.next()?, bytes.next()?]).ok()?,
                16,
            )
            .ok()?
        } else {
            b
        })
    }
    let name = String::from_utf8(name).ok()?;
    let i = index();
    let n = i.offsets[..count()]
        .binary_search_by(|o| {
            let end = i.raw[*o..].find('\n').unwrap_or_default() + o;
            let r: Line = serde_json::from_str(&i.raw[*o..end]).unwrap_or_default();
            (r.0.as_str(), r.1.as_str()).cmp(&(source, name.as_str()))
        })
        .ok()?;
    let r: Line = serde_json::from_str(&i.raw[i.offsets[n]..i.offsets[n + 1]]).ok()?;
    Some(item(r)).filter(|a| a["id"] == id)
}
pub fn page(query: &str, start: usize, limit: usize) -> Value {
    let i = index();
    let search = query.to_ascii_lowercase();
    let query = github(&search).unwrap_or(search);
    let words: Vec<_> = query.split_whitespace().take(12).collect();
    let mut rows = vec![];
    let mut n = start.min(count());
    while n < count() && rows.len() < limit {
        let range = i.offsets[n]..i.offsets[n + 1];
        n += 1;
        let line = &i.lower[range.clone()];
        if !words.iter().all(|w| line.contains(w)) {
            continue;
        }
        if let Ok(r) = serde_json::from_str::<Line>(&i.raw[range]) {
            rows.push(item(r))
        }
    }
    json!({"rows":rows,"next":n,"total":count(),"more":n<count()})
}
#[test]
fn identifiers() {
    assert_ne!(id("deb", "g++"), id("deb", "g_2b_2b"));
    assert_ne!(id("nix", "x"), id("deb", "x"))
}
