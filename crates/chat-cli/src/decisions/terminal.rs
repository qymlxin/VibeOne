//! An explicit decision is accepted only from the foreground controlling TTY.
//! No standard input stream, argument or Host response can supply that decision.
use super::*;
use rustix::{
    event::{PollFd, PollFlags, Timespec, poll},
    process::getpgrp,
    termios::{LocalModes, tcgetattr, tcgetpgrp, ttyname},
};
use std::{
    fs::{File, OpenOptions},
    io::Write,
    os::unix::fs::OpenOptionsExt,
    time::Instant,
};

const TTY: &str = "Review requires the same local foreground terminal on all standard streams.";
const UNCONFIRMED: &str = "No matching confirmation. No further request was sent.";

pub(super) struct Terminal {
    file: File,
}

impl Terminal {
    pub(super) fn open() -> Result<Self> {
        if [
            "SSH_CONNECTION",
            "SSH_CLIENT",
            "SSH_TTY",
            "MOSH_IP",
            "MOSH_CONNECTION",
        ]
        .iter()
        .any(|name| env::var_os(name).is_some())
            || !io::stdin().is_terminal()
            || !io::stdout().is_terminal()
            || !io::stderr().is_terminal()
        {
            return Err(TTY);
        }
        let tty = ttyname(io::stdin(), Vec::new()).map_err(|_| TTY)?;
        if ttyname(io::stdout(), Vec::new()).map_err(|_| TTY)? != tty
            || ttyname(io::stderr(), Vec::new()).map_err(|_| TTY)? != tty
            || tcgetpgrp(io::stdin()).map_err(|_| TTY)? != getpgrp()
        {
            return Err(TTY);
        }
        let file = OpenOptions::new()
            .read(true)
            .write(true)
            .custom_flags((rustix::fs::OFlags::NOCTTY | rustix::fs::OFlags::NOFOLLOW).bits() as i32)
            .open("/dev/tty")
            .map_err(|_| TTY)?;
        let terminal = Self { file };
        terminal.check()?;
        Ok(terminal)
    }

    pub(super) fn check(&self) -> Result<()> {
        let mode = tcgetattr(&self.file).map_err(|_| TTY)?.local_modes;
        if !mode.contains(LocalModes::ICANON | LocalModes::ECHO)
            || tcgetpgrp(&self.file).map_err(|_| TTY)? != getpgrp()
        {
            return Err(TTY);
        }
        Ok(())
    }

    pub(super) fn display(&mut self, text: &str) -> Result<()> {
        self.check()?;
        writeln!(self.file, "{text}").map_err(|_| TTY)
    }

    pub(super) fn ask(&mut self, label: &str, end: Instant) -> Result<String> {
        self.check()?;
        let remaining = end.checked_duration_since(Instant::now()).ok_or(STALE)?;
        let limit = Timespec::try_from(remaining).map_err(|_| STALE)?;
        write!(self.file, "{label} > ")
            .and_then(|_| self.file.flush())
            .map_err(|_| TTY)?;
        // Darwin reports POLLNVAL for the /dev/tty alias. Watch the actual
        // foreground TTY descriptor for readiness, then read from /dev/tty.
        let foreground = io::stdin();
        let mut fds = [PollFd::new(&foreground, PollFlags::IN)];
        if poll(&mut fds, Some(&limit)).map_err(|_| TTY)? != 1 || fds[0].revents() != PollFlags::IN
        {
            return Err(STALE);
        }
        let mut bytes = [0u8; 2048];
        let n = self.file.read(&mut bytes).map_err(|_| TTY)?;
        self.check()?;
        if Instant::now() >= end {
            return Err(STALE);
        }
        let line = std::str::from_utf8(&bytes[..n])
            .map_err(|_| UNCONFIRMED)?
            .strip_suffix('\n')
            .ok_or(UNCONFIRMED)?;
        if line.is_empty() || line.chars().any(view::control) {
            return Err(UNCONFIRMED);
        }
        Ok(line.to_owned())
    }

    pub(super) fn confirm(&mut self, operation: &str, end: Instant) -> Result<()> {
        let nonce = Uuid::new_v4().simple().to_string();
        let phrase = format!("{operation} {}", &nonce[..12]);
        let input = self.ask(&format!("Type \"{phrase}\" for this request only"), end)?;
        if input != phrase {
            return Err(UNCONFIRMED);
        }
        Ok(())
    }
}
