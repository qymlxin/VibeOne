use clap::Parser;
use std::path::PathBuf;
use vibeone_daemon::{DaemonOptions, default_data_dir, start_daemon};

#[derive(Parser)]
#[command(name = "vibeone-daemon", about = "VibeOne v2 共享本地核心服务")]
struct Args {
    /// 监听端口（默认 0 自动分配空闲端口）
    #[arg(long, default_value_t = 0)]
    port: u16,
    /// 数据目录（默认 ~/.vibeone）
    #[arg(long)]
    data_dir: Option<PathBuf>,
    /// 启动时自动注册的初始工作区目录
    #[arg(long)]
    workspace: Option<PathBuf>,
}

#[tokio::main]
async fn main() {
    let args = Args::parse();
    let data_dir = args.data_dir.unwrap_or_else(default_data_dir);
    let options = DaemonOptions {
        data_dir,
        initial_workspace: args.workspace,
        port: args.port,
        write_discovery: true,
    };

    match start_daemon(options).await {
        Ok(running) => {
            println!(
                "VibeOne Daemon 已启动\n  HTTP : {}\n  WS   : {}\n  PID  : {}",
                running.connection.url, running.connection.ws_url, running.connection.pid
            );
            let _ = tokio::signal::ctrl_c().await;
            println!("\n正在关闭 VibeOne Daemon...");
            running.shutdown().await;
        }
        Err(err) => {
            eprintln!("启动失败: {err}");
            std::process::exit(1);
        }
    }
}
