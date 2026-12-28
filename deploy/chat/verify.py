#!/usr/bin/env python3
"""Isolated CI smoke check for the chat Server. No external DB or account needed."""

import argparse
import http.client
import json
import os
import re
import shutil
import socket
import ssl
import subprocess
import tempfile
import time
import uuid
from contextlib import ExitStack, contextmanager
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
ENV = {"PATH": os.environ["PATH"], "HOME": os.environ["HOME"], "LANG": "C"}
LOOPBACK = "127.0.0.1"


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def run(*args, env=ENV, cwd=HERE, timeout=120):
    # Never include the rendered Compose config or credentials in diagnostics.
    result = subprocess.run(args, cwd=cwd, env=env, timeout=timeout,
                            text=True, capture_output=True)
    if result.returncode:
        label = " ".join(str(a) for a in args[:2])
        if label == "docker compose":
            label += " " + next(a for a in args if a in {"config", "build", "up", "ps", "down", "exec"})
        raise RuntimeError(f"{label} failed with exit {result.returncode}")
    return result.stdout


def ports():
    with ExitStack() as stack:
        sockets = [stack.enter_context(socket.socket()) for _ in range(3)]
        for listener in sockets:
            listener.bind((LOOPBACK, 0))
        return [s.getsockname()[1] for s in sockets]


def native_build(tmp):
    # Mirror the Dockerfile allowlist. Never reuse an existing dist or App catalog.
    source = tmp / "src"
    for rule in (HERE / "Dockerfile.dockerignore").read_text().splitlines():
        if not rule.startswith("!"):
            continue
        for path in REPO.glob(rule[1:]):
            if path.is_file() and not path.name.endswith("_test.go"):
                require(not path.is_symlink(), "unexpected source link")
                dest = source / path.relative_to(REPO)
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(path, dest)
    print("Building Go Host and isolated React/WebAssembly bundle", flush=True)
    go = source / "services/chat"
    run("go", "mod", "verify", cwd=go)
    run("go", "build", "-trimpath", "-buildvcs=false", "-mod=readonly",
        "-o", tmp / "chat-host", "./cmd/chat-host", cwd=go,
        env={**ENV, "CGO_ENABLED": "0"}, timeout=600)
    run("npm", "ci", "--workspace=@vibeone/web", "--include-workspace-root",
        "--ignore-scripts", "--no-audit", "--no-fund", cwd=source,
        env={**ENV, "npm_config_registry": "https://registry.npmjs.org"}, timeout=600)
    run("npm", "run", "build:chat", cwd=source, timeout=300)
    return source / "apps/web/chat/dist"


class Probe:
    def __init__(self, values):
        self.port = int(values["VO_CHAT_PORT"])
        self.authority = f"{LOOPBACK}:{self.port}"
        self.origin = f"https://{self.authority}"
        self.context = ssl.create_default_context(cafile=values["VO_CHAT_TLS"] + "/server.crt")
        self.values = values

    def request(self, path, role=None, body=None, *, key=None, expected=200, **override):
        conn = http.client.HTTPSConnection(LOOPBACK, self.port, timeout=5, context=self.context)
        headers = {"Host": self.authority, "Origin": self.origin, **override}
        if role:
            headers["Authorization"] = "Bearer " + self.values["VO_CHAT_" + role]
        if body is not None:
            headers["Idempotency-Key"] = key or str(uuid.uuid4())
            headers["Content-Type"] = "application/json"
            body = json.dumps(body).encode()
        try:
            conn.request("GET" if body is None else "POST", path, body, headers)
            response = conn.getresponse()
            require(response.status == expected, f"{path} returned {response.status}")
            return response.headers.get_content_type(), response.read()
        finally:
            conn.close()

    def api(self, *args, **kwargs):
        return json.loads(self.request(*args, **kwargs)[1])

    def ready(self):
        deadline = time.monotonic() + 60
        count = 0
        while time.monotonic() < deadline:
            try:
                if self.api("/healthz") == {"status": "ok"}:
                    count += 1
                    if count == 4:
                        return
            except (OSError, RuntimeError, http.client.HTTPException):
                count = 0
            time.sleep(0.25)
        raise RuntimeError("TLS gateway or Host replicas failed readiness checks")

    def client_modules(self, entry):
        # Vite can place the kernel and the preset picker in lazy modules.
        # Resolve only simple file names from this build, without any credentials.
        link = re.compile(rb"""["'`](?:/?assets/|\./)([-_a-zA-Z0-9]+\.js)["'`]""")
        pending, seen = {entry}, set()
        while pending:
            path = pending.pop()
            seen.add(path)
            mime, code = self.request(path)
            require(mime in {"text/javascript", "application/javascript"} and code,
                    "Invalid JavaScript asset")
            for name in link.findall(code):
                target = "/assets/" + name.decode("ascii")
                if target not in seen:
                    pending.add(target)
                    require(len(pending) + len(seen) <= 32, "Unexpected number of modules")
            yield code

    def exercise(self, restart):
        self.request("/healthz", expected=403, Host="other.invalid")
        self.request("/healthz", expected=403, Origin="https://other.invalid")
        html = self.request("/")[1]
        entry = re.search(rb'src="(/assets/[-_a-zA-Z0-9.]+\.js)"', html)
        require(b'id="root"' in html and entry, "React entry missing")
        presets = json.loads((REPO / "packages/chat-presets/teams.json").read_bytes())
        missing = {item["id"].encode() for item in presets}
        wasm = None
        for code in self.client_modules(entry[1].decode()):
            missing = {key for key in missing if key not in code}
            wasm = wasm or re.search(rb"/assets/[-_a-zA-Z0-9]+\.wasm", code)
        require(presets and not missing, "Missing team presets")
        require(wasm, "Rust client kernel missing")
        mime, data = self.request(wasm[0].decode())
        require(mime == "application/wasm" and data.startswith(b"\0asm"), "Invalid WebAssembly")
        require(self.api("/assets/apps/catalog.json") == {"project": None, "apps": []},
                "Expected an empty App catalog")
        require(self.api("/v1/me", "OWNER")["host"] == "server", "Wrong Host")
        self.api("/v1/me", "NODE", expected=401)
        commands = "/v1/projects/VO/commands"
        create = {"type": "session.create", "title": "Smoke", "agentIds": ["steward"]}
        self.api(commands, "VIEWER", create, expected=403)
        sid = self.api(commands, "OWNER", create)["id"]
        send = {"type": "turn.send", "id": sid, "agentId": "steward", "text": "Fixture"}
        key = str(uuid.uuid4())
        receipt = self.api(commands, "OWNER", send, key=key)

        def check_queue():
            page = self.api("/v1/projects/VO/sessions/" + sid, "VIEWER")
            turns = page["turns"]
            require(page["session"]["queued"] == len(turns) == 1 and
                    turns[0]["id"] == receipt["id"] and turns[0]["status"] == "queued" and
                    turns[0]["text"] == send["text"], "Queued turn missing or duplicated")

        check_queue()
        print("Restarting both replicas and database with an external web directory", flush=True)
        restart()
        require(self.request("/")[1] == b"External web fixture", "External web mount ignored")
        require(self.api(commands, "OWNER", send, key=key) == receipt, "Replay changed the receipt")
        self.api(commands, "OWNER", {**send, "text": "Changed"}, key=key, expected=409)
        check_queue()


@contextmanager
def child(args, tmp, env=ENV):
    proc = subprocess.Popen(args, cwd=tmp, env=env, stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL)
    try:
        yield
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=30)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()


def native(tmp, probe, backends):
    web = native_build(tmp)
    pg_bin = Path(os.environ.get("PG_BIN", ""))
    data = tmp / "data"
    run(pg_bin / "initdb", "-D", data, "-U", "bootstrap", "-E", "UTF8",
        "--no-locale", "--auth-local=trust", "--auth-host=reject", cwd=tmp)
    (data / "pg_hba.conf").write_text(
        "local all bootstrap trust\nlocal all chat_host scram-sha-256\n")
    with (data / "postgresql.conf").open("a") as f:
        f.write(f"\nlisten_addresses = ''\nunix_socket_directories = '{tmp}'\n"
                "unix_socket_permissions = 0700\nport = 5432\n")
    # Use loopback for the two upstreams in place of Docker's embedded DNS.
    conf = (HERE / "nginx.conf").read_text().replace("/tmp/", f"{tmp}/")
    conf = conf.replace("/tls/", probe.values["VO_CHAT_TLS"] + "/")
    conf = conf.replace("listen 8443 ssl;", f"listen {probe.authority} ssl;")
    conf = conf.replace("resolver 127.0.0.11 valid=5s ipv6=off;", "")
    targets = " ".join(f"server {LOOPBACK}:{p};" for p in backends)
    (tmp / "nginx.conf").write_text(conf.replace("server api:4320 resolve;", targets))
    nginx = ["nginx", "-p", str(tmp) + "/", "-e", "stderr", "-c", tmp / "nginx.conf"]
    run(*nginx, "-t", cwd=tmp)
    password = probe.values["VO_CHAT_DB_USER"]
    dsn = f"host={tmp} port=5432 user=chat_host password={password} dbname=postgres sslmode=disable"
    keys = {k: probe.values[k] for k in ("VO_CHAT_OWNER", "VO_CHAT_VIEWER", "VO_CHAT_NODE")}
    control = [pg_bin / "pg_ctl", "-D", data, "-w", "-t", "40"]

    with ExitStack() as stack:
        def boot(first):
            run(*control, "-l", tmp / "pg.log", "start", cwd=tmp)
            stack.callback(run, *control, "stop", "-m", "fast", cwd=tmp)
            if first:
                run(pg_bin / "psql", "-X", "-w", "-qAt", "-v", "ON_ERROR_STOP=1",
                    "-h", tmp, "-p", "5432", "-U", "bootstrap", "-d", "postgres",
                    "-f", HERE / "bootstrap.sql", cwd=tmp,
                    env={**ENV, "HOME": str(tmp), "VO_CHAT_DB_USER": password})
            for port in backends:
                env = {**ENV, **keys, "CHAT_DATABASE_URL": dsn, "CHAT_ORIGIN": probe.origin,
                       "CHAT_WEB": str(web if first else tmp / "external"),
                       "CHAT_LISTEN": f"{LOOPBACK}:{port}", "CHAT_CONFIG": str(HERE / "project.json")}
                stack.enter_context(child([tmp / "chat-host"], tmp, env))
            stack.enter_context(child([*nginx, "-g", "daemon off;"], tmp))
            probe.ready()
            for port in backends:
                conn = http.client.HTTPConnection(LOOPBACK, port, timeout=5)
                try:
                    conn.request("GET", "/healthz", headers={"Host": probe.authority,
                                                            "Origin": probe.origin})
                    require(conn.getresponse().status == 200, "A replica failed its direct probe")
                finally:
                    conn.close()

        def restart():
            stack.close()
            boot(False)

        boot(True)
        probe.exercise(restart)


def containers(tmp, probe, only_config):
    env = {**ENV, "VO_CHAT_WEB": str(tmp / "external")}
    project = probe.values["COMPOSE_PROJECT_NAME"]

    def compose(*args, external=False, timeout=180):
        extra = ["-f", HERE / "web.yaml"] if external else []
        return run("docker", "compose", "--env-file", tmp / "instance/instance.env",
                   "-p", project, "-f", HERE / "compose.yaml", *extra, *args,
                   env=env, timeout=timeout)

    for external in (False, True):
        spec = json.loads(compose("config", "--format", "json", external=external))
        services = spec["services"]
        require(spec["name"] == project and set(services) == {"api", "db", "gateway"},
                "Unexpected services or project")
        api = services["api"]
        require(api["deploy"]["replicas"] == 2 and api["read_only"] and
                api["environment"]["CHAT_ORIGIN"] == probe.origin, "Incorrect Host settings")
        for net in ("upstream", "database"):
            require(spec["networks"][net]["internal"], f"Unexpected public network {net}")
        require(not services["db"].get("ports") and not api.get("ports"),
                "Unexpected public backend")
        published = services["gateway"]["ports"]
        require(len(published) == 1 and published[0]["host_ip"] == LOOPBACK and
                int(published[0]["published"]) == probe.port and published[0]["target"] == 8443,
                "Expected only the gateway TLS port on loopback")
        mounts = {m["target"]: m for m in api["volumes"]}
        require(mounts["/config/project.json"]["read_only"] and ("/web" in mounts) == external
                and (not external or mounts["/web"]["read_only"]), "Unexpected policy or web mount")
    if only_config:
        return

    endpoint = run("docker", "context", "inspect", "--format", "{{.Endpoints.docker.Host}}")
    require(endpoint.strip().startswith("unix://") and not os.environ.get("DOCKER_HOST") and
            not os.environ.get("DOCKER_CONTEXT"), "Run on the default local Docker Engine")
    run("docker", "version", "--format", "{{.Server.Version}}")
    print("Building the disposable Server image", flush=True)
    compose("build", "api", timeout=1800)
    try:
        def start(external):
            compose("up", "-d", "--no-build", external=external)
            probe.ready()
            replicas = compose("ps", "--status", "running", "-q", "api", external=external)
            require(len(replicas.splitlines()) == 2, "Expected two running API replicas")
            query = ("SELECT count(DISTINCT client_addr) FROM pg_stat_activity "
                     "WHERE usename='chat_host' AND datname='chat'")
            clients = compose("exec", "-T", "db", "psql", "-XAt", "-U", "bootstrap",
                              "-d", "chat", "-c", query, external=external)
            require(clients.strip() == "2", "Both replicas must be connected to PostgreSQL")

        def restart():
            compose("down")
            start(True)

        start(False)
        probe.exercise(restart)
    finally:
        compose("down", "--volumes", external=True)
        run("docker", "image", "rm", probe.values["VO_CHAT_IMAGE"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--config", action="store_true", help="Only validate Compose settings")
    modes.add_argument("--native", action="store_true", help="Use local binaries without Docker")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="vochat-", dir="/tmp") as directory:
        tmp = Path(directory).resolve()
        trial = tmp / "instance"
        port, *backends = ports()
        run("sh", HERE / "new-instance.sh", trial, str(port))
        env_file = trial / "instance.env"
        values = dict(line.split("=", 1) for line in env_file.read_text().splitlines())
        require(env_file.stat().st_mode & 0o077 == 0 and trial.stat().st_mode & 0o077 == 0,
                "Trial files must be private")
        external = tmp / "external"
        external.mkdir()
        (external / "index.html").write_bytes(b"External web fixture")
        external.chmod(0o755)
        (external / "index.html").chmod(0o644)
        probe = Probe(values)
        if args.native:
            native(tmp, probe, backends)
        else:
            containers(tmp, probe, args.config)
    if args.config:
        print("Passed built-in and external web Compose configuration checks")
    else:
        print("Passed TLS, origin, roles, WebAssembly, App catalog, restart, queue and replay checks")


if __name__ == "__main__":
    main()
