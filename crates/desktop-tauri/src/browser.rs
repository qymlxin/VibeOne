//! 基于 Tauri v2 原生子 Webview 的内嵌网页预览管理（替代 Electron `WebContentsView`）。
//! 可直接加载本地开发服务器与外部网页，不受 iframe `X-Frame-Options` / CSP 限制。

use serde::Deserialize;
use serde_json::json;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Webview, WebviewUrl,
    webview::WebviewBuilder,
};

#[derive(Debug, Clone, Deserialize)]
pub struct BrowserBounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

pub struct BrowserManager {
    views: Arc<Mutex<HashMap<String, Webview>>>,
}

impl BrowserManager {
    pub fn new() -> Self {
        Self {
            views: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn open(
        &self,
        app: &AppHandle,
        id: String,
        address: String,
        bounds: BrowserBounds,
    ) -> Result<(), String> {
        let parsed_url = normalize_url(&address)?;
        let window = app
            .get_window("main")
            .ok_or_else(|| "未找到主窗口，无法挂载原生网页视图".to_string())?;

        // 若同 id 已存在则先关闭重建
        if let Some(existing) = self.views.lock().expect("views poisoned").remove(&id) {
            let _ = existing.close();
        }

        let label = format!("browser-{}", sanitize_label(&id));
        let app_for_nav = app.clone();
        let id_for_nav = id.clone();

        let builder = WebviewBuilder::new(label, WebviewUrl::External(parsed_url.clone()))
            .on_navigation(move |nav_url| {
                let _ = app_for_nav.emit(
                    "browser://state",
                    json!({
                        "id": id_for_nav,
                        "state": "loading",
                        "url": nav_url.as_str(),
                    }),
                );
                true
            })
            .on_page_load({
                let app_for_load = app.clone();
                let id_for_load = id.clone();
                move |_webview, payload| {
                    let state = match payload.event() {
                        tauri::webview::PageLoadEvent::Started => "loading",
                        tauri::webview::PageLoadEvent::Finished => "ready",
                    };
                    let _ = app_for_load.emit(
                        "browser://state",
                        json!({
                            "id": id_for_load,
                            "state": state,
                            "url": payload.url().as_str(),
                        }),
                    );
                }
            });

        let webview = window
            .add_child(
                builder,
                LogicalPosition::new(bounds.x.max(0.0), bounds.y.max(0.0)),
                LogicalSize::new(bounds.width.max(1.0), bounds.height.max(1.0)),
            )
            .map_err(|e| format!("创建原生网页视图失败: {e}"))?;

        self.views
            .lock()
            .expect("views poisoned")
            .insert(id.clone(), webview);

        let _ = app.emit(
            "browser://state",
            json!({
                "id": id,
                "state": "loading",
                "url": parsed_url.as_str(),
            }),
        );
        Ok(())
    }

    pub fn layout(&self, id: &str, bounds: BrowserBounds, visible: bool) -> Result<(), String> {
        let guard = self.views.lock().expect("views poisoned");
        let Some(view) = guard.get(id) else {
            return Ok(());
        };
        if visible && bounds.width > 8.0 && bounds.height > 8.0 {
            view.set_position(LogicalPosition::new(bounds.x.max(0.0), bounds.y.max(0.0)))
                .map_err(|e| format!("调整网页视图位置失败: {e}"))?;
            view.set_size(LogicalSize::new(bounds.width, bounds.height))
                .map_err(|e| format!("调整网页视图尺寸失败: {e}"))?;
            view.show().map_err(|e| format!("显示网页视图失败: {e}"))?;
        } else {
            view.hide().map_err(|e| format!("隐藏网页视图失败: {e}"))?;
        }
        Ok(())
    }

    pub fn action(
        &self,
        app: &AppHandle,
        id: &str,
        action: &str,
        address: Option<String>,
    ) -> Result<(), String> {
        if action == "close" {
            if let Some(view) = self.views.lock().expect("views poisoned").remove(id) {
                let _ = view.close();
            }
            return Ok(());
        }

        let guard = self.views.lock().expect("views poisoned");
        let Some(view) = guard.get(id) else {
            return Err("原生网页视图尚未初始化".into());
        };

        match action {
            "navigate" => {
                let target = address.as_deref().unwrap_or("");
                let url = normalize_url(target)?;
                view.navigate(url.clone())
                    .map_err(|e| format!("导航失败: {e}"))?;
                let _ = app.emit(
                    "browser://state",
                    json!({ "id": id, "state": "loading", "url": url.as_str() }),
                );
            }
            "reload" => {
                let _ = view.eval("window.location.reload()");
            }
            "back" => {
                let _ = view.eval("window.history.back()");
            }
            "forward" => {
                let _ = view.eval("window.history.forward()");
            }
            other => return Err(format!("不支持的浏览器操作: {other}")),
        }
        Ok(())
    }
}

fn normalize_url(raw: &str) -> Result<url::Url, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("请输入有效的网页地址".into());
    }
    let with_scheme = if trimmed.contains("://") {
        trimmed.to_string()
    } else if trimmed.starts_with("localhost") || trimmed.starts_with("127.0.0.1") {
        format!("http://{trimmed}")
    } else {
        format!("https://{trimmed}")
    };
    url::Url::parse(&with_scheme).map_err(|e| format!("无效的网址 `{trimmed}`: {e}"))
}

fn sanitize_label(id: &str) -> String {
    id.chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
        .collect()
}
