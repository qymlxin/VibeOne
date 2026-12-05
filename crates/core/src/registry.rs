//! 统一插件注册中心 (`PluginRegistry`)。
//! 同时管理编译期内置纯 Rust 插件与外部语言无关 stdio JSON-RPC / UI 面板扩展包。

use crate::store::PluginPersistState;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{Arc, RwLock},
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::Command,
};
use vibeone_plugins_builtin::{
    BuiltinPlugin, PluginContext, ToolDescriptor, default_builtin_plugins,
};
use vibeone_protocol::{
    AgentAdapterSpec, PluginCapability, PluginInfo, PluginInspectResult, PluginKind,
    PluginManifest, PluginPanelDecl, PluginRpcRequest, PluginRpcResponse,
};

struct RegisteredExternal {
    manifest: PluginManifest,
    dir: PathBuf,
    source: String,
    tools: Vec<ToolDescriptor>,
    error: Option<String>,
}

/// 统一插件注册中心。
pub struct PluginRegistry {
    builtins: HashMap<String, Arc<dyn BuiltinPlugin>>,
    externals: RwLock<HashMap<String, RegisteredExternal>>,
    enabled_overrides: RwLock<HashMap<String, bool>>,
    installed_paths: RwLock<Vec<String>>,
    config_values: RwLock<HashMap<String, Value>>,
}

impl PluginRegistry {
    pub fn new(persist: PluginPersistState) -> Self {
        let mut builtins = HashMap::new();
        for plugin in default_builtin_plugins() {
            builtins.insert(plugin.manifest().id.clone(), plugin);
        }
        Self {
            builtins,
            externals: RwLock::new(HashMap::new()),
            enabled_overrides: RwLock::new(persist.enabled_overrides),
            installed_paths: RwLock::new(persist.installed_paths),
            config_values: RwLock::new(persist.config_values),
        }
    }

    /// 扫描默认插件目录（全局 `~/.vibeone/plugins`、工作区 `.vibeone/plugins` 及 `examples/plugins`）与已记录本地路径。
    pub async fn discover(&self, data_dir: &Path, workspace_dirs: &[PathBuf]) {
        let mut candidates = Vec::new();
        let home_plugins = data_dir.join("plugins");
        if home_plugins.is_dir() {
            collect_plugin_dirs(&home_plugins, "global", &mut candidates);
        }
        for ws in workspace_dirs {
            let ws_plugins = ws.join(".vibeone").join("plugins");
            if ws_plugins.is_dir() {
                collect_plugin_dirs(&ws_plugins, "workspace", &mut candidates);
            }
            let example_plugins = ws.join("examples").join("plugins");
            if example_plugins.is_dir() {
                collect_plugin_dirs(&example_plugins, "example", &mut candidates);
            }
        }
        let saved_paths = self.installed_paths.read().expect("installed poisoned").clone();
        for p in saved_paths {
            let dir = PathBuf::from(&p);
            if dir.is_dir() {
                candidates.push((dir, "local".to_string()));
            }
        }

        for (dir, source) in candidates {
            let _ = self.register_external_dir(&dir, &source).await;
        }
    }

    /// 预检本地外部插件目录（读取 `plugin.json` 但暂不注册，供用户安装前确认权限）。
    pub fn inspect_dir(&self, dir: &Path) -> Result<PluginInspectResult, String> {
        let manifest_path = dir.join("plugin.json");
        let raw = std::fs::read_to_string(&manifest_path)
            .map_err(|e| format!("无法读取 {}: {e}", manifest_path.display()))?;
        let val: Value = serde_json::from_str(&raw)
            .map_err(|e| format!("plugin.json 解析失败: {e}"))?;
        let manifest = parse_external_manifest(&val)?;
        let mut warnings = Vec::new();
        if let Some(entry) = manifest.entry.as_deref()
            && !dir.join(entry).exists()
        {
            warnings.push(format!("未找到入口文件 `{entry}`，请确认插件已完成构建。"));
        }
        if let Some(app_entry) = manifest.app_entry.as_deref()
            && !dir.join(app_entry).exists()
        {
            warnings.push(format!("未找到前端面板文件 `{app_entry}`。"));
        }
        Ok(PluginInspectResult {
            path: dir.to_string_lossy().to_string(),
            manifest,
            warnings,
        })
    }

    /// 注册单个外部插件目录（读取 `plugin.json` 并探测可用工具）。
    pub async fn register_external_dir(
        &self,
        dir: &Path,
        source: &str,
    ) -> Result<PluginInfo, String> {
        let manifest_path = dir.join("plugin.json");
        let raw = std::fs::read_to_string(&manifest_path)
            .map_err(|e| format!("无法读取 {}: {e}", manifest_path.display()))?;
        let val: Value = serde_json::from_str(&raw)
            .map_err(|e| format!("plugin.json 解析失败: {e}"))?;

        let manifest = parse_external_manifest(&val)?;
        let id = manifest.id.clone();

        // 从 schema 默认值初始化配置值（若此前尚未持久化配置）
        if let Some(schema) = &manifest.config_schema {
            let mut cfg_guard = self.config_values.write().expect("cfg poisoned");
            if !cfg_guard.contains_key(&id) {
                cfg_guard.insert(id.clone(), build_default_config(schema));
            }
        }

        let mut tools = Vec::new();
        let mut load_error = None;
        if manifest.capabilities.contains(&PluginCapability::ToolProvider)
            && manifest.entry.as_deref().is_some_and(|e| !e.trim().is_empty())
        {
            let entry_str = manifest.entry.as_deref().unwrap_or_default();
            // 仅在入口文件真实存在时探测 tools/list（兼容只含 app.mjs 或未编译示例）
            if dir.join(entry_str).exists() {
                match probe_stdio_tools(dir, entry_str, &id).await {
                    Ok(list) => tools = list,
                    Err(_) => {
                        // 某些 v1 Worker 采用自自定义 RPC 或长驻模式，不阻断面板展示
                    }
                }
            } else if manifest.panels.is_empty() {
                load_error = Some(format!("入口文件 {entry_str} 尚未构建"));
            }
        }

        let record = RegisteredExternal {
            manifest: manifest.clone(),
            dir: dir.to_path_buf(),
            source: source.to_string(),
            tools,
            error: load_error,
        };
        self.externals
            .write()
            .expect("externals poisoned")
            .insert(id.clone(), record);

        if source == "local" {
            let canonical = dir
                .canonicalize()
                .unwrap_or_else(|_| dir.to_path_buf())
                .to_string_lossy()
                .to_string();
            let mut paths = self.installed_paths.write().expect("installed poisoned");
            if !paths.contains(&canonical) {
                paths.push(canonical);
            }
        }

        Ok(self.get_plugin_info(&id).expect("just inserted"))
    }

    pub fn persist_snapshot(&self) -> PluginPersistState {
        PluginPersistState {
            enabled_overrides: self
                .enabled_overrides
                .read()
                .expect("overrides poisoned")
                .clone(),
            installed_paths: self
                .installed_paths
                .read()
                .expect("installed poisoned")
                .clone(),
            config_values: self
                .config_values
                .read()
                .expect("cfg poisoned")
                .clone(),
        }
    }

    pub fn is_enabled(&self, id: &str, default_enabled: bool) -> bool {
        self.enabled_overrides
            .read()
            .expect("overrides poisoned")
            .get(id)
            .copied()
            .unwrap_or(default_enabled)
    }

    pub fn set_enabled(&self, id: &str, enabled: bool) -> Result<PluginInfo, String> {
        let exists = self.builtins.contains_key(id)
            || self.externals.read().expect("externals poisoned").contains_key(id);
        if !exists {
            return Err(format!("未找到插件: {id}"));
        }
        self.enabled_overrides
            .write()
            .expect("overrides poisoned")
            .insert(id.to_string(), enabled);
        self.get_plugin_info(id)
            .ok_or_else(|| format!("未找到插件: {id}"))
    }

    pub fn set_config_values(&self, id: &str, values: Value) -> Result<PluginInfo, String> {
        let exists = self.builtins.contains_key(id)
            || self.externals.read().expect("externals poisoned").contains_key(id);
        if !exists {
            return Err(format!("未找到插件: {id}"));
        }
        self.config_values
            .write()
            .expect("cfg poisoned")
            .insert(id.to_string(), values);
        self.get_plugin_info(id)
            .ok_or_else(|| format!("未找到插件: {id}"))
    }

    /// 读取外部插件声明的前端 ESM 面板入口源码（限制在插件包目录内防穿越）。
    pub fn read_app_bundle(&self, id: &str) -> Result<String, String> {
        let guard = self.externals.read().expect("externals poisoned");
        let ext = guard
            .get(id)
            .ok_or_else(|| format!("未找到外部插件: {id}"))?;
        let rel = ext
            .manifest
            .app_entry
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .ok_or_else(|| format!("插件 {id} 未声明前端面板入口 (app)"))?;
        let root = ext
            .dir
            .canonicalize()
            .map_err(|e| format!("插件目录无效: {e}"))?;
        let target = root
            .join(rel)
            .canonicalize()
            .map_err(|e| format!("读取前端面板失败: {e}"))?;
        if !target.starts_with(&root) {
            return Err("安全拦截：面板路径越出插件目录".into());
        }
        std::fs::read_to_string(&target).map_err(|e| format!("读取面板脚本失败: {e}"))
    }

    /// 列出所有已注册且声明了 `agentAdapter` 的外部插件（返回 manifest、来源、启用状态）。
    pub fn list_external_agent_adapters(&self) -> Vec<(PluginManifest, String, bool)> {
        let externals = self.externals.read().expect("externals poisoned");
        let mut out = Vec::new();
        for ext in externals.values() {
            if ext.manifest.agent_adapter.is_some() {
                let enabled = self.is_enabled(&ext.manifest.id, ext.manifest.enabled);
                let mut manifest = ext.manifest.clone();
                manifest.enabled = enabled;
                out.push((manifest, ext.source.clone(), enabled));
            }
        }
        out.sort_by(|a, b| a.0.id.cmp(&b.0.id));
        out
    }

    pub fn get_plugin_info(&self, id: &str) -> Option<PluginInfo> {
        let config_values = self
            .config_values
            .read()
            .expect("cfg poisoned")
            .get(id)
            .cloned()
            .unwrap_or_else(|| json!({}));

        if let Some(b) = self.builtins.get(id) {
            let mut manifest = b.manifest();
            manifest.enabled = self.is_enabled(id, manifest.enabled);
            return Some(PluginInfo {
                manifest,
                source: "builtin".into(),
                status: if self.is_enabled(id, true) {
                    "active".into()
                } else {
                    "disabled".into()
                },
                error: None,
                config_values,
                dir_path: None,
            });
        }
        let externals = self.externals.read().expect("externals poisoned");
        externals.get(id).map(|ext| {
            let mut manifest = ext.manifest.clone();
            manifest.enabled = self.is_enabled(id, manifest.enabled);
            PluginInfo {
                manifest,
                source: ext.source.clone(),
                status: if ext.error.is_some() {
                    "error".into()
                } else if self.is_enabled(id, ext.manifest.enabled) {
                    "active".into()
                } else {
                    "disabled".into()
                },
                error: ext.error.clone(),
                config_values,
                dir_path: Some(ext.dir.to_string_lossy().to_string()),
            }
        })
    }

    pub fn list_plugins(&self) -> Vec<PluginInfo> {
        let mut out = Vec::new();
        for id in [
            "builtin.loop.react",
            "builtin.loop.acp",
            "builtin.model.openai",
            "builtin.tools.workspace",
        ] {
            if let Some(info) = self.get_plugin_info(id) {
                out.push(info);
            }
        }
        let externals = self.externals.read().expect("externals poisoned");
        let mut ext_ids: Vec<String> = externals.keys().cloned().collect();
        ext_ids.sort();
        drop(externals);
        for id in ext_ids {
            if let Some(info) = self.get_plugin_info(&id) {
                out.push(info);
            }
        }
        out
    }

    pub fn list_tools(&self) -> Vec<ToolDescriptor> {
        let mut tools = Vec::new();
        for (id, plugin) in &self.builtins {
            let manifest = plugin.manifest();
            if self.is_enabled(id, manifest.enabled) {
                tools.extend(plugin.tools());
            }
        }
        let externals = self.externals.read().expect("externals poisoned");
        for (id, ext) in externals.iter() {
            if self.is_enabled(id, ext.manifest.enabled) {
                tools.extend(ext.tools.clone());
            }
        }
        tools
    }

    pub async fn invoke_plugin(
        &self,
        plugin_id: &str,
        operation: &str,
        input: Value,
        ctx: Arc<PluginContext>,
    ) -> Result<Value, String> {
        if let Some(builtin) = self.builtins.get(plugin_id) {
            let manifest = builtin.manifest();
            if !self.is_enabled(plugin_id, manifest.enabled) {
                return Err(format!("插件 {} 当前已禁用", manifest.name));
            }
            return builtin.invoke(operation, input, ctx).await;
        }

        let (dir, entry, enabled) = {
            let guard = self.externals.read().expect("externals poisoned");
            let ext = guard
                .get(plugin_id)
                .ok_or_else(|| format!("未注册插件: {plugin_id}"))?;
            (
                ext.dir.clone(),
                ext.manifest.entry.clone().unwrap_or_default(),
                self.is_enabled(plugin_id, ext.manifest.enabled),
            )
        };
        if !enabled {
            return Err(format!("插件 {plugin_id} 当前已禁用"));
        }
        if entry.trim().is_empty() {
            return Err(format!("外部插件 {plugin_id} 未配置 entry 执行入口"));
        }

        call_stdio_rpc(
            &dir,
            &entry,
            operation,
            json!({
                "operation": operation,
                "input": input,
                "workspace": ctx.workspace_path,
                "sessionId": ctx.session_id,
            }),
        )
        .await
    }

    pub async fn call_tool(
        &self,
        tool_name: &str,
        input: Value,
        ctx: Arc<PluginContext>,
    ) -> Result<Value, String> {
        for (id, plugin) in &self.builtins {
            if !self.is_enabled(id, plugin.manifest().enabled) {
                continue;
            }
            if plugin.tools().iter().any(|t| t.name == tool_name) {
                return plugin.invoke(tool_name, input, ctx).await;
            }
        }

        let target = {
            let guard = self.externals.read().expect("externals poisoned");
            guard.iter().find_map(|(id, ext)| {
                if self.is_enabled(id, ext.manifest.enabled)
                    && ext.tools.iter().any(|t| t.name == tool_name)
                {
                    Some((
                        id.clone(),
                        ext.dir.clone(),
                        ext.manifest.entry.clone().unwrap_or_default(),
                    ))
                } else {
                    None
                }
            })
        };

        if let Some((_id, dir, entry)) = target {
            return call_stdio_rpc(
                &dir,
                &entry,
                "tools/call",
                json!({
                    "name": tool_name,
                    "arguments": input,
                    "workspace": ctx.workspace_path,
                }),
            )
            .await;
        }

        Err(format!("未找到可用工具: {tool_name}"))
    }
}

fn collect_plugin_dirs(root: &Path, source: &str, out: &mut Vec<(PathBuf, String)>) {
    let Ok(rd) = std::fs::read_dir(root) else {
        return;
    };
    let mut entries: Vec<PathBuf> = rd.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect();
    entries.sort();
    for p in entries {
        if p.join("plugin.json").is_file() {
            out.push((p, source.to_string()));
            continue;
        }
        // 兼容 v1 安装目录层级：`~/.vibeone/plugins/<plugin-id>/<install-uuid>/plugin.json`
        if let Ok(sub_rd) = std::fs::read_dir(&p) {
            let mut nested: Vec<(std::time::SystemTime, PathBuf)> = sub_rd
                .flatten()
                .map(|e| e.path())
                .filter(|sub| sub.is_dir() && sub.join("plugin.json").is_file())
                .map(|sub| {
                    let mtime = sub
                        .join("plugin.json")
                        .metadata()
                        .and_then(|m| m.modified())
                        .unwrap_or(std::time::UNIX_EPOCH);
                    (mtime, sub)
                })
                .collect();
            nested.sort_by_key(|(mtime, _)| *mtime);
            if let Some((_, latest)) = nested.pop() {
                out.push((latest, source.to_string()));
            }
        }
    }
}

fn parse_external_manifest(val: &Value) -> Result<PluginManifest, String> {
    let id = val["id"]
        .as_str()
        .ok_or_else(|| "plugin.json 缺少 id 字段".to_string())?
        .to_string();
    let name = val["name"].as_str().unwrap_or(&id).to_string();
    let version = val["version"].as_str().unwrap_or("0.1.0").to_string();
    let description = val["description"]
        .as_str()
        .unwrap_or("外部 stdio JSON-RPC 插件")
        .to_string();

    // 同时支持 v2 (`entry`/`worker`/`main`) 与 v1 (`entrypoints.worker.path`)
    let raw_entry = val["entry"]
        .as_str()
        .or_else(|| val["worker"].as_str())
        .or_else(|| val["main"].as_str())
        .or_else(|| val["entrypoints"]["worker"]["path"].as_str())
        .map(str::to_owned);
    // v1 纯 UI 插件常带 `vibeone-noop.mjs` 占位 worker，不当作 ToolProvider 探测
    let entry = raw_entry.filter(|e| !e.ends_with("vibeone-noop.mjs"));

    // 同时支持 v2 (`appEntry`/`app`) 与 v1 (`entrypoints.app.path`)
    let app_entry = val["appEntry"]
        .as_str()
        .or_else(|| val["app"].as_str())
        .or_else(|| val["entrypoints"]["app"]["path"].as_str())
        .map(str::to_owned);

    // 同时支持 v2 (`panels`) 与 v1 (`contributions` 中 `kind == "app.panel"`)
    let mut panels: Vec<PluginPanelDecl> = val
        .get("panels")
        .and_then(|v| serde_json::from_value(v.clone()).ok())
        .unwrap_or_default();
    if panels.is_empty()
        && let Some(contribs) = val["contributions"].as_array()
    {
        for c in contribs {
            if c["kind"].as_str() == Some("app.panel")
                && let Some(cid) = c["id"].as_str()
            {
                panels.push(PluginPanelDecl {
                    id: cid.to_string(),
                    title: c["title"].as_str().unwrap_or(cid).to_string(),
                    description: c["description"].as_str().unwrap_or("").to_string(),
                    icon: c["icon"].as_str().unwrap_or("plug").to_string(),
                });
            }
        }
    }

    // 同时支持 v2 (`permissions`) 与 v1 (`hostRequirements`)
    let mut permissions: Vec<String> = val
        .get("permissions")
        .and_then(|v| serde_json::from_value(v.clone()).ok())
        .unwrap_or_default();
    if permissions.is_empty()
        && let Some(reqs) = val["hostRequirements"].as_array()
    {
        permissions = reqs
            .iter()
            .filter_map(|v| v.as_str().map(str::to_owned))
            .collect();
    }

    let config_schema = if let Some(schema) = val.get("configSchema") {
        Some(schema.clone())
    } else {
        val.get("config").map(|cfg| {
            if cfg.get("properties").is_some() {
                cfg.clone()
            } else {
                json!({
                    "type": "object",
                    "properties": cfg,
                })
            }
        })
    };

    let mut caps = Vec::new();
    if let Some(arr) = val["capabilities"].as_array() {
        for c in arr {
            if let Ok(cap) = serde_json::from_value::<PluginCapability>(c.clone()) {
                caps.push(cap);
            }
        }
    }
    let agent_adapter: Option<AgentAdapterSpec> = val
        .get("agentAdapter")
        .and_then(|v| serde_json::from_value(v.clone()).ok());
    if agent_adapter.is_some() && !caps.contains(&PluginCapability::AgentDetector) {
        caps.push(PluginCapability::AgentDetector);
    }
    if caps.is_empty() {
        if !panels.is_empty() || app_entry.is_some() {
            caps.push(PluginCapability::UiPanel);
        }
        if entry.is_some() {
            caps.push(PluginCapability::ToolProvider);
        }
        if caps.is_empty() {
            caps.push(PluginCapability::ToolProvider);
        }
    }

    Ok(PluginManifest {
        id,
        name,
        version,
        description,
        kind: PluginKind::StdioRpc,
        capabilities: caps,
        enabled: true,
        entry,
        app_entry,
        permissions,
        panels,
        config_schema,
        agent_adapter,
    })
}

fn build_default_config(schema: &Value) -> Value {
    let mut map = serde_json::Map::new();
    if let Some(props) = schema["properties"].as_object() {
        for (k, prop) in props {
            if let Some(def) = prop.get("default") {
                map.insert(k.clone(), def.clone());
            }
        }
    }
    Value::Object(map)
}

async fn probe_stdio_tools(
    dir: &Path,
    entry: &str,
    plugin_id: &str,
) -> Result<Vec<ToolDescriptor>, String> {
    let val = call_stdio_rpc(dir, entry, "tools/list", json!({})).await?;
    let list = val["tools"].as_array().cloned().unwrap_or_default();
    let mut out = Vec::new();
    for t in list {
        if let Some(name) = t["name"].as_str() {
            out.push(ToolDescriptor {
                plugin_id: plugin_id.to_string(),
                name: name.to_string(),
                description: t["description"].as_str().unwrap_or("").to_string(),
                parameters: t
                    .get("parameters")
                    .or_else(|| t.get("inputSchema"))
                    .cloned()
                    .unwrap_or_else(|| json!({"type":"object","properties":{}})),
            });
        }
    }
    Ok(out)
}

async fn call_stdio_rpc(
    dir: &Path,
    entry: &str,
    method: &str,
    params: Value,
) -> Result<Value, String> {
    let parts: Vec<&str> = entry.split_whitespace().collect();
    if parts.is_empty() {
        return Err("无效的插件 entry".into());
    }
    let (program, base_args): (&str, Vec<String>) = if parts.len() == 1 {
        let target = parts[0];
        if target.ends_with(".js") || target.ends_with(".mjs") {
            ("node", vec![target.to_string()])
        } else if target.ends_with(".py") {
            ("python3", vec![target.to_string()])
        } else {
            (target, Vec::new())
        }
    } else {
        (parts[0], parts[1..].iter().map(|s| s.to_string()).collect())
    };

    let mut child = Command::new(program)
        .args(base_args)
        .current_dir(dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("启动外部插件进程 ({program}) 失败: {e}"))?;

    let req = PluginRpcRequest {
        jsonrpc: "2.0".into(),
        id: uuid::Uuid::new_v4().to_string(),
        method: method.to_string(),
        params,
    };
    let line = format!(
        "{}\n",
        serde_json::to_string(&req).map_err(|e| e.to_string())?
    );

    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(line.as_bytes())
            .await
            .map_err(|e| format!("写入外部插件 stdin 失败: {e}"))?;
        let _ = stdin.shutdown().await;
    }

    let stdout = child.stdout.take().ok_or("无法读取外部插件 stdout")?;
    let mut reader = BufReader::new(stdout).lines();
    let resp_line = tokio::time::timeout(Duration::from_secs(10), reader.next_line())
        .await
        .map_err(|_| "外部插件 JSON-RPC 调用超时".to_string())?
        .map_err(|e| format!("读取外部插件响应失败: {e}"))?
        .ok_or_else(|| "外部插件未返回 JSON-RPC 响应行".to_string())?;

    let _ = child.wait().await;
    let parsed: PluginRpcResponse = serde_json::from_str(&resp_line)
        .map_err(|e| format!("外部插件响应非合法 JSON-RPC: {e} ({resp_line})"))?;

    if let Some(err) = parsed.error {
        return Err(format!("插件错误 [{}]: {}", err.code, err.message));
    }
    Ok(parsed.result.unwrap_or(Value::Null))
}
