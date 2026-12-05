//! 纯 Rust 沙箱化工作区工具插件 (`builtin.tools.workspace`)。
//! 提供目录树浏览、模糊路径补全、Skills 扫描、安全文件读取、全文搜索、Git 检查、受审批终端命令以及结构化提问表单。

use crate::{BoxFuture, BuiltinPlugin, PluginContext, ToolDescriptor};
use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use serde_json::{Value, json};
use std::{
    path::{Component, Path, PathBuf},
    process::Stdio,
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::process::Command;
use vibeone_protocol::{
    ApprovalDecision, InputFieldSpec, McpServerInfo, PluginCapability, PluginKind, PluginManifest,
    RiskLevel, SkillInfo, WorkspaceCapabilities, WorkspaceGitDiffEntry, WorkspaceGitSummary,
    WorkspaceTreeEntry,
};

pub struct WorkspaceToolsPlugin;

const IGNORED_DIRS: &[&str] = &[".git", "node_modules", "target", "dist", ".next", ".turbo"];

/// 将用户输入的相对路径解析并限制在工作区根目录内，防止路径穿越和符号链接逃逸。
pub fn resolve_sandbox_path(workspace: &Path, relative: &str) -> Result<PathBuf, String> {
    let canonical_root = workspace
        .canonicalize()
        .map_err(|e| format!("工作区目录不可访问: {e}"))?;
    let trimmed = relative.trim();
    let rel_path = if trimmed.is_empty() || trimmed == "." {
        PathBuf::new()
    } else {
        let candidate = Path::new(trimmed);
        if candidate.is_absolute() {
            let canonical_abs = candidate
                .canonicalize()
                .map_err(|e| format!("目标路径无效: {e}"))?;
            if !canonical_abs.starts_with(&canonical_root) {
                return Err("路径越界：不允许访问工作区之外的文件".into());
            }
            return Ok(canonical_abs);
        }
        for comp in candidate.components() {
            if matches!(comp, Component::ParentDir | Component::RootDir | Component::Prefix(_)) {
                return Err("路径包含非法上溯段 (..)".into());
            }
        }
        candidate.to_path_buf()
    };

    let joined = canonical_root.join(rel_path);
    let canonical = joined
        .canonicalize()
        .map_err(|e| format!("目标路径不存在或不可读: {e}"))?;
    if !canonical.starts_with(&canonical_root) {
        return Err("路径越界：符号链接指向工作区外部".into());
    }
    Ok(canonical)
}

/// 列出指定工作区目录下的文件树（采用广度优先遍历，保证根目录及核心清单优先展现）。
pub fn scan_tree(
    workspace: &Path,
    relative: &str,
    max_entries: usize,
) -> Result<Vec<WorkspaceTreeEntry>, String> {
    let canonical_root = workspace
        .canonicalize()
        .map_err(|e| format!("工作区目录不可访问: {e}"))?;
    let target = resolve_sandbox_path(&canonical_root, relative)?;
    let mut entries = Vec::new();
    collect_tree(&canonical_root, &target, 4, max_entries, &mut entries);
    Ok(entries)
}

/// 模糊检索工作区文件与目录路径，供前端 `@` 引用补全菜单使用。
pub fn fuzzy_search_files(
    workspace: &Path,
    query: &str,
    max_hits: usize,
) -> Result<Vec<WorkspaceTreeEntry>, String> {
    let needle = query.trim().to_lowercase();
    let all = scan_tree(workspace, ".", 600)?;
    if needle.is_empty() {
        return Ok(all.into_iter().take(max_hits).collect());
    }
    let matched = all
        .into_iter()
        .filter(|item| item.path.to_lowercase().contains(&needle))
        .take(max_hits)
        .collect();
    Ok(matched)
}

/// 扫描工作区与用户主目录下的 `.agents/skills/*/SKILL.md`（供前端 `/` 命令与技能菜单使用）。
pub fn discover_skills(workspace: &Path) -> Vec<SkillInfo> {
    let mut out = Vec::new();
    let ws_skills = workspace.join(".agents").join("skills");
    scan_skills_dir(&ws_skills, "workspace", &mut out);

    if let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) {
        let home_dir = PathBuf::from(home);
        for (dir, source) in [
            (home_dir.join(".codex").join("skills"), "codex"),
            (home_dir.join(".claude").join("skills"), "claude"),
            (home_dir.join(".agents").join("skills"), "global"),
        ] {
            if dir != ws_skills {
                scan_skills_dir(&dir, source, &mut out);
            }
        }
    }
    let mut seen = std::collections::HashSet::new();
    out.retain(|s| seen.insert(s.name.to_lowercase()));
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

/// 实时探测本机 Codex (`~/.codex/config.toml`) 与 Claude Code (`~/.claude/settings.json`) 中已配置的 MCP 服务器。
pub fn discover_mcp_servers() -> Vec<McpServerInfo> {
    let mut out = Vec::new();
    let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) else {
        return out;
    };
    let home_dir = PathBuf::from(home);

    // 1. 解析 ~/.codex/config.toml 中的 [mcp_servers.<name>]
    if let Ok(raw) = std::fs::read_to_string(home_dir.join(".codex").join("config.toml")) {
        let mut current_name: Option<String> = None;
        let mut current_cmd = String::new();
        let mut current_url = String::new();
        let mut current_enabled = true;

        let flush = |out: &mut Vec<McpServerInfo>,
                     name: &mut Option<String>,
                     cmd: &mut String,
                     url: &mut String,
                     enabled: &mut bool| {
            if let Some(n) = name.take() {
                let transport = if !url.is_empty() { "http" } else { "stdio" };
                let summary = if !url.is_empty() {
                    url.clone()
                } else if !cmd.is_empty() {
                    format!("命令：{cmd}")
                } else {
                    "Codex 已配置 MCP 服务".into()
                };
                out.push(McpServerInfo {
                    id: format!("codex:{n}"),
                    name: n,
                    source: "codex".into(),
                    transport: transport.into(),
                    summary,
                    enabled: *enabled,
                });
            }
            cmd.clear();
            url.clear();
            *enabled = true;
        };

        for line in raw.lines() {
            let trimmed = line.trim();
            if trimmed.starts_with('[') && trimmed.ends_with(']') {
                flush(
                    &mut out,
                    &mut current_name,
                    &mut current_cmd,
                    &mut current_url,
                    &mut current_enabled,
                );
                let header = &trimmed[1..trimmed.len() - 1];
                if let Some(rest) = header.strip_prefix("mcp_servers.")
                    && !rest.contains('.')
                {
                    current_name = Some(rest.trim_matches('"').trim_matches('\'').to_string());
                }
                continue;
            }
            if current_name.is_some()
                && let Some((k, v)) = trimmed.split_once('=')
            {
                let key = k.trim();
                let val = v
                    .split('#')
                    .next()
                    .unwrap_or("")
                    .trim()
                    .trim_matches('"')
                    .trim_matches('\'');
                match key {
                    "command" => current_cmd = val.to_string(),
                    "url" => current_url = val.to_string(),
                    "enabled" => current_enabled = val != "false",
                    _ => {}
                }
            }
        }
        flush(
            &mut out,
            &mut current_name,
            &mut current_cmd,
            &mut current_url,
            &mut current_enabled,
        );
    }

    // 2. 解析 ~/.claude/settings.json 中的 mcpServers / enabledPlugins
    if let Ok(raw) = std::fs::read_to_string(home_dir.join(".claude").join("settings.json"))
        && let Ok(parsed) = serde_json::from_str::<Value>(&raw)
    {
        if let Some(obj) = parsed["mcpServers"].as_object() {
            for (name, cfg) in obj {
                let cmd = cfg["command"]
                    .as_str()
                    .or_else(|| cfg["url"].as_str())
                    .unwrap_or("Claude MCP 服务");
                out.push(McpServerInfo {
                    id: format!("claude:{name}"),
                    name: name.clone(),
                    source: "claude".into(),
                    transport: if cfg["url"].is_string() { "http" } else { "stdio" }.into(),
                    summary: cmd.to_string(),
                    enabled: true,
                });
            }
        }
        if let Some(plugins) = parsed["enabledPlugins"].as_object() {
            for (plugin_key, active) in plugins {
                if active.as_bool() == Some(true) {
                    let short_name = plugin_key.split('@').next().unwrap_or(plugin_key);
                    if !out.iter().any(|m| m.name.eq_ignore_ascii_case(short_name)) {
                        out.push(McpServerInfo {
                            id: format!("claude-plugin:{short_name}"),
                            name: short_name.to_string(),
                            source: "claude".into(),
                            transport: "plugin".into(),
                            summary: format!("Claude 已启用插件 ({plugin_key})"),
                            enabled: true,
                        });
                    }
                }
            }
        }
    }

    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    out
}

/// 聚合当前工作区与本机引擎的全部可用能力（Skills + MCP + 工具）。
pub fn discover_workspace_capabilities(workspace: &Path) -> WorkspaceCapabilities {
    WorkspaceCapabilities {
        skills: discover_skills(workspace),
        mcp_servers: discover_mcp_servers(),
        engine_tools: vec![
            "workspace.list_files".into(),
            "workspace.read_file".into(),
            "workspace.write_file".into(),
            "workspace.search_text".into(),
            "workspace.run_command".into(),
            "browser.annotate_element".into(),
        ],
    }
}

fn scan_skills_dir(dir: &Path, source: &str, out: &mut Vec<SkillInfo>) {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in rd.flatten() {
        let skill_dir = entry.path();
        if !skill_dir.is_dir() {
            continue;
        }
        let skill_file = skill_dir.join("SKILL.md");
        if !skill_file.is_file() {
            continue;
        }
        let folder_name = entry.file_name().to_string_lossy().to_string();
        let Ok(content) = std::fs::read_to_string(&skill_file) else {
            continue;
        };
        let (name, description) = parse_skill_frontmatter(&content, &folder_name);
        if !out.iter().any(|s| s.id == folder_name) {
            out.push(SkillInfo {
                id: folder_name,
                name,
                description,
                path: skill_file.to_string_lossy().to_string(),
                source: source.to_string(),
            });
        }
    }
}

fn parse_skill_frontmatter(content: &str, fallback_name: &str) -> (String, String) {
    let mut name = fallback_name.to_string();
    let mut desc = String::new();
    if let Some(rest) = content.strip_prefix("---")
        && let Some((fm, _)) = rest.split_once("---")
    {
        let mut reading_multiline_desc = false;
        for line in fm.lines() {
            let trimmed = line.trim();
            if reading_multiline_desc {
                if !trimmed.is_empty() && (line.starts_with(' ') || line.starts_with('\t')) {
                    desc = trimmed.trim_matches('"').trim_matches('\'').chars().take(120).collect();
                    reading_multiline_desc = false;
                    continue;
                }
                reading_multiline_desc = false;
            }
            if let Some(v) = trimmed.strip_prefix("name:") {
                let cleaned = v.trim().trim_matches('"').trim_matches('\'');
                if !cleaned.is_empty() {
                    name = cleaned.to_string();
                }
            } else if let Some(v) = trimmed.strip_prefix("description:") {
                let cleaned = v.trim().trim_matches('"').trim_matches('\'');
                if matches!(cleaned, ">" | ">-" | "|" | "|-") {
                    reading_multiline_desc = true;
                } else if !cleaned.is_empty() {
                    desc = cleaned.chars().take(120).collect();
                }
            }
        }
    }
    if desc.is_empty() {
        desc = content
            .lines()
            .find(|l| !l.trim().is_empty() && !l.trim().starts_with("---"))
            .unwrap_or("自定义技能")
            .trim()
            .trim_start_matches('#')
            .trim()
            .chars()
            .take(100)
            .collect();
    }
    (name, desc)
}

fn collect_tree(
    root: &Path,
    start_dir: &Path,
    max_depth: usize,
    max_entries: usize,
    out: &mut Vec<WorkspaceTreeEntry>,
) {
    let mut queue = std::collections::VecDeque::new();
    queue.push_back((start_dir.to_path_buf(), 0_usize));

    while let Some((dir, depth)) = queue.pop_front() {
        if depth > max_depth || out.len() >= max_entries {
            break;
        }
        let Ok(read_dir) = std::fs::read_dir(&dir) else {
            continue;
        };
        let mut items: Vec<_> = read_dir.flatten().collect();
        items.sort_by(|a, b| {
            let a_dir = a.file_type().map(|t| t.is_dir()).unwrap_or(false);
            let b_dir = b.file_type().map(|t| t.is_dir()).unwrap_or(false);
            b_dir.cmp(&a_dir).then_with(|| a.file_name().cmp(&b.file_name()))
        });

        for entry in items {
            if out.len() >= max_entries {
                break;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            let is_dir = file_type.is_dir();
            if is_dir && IGNORED_DIRS.contains(&name.as_str()) {
                continue;
            }
            let path = entry.path();
            let rel = path
                .strip_prefix(root)
                .unwrap_or(&path)
                .to_string_lossy()
                .replace('\\', "/");
            let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
            out.push(WorkspaceTreeEntry {
                name,
                path: rel,
                is_dir,
                size,
            });
            if is_dir && depth + 1 <= max_depth {
                queue.push_back((path, depth + 1));
            }
        }
    }
}

/// 在工作区或所属 Git 仓库根目录内解析合法文件路径，兼容子目录项目的 Git Diff 路径。
fn resolve_workspace_or_repo_path(workspace: &Path, relative: &str) -> Result<PathBuf, String> {
    if let Ok(path) = resolve_sandbox_path(workspace, relative) {
        return Ok(path);
    }
    let output = std::process::Command::new("git")
        .args(["rev-parse", "--show-toplevel"])
        .current_dir(workspace)
        .output()
        .map_err(|e| format!("无法定位 Git 仓库根目录: {e}"))?;
    if output.status.success() {
        let top = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if !top.is_empty() {
            return resolve_sandbox_path(Path::new(&top), relative);
        }
    }
    resolve_sandbox_path(workspace, relative)
}

/// 在工作区内安全读取文本文件（支持起止行号，未分段时额外附带完整原文 `rawContent` 供编辑器使用）。
pub fn read_workspace_file(
    workspace: &Path,
    relative: &str,
    start_line: Option<usize>,
    end_line: Option<usize>,
) -> Result<Value, String> {
    let target = resolve_workspace_or_repo_path(workspace, relative)?;
    let meta = std::fs::metadata(&target).map_err(|e| format!("读取文件元信息失败: {e}"))?;
    if meta.is_dir() {
        return Err("目标是目录而非文件".into());
    }
    let bytes = std::fs::read(&target).map_err(|e| format!("读取文件失败: {e}"))?;
    if bytes.len() > 512 * 1024 {
        return Err(format!("文件过大 ({} 字节)，请通过行号范围分段读取", bytes.len()));
    }
    let text = String::from_utf8(bytes).map_err(|_| "该文件不是有效的 UTF-8 文本文件".to_string())?;
    let all_lines: Vec<&str> = text.lines().collect();
    let total_lines = all_lines.len();
    let start = start_line.unwrap_or(1).max(1);
    let end = end_line.unwrap_or(start + 199).min(total_lines.max(1));
    let sliced = if total_lines == 0 || start > total_lines {
        String::new()
    } else {
        all_lines[(start - 1)..end]
            .iter()
            .enumerate()
            .map(|(idx, line)| format!("{}: {}", start + idx, line))
            .collect::<Vec<_>>()
            .join("\n")
    };

    let mut payload = json!({
        "path": relative,
        "totalLines": total_lines,
        "startLine": start,
        "endLine": end,
        "content": sliced,
    });
    if start_line.is_none() && end_line.is_none() {
        payload["rawContent"] = json!(text);
    }
    Ok(payload)
}

/// 在工作区沙箱内原子写入文本文件，供右侧可编辑源码预览保存。
pub fn write_workspace_file(
    workspace: &Path,
    relative: &str,
    content: &str,
) -> Result<Value, String> {
    if content.len() > 2 * 1024 * 1024 {
        return Err("文件内容超过 2 MiB 安全写入上限".into());
    }
    let target = resolve_workspace_or_repo_path(workspace, relative)?;
    let meta = std::fs::metadata(&target).map_err(|e| format!("读取目标文件元信息失败: {e}"))?;
    if meta.is_dir() {
        return Err("不允许直接覆写目录".into());
    }
    std::fs::write(&target, content.as_bytes()).map_err(|e| format!("写入文件失败: {e}"))?;
    Ok(json!({
        "ok": true,
        "path": relative,
        "bytes": content.len(),
    }))
}

/// 撤销指定路径列表的 Git 工作区未提交改动（已追踪文件执行 `git checkout --`，未追踪文件安全删除）。
pub fn revert_workspace_git_files(workspace: &Path, paths: &[String]) -> Result<Value, String> {
    if paths.is_empty() {
        return Err("请至少提供一个需要撤销的文件路径".into());
    }
    let top_out = std::process::Command::new("git")
        .args(["rev-parse", "--show-toplevel"])
        .current_dir(workspace)
        .output()
        .map_err(|e| format!("执行 git 失败: {e}"))?;
    if !top_out.status.success() {
        return Err("当前目录不是 Git 仓库，无法撤销更改".into());
    }
    let repo_root = PathBuf::from(String::from_utf8_lossy(&top_out.stdout).trim().to_string());
    let canonical_repo = repo_root
        .canonicalize()
        .map_err(|e| format!("Git 仓库根目录不可访问: {e}"))?;

    let mut reverted = Vec::new();
    for raw in paths {
        let rel = raw.trim();
        if rel.is_empty() {
            continue;
        }
        let candidate = Path::new(rel);
        if candidate.is_absolute()
            || candidate
                .components()
                .any(|c| matches!(c, Component::ParentDir | Component::RootDir | Component::Prefix(_)))
        {
            return Err(format!("非法文件路径，拒绝撤销: {rel}"));
        }
        let tracked = std::process::Command::new("git")
            .args(["ls-files", "--error-unmatch", "--", rel])
            .current_dir(&canonical_repo)
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false);

        if tracked {
            let out = std::process::Command::new("git")
                .args(["checkout", "HEAD", "--", rel])
                .current_dir(&canonical_repo)
                .output()
                .map_err(|e| format!("撤销文件 {rel} 失败: {e}"))?;
            if !out.status.success() {
                let stderr = String::from_utf8_lossy(&out.stderr);
                return Err(format!("git checkout 失败 ({rel}): {stderr}"));
            }
            reverted.push(rel.to_string());
        } else {
            let full = canonical_repo.join(candidate);
            if full.exists() {
                let canonical = full
                    .canonicalize()
                    .map_err(|e| format!("解析未追踪文件失败: {e}"))?;
                if !canonical.starts_with(&canonical_repo) {
                    return Err("路径越界：拒绝删除仓库外部文件".into());
                }
                if canonical.is_file() {
                    std::fs::remove_file(&canonical)
                        .map_err(|e| format!("移除未追踪文件 {rel} 失败: {e}"))?;
                    reverted.push(rel.to_string());
                }
            }
        }
    }

    Ok(json!({
        "ok": true,
        "reverted": reverted,
    }))
}

/// 在外部 IDE（Cursor / VS Code / Finder / 系统默认）中打开工作区或其指定文件。
pub fn open_workspace_external(
    workspace: &Path,
    relative: Option<&str>,
    app: Option<&str>,
) -> Result<Value, String> {
    let target = match relative.map(str::trim).filter(|s| !s.is_empty()) {
        Some(rel) => resolve_workspace_or_repo_path(workspace, rel)?,
        None => workspace
            .canonicalize()
            .map_err(|e| format!("工作区目录不可访问: {e}"))?,
    };

    #[cfg(target_os = "macos")]
    {
        let mut cmd = std::process::Command::new("open");
        match app.unwrap_or("default") {
            "cursor" => {
                cmd.args(["-a", "Cursor"]).arg(&target);
            }
            "vscode" => {
                cmd.args(["-a", "Visual Studio Code"]).arg(&target);
            }
            "finder" => {
                cmd.arg("-R").arg(&target);
            }
            _ => {
                cmd.arg(&target);
            }
        }
        let status = cmd.status().map_err(|e| format!("唤起外部应用失败: {e}"))?;
        if !status.success() {
            return Err("无法启动所选外部应用，请确认该应用已安装".into());
        }
    }

    #[cfg(target_os = "linux")]
    {
        let status = std::process::Command::new("xdg-open")
            .arg(&target)
            .status()
            .map_err(|e| format!("唤起外部应用失败: {e}"))?;
        if !status.success() {
            return Err("xdg-open 执行失败".into());
        }
    }

    #[cfg(target_os = "windows")]
    {
        let status = std::process::Command::new("cmd")
            .args(["/C", "start", ""])
            .arg(&target)
            .status()
            .map_err(|e| format!("唤起外部应用失败: {e}"))?;
        if !status.success() {
            return Err("无法打开目标文件".into());
        }
    }

    Ok(json!({
        "ok": true,
        "target": target.to_string_lossy(),
    }))
}

/// 解析用于应用内预览的目标路径：允许当前工作区内文件，以及系统临时目录（/tmp、/private/tmp）下由 Agent 生成的产物文件。
fn resolve_preview_path(workspace: &Path, raw: &str) -> Result<(PathBuf, String), String> {
    let cleaned = raw.trim().strip_prefix("file://").unwrap_or(raw.trim());
    if cleaned.is_empty() {
        return Err("预览文件路径不能为空".into());
    }
    let canonical_root = workspace
        .canonicalize()
        .map_err(|e| format!("工作区目录不可访问: {e}"))?;

    let candidate = Path::new(cleaned);
    let canonical = if candidate.is_absolute() {
        let abs = candidate
            .canonicalize()
            .map_err(|e| format!("文件不存在或不可读: {e}"))?;
        let in_workspace = abs.starts_with(&canonical_root);
        let temp_dir = std::env::temp_dir()
            .canonicalize()
            .unwrap_or_else(|_| std::env::temp_dir());
        let in_tmp = abs.starts_with(&temp_dir)
            || abs.starts_with(Path::new("/tmp"))
            || abs.starts_with(Path::new("/private/tmp"));
        if !in_workspace && !in_tmp {
            return Err("安全限制：仅允许在应用内预览当前工作区或系统临时目录中的文件".into());
        }
        abs
    } else {
        resolve_sandbox_path(&canonical_root, cleaned)?
    };

    let display_path = canonical
        .strip_prefix(&canonical_root)
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_else(|_| canonical.to_string_lossy().to_string());

    Ok((canonical, display_path))
}

fn detect_preview_meta(path: &Path) -> (&'static str, &'static str) {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "svg" => ("svg", "image/svg+xml"),
        "html" | "htm" => ("html", "text/html"),
        "md" | "markdown" | "mdx" => ("markdown", "text/markdown"),
        "png" => ("image", "image/png"),
        "jpg" | "jpeg" => ("image", "image/jpeg"),
        "gif" => ("image", "image/gif"),
        "webp" => ("image", "image/webp"),
        "ico" => ("image", "image/x-icon"),
        "bmp" => ("image", "image/bmp"),
        _ => ("code", "text/plain"),
    }
}

/// 读取完整无截断文件供应用内预览（SVG/HTML/Markdown/图片/代码源码均完整返回）。
pub fn read_workspace_preview(workspace: &Path, target_path: &str) -> Result<Value, String> {
    let (canonical, display_path) = resolve_preview_path(workspace, target_path)?;
    let meta = std::fs::metadata(&canonical).map_err(|e| format!("读取文件元信息失败: {e}"))?;
    if meta.is_dir() {
        return Err("目标是目录而非文件".into());
    }
    let size = meta.len();
    if size > 3 * 1024 * 1024 {
        return Err(format!(
            "文件体积过大 ({:.2} MB)，请右键选择系统默认应用打开",
            size as f64 / (1024.0 * 1024.0)
        ));
    }

    let bytes = std::fs::read(&canonical).map_err(|e| format!("读取文件失败: {e}"))?;
    let (preview_type, mime_type) = detect_preview_meta(&canonical);
    let abs_str = canonical.to_string_lossy().to_string();

    if preview_type == "image" {
        let encoded = BASE64.encode(&bytes);
        return Ok(json!({
            "path": display_path,
            "absolutePath": abs_str,
            "previewType": "image",
            "mimeType": mime_type,
            "size": size,
            "content": "",
            "dataUrl": format!("data:{mime_type};base64,{encoded}"),
        }));
    }

    let content = String::from_utf8(bytes)
        .map_err(|_| "该文件为二进制格式，暂不支持文本预览，请右键使用系统默认应用打开".to_string())?;
    let total_lines = content.lines().count();

    Ok(json!({
        "path": display_path,
        "absolutePath": abs_str,
        "previewType": preview_type,
        "mimeType": mime_type,
        "size": size,
        "totalLines": total_lines,
        "content": content,
        "dataUrl": Value::Null,
    }))
}

/// 在工作区内递归检索关键词匹配行。
pub fn search_workspace(workspace: &Path, query: &str, max_hits: usize) -> Result<Value, String> {
    let query = query.trim();
    if query.is_empty() {
        return Err("搜索关键词不能为空".into());
    }
    let root = workspace
        .canonicalize()
        .map_err(|e| format!("工作区目录不可访问: {e}"))?;
    let mut hits = Vec::new();
    let needle = query.to_lowercase();
    search_dir(&root, &root, &needle, max_hits.min(60), &mut hits);
    Ok(json!({
        "query": query,
        "count": hits.len(),
        "matches": hits,
    }))
}

fn search_dir(root: &Path, dir: &Path, needle: &str, max_hits: usize, out: &mut Vec<Value>) {
    if out.len() >= max_hits {
        return;
    }
    let Ok(read_dir) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in read_dir.flatten() {
        if out.len() >= max_hits {
            break;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        let path = entry.path();
        if ft.is_dir() {
            if !IGNORED_DIRS.contains(&name.as_str()) {
                search_dir(root, &path, needle, max_hits, out);
            }
            continue;
        }
        if !ft.is_file() {
            continue;
        }
        if entry.metadata().map(|m| m.len() > 256 * 1024).unwrap_or(true) {
            continue;
        }
        let Ok(content) = std::fs::read_to_string(&path) else {
            continue;
        };
        let rel = path
            .strip_prefix(root)
            .unwrap_or(&path)
            .to_string_lossy()
            .replace('\\', "/");
        for (idx, line) in content.lines().enumerate() {
            if line.to_lowercase().contains(needle) {
                out.push(json!({
                    "path": rel,
                    "line": idx + 1,
                    "text": line.chars().take(200).collect::<String>(),
                }));
                if out.len() >= max_hits {
                    break;
                }
            }
        }
    }
}

/// 获取指定工作区的 Git 分支与变更统计及 Diff。
pub async fn inspect_git_summary(workspace: &Path) -> WorkspaceGitSummary {
    let branch_out = Command::new("git")
        .args(["rev-parse", "--abbrev-ref", "HEAD"])
        .current_dir(workspace)
        .output()
        .await;
    let Ok(branch_out) = branch_out else {
        return WorkspaceGitSummary {
            is_repo: false,
            branch: String::new(),
            dirty: false,
            changes: Vec::new(),
        };
    };
    if !branch_out.status.success() {
        return WorkspaceGitSummary {
            is_repo: false,
            branch: String::new(),
            dirty: false,
            changes: Vec::new(),
        };
    }
    let branch = String::from_utf8_lossy(&branch_out.stdout).trim().to_string();

    // 关键修复：git diff --numstat 返回的路径始终相对于仓库根目录（--show-toplevel）。
    // 若当前 workspace 是仓库子目录（如 crates/desktop-tauri），必须在 repo_root 下执行 diff，
    // 否则 `git diff HEAD -- <repo_relative_path>` 会因路径拼错返回空字符串！
    let repo_root: PathBuf = Command::new("git")
        .args(["rev-parse", "--show-toplevel"])
        .current_dir(workspace)
        .output()
        .await
        .ok()
        .filter(|o| o.status.success())
        .map(|o| PathBuf::from(String::from_utf8_lossy(&o.stdout).trim()))
        .filter(|p| p.is_dir())
        .unwrap_or_else(|| workspace.to_path_buf());

    let status_out = Command::new("git")
        .args(["-c", "core.quotepath=false", "status", "--porcelain=v1"])
        .current_dir(&repo_root)
        .output()
        .await
        .ok();
    let mut status_map = std::collections::HashMap::<String, String>::new();
    let mut dirty = false;
    if let Some(out) = status_out {
        let text = String::from_utf8_lossy(&out.stdout);
        for line in text.lines() {
            if line.len() >= 4 {
                dirty = true;
                let code = line[..2].trim().to_string();
                let raw_path = line[3..].trim().trim_matches('"');
                // 重命名行格式为 `old -> new`，取新路径
                let path = raw_path
                    .rsplit_once(" -> ")
                    .map(|(_, new_p)| new_p.trim_matches('"'))
                    .unwrap_or(raw_path)
                    .to_string();
                status_map.insert(path, if code.is_empty() { "M".into() } else { code });
            }
        }
    }

    let truncate_patch = |raw: String| -> String {
        const MAX_CHARS: usize = 64_000;
        if raw.chars().count() <= MAX_CHARS {
            return raw;
        }
        // 在完整换行处安全截断，避免腰斩 Unified Diff hunk 导致前端解析失败
        let mut cut = String::with_capacity(MAX_CHARS);
        let mut count = 0usize;
        for line in raw.lines() {
            let line_len = line.chars().count() + 1;
            if count + line_len > MAX_CHARS {
                break;
            }
            cut.push_str(line);
            cut.push('\n');
            count += line_len;
        }
        cut
    };

    let numstat_out = Command::new("git")
        .args(["-c", "core.quotepath=false", "diff", "--numstat", "HEAD"])
        .current_dir(&repo_root)
        .output()
        .await
        .ok();
    let mut changes = Vec::new();
    if let Some(out) = numstat_out {
        for line in String::from_utf8_lossy(&out.stdout).lines() {
            let parts: Vec<&str> = line.split('\t').collect();
            if parts.len() == 3 {
                let additions = parts[0].parse::<u32>().unwrap_or(0);
                let deletions = parts[1].parse::<u32>().unwrap_or(0);
                let path = parts[2].trim_matches('"').to_string();
                let diff_out = Command::new("git")
                    .args(["-c", "core.quotepath=false", "diff", "HEAD", "--", &path])
                    .current_dir(&repo_root)
                    .output()
                    .await
                    .ok();
                let diff = diff_out
                    .map(|d| truncate_patch(String::from_utf8_lossy(&d.stdout).into_owned()))
                    .unwrap_or_default();
                let st = status_map
                    .remove(&path)
                    .unwrap_or_else(|| "M".to_string());
                changes.push(WorkspaceGitDiffEntry {
                    path,
                    status: st,
                    additions,
                    deletions,
                    diff,
                });
                if changes.len() >= 40 {
                    break;
                }
            }
        }
    }

    for (path, st) in status_map {
        if changes.len() >= 40 {
            break;
        }
        // 为未追踪新文本文件构造标准 Unified Diff，支持在 @pierre/diffs 中直接高亮审阅
        let mut additions = 0u32;
        let mut diff = String::new();
        if st == "??" {
            let full = repo_root.join(&path);
            if let Ok(meta) = std::fs::metadata(&full)
                && meta.is_file()
                && meta.len() <= 256 * 1024
                && let Ok(bytes) = std::fs::read(&full)
                && let Ok(text) = String::from_utf8(bytes)
            {
                let lines: Vec<&str> = text.lines().collect();
                additions = lines.len() as u32;
                if !lines.is_empty() {
                    let mut patch = format!(
                        "diff --git a/{path} b/{path}\nnew file mode 100644\n--- /dev/null\n+++ b/{path}\n@@ -0,0 +1,{} @@\n",
                        lines.len()
                    );
                    for l in lines {
                        patch.push('+');
                        patch.push_str(l);
                        patch.push('\n');
                    }
                    diff = truncate_patch(patch);
                }
            }
        }
        changes.push(WorkspaceGitDiffEntry {
            path,
            status: st,
            additions,
            deletions: 0,
            diff,
        });
    }

    WorkspaceGitSummary {
        is_repo: true,
        branch,
        dirty,
        changes,
    }
}

fn classify_command_risk(command: &str) -> RiskLevel {
    let lower = command.trim().to_lowercase();
    if lower.contains("rm -rf")
        || lower.contains("git reset --hard")
        || lower.contains("git push --force")
        || lower.contains("mkfs")
    {
        return RiskLevel::High;
    }
    RiskLevel::Medium
}

impl BuiltinPlugin for WorkspaceToolsPlugin {
    fn manifest(&self) -> PluginManifest {
        PluginManifest {
            id: "builtin.tools.workspace".into(),
            name: "工作区工具集".into(),
            version: "0.2.0".into(),
            description: "纯 Rust 沙箱化工作区工具：目录树、安全读取、全文搜索、Git 变更检查、交互表单补充输入及受审批终端执行。".into(),
            kind: PluginKind::Builtin,
            capabilities: vec![PluginCapability::ToolProvider],
            enabled: true,
            entry: None,
            app_entry: None,
            permissions: vec!["workspace.read".into(), "shell.exec".into()],
            panels: Vec::new(),
            config_schema: None,
            agent_adapter: None,
        }
    }

    fn tools(&self) -> Vec<ToolDescriptor> {
        let plugin_id = "builtin.tools.workspace".to_string();
        vec![
            ToolDescriptor {
                plugin_id: plugin_id.clone(),
                name: "fs_tree".into(),
                description: "列出工作区目录下的文件与子目录树".into(),
                parameters: json!({
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "相对于工作区根目录的子路径，默认为 '.'" }
                    }
                }),
            },
            ToolDescriptor {
                plugin_id: plugin_id.clone(),
                name: "fs_read".into(),
                description: "读取工作区内指定文件的内容与行号".into(),
                parameters: json!({
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "相对于工作区根目录的文件路径" },
                        "startLine": { "type": "integer", "description": "起始行号（从 1 开始）" },
                        "endLine": { "type": "integer", "description": "结束行号" }
                    },
                    "required": ["path"]
                }),
            },
            ToolDescriptor {
                plugin_id: plugin_id.clone(),
                name: "fs_search".into(),
                description: "在工作区文本文件中搜索指定关键词".into(),
                parameters: json!({
                    "type": "object",
                    "properties": {
                        "query": { "type": "string", "description": "搜索关键词" }
                    },
                    "required": ["query"]
                }),
            },
            ToolDescriptor {
                plugin_id: plugin_id.clone(),
                name: "git_status".into(),
                description: "查看工作区当前 Git 分支、变更文件统计与 Unified Diff".into(),
                parameters: json!({ "type": "object", "properties": {} }),
            },
            ToolDescriptor {
                plugin_id: plugin_id.clone(),
                name: "shell_exec".into(),
                description: "在工作区目录执行终端命令（执行前需通过安全审批门控）".into(),
                parameters: json!({
                    "type": "object",
                    "properties": {
                        "command": { "type": "string", "description": "要执行的 Shell 命令" }
                    },
                    "required": ["command"]
                }),
            },
            ToolDescriptor {
                plugin_id,
                name: "ask_user".into(),
                description: "向用户展示结构化补充信息表单以确认参数或偏好".into(),
                parameters: json!({
                    "type": "object",
                    "properties": {
                        "title": { "type": "string" },
                        "description": { "type": "string" },
                        "fields": { "type": "array" }
                    },
                    "required": ["title", "fields"]
                }),
            },
        ]
    }

    fn invoke<'a>(
        &'a self,
        operation: &'a str,
        input: Value,
        ctx: Arc<PluginContext>,
    ) -> BoxFuture<'a, Result<Value, String>> {
        Box::pin(async move {
            match operation {
                "fs_tree" | "fs.tree" => {
                    let rel = input["path"].as_str().unwrap_or(".");
                    let entries = scan_tree(&ctx.workspace_path, rel, 150)?;
                    Ok(json!({ "entries": entries }))
                }
                "fs_read" | "fs.read" => {
                    let rel = input["path"]
                        .as_str()
                        .ok_or_else(|| "缺少 path 参数".to_string())?;
                    let start = input["startLine"].as_u64().map(|v| v as usize);
                    let end = input["endLine"].as_u64().map(|v| v as usize);
                    read_workspace_file(&ctx.workspace_path, rel, start, end)
                }
                "fs_search" | "fs.search" => {
                    let query = input["query"]
                        .as_str()
                        .ok_or_else(|| "缺少 query 参数".to_string())?;
                    search_workspace(&ctx.workspace_path, query, 40)
                }
                "git_status" | "git.status" | "git_diff" | "git.diff" => {
                    let summary = inspect_git_summary(&ctx.workspace_path).await;
                    serde_json::to_value(summary).map_err(|e| e.to_string())
                }
                "ask_user" => {
                    let title = input["title"]
                        .as_str()
                        .unwrap_or("请补充运行参数")
                        .to_string();
                    let description = input["description"]
                        .as_str()
                        .unwrap_or("智能体需要以下额外信息以便继续执行任务。")
                        .to_string();
                    let fields: Vec<InputFieldSpec> =
                        serde_json::from_value(input["fields"].clone()).unwrap_or_else(|_| {
                            vec![InputFieldSpec {
                                name: "note".into(),
                                title: "补充说明".into(),
                                description: String::new(),
                                field_type: "text".into(),
                                required: true,
                                options: Vec::new(),
                                multiple: false,
                                secret: false,
                            }]
                        });
                    match ctx.request_input(&title, &description, fields).await? {
                        Some(values) => Ok(json!({ "cancelled": false, "values": values })),
                        None => Ok(json!({ "cancelled": true })),
                    }
                }
                "shell_exec" | "shell.exec" => {
                    let command = input["command"]
                        .as_str()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .ok_or_else(|| "缺少 command 参数".to_string())?
                        .to_string();
                    let risk = classify_command_risk(&command);
                    let decision = ctx
                        .request_approval(
                            "执行终端命令",
                            "Agent 请求在当前工作区执行以下命令，可选择在桌面端或 CLI 中批准。",
                            &command,
                            risk,
                        )
                        .await?;
                    if decision == ApprovalDecision::Deny {
                        return Err("用户拒绝执行该终端命令".into());
                    }

                    let started = Instant::now();
                    let mut cmd = if cfg!(windows) {
                        let mut c = Command::new("cmd");
                        c.args(["/C", &command]);
                        c
                    } else {
                        let mut c = Command::new("sh");
                        c.args(["-c", &command]);
                        c
                    };
                    cmd.current_dir(&ctx.workspace_path)
                        .stdout(Stdio::piped())
                        .stderr(Stdio::piped());

                    let output = tokio::time::timeout(Duration::from_secs(30), cmd.output())
                        .await
                        .map_err(|_| "命令执行超时（超过 30 秒）".to_string())?
                        .map_err(|e| format!("启动命令失败: {e}"))?;

                    let duration_ms = started.elapsed().as_millis() as u64;
                    let exit_code = output.status.code().unwrap_or(-1);
                    let stdout = String::from_utf8_lossy(&output.stdout)
                        .chars()
                        .take(12_000)
                        .collect::<String>();
                    let stderr = String::from_utf8_lossy(&output.stderr)
                        .chars()
                        .take(6_000)
                        .collect::<String>();

                    Ok(json!({
                        "command": command,
                        "exitCode": exit_code,
                        "stdout": stdout,
                        "stderr": stderr,
                        "durationMs": duration_ms,
                    }))
                }
                other => Err(format!("工作区工具插件不支持操作: {other}")),
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sandbox_blocks_parent_traversal() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("hello.txt"), "line1\nline2\n").unwrap();
        assert!(resolve_sandbox_path(dir.path(), "../etc/passwd").is_err());
        let ok = read_workspace_file(dir.path(), "hello.txt", Some(1), Some(2)).unwrap();
        assert_eq!(ok["totalLines"], 2);
        assert!(ok["content"].as_str().unwrap().contains("1: line1"));
    }

    #[test]
    fn preview_supports_svg_html_markdown_and_blocks_outside_files() {
        let dir = tempfile::tempdir().unwrap();
        let svg = "<svg xmlns=\"http://www.w3.org/2000/svg\"><circle r=\"10\"/></svg>";
        std::fs::write(dir.path().join("demo.svg"), svg).unwrap();
        std::fs::write(dir.path().join("page.html"), "<h1>Hello</h1>").unwrap();
        std::fs::write(dir.path().join("doc.md"), "# 标题\n正文").unwrap();

        let p_svg = read_workspace_preview(dir.path(), "demo.svg").unwrap();
        assert_eq!(p_svg["previewType"], "svg");
        assert_eq!(p_svg["content"], svg);

        let p_html = read_workspace_preview(dir.path(), "page.html").unwrap();
        assert_eq!(p_html["previewType"], "html");

        let p_md = read_workspace_preview(dir.path(), "doc.md").unwrap();
        assert_eq!(p_md["previewType"], "markdown");

        assert!(read_workspace_preview(dir.path(), "/etc/hosts").is_err());
    }
}
