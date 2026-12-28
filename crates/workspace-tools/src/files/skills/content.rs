//! Plain text only. Do not interpret Markdown, YAML tags, links or directives.
use super::*;

fn blocked(text: &str) -> bool {
    let compact: String = text
        .chars()
        .filter(|c| c.is_alphanumeric())
        .map(|c| c.to_ascii_lowercase())
        .collect();
    if protected(&compact)
        || [
            "passphrase",
            "authorization",
            "begincertificate",
            "bearer",
            "sessionid",
            "sessioncookie",
            "setcookie",
            "apiaccess",
            "authenticationkey",
            "privatetoken",
            "authjson",
            "keychain",
            "clientid",
            "githubpat",
            "登录凭证",
            "私钥",
            "通行密钥",
            "访问密钥",
        ]
        .iter()
        .any(|word| compact.contains(word))
    {
        return true;
    }
    text.split(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.')))
        .any(|word| {
            let lower = word.to_ascii_lowercase();
            [
                "sk-", "rk-", "ghp_", "gho_", "ghr_", "ghu_", "ghs_", "glpat-", "xoxb-", "xoxp-",
                "xoxa-", "xoxs-", "xoxr-", "akia", "asia", "aiza", "ya29.", "eyj",
            ]
            .iter()
            .any(|p| lower.starts_with(p))
                || lower == "pwd"
                || (word.len() >= 40
                    && word.bytes().any(|c| c.is_ascii_digit())
                    && word.bytes().any(|c| c.is_ascii_alphabetic()))
        })
}

// Only a bounded top-level scalar or indented literal/folded block. The
// original field remains available for manual inspection in the source pane.
fn description(text: &str) -> Option<String> {
    let mut lines = text.trim_start_matches('\u{feff}').lines();
    if lines.next()?.trim_end() != "---" {
        return None;
    }
    let mut header: Vec<&str> = Vec::new();
    let mut total = 0;
    for line in lines {
        total += line.len() + 1;
        if total > 8192 || header.len() > 128 {
            return None;
        }
        if line.trim_end() == "---" {
            let mut declarations = header
                .iter()
                .enumerate()
                .filter_map(|(i, s)| s.strip_prefix("description:").map(|v| (i, v.trim())));
            let (i, field) = declarations.next()?;
            if declarations.next().is_some() {
                return None;
            }
            let value = if matches!(field, "|" | "|-" | "|+" | ">" | ">-" | ">+" | "") {
                header[i + 1..]
                    .iter()
                    .take_while(|s| s.is_empty() || s.starts_with(' '))
                    .map(|line| line.trim())
                    .collect::<Vec<_>>()
                    .join(" ")
            } else if field.starts_with(['\'', '"']) {
                let quote = field.chars().next()?;
                field.strip_prefix(quote)?.strip_suffix(quote)?.to_string()
            } else if field.starts_with(['!', '&', '*', '{', '[', '#']) {
                return None;
            } else {
                field.to_owned()
            };
            let value = value.trim();
            return (!value.is_empty() && value.chars().count() <= 1024).then(|| value.to_owned());
        }
        header.push(line);
    }
    None
}

fn invisible(c: char) -> bool {
    matches!(c,
        '\u{00ad}' | '\u{061c}' | '\u{200b}'..='\u{200f}' |
        '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}'
    )
}

pub(super) fn document(root: &File, source: Source, name: &str, expected: &str) -> Option<Value> {
    let open = || {
        let folder = source.folder(root).ok()?;
        let (file, version) = candidate(&folder, name).ok()?;
        (version == expected).then_some(file)
    };
    let file = open()?;
    let size = file.metadata().ok()?.len();
    let data = read((&file).take(LIMIT + 1)).ok()?;
    let body = data.text.strip_prefix('\u{feff}').unwrap_or(&data.text);
    if data.binary
        || data.truncated
        || data.bytes as u64 != size
        || size > LIMIT
        || body.trim().is_empty()
        || body.chars().any(invisible)
        || blocked(body)
        || stamp(&file).ok()? != expected
    {
        return None;
    }
    open()?;
    Some(json!({"description":description(&data.text),"text":data.text}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn literal_or_folded_frontmatter_only() {
        assert_eq!(
            description("\u{feff}---\r\nname: read\r\ndescription: '安全检查'\r\n---\r\nsample")
                .as_deref(),
            Some("安全检查")
        );
        assert_eq!(
            description("---\ndescription: >-\n  check this\n  and that\nname: read\n---\n")
                .as_deref(),
            Some("check this and that")
        );
        for text in [
            "description: elsewhere",
            "---\n  description: inner\n---",
            "---\ndescription: a\ndescription: b\n---",
            "---\ndescription: !include body\n---",
            "---\ndescription: test",
        ] {
            assert!(description(text).is_none())
        }
        assert!(description(&format!("---\ndescription: {}\n---", "a".repeat(9000))).is_none());
    }

    #[test]
    fn reject_sensitive_fragments_even_when_separated() {
        for marker in [
            "api_key",
            "ACCESS-key",
            "p a s s w o r d",
            "bearer",
            "Github_PAT_fake",
            "Authorization :",
            "-----BEGIN PRIVATE KEY-----",
            "sk-example",
            "value=sk-example",
            "xoxb-invalid",
            "OAuth",
            "访 问 密 钥",
            "私钥",
            "环境令牌",
        ] {
            assert!(blocked(marker), "{marker}")
        }
        assert!(!blocked("task-board\n---\nname: sample\n---\n# Review"))
    }
}
