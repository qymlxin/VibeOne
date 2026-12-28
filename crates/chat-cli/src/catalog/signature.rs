//! Public verification only. The binary never signs a package or uses a
//! caller-supplied executable, SSH identity, home directory or agent socket.
use super::{
    Result,
    files::{Directory, FILE},
};
use std::{
    fs::{self, File, Permissions},
    os::unix::fs::PermissionsExt,
    path::Path,
    process::{Command, Stdio},
    time::{Duration, Instant},
};

const SIGNATURE: &str = "App signature verification failed. Check the approved signer, signature, revocations and system OpenSSH.";
const NAMESPACE: &str = "vibeone-chat-apps";

pub(super) fn external(
    path: &Path,
    excluded: &[&Directory],
    extensions: &[&str],
) -> Result<Vec<u8>> {
    let name = path.file_name().ok_or(FILE)?;
    if !extensions.iter().any(|ext| {
        path.extension().is_some_and(|e| e == *ext)
            || (*ext == "signers" && name == "allowed_signers")
    }) {
        return Err(FILE);
    }
    let dir = Directory::open(path.parent().ok_or(FILE)?)?;
    for root in excluded {
        if root.contains(&dir)? {
            return Err(FILE);
        }
    }
    dir.read(name)
}

pub(super) struct Policy {
    pub signature: Vec<u8>,
    pub signers: Vec<u8>,
    pub principal: String,
    pub revoked: Option<Vec<u8>>,
}

impl Policy {
    pub fn verify(&self, raw: &[u8]) -> Result<()> {
        let signature = std::str::from_utf8(&self.signature).map_err(|_| SIGNATURE)?;
        if signature.matches("-----BEGIN ").count() != 1
            || signature.matches("-----END ").count() != 1
            || !(1..=128).contains(&self.principal.len())
            || !self
                .principal
                .starts_with(|c: char| c.is_ascii_alphanumeric())
            || !self
                .principal
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'@' | b'+'))
            || !self.signature.starts_with(b"-----BEGIN SSH SIGNATURE-----")
            || !self
                .signature
                .trim_ascii_end()
                .ends_with(b"-----END SSH SIGNATURE-----")
        {
            return Err(SIGNATURE);
        }
        let tmp = tempfile::Builder::new()
            .prefix("vo-apps-")
            .permissions(Permissions::from_mode(0o700))
            .tempdir_in("/tmp")
            .map_err(|_| SIGNATURE)?;
        let root = tmp.path();
        for (name, bytes) in [
            ("catalog.json", raw),
            ("release.sig", self.signature.as_slice()),
            ("approved.signers", self.signers.as_slice()),
        ] {
            fs::write(root.join(name), bytes).map_err(|_| SIGNATURE)?;
        }
        let input = File::open(root.join("catalog.json")).map_err(|_| SIGNATURE)?;
        let mut command = Command::new("/usr/bin/ssh-keygen");
        command
            .current_dir(root)
            .env_clear()
            .env("HOME", root)
            .env("LC_ALL", "C")
            .stdin(Stdio::from(input))
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .args([
                "-Y",
                "verify",
                "-f",
                "approved.signers",
                "-I",
                &self.principal,
                "-n",
                NAMESPACE,
                "-s",
                "release.sig",
            ]);
        if let Some(keys) = &self.revoked {
            fs::write(root.join("revoked"), keys).map_err(|_| SIGNATURE)?;
            command.args(["-r", "revoked"]);
        }
        let mut child = command.spawn().map_err(|_| SIGNATURE)?;
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            match child.try_wait() {
                Ok(Some(exit)) if exit.success() => return Ok(()),
                Ok(Some(_)) => return Err(SIGNATURE),
                Ok(None) if Instant::now() < deadline => {
                    std::thread::sleep(Duration::from_millis(10))
                }
                _ => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(SIGNATURE);
                }
            }
        }
    }
}
