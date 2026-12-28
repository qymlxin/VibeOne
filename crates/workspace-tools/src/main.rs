//! A single native operation for an already approved directory. No network server.
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    env, fs,
    io::{self, Read},
    os::unix::fs::MetadataExt,
    path::PathBuf,
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Request {
    #[serde(default)]
    path: String,
    #[serde(default)]
    query: String,
    #[serde(default)]
    text: bool,
    #[serde(default)]
    staged: bool,
    repository: Option<Repository>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Repository {
    path: PathBuf,
    dev: String,
    ino: String,
}
impl Repository {
    fn check(&self) -> Result<PathBuf, String> {
        root(self.path.clone(), &self.dev, &self.ino)
            .map_err(|_| "主仓库已变化，请解除关联后重新选择".into())
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Save {
    path: String,
    original: String,
    text: String,
}

fn root(path: PathBuf, dev: &str, ino: &str) -> Result<PathBuf, String> {
    let meta = fs::symlink_metadata(&path).map_err(|_| "无法打开工作目录")?;
    if !path.is_absolute()
        || !meta.is_dir()
        || path.parent().is_none()
        || fs::canonicalize(&path).ok().as_ref() != Some(&path)
        || meta.dev().to_string() != dev
        || meta.ino().to_string() != ino
    {
        return Err("工作目录已变化，请重新授权".into());
    }
    Ok(path)
}
fn run() -> Result<Option<Value>, String> {
    let args: Vec<_> = env::args().skip(1).collect();
    let [action, path, dev, ino] = args.as_slice() else {
        return Err("需要本机工作区授权".into());
    };
    if action == "terminal" {
        terminal::serve(&root(path.into(), dev, ino)?)?;
        return Ok(None);
    }
    if action == "check" {
        root(path.into(), dev, ino)?;
        return Ok(Some(json!({"ready":true})));
    }
    let limit = if matches!(action.as_str(), "save" | "manage") {
        1_048_576
    } else {
        16384
    };
    let mut body = Vec::new();
    io::stdin()
        .take(limit + 1)
        .read_to_end(&mut body)
        .map_err(|_| "读取失败")?;
    if body.len() as u64 > limit {
        return Err("请求过长".into());
    }
    let root = root(path.into(), dev, ino)?;
    if action == "skills" {
        let req = serde_json::from_slice(&body).map_err(|_| "项目技能请求格式错误")?;
        let result = files::skills::run(&root, dev, ino, req)?;
        crate::root(root, dev, ino)?;
        return Ok(Some(result));
    }
    if action == "task" {
        let req = serde_json::from_slice(&body).map_err(|_| "任务记录请求格式错误")?;
        let result = files::tasks::run(&root, req)?;
        crate::root(root, dev, ino)?;
        return Ok(Some(result));
    }
    if action == "manage" {
        let req = serde_json::from_slice(&body).map_err(|_| "文件操作请求格式错误")?;
        let result = files::operations::run(&root, req)?;
        crate::root(root, dev, ino)?;
        return Ok(Some(result));
    }
    if action == "save" {
        let req: Save = serde_json::from_slice(&body).map_err(|_| "保存请求格式错误")?;
        let value = files::save(&root, &req.path, &req.original, &req.text)?;
        crate::root(root, dev, ino)?;
        return Ok(Some(value));
    }
    let req: Request = serde_json::from_slice(&body).map_err(|_| "请求格式错误")?;
    let grant = req.repository.as_ref().map(Repository::check).transpose()?;
    let value = match action.as_str() {
        "link" => git::link(&root, grant.as_deref().ok_or("请先选择主仓库")?),
        "changes" => git::changes(&root, grant.as_deref()),
        "history" => git::history(&root, grant.as_deref()),
        "diff" => git::diff(&root, &req.path, req.staged, grant.as_deref()),
        "tree" => files::tree(&root, &req.path),
        "file" => files::file(&root, &req.path),
        "image" => files::image(&root, &req.path),
        "search" => files::search(&root, &req.query, req.text),
        _ => Err("不支持此操作".into()),
    }?;
    if let Some(repository) = req.repository {
        repository.check()?;
    }
    crate::root(root, dev, ino)?;
    Ok(Some(value))
}
fn main() {
    match run() {
        Ok(Some(value)) => println!("{}", json!({"result":value})),
        Ok(None) => (),
        Err(error) => {
            println!("{}", json!({"type":"error","error":error}));
            std::process::exit(1)
        }
    }
}
mod files;
mod git;
mod terminal;

#[test]
fn identity_requires_the_original_directory() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().canonicalize().unwrap();
    let meta = path.metadata().unwrap();
    let dev = meta.dev().to_string();
    let ino = meta.ino().to_string();
    assert!(root(path.clone(), &dev, &ino).is_ok());
    assert!(root(path.clone(), &dev, "0").is_err());
    assert!(root(path.join("child/.."), &dev, &ino).is_err());
}
