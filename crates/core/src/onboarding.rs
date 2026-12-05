//! 插件化本机 Agent 自动检测与首启引导服务。
//!
//! 任何在 `plugin.json` 中声明了 `agentAdapter` 的外部插件（安装在 `~/.vibeone/plugins`、
//! `.vibeone/plugins` 或通过 Git 仓库安装）都会自动纳入本机 Agent 扫描清单，
//! 做到「加入一个插件实现，即自动多检测一个本机 Agent」。

use crate::registry::PluginRegistry;
use serde_json::json;
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::{process::Command, task::JoinSet};
use vibeone_protocol::{AgentAdapterCatalogItem, AgentAdapterSpec, DetectedAgentInfo, PluginInfo};

pub const OFFICIAL_PLUGIN_REPO: &str = "https://github.com/qymlxin/VibeOnePlugin";

#[derive(Clone)]
struct AdapterSourceEntry {
    plugin_id: String,
    plugin_name: String,
    source: String,
    enabled: bool,
    spec: AgentAdapterSpec,
}

fn builtin_codex_spec() -> AgentAdapterSpec {
    AgentAdapterSpec {
        adapter_id: "codex".into(),
        display_name: "Codex CLI".into(),
        vendor: "OpenAI".into(),
        brand_icon: "codex".into(),
        binaries: vec!["codex".into()],
        version_args: vec!["--version".into()],
        acp_command: "codex".into(),
        acp_args: vec!["--acp".into()],
        auth_files: vec!["~/.codex/auth.json".into(), "~/.codex/config.toml".into()],
        auth_env_vars: vec!["OPENAI_API_KEY".into()],
        skills_paths: vec!["~/.codex/skills".into(), ".codex/skills".into()],
        default_models: vec![
            "gpt-5.3-codex".into(),
            "gpt-5.2-codex".into(),
            "o4-mini".into(),
        ],
        install_hint: "npm i -g @openai/codex".into(),
    }
}

fn builtin_claude_spec() -> AgentAdapterSpec {
    AgentAdapterSpec {
        adapter_id: "claude".into(),
        display_name: "Claude Code".into(),
        vendor: "Anthropic".into(),
        brand_icon: "claude".into(),
        binaries: vec!["claude".into()],
        version_args: vec!["--version".into()],
        acp_command: "claude".into(),
        acp_args: vec!["--acp".into()],
        auth_files: vec![
            "~/.claude/.credentials.json".into(),
            "~/.claude.json".into(),
            "~/.claude/settings.json".into(),
        ],
        auth_env_vars: vec!["ANTHROPIC_API_KEY".into(), "CLAUDE_API_KEY".into()],
        skills_paths: vec!["~/.claude/skills".into(), ".claude/skills".into()],
        default_models: vec![
            "claude-sonnet-4-5".into(),
            "claude-opus-4-1".into(),
            "claude-3-7-sonnet".into(),
        ],
        install_hint: "npm i -g @anthropic-ai/claude-code".into(),
    }
}

fn catalog_gemini_spec() -> AgentAdapterSpec {
    AgentAdapterSpec {
        adapter_id: "gemini".into(),
        display_name: "Gemini CLI".into(),
        vendor: "Google".into(),
        brand_icon: "gemini".into(),
        binaries: vec!["gemini".into()],
        version_args: vec!["--version".into()],
        acp_command: "gemini".into(),
        acp_args: vec!["--experimental-acp".into()],
        auth_files: vec![
            "~/.gemini/oauth_creds.json".into(),
            "~/.gemini/settings.json".into(),
        ],
        auth_env_vars: vec!["GEMINI_API_KEY".into(), "GOOGLE_API_KEY".into()],
        skills_paths: vec!["~/.gemini/skills".into(), ".gemini/skills".into()],
        default_models: vec!["gemini-2.5-pro".into(), "gemini-2.5-flash".into()],
        install_hint: "npm i -g @google/gemini-cli".into(),
    }
}

fn catalog_opencode_spec() -> AgentAdapterSpec {
    AgentAdapterSpec {
        adapter_id: "opencode".into(),
        display_name: "OpenCode".into(),
        vendor: "OpenCode".into(),
        brand_icon: "opencode".into(),
        binaries: vec!["opencode".into()],
        version_args: vec!["--version".into()],
        acp_command: "opencode".into(),
        acp_args: vec!["acp".into()],
        auth_files: vec![
            "~/.local/share/opencode/auth.json".into(),
            "~/.config/opencode/opencode.json".into(),
        ],
        auth_env_vars: vec![
            "OPENAI_API_KEY".into(),
            "ANTHROPIC_API_KEY".into(),
            "DEEPSEEK_API_KEY".into(),
        ],
        skills_paths: vec![
            "~/.config/opencode/skills".into(),
            ".opencode/skills".into(),
        ],
        default_models: vec![
            "opencode/default".into(),
            "deepseek-chat".into(),
            "claude-sonnet-4-5".into(),
        ],
        install_hint: "curl -fsSL https://opencode.ai/install | bash".into(),
    }
}

fn catalog_cursor_spec() -> AgentAdapterSpec {
    AgentAdapterSpec {
        adapter_id: "cursor".into(),
        display_name: "Cursor CLI".into(),
        vendor: "Cursor".into(),
        brand_icon: "cursor".into(),
        binaries: vec!["cursor-agent".into(), "cursor".into()],
        version_args: vec!["--version".into()],
        acp_command: "cursor-agent".into(),
        acp_args: vec!["--acp".into()],
        auth_files: vec![
            "~/.cursor/cli-config.json".into(),
            "~/.cursor/auth.json".into(),
        ],
        auth_env_vars: vec!["CURSOR_API_KEY".into()],
        skills_paths: vec!["~/.cursor/skills".into(), ".cursor/skills".into()],
        default_models: vec![
            "auto".into(),
            "claude-sonnet-4-5".into(),
            "gpt-5.2".into(),
        ],
        install_hint: "curl https://cursor.com/install -fsS | bash".into(),
    }
}

fn default_builtin_adapters() -> Vec<AdapterSourceEntry> {
    vec![
        AdapterSourceEntry {
            plugin_id: "dev.vibeone.agent.codex".into(),
            plugin_name: "Codex CLI 适配器".into(),
            source: "builtin".into(),
            enabled: true,
            spec: builtin_codex_spec(),
        },
        AdapterSourceEntry {
            plugin_id: "dev.vibeone.agent.claude".into(),
            plugin_name: "Claude Code 适配器".into(),
            source: "builtin".into(),
            enabled: true,
            spec: builtin_claude_spec(),
        },
    ]
}

/// 返回官方 `VibeOnePlugin` 仓库中维护的 Agent 检测适配器目录，动态标出已安装项。
pub fn official_adapter_catalog(registry: &PluginRegistry) -> Vec<AgentAdapterCatalogItem> {
    let mut installed_ids: HashSet<String> = default_builtin_adapters()
        .into_iter()
        .map(|a| a.plugin_id)
        .collect();
    for (manifest, _src, _enabled) in registry.list_external_agent_adapters() {
        installed_ids.insert(manifest.id);
    }

    let entries: Vec<(&str, &str, &str, &str, AgentAdapterSpec)> = vec![
        (
            "dev.vibeone.agent.codex",
            "agent-codex",
            "Codex CLI 适配器",
            "自动检测本机 OpenAI Codex CLI 版本、认证状态与 Skills",
            builtin_codex_spec(),
        ),
        (
            "dev.vibeone.agent.claude",
            "agent-claude-code",
            "Claude Code 适配器",
            "自动检测本机 Anthropic Claude Code CLI 与 Skills",
            builtin_claude_spec(),
        ),
        (
            "dev.vibeone.agent.gemini",
            "agent-gemini-cli",
            "Gemini CLI 适配器",
            "自动检测本机 Google Gemini CLI 与扩展能力",
            catalog_gemini_spec(),
        ),
        (
            "dev.vibeone.agent.opencode",
            "agent-opencode",
            "OpenCode 适配器",
            "自动检测本机 OpenCode CLI 与多厂商模型配置",
            catalog_opencode_spec(),
        ),
        (
            "dev.vibeone.agent.cursor",
            "agent-cursor-cli",
            "Cursor CLI 适配器",
            "自动检测本机 Cursor Agent / CLI 环境",
            catalog_cursor_spec(),
        ),
    ];

    entries
        .into_iter()
        .map(|(plugin_id, subdir, name, desc, adapter)| AgentAdapterCatalogItem {
            plugin_id: plugin_id.to_string(),
            subdir: subdir.to_string(),
            name: name.to_string(),
            description: desc.to_string(),
            repo_url: format!("{OFFICIAL_PLUGIN_REPO}#{subdir}"),
            installed: installed_ids.contains(plugin_id),
            adapter,
        })
        .collect()
}

/// 并发执行所有已启用 Agent 检测适配器插件，扫描本机真实已安装的 CLI Agent。
pub async fn detect_local_agents(registry: &PluginRegistry) -> Vec<DetectedAgentInfo> {
    let mut active_map: HashMap<String, AdapterSourceEntry> = HashMap::new();
    let mut order: Vec<String> = Vec::new();

    for entry in default_builtin_adapters() {
        order.push(entry.plugin_id.clone());
        active_map.insert(entry.plugin_id.clone(), entry);
    }

    // 合并所有外部声明了 `agentAdapter` 的插件（同 ID 覆盖内置，新 ID 自动追加）
    for (manifest, source, enabled) in registry.list_external_agent_adapters() {
        if let Some(spec) = manifest.agent_adapter {
            let pid = manifest.id.clone();
            if !active_map.contains_key(&pid) {
                order.push(pid.clone());
            }
            active_map.insert(
                pid.clone(),
                AdapterSourceEntry {
                    plugin_id: pid,
                    plugin_name: manifest.name,
                    source,
                    enabled,
                    spec,
                },
            );
        }
    }

    let ordered_entries: Vec<(usize, AdapterSourceEntry)> = order
        .into_iter()
        .filter_map(|id| active_map.remove(&id))
        .filter(|e| e.enabled)
        .enumerate()
        .collect();

    let mut join_set = JoinSet::new();
    for (idx, entry) in ordered_entries {
        join_set.spawn(async move { (idx, probe_single_adapter(entry).await) });
    }

    let mut results: Vec<(usize, DetectedAgentInfo)> = Vec::new();
    while let Some(res) = join_set.join_next().await {
        if let Ok(item) = res {
            results.push(item);
        }
    }
    results.sort_by_key(|(idx, _)| *idx);
    results.into_iter().map(|(_, info)| info).collect()
}

/// 安装官方目录中的指定 Agent 检测适配器插件到 `~/.vibeone/plugins/<plugin_id>` 并立即注册。
pub async fn install_catalog_adapter(
    data_dir: &Path,
    registry: &PluginRegistry,
    plugin_id: &str,
) -> Result<PluginInfo, String> {
    let catalog = official_adapter_catalog(registry);
    let item = catalog
        .into_iter()
        .find(|c| c.plugin_id == plugin_id || c.subdir == plugin_id || c.adapter.adapter_id == plugin_id)
        .ok_or_else(|| format!("未在官方目录中找到适配器插件: {plugin_id}"))?;

    let target_dir = data_dir.join("plugins").join(&item.plugin_id);
    std::fs::create_dir_all(&target_dir)
        .map_err(|e| format!("创建插件目录失败: {e}"))?;

    // 优先复用本机同级 VibeOnePlugin 仓库或缓存仓，其次从 GitHub 拉取，离线时直接写入官方清单
    let mut manifest_bytes: Option<String> = None;

    let mut local_candidates = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        local_candidates.push(cwd.join("..").join("VibeOnePlugin").join(&item.subdir).join("plugin.json"));
        local_candidates.push(cwd.join("VibeOnePlugin").join(&item.subdir).join("plugin.json"));
    }
    let repo_cache = data_dir.join("plugins").join(".repos").join("VibeOnePlugin");
    local_candidates.push(repo_cache.join(&item.subdir).join("plugin.json"));

    for candidate in &local_candidates {
        if candidate.is_file()
            && let Ok(text) = std::fs::read_to_string(candidate)
        {
            manifest_bytes = Some(text);
            break;
        }
    }

    if manifest_bytes.is_none() {
        let _ = std::fs::create_dir_all(data_dir.join("plugins").join(".repos"));
        let git_ok = if repo_cache.join(".git").is_dir() {
            tokio::time::timeout(
                Duration::from_secs(12),
                Command::new("git")
                    .args(["pull", "--ff-only"])
                    .current_dir(&repo_cache)
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status(),
            )
            .await
            .ok()
            .and_then(|r| r.ok())
            .is_some_and(|s| s.success())
        } else {
            tokio::time::timeout(
                Duration::from_secs(15),
                Command::new("git")
                    .args(["clone", "--depth", "1", OFFICIAL_PLUGIN_REPO])
                    .arg(&repo_cache)
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status(),
            )
            .await
            .ok()
            .and_then(|r| r.ok())
            .is_some_and(|s| s.success())
        };
        if git_ok {
            let fetched = repo_cache.join(&item.subdir).join("plugin.json");
            if let Ok(text) = std::fs::read_to_string(&fetched) {
                manifest_bytes = Some(text);
            }
        }
    }

    let final_manifest = manifest_bytes.unwrap_or_else(|| {
        serde_json::to_string_pretty(&json!({
            "id": item.plugin_id,
            "name": item.name,
            "description": item.description,
            "author": "VibeOne",
            "version": "0.1.0",
            "capabilities": ["agent_detector", "agent_acp"],
            "permissions": ["system.detect"],
            "agentAdapter": item.adapter,
        }))
        .unwrap_or_default()
    });

    std::fs::write(target_dir.join("plugin.json"), final_manifest)
        .map_err(|e| format!("写入适配器 plugin.json 失败: {e}"))?;

    registry.register_external_dir(&target_dir, "global").await
}

async fn probe_single_adapter(entry: AdapterSourceEntry) -> DetectedAgentInfo {
    let spec = entry.spec;
    let found_bin = find_binary(&spec.binaries);

    let (installed, binary_path, version) = if let Some(path) = found_bin {
        let ver = probe_version(&path, &spec.version_args).await;
        (true, Some(path.to_string_lossy().to_string()), ver)
    } else {
        (false, None, None)
    };

    let (auth_status, auth_detail) = if !installed {
        ("not_installed".to_string(), None)
    } else {
        detect_auth(&spec.auth_files, &spec.auth_env_vars)
    };

    let skills_count = count_skills(&spec.skills_paths);
    let models = collect_models(&spec.adapter_id, &spec.default_models);

    let acp_command = if !spec.acp_command.trim().is_empty() {
        binary_path
            .as_ref()
            .filter(|p| {
                Path::new(p)
                    .file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n == spec.acp_command)
            })
            .cloned()
            .unwrap_or_else(|| spec.acp_command.clone())
    } else {
        binary_path.clone().unwrap_or_default()
    };

    DetectedAgentInfo {
        plugin_id: entry.plugin_id,
        plugin_name: entry.plugin_name,
        source: entry.source,
        adapter_id: spec.adapter_id,
        display_name: spec.display_name,
        vendor: spec.vendor,
        brand_icon: spec.brand_icon,
        installed,
        binary_path,
        version,
        auth_status,
        auth_detail,
        acp_command,
        acp_args: spec.acp_args,
        models,
        skills_count,
        install_hint: spec.install_hint,
        enabled: entry.enabled,
    }
}

fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
}

fn expand_home(raw: &str) -> PathBuf {
    if let Some(rest) = raw.strip_prefix("~/")
        && let Some(home) = home_dir()
    {
        return home.join(rest);
    }
    PathBuf::from(raw)
}

fn search_bin_dirs() -> Vec<PathBuf> {
    let mut dirs_list = Vec::new();
    if let Some(path_var) = std::env::var_os("PATH") {
        for p in std::env::split_paths(&path_var) {
            if !p.as_os_str().is_empty() {
                dirs_list.push(p);
            }
        }
    }
    if let Some(home) = home_dir() {
        let extras = [
            home.join(".node/node_global/bin"),
            home.join(".local/bin"),
            home.join(".npm-global/bin"),
            home.join(".volta/bin"),
            home.join(".bun/bin"),
            home.join(".cargo/bin"),
            home.join(".pnpm"),
            home.join("bin"),
        ];
        for e in extras {
            if !dirs_list.contains(&e) {
                dirs_list.push(e);
            }
        }
    }
    for sys in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"] {
        let p = PathBuf::from(sys);
        if !dirs_list.contains(&p) {
            dirs_list.push(p);
        }
    }
    dirs_list
}

fn find_binary(names: &[String]) -> Option<PathBuf> {
    let dirs_list = search_bin_dirs();
    for name in names {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            continue;
        }
        let direct = expand_home(trimmed);
        if trimmed.contains('/') && is_executable(&direct) {
            return Some(direct);
        }
        for dir in &dirs_list {
            let cand = dir.join(trimmed);
            if is_executable(&cand) {
                return Some(cand);
            }
        }
    }
    None
}

fn is_executable(path: &Path) -> bool {
    let Ok(meta) = std::fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

async fn probe_version(bin: &Path, args: &[String]) -> Option<String> {
    let arg_list: Vec<String> = if args.is_empty() {
        vec!["--version".to_string()]
    } else {
        args.to_vec()
    };
    let output = tokio::time::timeout(
        Duration::from_millis(2500),
        Command::new(bin)
            .args(&arg_list)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .output(),
    )
    .await
    .ok()?
    .ok()?;

    let combined = if !output.stdout.is_empty() {
        String::from_utf8_lossy(&output.stdout).to_string()
    } else {
        String::from_utf8_lossy(&output.stderr).to_string()
    };
    let line = combined
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty())?;
    // 清理过长的输出，仅保留简洁版本号
    let compact = line.chars().take(48).collect::<String>();
    Some(compact)
}

fn detect_auth(auth_files: &[String], env_vars: &[String]) -> (String, Option<String>) {
    for var in env_vars {
        if let Ok(val) = std::env::var(var)
            && !val.trim().is_empty()
        {
            return ("authenticated".into(), Some(format!("环境变量 {var}")));
        }
    }
    for raw in auth_files {
        let p = expand_home(raw);
        if let Ok(meta) = std::fs::metadata(&p)
            && meta.is_file()
            && meta.len() > 2
        {
            let name = p
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("本地凭证");
            return ("authenticated".into(), Some(format!("已登录 ({name})")));
        }
    }
    ("needs_login".into(), Some("尚未检测到本地登录凭证".into()))
}

fn count_skills(paths: &[String]) -> usize {
    let mut seen = HashSet::new();
    for raw in paths {
        let dir = expand_home(raw);
        let Ok(rd) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in rd.flatten() {
            let p = entry.path();
            if p.is_dir() {
                if let Some(name) = p.file_name().and_then(|n| n.to_str())
                    && !name.starts_with('.')
                {
                    seen.insert(name.to_string());
                }
            }
        }
    }
    seen.len()
}

fn collect_models(adapter_id: &str, defaults: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    if adapter_id == "codex"
        && let Ok(text) = std::fs::read_to_string(expand_home("~/.codex/config.toml"))
    {
        for line in text.lines() {
            let trimmed = line.trim();
            if let Some(rest) = trimmed.strip_prefix("model") {
                let rest = rest.trim_start();
                if let Some(val) = rest.strip_prefix('=') {
                    let cleaned = val.trim().trim_matches('"').trim_matches('\'').trim();
                    if !cleaned.is_empty() && !out.contains(&cleaned.to_string()) {
                        out.push(cleaned.to_string());
                    }
                }
            }
        }
    }
    for m in defaults {
        if !out.contains(m) {
            out.push(m.clone());
        }
    }
    out
}
