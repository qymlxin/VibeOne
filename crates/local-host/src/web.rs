use crate::error::{Error, Result};
use axum::{
    http::header::CONTENT_TYPE,
    response::{IntoResponse, Response},
};
use std::{fs::File, io::Read, path::Path};

pub struct Web {
    #[cfg(unix)]
    root: File,
    #[cfg(not(unix))]
    root: std::path::PathBuf,
}
impl Web {
    pub fn open(root: &Path) -> Result<Self> {
        let meta = root.symlink_metadata().map_err(|_| Error::Invalid)?;
        if !meta.is_dir() {
            return Err(Error::Invalid);
        }
        #[cfg(unix)]
        let root = {
            use rustix::fs::{Mode, OFlags, open};
            File::from(
                open(
                    root,
                    OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC | OFlags::RDONLY,
                    Mode::empty(),
                )
                .map_err(|_| Error::Invalid)?,
            )
        };
        #[cfg(not(unix))]
        let root = root.to_owned();
        Ok(Self { root })
    }
    #[cfg(unix)]
    fn file(&self, path: &str) -> Result<File> {
        use rustix::fs::{Mode, OFlags, openat};
        use std::os::unix::fs::MetadataExt;
        let mut file = self.root.try_clone().map_err(|_| Error::Unavailable)?;
        let mut components = path.split('/').peekable();
        while let Some(name) = components.next() {
            let mut flags = OFlags::NOFOLLOW | OFlags::CLOEXEC | OFlags::RDONLY | OFlags::NONBLOCK;
            if components.peek().is_some() {
                flags |= OFlags::DIRECTORY;
            }
            file =
                File::from(openat(&file, name, flags, Mode::empty()).map_err(|_| Error::Missing)?);
        }
        let meta = file.metadata().map_err(|_| Error::Missing)?;
        if !meta.is_file() || meta.nlink() != 1 {
            return Err(Error::Missing);
        }
        Ok(file)
    }
    #[cfg(not(unix))]
    fn file(&self, path: &str) -> Result<File> {
        let mut p = self.root.clone();
        for name in path.split('/') {
            p.push(name);
            let meta = p.symlink_metadata().map_err(|_| Error::Missing)?;
            if meta.is_symlink() {
                return Err(Error::Missing);
            }
        }
        if !p.is_file() {
            return Err(Error::Missing);
        }
        File::open(p).map_err(|_| Error::Missing)
    }
    pub fn get(&self, path: &str) -> Result<Response> {
        let path = match path {
            "/" => "index.html",
            "/favicon.svg" => "favicon.svg",
            s if s.starts_with("/assets/") => &s[1..],
            _ => return Err(Error::Missing),
        };
        if path.len() > 512
            || path.split('/').any(|part| {
                part.is_empty()
                    || part.starts_with('.')
                    || !part
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
            })
        {
            return Err(Error::Missing);
        }
        let mime = match path.rsplit('.').next() {
            Some("html") if path == "index.html" => "text/html; charset=utf-8",
            Some("json") if path == "assets/apps/catalog.json" => "application/json",
            Some("js" | "mjs") => "text/javascript; charset=utf-8",
            Some("css") => "text/css; charset=utf-8",
            Some("wasm") => "application/wasm",
            Some("woff2") => "font/woff2",
            Some("woff") => "font/woff",
            Some("ttf") => "font/ttf",
            Some("png") => "image/png",
            Some("svg") => "image/svg+xml",
            Some("jpg" | "jpeg") => "image/jpeg",
            Some("webp") => "image/webp",
            Some("ico") => "image/x-icon",
            _ => return Err(Error::Missing),
        };
        let mut data = Vec::new();
        const MAX: usize = 16 << 20;
        self.file(path)?
            .take(MAX as u64 + 1)
            .read_to_end(&mut data)
            .map_err(|_| Error::Missing)?;
        if data.len() > MAX {
            return Err(Error::TooLarge);
        }
        Ok(([(CONTENT_TYPE, mime)], data).into_response())
    }
}
