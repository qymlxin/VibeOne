//! One local human terminal per helper process. The selected directory is the
//! initial working directory, not a security boundary for an interactive shell.
use rustix::{
    fs::{Mode, OFlags, fcntl_getfl, fcntl_setfl, open},
    io::{FdFlags, fcntl_setfd},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::VecDeque,
    fs::File,
    io::{self, BufRead, BufReader, ErrorKind, Read, Write},
    os::{
        fd::{AsFd, AsRawFd, FromRawFd},
        unix::process::{CommandExt, ExitStatusExt},
    },
    path::Path,
    process::{Child, Command, ExitStatus},
    time::{Duration, Instant},
};

const MAX_INPUT: usize = 16 * 1024;
const MAX_LINE: usize = 100 * 1024;
const RATE: u64 = 512 * 1024;
const INVALID: &str = "终端请求格式或大小错误";
const UNAVAILABLE: &str = "无法连接本机终端";

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase", deny_unknown_fields)]
enum Request {
    Open { cols: u16, rows: u16 },
    Input { data: String },
    Resize { cols: u16, rows: u16 },
    Close {},
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Event<'a> {
    Ready { name: &'a str },
    Data { data: &'a [u8] },
    Exit { code: i32 },
}

fn frame(reader: &mut impl BufRead, line: &mut Vec<u8>) -> Result<Option<Request>, String> {
    // Keep partial frames on EAGAIN. Bound even an unterminated line.
    let limit = MAX_LINE + 1 - line.len();
    match reader.take(limit as u64).read_until(b'\n', line) {
        Err(err) if err.kind() == ErrorKind::WouldBlock && line.len() <= MAX_LINE => {
            return Ok(None);
        }
        Err(_) => return Err(UNAVAILABLE.into()),
        Ok(0) if line.is_empty() => return Ok(Some(Request::Close {})),
        _ => {}
    }
    if line.len() > MAX_LINE || !line.ends_with(b"\n") {
        return Err(INVALID.into());
    }
    let req = serde_json::from_slice(line).map_err(|_| INVALID)?;
    line.clear();
    match &req {
        Request::Open {
            cols: 1..=1000,
            rows: 1..=500,
        }
        | Request::Resize {
            cols: 1..=1000,
            rows: 1..=500,
        }
        | Request::Close {} => {}
        Request::Input { data } if data.len() <= MAX_INPUT => {}
        _ => return Err(INVALID.into()),
    }
    Ok(Some(req))
}

fn size(cols: u16, rows: u16) -> libc::winsize {
    libc::winsize {
        ws_row: rows,
        ws_col: cols,
        ws_xpixel: 0,
        ws_ypixel: 0,
    }
}

struct Terminal {
    master: File,
    child: Child,
    name: &'static str,
}

impl Terminal {
    fn start(root: &Path, cols: u16, rows: u16) -> io::Result<Self> {
        let dir = open(
            root,
            OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC,
            Mode::empty(),
        )?;
        let (mut master, mut slave) = (-1, -1);
        let mut initial = size(cols, rows);
        // SAFETY: openpty initializes two fresh descriptors on success. We pass
        // no path buffer. Darwin requires a mutable pointer for the window size.
        let (master, slave) = unsafe {
            if libc::openpty(
                &mut master,
                &mut slave,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                &raw mut initial,
            ) < 0
            {
                return Err(io::Error::last_os_error());
            }
            (File::from_raw_fd(master), File::from_raw_fd(slave))
        };
        fcntl_setfd(&master, FdFlags::CLOEXEC)?;
        fcntl_setfd(&slave, FdFlags::CLOEXEC)?;
        fcntl_setfl(&master, fcntl_getfl(&master)? | OFlags::NONBLOCK)?;
        let (shell, name, args): (_, _, &[&str]) = if Path::new("/bin/zsh").is_file() {
            ("/bin/zsh", "zsh", &["-f", "-i"])
        } else if Path::new("/bin/bash").is_file() {
            ("/bin/bash", "bash", &["--noprofile", "--norc", "-i"])
        } else {
            ("/bin/sh", "sh", &["-i"])
        };
        let mut cmd = Command::new(shell);
        cmd.args(args)
            .env_clear()
            .env("SHELL", shell)
            .env(
                "PATH",
                "/usr/bin:/bin:/usr/sbin:/sbin:/usr/local/bin:/opt/homebrew/bin",
            )
            .env(
                "LANG",
                if cfg!(target_os = "macos") {
                    "en_US.UTF-8"
                } else {
                    "C.UTF-8"
                },
            )
            .env("TERM", "xterm-256color")
            .env("COLORTERM", "truecolor")
            .env("HISTFILE", "/dev/null")
            .env("INPUTRC", "/dev/null")
            .stdin(slave.try_clone()?)
            .stdout(slave.try_clone()?)
            .stderr(slave);
        // SAFETY: only async-signal-safe operations between fork and exec. The
        // captured directory stays open until exec and cannot fall back to HOME.
        unsafe {
            cmd.pre_exec(move || {
                // Inherited ignored or blocked signals survive exec on Unix.
                // The new controlling terminal must be able to hang up and interrupt jobs.
                let mut unblocked = std::mem::zeroed::<libc::sigset_t>();
                if libc::sigemptyset(&mut unblocked) != 0
                    || libc::sigprocmask(libc::SIG_SETMASK, &unblocked, std::ptr::null_mut()) != 0
                    || libc::signal(libc::SIGHUP, libc::SIG_DFL) == libc::SIG_ERR
                    || libc::signal(libc::SIGINT, libc::SIG_DFL) == libc::SIG_ERR
                    || libc::fchdir(dir.as_raw_fd()) < 0
                    || libc::setsid() < 0
                    || libc::ioctl(0, libc::TIOCSCTTY as _, 0) < 0
                {
                    return Err(io::Error::last_os_error());
                }
                Ok(())
            });
        }
        Ok(Self {
            master,
            child: cmd.spawn()?,
            name,
        })
    }

    fn resize(&self, cols: u16, rows: u16) -> io::Result<()> {
        // SAFETY: the master is live and the kernel reads one winsize value.
        if unsafe { libc::ioctl(self.master.as_raw_fd(), libc::TIOCSWINSZ, &size(cols, rows)) } < 0
        {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }

    fn stop(&mut self) -> io::Result<ExitStatus> {
        if let Some(status) = self.child.try_wait()? {
            return Ok(status);
        }
        // A foreground pipeline can have its own group. Only signal a group
        // belonging to this unreaped shell's session. Never target the caller.
        let shell = self.child.id() as libc::pid_t;
        unsafe {
            let fg = libc::tcgetpgrp(self.master.as_raw_fd());
            if fg > 1 && fg != shell && libc::getsid(fg) == shell {
                libc::kill(-fg, libc::SIGKILL);
            }
            if shell > 1 && libc::getsid(shell) == shell {
                libc::kill(-shell, libc::SIGHUP);
            }
        }
        // Interactive shells relay HUP to their jobs before exiting. Give the
        // shell a bounded chance to do so before forcibly reaping it.
        for _ in 0..15 {
            // Darwin can wait for pending terminal output during teardown.
            // Consume the last prompt or job-control notices after disconnect.
            let _ = self.master.read(&mut [0; 4096]);
            std::thread::sleep(Duration::from_millis(10));
            if let Some(status) = self.child.try_wait()? {
                return Ok(status);
            }
        }
        let _ = self.child.kill();
        self.child.wait()
    }
}

impl Drop for Terminal {
    fn drop(&mut self) {
        let _ = self.stop();
    }
}

fn send(queue: &mut VecDeque<u8>, event: Event<'_>) -> Result<(), String> {
    serde_json::to_writer(&mut *queue, &event).map_err(|_| UNAVAILABLE)?;
    queue.push_back(b'\n');
    Ok(())
}

fn flush(file: &mut File, queue: &mut VecDeque<u8>) -> Result<(), String> {
    if !queue.is_empty() {
        match file.write(queue.as_slices().0) {
            Ok(0) => return Err(UNAVAILABLE.into()),
            Ok(n) => {
                queue.drain(..n);
            }
            Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::Interrupted) => {}
            Err(_) => return Err(UNAVAILABLE.into()),
        }
    }
    Ok(())
}

fn watch(file: &File, events: libc::c_short) -> libc::pollfd {
    libc::pollfd {
        fd: if events == 0 { -1 } else { file.as_raw_fd() },
        events,
        revents: 0,
    }
}

fn pump(term: &mut Terminal, mut input: BufReader<File>, mut output: File) -> Result<(), String> {
    let mut outgoing = VecDeque::new();
    let mut incoming = VecDeque::new();
    let mut line = Vec::new();
    let mut buf = [0; 4096];
    let mut next = Instant::now();
    let mut ended = None;
    let mut exiting = false;
    let mut stalled = Instant::now();
    send(&mut outgoing, Event::Ready { name: term.name })?;
    loop {
        let now = Instant::now();
        if !exiting {
            if ended.is_none()
                && let Some(req) = frame(&mut input, &mut line)?
            {
                match req {
                    Request::Open { .. } => return Err(INVALID.into()),
                    Request::Input { data } => {
                        if incoming.len() + data.len() > 4 * MAX_INPUT {
                            return Err("终端输入过快".into());
                        }
                        incoming.extend(data.into_bytes());
                    }
                    Request::Resize { cols, rows } => {
                        term.resize(cols, rows).map_err(|_| UNAVAILABLE)?
                    }
                    Request::Close {} => {
                        ended = Some((term.stop().map_err(|_| UNAVAILABLE)?, now));
                        next = now;
                    }
                }
            }
            if ended.is_none() {
                // Drain the kernel buffer on normal exit. A detached process
                // holding the slave must not keep this helper alive indefinitely.
                ended = term
                    .child
                    .try_wait()
                    .map_err(|_| UNAVAILABLE)?
                    .map(|status| (status, now + Duration::from_millis(500)));
                if ended.is_none() {
                    flush(&mut term.master, &mut incoming)?;
                }
            }
            // Keep at most one encoded chunk in memory. Backpressure reaches
            // the shell via the PTY instead of accumulating a transcript here.
            if outgoing.is_empty() && now >= next {
                let n = if ended.is_some_and(|(_, deadline)| now >= deadline) {
                    0
                } else {
                    match term.master.read(&mut buf) {
                        Ok(n) => n,
                        Err(e) if e.kind() == ErrorKind::Interrupted => continue,
                        Err(e)
                            if e.kind() == ErrorKind::WouldBlock
                                || e.raw_os_error() == Some(libc::EIO) =>
                        {
                            0
                        }
                        Err(_) => return Err(UNAVAILABLE.into()),
                    }
                };
                if n > 0 {
                    send(&mut outgoing, Event::Data { data: &buf[..n] })?;
                    next = now + Duration::from_nanos(n as u64 * 1_000_000_000 / RATE);
                } else if let Some((status, _)) = ended {
                    let code = status
                        .code()
                        .unwrap_or_else(|| 128 + status.signal().unwrap_or(0));
                    send(&mut outgoing, Event::Exit { code })?;
                    exiting = true;
                }
            }
        }
        let before = outgoing.len();
        flush(&mut output, &mut outgoing)?;
        if exiting && outgoing.is_empty() {
            return Ok(());
        }
        if outgoing.is_empty() || outgoing.len() < before {
            stalled = now;
        } else if now.duration_since(stalled) > Duration::from_secs(5) {
            return Err("终端输出超时".into());
        }
        let mut interests = 0;
        let mut wait = 50;
        if !exiting && outgoing.is_empty() {
            if next > now {
                wait = (next - now).as_millis() as i32 + 1;
            } else {
                interests |= libc::POLLIN;
            }
        }
        if ended.is_none() && !incoming.is_empty() {
            interests |= libc::POLLOUT;
        }
        if ended.is_none() && !input.buffer().is_empty() {
            wait = 0;
        }
        let mut fds = [
            watch(&term.master, interests),
            watch(
                input.get_ref(),
                if ended.is_some() { 0 } else { libc::POLLIN },
            ),
            watch(
                &output,
                if outgoing.is_empty() {
                    0
                } else {
                    libc::POLLOUT
                },
            ),
        ];
        // SAFETY: each active fd is owned for the call, and fds is writable.
        if unsafe { libc::poll(fds.as_mut_ptr(), fds.len() as _, wait) } < 0
            && io::Error::last_os_error().kind() != ErrorKind::Interrupted
        {
            return Err(UNAVAILABLE.into());
        }
    }
}

fn session(root: &Path, input: File, output: File) -> Result<(), String> {
    let mut input = BufReader::new(input);
    let Some(Request::Open { cols, rows }) = frame(&mut input, &mut Vec::new())? else {
        return Err(INVALID.into());
    };
    let mut term = Terminal::start(root, cols, rows).map_err(|_| "无法启动本机终端")?;
    for file in [input.get_ref(), &output] {
        let flags = fcntl_getfl(file).map_err(|_| UNAVAILABLE)?;
        fcntl_setfl(file, flags | OFlags::NONBLOCK).map_err(|_| UNAVAILABLE)?;
    }
    pump(&mut term, input, output)
}

pub fn serve(root: &Path) -> Result<(), String> {
    let input = io::stdin()
        .as_fd()
        .try_clone_to_owned()
        .map_err(|_| UNAVAILABLE)?;
    let output = io::stdout()
        .as_fd()
        .try_clone_to_owned()
        .map_err(|_| UNAVAILABLE)?;
    session(root, input.into(), output.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};
    use std::{
        net::Shutdown,
        os::{fd::OwnedFd, unix::net::UnixStream},
        thread,
    };

    fn read_msg(reader: &mut impl BufRead) -> Value {
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        serde_json::from_str(&line).unwrap()
    }

    fn send_msg(out: &UnixStream, msg: Value) {
        writeln!(&*out, "{msg}").unwrap();
    }

    fn start(
        root: &Path,
    ) -> (
        BufReader<UnixStream>,
        thread::JoinHandle<Result<(), String>>,
    ) {
        let (user, backend) = UnixStream::pair().unwrap();
        user.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let path = root.to_owned();
        let worker = thread::spawn(move || {
            let input = File::from(OwnedFd::from(backend.try_clone().unwrap()));
            session(&path, input, File::from(OwnedFd::from(backend)))
        });
        send_msg(&user, json!({"type":"open","cols":80,"rows":24}));
        let mut reader = BufReader::new(user);
        let msg = read_msg(&mut reader);
        assert_eq!(msg["type"], "ready");
        assert!(matches!(msg["name"].as_str(), Some("sh" | "zsh" | "bash")));
        (reader, worker)
    }

    fn collect_until(reader: &mut impl BufRead, marker: &str) -> String {
        let mut bytes = Vec::new();
        while bytes.len() < 64 * 1024 {
            let msg = read_msg(reader);
            if msg["type"] == "exit" {
                assert_eq!(msg["code"], 7);
                break;
            }
            assert_eq!(msg["type"], "data");
            let data: Vec<u8> = serde_json::from_value(msg["data"].clone()).unwrap();
            assert!((1..=4096).contains(&data.len()));
            bytes.extend(data);
            if !marker.is_empty() && String::from_utf8_lossy(&bytes).contains(marker) {
                break;
            }
        }
        String::from_utf8(bytes).unwrap()
    }

    #[test]
    fn strict_frames_and_directory_identity() {
        for bad in [
            json!({"type":"open","cols":0,"rows":20}),
            json!({"type":"resize","cols":80,"rows":501}),
            json!({"type":"open","cols":80,"rows":24,"cwd":"/"}),
            json!({"type":"close","extra":true}),
            json!({"type":"input","data":"界".repeat(MAX_INPUT / 3 + 1)}),
        ] {
            let line = format!("{bad}\n");
            assert!(frame(&mut line.as_bytes(), &mut vec![]).is_err());
        }
        let oversized = vec![b' '; MAX_LINE + 1];
        assert!(frame(&mut oversized.as_slice(), &mut vec![]).is_err());
        let dir = tempfile::tempdir().unwrap();
        let link = dir.path().join("link");
        std::os::unix::fs::symlink(dir.path(), &link).unwrap();
        assert!(Terminal::start(&link, 80, 24).is_err());
        assert!(Terminal::start(&dir.path().join("missing"), 80, 24).is_err());
    }

    #[test]
    fn real_terminal_resizes_preserves_bytes_and_drains_before_exit() {
        let dir = tempfile::Builder::new()
            .prefix("space 目录 ")
            .tempdir()
            .unwrap();
        let root = dir.path().canonicalize().unwrap();
        let (mut reader, worker) = start(&root);
        send_msg(
            reader.get_ref(),
            json!({"type":"resize","cols":103,"rows":31}),
        );
        let command = "pwd -P; stty size; test -t 0 && test -t 1 && test -t 2 && test -z \"$CARGO_MANIFEST_DIR\" && printf '\\033[32m中文\\033[0m\\n'; exit 7\r";
        send_msg(reader.get_ref(), json!({"type":"input","data":command}));
        let text = collect_until(&mut reader, "");
        assert!(text.contains(root.to_str().unwrap()));
        assert!(text.contains("31 103"));
        assert!(text.contains("\x1b[32m中文\x1b[0m"));
        worker.join().unwrap().unwrap();
    }

    #[test]
    fn close_allows_shell_hangup_handlers_to_run() {
        let dir = tempfile::tempdir().unwrap();
        let (mut user, worker) = start(dir.path());
        // Interactive line editors differ in when they run a pending trap.
        // Install it in a waiting, non-interactive foreground shell and use a
        // sentinel that cannot be mistaken for the PTY echo of its input.
        let command = "exec /bin/sh -c 'trap \"echo done > hup.marker; exit 23\" HUP; printf \"\\122EADY\\n\"; read wait_for_hup'\r";
        send_msg(user.get_ref(), json!({"type":"input","data":command}));
        collect_until(&mut user, "READY");
        send_msg(user.get_ref(), json!({"type":"close"}));
        while read_msg(&mut user)["type"] != "exit" {}
        worker.join().unwrap().unwrap();
        assert_eq!(
            std::fs::read(dir.path().join("hup.marker")).unwrap(),
            b"done\n"
        );
    }

    #[test]
    fn close_and_input_eof_reap_the_shell() {
        let dir = tempfile::tempdir().unwrap();
        for eof in [false, true] {
            let (mut user, worker) = start(dir.path());
            let command = "printf '\\120ID=%s\\037\\n' $$; exec /bin/sleep 60\r";
            send_msg(user.get_ref(), json!({"type":"input","data":command}));
            let output = collect_until(&mut user, "\x1f");
            let pid: i32 = output
                .split_once("PID=")
                .unwrap()
                .1
                .split_once('\x1f')
                .unwrap()
                .0
                .parse()
                .unwrap();
            assert!(pid > 1);
            if eof {
                user.get_ref().shutdown(Shutdown::Write).unwrap();
            } else {
                send_msg(user.get_ref(), json!({"type":"close"}));
            }
            while read_msg(&mut user)["type"] != "exit" {}
            worker.join().unwrap().unwrap();
            // Signal 0 only checks whether the just-reaped process still exists.
            assert_eq!(unsafe { libc::kill(pid, 0) }, -1);
            assert_eq!(io::Error::last_os_error().raw_os_error(), Some(libc::ESRCH));
        }
    }
}
