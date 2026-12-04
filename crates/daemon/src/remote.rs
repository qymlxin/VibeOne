//! 局域网远程访问与手机扫码配对管理。
//! 使用 `qrcode` 生成一次性 6 位配对码与 SVG 二维码，支持局域网移动设备配对审批与令牌撤销。

use axum::Router;
use qrcode::{QrCode, render::svg};
use std::{
    net::{IpAddr, SocketAddr, UdpSocket},
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};
use tokio::{net::TcpListener, sync::oneshot};
use tower_http::services::{ServeDir, ServeFile};
use vibeone_core::VibeOneKernel;
use vibeone_protocol::{PairedDevice, RemoteConfig, RemoteStatus};

pub struct RemoteManager {
    kernel: Arc<VibeOneKernel>,
    shutdown_tx: Mutex<Option<oneshot::Sender<()>>>,
    pairing: Mutex<Option<(String, i64)>>,
    listen_url: Mutex<Option<String>>,
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

pub fn detect_lan_ips() -> Vec<String> {
    let mut ips = Vec::new();
    if let Ok(sock) = UdpSocket::bind("0.0.0.0:0")
        && sock.connect("1.1.1.1:80").is_ok()
        && let Ok(addr) = sock.local_addr()
        && let IpAddr::V4(v4) = addr.ip()
        && !v4.is_loopback()
    {
        ips.push(v4.to_string());
    }
    if ips.is_empty() {
        ips.push("127.0.0.1".into());
    }
    ips
}

fn render_qr_svg(content: &str) -> Option<String> {
    let code = QrCode::new(content.as_bytes()).ok()?;
    let img = code
        .render::<svg::Color>()
        .min_dimensions(180, 180)
        .dark_color(svg::Color("#0f172a"))
        .light_color(svg::Color("#ffffff"))
        .build();
    Some(img)
}

impl RemoteManager {
    pub fn new(kernel: Arc<VibeOneKernel>) -> Self {
        Self {
            kernel,
            shutdown_tx: Mutex::new(None),
            pairing: Mutex::new(None),
            listen_url: Mutex::new(None),
        }
    }

    pub async fn status(&self) -> RemoteStatus {
        let mut st = self.kernel.get_remote_status();
        st.lan_ips = detect_lan_ips();
        st.listen_url = self.listen_url.lock().expect("url poisoned").clone();
        if let Some((code, exp)) = self.pairing.lock().expect("pairing poisoned").clone() {
            if exp > now_millis() {
                st.pairing_code = Some(code);
                st.pairing_expires_at = Some(exp);
            }
        }
        if let Some(ref url) = st.listen_url {
            st.qr_svg = render_qr_svg(url);
        }
        st
    }

    pub async fn configure(&self, router: Router, mut cfg: RemoteConfig) -> Result<RemoteStatus, String> {
        self.stop().await;
        if !cfg.enabled {
            let status = RemoteStatus {
                config: cfg.clone(),
                listen_url: None,
                lan_ips: detect_lan_ips(),
                qr_svg: None,
                pairing_code: None,
                pairing_expires_at: None,
                devices: self.kernel.list_devices(),
            };
            self.kernel.set_remote_runtime_state(Some(cfg), status.clone()).await;
            return Ok(status);
        }

        let ips = detect_lan_ips();
        if cfg.host.trim().is_empty() {
            cfg.host = ips.first().cloned().unwrap_or_else(|| "0.0.0.0".into());
        }
        let bind_addr: SocketAddr = format!("{}:{}", cfg.host, cfg.port)
            .parse()
            .map_err(|_| format!("无效的监听地址: {}:{}", cfg.host, cfg.port))?;
        let listener = TcpListener::bind(bind_addr)
            .await
            .map_err(|e| format!("启动局域网监听失败 ({bind_addr}): {e}"))?;
        let actual = listener.local_addr().map_err(|e| e.to_string())?;
        let display_host = if actual.ip().is_unspecified() {
            ips.first().cloned().unwrap_or_else(|| "127.0.0.1".into())
        } else {
            actual.ip().to_string()
        };
        let listen_url = format!("http://{display_host}:{}/?remote=1", actual.port());
        *self.listen_url.lock().expect("url poisoned") = Some(listen_url.clone());

        // 若存在构建后的前端静态目录则一并托管，方便手机扫码直接访问 UI
        let dist_dir = PathBuf::from("apps/desktop/dist");
        let full_router = if dist_dir.is_dir() {
            let index = dist_dir.join("index.html");
            router.fallback_service(ServeDir::new(dist_dir).not_found_service(ServeFile::new(index)))
        } else {
            router
        };

        let (tx, rx) = oneshot::channel::<()>();
        *self.shutdown_tx.lock().expect("tx poisoned") = Some(tx);
        tokio::spawn(async move {
            let _ = axum::serve(listener, full_router)
                .with_graceful_shutdown(async move {
                    let _ = rx.await;
                })
                .await;
        });

        let status = RemoteStatus {
            config: cfg.clone(),
            listen_url: Some(listen_url.clone()),
            lan_ips: ips,
            qr_svg: render_qr_svg(&listen_url),
            pairing_code: None,
            pairing_expires_at: None,
            devices: self.kernel.list_devices(),
        };
        self.kernel
            .set_remote_runtime_state(Some(cfg), status.clone())
            .await;
        Ok(status)
    }

    pub async fn stop(&self) {
        if let Some(tx) = self.shutdown_tx.lock().expect("tx poisoned").take() {
            let _ = tx.send(());
        }
        *self.listen_url.lock().expect("url poisoned") = None;
    }

    /// 生成 6 位一次性配对码（5 分钟有效）。
    pub async fn generate_pairing_code(&self) -> RemoteStatus {
        let raw_num = uuid::Uuid::new_v4().as_u128() % 900_000 + 100_000;
        let code = format!("{raw_num}");
        let exp = now_millis() + 5 * 60 * 1000;
        *self.pairing.lock().expect("pairing poisoned") = Some((code, exp));
        let status = self.status().await;
        self.kernel.set_remote_runtime_state(None, status.clone()).await;
        status
    }

    /// 移动设备提交配对码领取设备凭据（创建待批准设备）。
    pub async fn claim(&self, code: &str, device_name: &str) -> Result<PairedDevice, String> {
        let valid = {
            let guard = self.pairing.lock().expect("pairing poisoned");
            guard
                .as_ref()
                .is_some_and(|(saved, exp)| saved == code.trim() && *exp > now_millis())
        };
        if !valid {
            return Err("配对码无效或已过期，请在桌面端重新生成".into());
        }
        *self.pairing.lock().expect("pairing poisoned") = None;

        let now = now_millis();
        let dev = PairedDevice {
            id: uuid::Uuid::new_v4().to_string(),
            name: if device_name.trim().is_empty() {
                "移动设备".into()
            } else {
                device_name.trim().to_string()
            },
            role: "operator".into(),
            status: "pending".into(),
            token: uuid::Uuid::new_v4().to_string(),
            created_at: now,
            last_seen_at: now,
        };
        self.kernel.upsert_device(dev.clone()).await;
        Ok(dev)
    }
}
