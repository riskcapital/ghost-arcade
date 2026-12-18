//! D3D12's fallback shader compiler (FXC) cannot write a vector or matrix
//! at a dynamic index ("array reference cannot be used as an l-value; not
//! natively addressable", X3500), so a WGSL line like `v[i] = x` on a local
//! vector compiles on Metal and DXC and fails on a Windows PC that falls
//! back to FXC. This test reads every shader source in the core and refuses
//! the pattern; write lanes with `select` instead.

#[cfg(test)]
mod tests {
    fn sources(dir: &std::path::Path, out: &mut Vec<std::path::PathBuf>) {
        for entry in std::fs::read_dir(dir).unwrap().flatten() {
            let path = entry.path();
            if path.is_dir() {
                sources(&path, out);
            } else if matches!(path.extension().and_then(|e| e.to_str()), Some("wgsl" | "rs")) {
                out.push(path);
            }
        }
    }

    /// Names declared `var name = vecN…`, `var name: vecN…` (or mat), locally
    /// or `var<private>`.
    fn vector_vars(text: &str) -> Vec<String> {
        let mut names = Vec::new();
        for (at, _) in text.match_indices("var") {
            let rest = &text[at + 3..];
            let rest = rest.strip_prefix("<private>").unwrap_or(rest);
            if !rest.starts_with(' ') || (at > 0 && text.as_bytes()[at - 1].is_ascii_alphanumeric()) {
                continue;
            }
            let rest = rest.trim_start();
            let name: String = rest.chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '_').collect();
            if name.is_empty() {
                continue;
            }
            let after = rest[name.len()..].trim_start();
            let after = after.strip_prefix(':').or_else(|| after.strip_prefix('=')).map(str::trim_start).unwrap_or("");
            if after.starts_with("vec") || after.starts_with("mat") {
                names.push(name);
            }
        }
        names
    }

    fn offences(text: &str) -> Vec<String> {
        let names = vector_vars(text);
        let mut found = Vec::new();
        for (n, line) in text.lines().enumerate() {
            for name in &names {
                let mut from = 0;
                while let Some(pos) = line[from..].find(&format!("{name}[")) {
                    let start = from + pos;
                    from = start + name.len() + 1;
                    if start > 0 && {
                        let b = line.as_bytes()[start - 1];
                        b.is_ascii_alphanumeric() || b == b'_' || b == b'.'
                    } {
                        continue;
                    }
                    let Some(close) = line[from..].find(']') else { continue };
                    let index = line[from..from + close].trim();
                    let tail = line[from + close + 1..].trim_start();
                    let is_write = ["=", "+=", "-=", "*=", "/="].iter().any(|op| tail.starts_with(op) && !tail.starts_with("=="));
                    let literal = index.trim_end_matches('u').chars().all(|c| c.is_ascii_digit());
                    if is_write && !literal {
                        found.push(format!("{}: {}", n + 1, line.trim()));
                    }
                }
            }
        }
        found
    }

    #[test]
    fn no_shader_writes_a_vector_at_a_dynamic_index() {
        // The pattern is caught.
        assert_eq!(offences("var c = vec3u(0u);\nc[axis] = s;").len(), 1);
        assert!(offences("var c = vec3u(0u);\nc[1u] = s;").is_empty());
        assert!(offences("var a: array<f32, 4>;\na[i] = 1.0;").is_empty());
        let mut files = Vec::new();
        sources(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src"), &mut files);
        let mut all = Vec::new();
        for file in files {
            if file.ends_with("fxc_lint.rs") {
                continue;
            }
            let text = std::fs::read_to_string(&file).unwrap_or_default();
            // Rust code indexes vectors too; only look at files with shader code.
            if !text.contains("@compute") && !text.contains("@fragment") && !text.contains("@vertex") && !file.extension().is_some_and(|e| e == "wgsl") {
                continue;
            }
            for offence in offences(&text) {
                all.push(format!("{}:{offence}", file.display()));
            }
        }
        assert!(all.is_empty(), "vectors written at a dynamic index (FXC X3500):\n{}", all.join("\n"));
    }
}
