//! 纯 Rust 沙箱化工作区工具插件 (`builtin.tools.workspace`)。
//! 提供目录树浏览、安全文件读取、关键词搜索、Git 状态/Diff 检查及受审批保护的终端命令执行。

use crate::{BoxFuture, BuiltinPlugin, PluginContext, ToolDescriptor};
use serde_json::{Value, json};
use std::{
    path::{Component, Path, PathBuf},
    process::Stdio,
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::process::Command;
use vibeone_protocol::{
    ApprovalDecision, PluginCapability, PluginKind, PluginManifest, RiskLevel, WorkspaceGitDiffEntry,
    WorkspaceGitSummary, WorkspaceTreeEntry,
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
            // 允许位于工作区前缀内的绝对路径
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

/// 列出指定工作区目录下的文件树（支持最大深度与条目上限控制）。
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
    collect_tree(&canonical_root, &target, 0, 4, max_entries, &mut entries);
    Ok(entries)
}

fn collect_tree(
    root: &Path,
    start_dir: &Path,
    _depth: usize,
    max_depth: usize,
    max_entries: usize,
    out: &mut Vec<WorkspaceTreeEntry>,
) {
    // 采用广度优先遍历，确保根目录清单文件与一级目录优先呈现，避免深层子目录占满条目上限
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

/// 在工作区内安全读取文本文件（支持起止行号）。
pub fn read_workspace_file(
    workspace: &Path,
    relative: &str,
    start_line: Option<usize>,
    end_line: Option<usize>,
) -> Result<Value, String> {
    let target = resolve_sandbox_path(workspace, relative)?;
    let meta = std::fs::metadata(&target).map_err(|e| format!("读取文件元信息失败: {e}"))?;
    if meta.is_dir() {
        return Err("目标是目录而非文件".into());
    }
    let bytes = std::fs::read(&target).map_err(|e| format!("读取文件失败: {e}"))?;
    if bytes.len() > 256 * 1024 {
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

    Ok(json!({
        "path": relative,
        "totalLines": total_lines,
        "startLine": start,
        "endLine": end,
        "content": sliced,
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
    let status_out = Command::new("git")
        .args(["status", "--porcelain=v1"])
        .current_dir(workspace)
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
                let path = line[3..].trim().trim_matches('"').to_string();
                status_map.insert(path, if code.is_empty() { "M".into() } else { code });
            }
        }
    }

    let numstat_out = Command::new("git")
        .args(["diff", "--numstat", "HEAD"])
        .current_dir(workspace)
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
                let path = parts[2].to_string();
                let diff_out = Command::new("git")
                    .args(["diff", "HEAD", "--", &path])
                    .current_dir(workspace)
                    .output()
                    .await
                    .ok();
                let diff = diff_out
                    .map(|d| String::from_utf8_lossy(&d.stdout).chars().take(6000).collect())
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
                if changes.len() >= 25 {
                    break;
                }
            }
        }
    }

    // 补充未跟踪或暂存区新增的尚未出现在 HEAD diff 中的条目
    for (path, st) in status_map {
        if changes.len() >= 25 {
            break;
        }
        changes.push(WorkspaceGitDiffEntry {
            path,
            status: st,
            additions: 0,
            deletions: 0,
            diff: String::new(),
        });
    }

    WorkspaceGitSummary {
        is_repo: true,
        branch,
        dirty,
        changes,
    }
}

/// 评估命令的风险等级：破坏性命令为高风险，其余终端命令默认需要确认（中风险）。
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
            description: "纯 Rust 沙箱化工作区工具：文件树、安全读取、全文搜索、Git 变更检查与受审批保护的终端命令执行。".into(),
            kind: PluginKind::Builtin,
            capabilities: vec![PluginCapability::ToolProvider],
            enabled: true,
            entry: None,
            config_schema: None,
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
                plugin_id,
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
                    let entries = scan_tree(&ctx.workspace_path, rel, 120)?;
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
}
