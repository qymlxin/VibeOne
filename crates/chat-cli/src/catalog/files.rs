//! Work through directory handles. Follow no package-provided link, even in
//! an ancestor. macOS provides fixed /tmp and /var aliases for private roots.
use super::Result;
use rustix::{
    fs::{Mode, OFlags, open, openat},
    process::geteuid,
};
use std::{
    ffi::OsStr,
    fs::File,
    io::Read,
    os::unix::fs::MetadataExt,
    path::{Component, Path, PathBuf},
};

pub(super) const FILE: &str =
    "Use absolute, owned, unlinked App files and directories without group or public writes.";
const MAX: u64 = 1 << 20;

fn flags() -> OFlags {
    OFlags::NOFOLLOW | OFlags::CLOEXEC | OFlags::NONBLOCK | OFlags::NOCTTY | OFlags::RDONLY
}

fn trusted(file: &File) -> Result<std::fs::Metadata> {
    let meta = file.metadata().map_err(|_| FILE)?;
    if (meta.uid() != geteuid().as_raw() && meta.uid() != 0) || meta.mode() & 0o022 != 0 {
        return Err(FILE);
    }
    Ok(meta)
}

pub(super) struct Directory {
    pub handle: File,
    pub path: PathBuf,
}

impl Directory {
    pub fn open(path: &Path) -> Result<Self> {
        if !path.is_absolute() {
            return Err(FILE);
        }
        #[cfg(target_os = "macos")]
        let path = if path.starts_with("/tmp") || path.starts_with("/var") {
            Path::new("/private").join(path.strip_prefix("/").map_err(|_| FILE)?)
        } else {
            path.to_path_buf()
        };
        let mode = flags() | OFlags::DIRECTORY;
        let mut handle = File::from(open("/", mode, Mode::empty()).map_err(|_| FILE)?);
        let mut full = PathBuf::from("/");
        for component in path.components() {
            let name = match component {
                Component::RootDir => continue,
                Component::Normal(name)
                    if !name.as_encoded_bytes().eq_ignore_ascii_case(b".ssh") =>
                {
                    name
                }
                _ => return Err(FILE),
            };
            handle = File::from(openat(&handle, name, mode, Mode::empty()).map_err(|_| FILE)?);
            full.push(name);
        }
        trusted(&handle)?;
        Ok(Self { handle, path: full })
    }

    // Compare opened directories, including on case-insensitive volumes.
    pub fn contains(&self, other: &Directory) -> Result<bool> {
        let root = self.handle.metadata().map_err(|_| FILE)?;
        let mut here = other.handle.try_clone().map_err(|_| FILE)?;
        for _ in other.path.components() {
            let meta = here.metadata().map_err(|_| FILE)?;
            if (root.dev(), root.ino()) == (meta.dev(), meta.ino()) {
                return Ok(true);
            }
            here = File::from(
                openat(&here, "..", flags() | OFlags::DIRECTORY, Mode::empty())
                    .map_err(|_| FILE)?,
            );
        }
        Ok(false)
    }

    pub fn read(&self, name: &OsStr) -> Result<Vec<u8>> {
        self.optional(name)?.ok_or(FILE)
    }

    pub fn optional(&self, name: &OsStr) -> Result<Option<Vec<u8>>> {
        self.bounded(name, MAX)
    }

    pub fn source(&self, name: &str, max: u64) -> Result<Vec<u8>> {
        self.bounded(name.as_ref(), max)?.ok_or(FILE)
    }

    fn bounded(&self, name: &OsStr, max: u64) -> Result<Option<Vec<u8>>> {
        if Path::new(name).file_name() != Some(name) {
            return Err(FILE);
        }
        let fd = match openat(&self.handle, name, flags(), Mode::empty()) {
            Ok(fd) => fd,
            Err(rustix::io::Errno::NOENT) => return Ok(None),
            Err(_) => return Err(FILE),
        };
        let file = File::from(fd);
        let meta = trusted(&file)?;
        if !meta.is_file() || meta.nlink() != 1 || !(1..=max).contains(&meta.len()) {
            return Err(FILE);
        }
        let mut data = Vec::new();
        file.take(max + 1)
            .read_to_end(&mut data)
            .map_err(|_| FILE)?;
        if data.len() as u64 != meta.len() {
            return Err(FILE);
        }
        Ok(Some(data))
    }
}
