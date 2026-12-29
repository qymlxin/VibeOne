#!/usr/bin/env python3
"""Verify the local Compose sample with a disposable project and a prebuilt image."""
import http.client
import json
import os
import re
from pathlib import Path
import secrets
import socket
import subprocess
import tempfile
import time


ROOT = Path(__file__).resolve().parent


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def request(port, method, path, payload=None, headers=None, expected=200):
    host = f"localhost:{port}"
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    data = None if payload is None else json.dumps(payload).encode()
    fields = {"Host": host, "Origin": f"http://{host}", "X-VibeOne": "web"}
    if data:
        fields["Content-Type"] = "application/json"
    try:
        conn.request(method, path, body=data, headers=fields | (headers or {}))
        response = conn.getresponse()
        require(response.status == expected, f"{method} {path} returned {response.status}")
        return response.headers, response.read()
    finally:
        conn.close()


def check_ready(port):
    for _ in range(40):
        try:
            if json.loads(request(port, "GET", "/readyz")[1])["status"] == "ready":
                return
        except (OSError, RuntimeError, http.client.HTTPException):
            pass
        time.sleep(0.5)
    raise RuntimeError("Gateway did not reach a ready API")


def verify_roles(compose):
    # Exercise metadata checks inside the disposable database. Never extract its credentials.
    sql = """
        SELECT has_column_privilege('vo_worker', 'vo_outbox', 'lease', 'UPDATE')
          AND NOT has_column_privilege('vo_worker', 'vo_outbox', 'event', 'UPDATE')
          AND NOT has_table_privilege('vo_worker', 'vo_sessions', 'SELECT')
          AND NOT has_table_privilege('vo_worker', 'vo_review_runs', 'SELECT')
          AND NOT has_table_privilege('vo_api', 'vo_app_packages', 'INSERT')
          AND NOT has_table_privilege('vo_api', 'vo_schema', 'UPDATE')
          AND NOT has_column_privilege('vo_api', 'vo_outbox', 'lease', 'UPDATE')
          AND has_column_privilege('vo_api', 'vo_review_runs', 'lease', 'UPDATE')
          AND NOT has_column_privilege('vo_api', 'vo_review_runs', 'requester', 'UPDATE')
    """
    value = compose("exec", "-T", "db", "psql", "-XAt", "-U", "bootstrap",
                    "-d", "vibeone", "-c", sql)
    require(value == "t", "Unexpected API or worker privileges")


def verify_plugin(compose, port, keys, slug):
    package = ROOT.parents[1] / "examples" / "cluster-plugins" / slug
    digest = compose("run", "--rm", "--no-deps", "-T", "-v", f"{package}:/package:ro",
                     "migrate", "stage", "/package")
    require(re.fullmatch("[0-9a-f]{64}", digest), "Staged App digest missing")
    require(request(port, "GET", f"/extensions/{digest}/app.mjs")[1] ==
            (package / "app.mjs").read_bytes(), "Staged package changed")
    headers = {"Authorization": "Bearer " + keys["VO_ADMIN_KEY"],
               "Idempotency-Key": f"install-{slug}"}
    manifest = json.loads((package / "plugin.json").read_text())
    action = {"type": "plugin.install", "generation": 0, "id": manifest["id"],
              "digest": digest, "permissions": ["workspace.read"], "config": {}}
    command = "/api/projects/VO/commands"
    request(port, "POST", command, action, headers)
    reader = {"Authorization": "Bearer " + keys["VO_PM_KEY"]}
    listing = "/api/projects/VO/plugins"
    enabled = json.loads(request(port, "GET", listing, headers=reader)[1])
    require(len(enabled) == 1 and enabled[0]["enabled"] and enabled[0]["generation"] == 1,
            "Project App not visible")
    headers["Idempotency-Key"] = f"disable-{slug}"
    request(port, "POST", command, {"id": manifest["id"], "type": "plugin.disable",
                                    "generation": 1}, headers)
    require(json.loads(request(port, "GET", listing, headers=reader)[1]) == [],
            "Disabled App still visible")


def exercise(compose, replica, port, keys):
    check_ready(port)
    apis = compose("ps", "-q", "api").splitlines()
    workers = compose("ps", "-q", "worker").splitlines()
    require(len(apis) == len(workers) == 2, "Two API and two worker replicas required")
    html = request(port, "GET", "/")[1]
    require(b'id="root"' in html, "Missing React entry point")
    script = re.search(rb'src="(/assets/[-_a-zA-Z0-9.]+\.js)"', html)
    require(script, "Missing entry bundle")
    code = request(port, "GET", script[1].decode())[1]
    wasm = re.search(rb"/assets/[-_a-zA-Z0-9.]+\.wasm", code)
    require(wasm, "Missing Rust kernel reference")
    mime, binary = request(port, "GET", wasm[0].decode())
    require(mime.get_content_type() == "application/wasm" and binary.startswith(b"\0asm"),
            "Missing WebAssembly module or MIME type")
    request(port, "GET", "/api/session", headers={"Host": "wrong.invalid"}, expected=403)
    headers, raw = request(port, "POST", "/api/session", {"token": keys["VO_PM_KEY"]})
    member = json.loads(raw)
    require(member["user"]["id"] == "pm", "Unexpected user")
    session = {
        "Cookie": headers["Set-Cookie"].split(";")[0],
        "X-VibeOne-Session": member["sessionRevision"],
    }
    hook = "/api/hooks/VO/intake"
    ticket = {
        "specversion": "1.0", "source": "urn:local:deployment",
        "id": "ticket-1", "type": "io.vibeone.intake.requested",
        "data": {"author": "Support", "text": "Verify distributed delivery"},
    }
    machine = {"Authorization": "Bearer " + keys["VO_INTAKE_KEY"]}
    first = json.loads(request(port, "POST", hook, ticket, machine)[1])
    require(first["duplicate"] is False, "First ticket unexpectedly deduplicated")
    command = {"type": "intake.add", "text": "Temporary entry"}
    auth = session | {"Idempotency-Key": "distributed-replay"}
    url = "/api/projects/VO/commands"
    saved = json.loads(request(port, "POST", url, command, auth)[1])
    # Keep one replica serving at all times. Repeat in both directions so the
    # origin of the cookie cannot affect the result.
    for instance in apis:
        replica("stop", instance)
        check_ready(port)
        after = json.loads(request(port, "GET", "/api/projects/VO/workspace", headers=session)[1])
        require(after["member"]["id"] == "pm" and after["counts"]["pending"] == 2,
                "Session or committed items missing on remaining API")
        repeat = json.loads(request(port, "POST", hook, ticket, machine)[1])
        require(repeat == first | {"duplicate": True}, "Duplicated or lost ticket")
        replay = json.loads(request(port, "POST", url, command, auth)[1])
        require(replay == saved, "Command replay mismatch")
        replica("start", instance)
        check_ready(port)
    request(port, "DELETE", "/api/session", headers=session)
    request(port, "GET", "/api/projects/VO/workspace", headers=session, expected=401)


def main():
    env = {k: v for k, v in os.environ.items() if not k.startswith(("VO_", "COMPOSE_"))}
    custom_image = os.environ.get("VO_IMAGE")
    if custom_image:
        env["VO_IMAGE"] = custom_image
    project = "vocluster" + secrets.token_hex(8)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    env["VO_PORT"] = str(port)
    policy = json.loads((ROOT / "project.json").read_text())
    require(not any(p.get("subscriptions") for p in policy["projects"]),
            "Use the unmodified local sample without outgoing subscriptions")
    with tempfile.TemporaryDirectory(prefix="vibeone-cluster-") as directory:
        file = Path(directory) / "local.env"
        subprocess.run(["sh", ROOT / "new-env.sh", file], check=True)
        keys = dict(line.split("=", 1) for line in file.read_text().splitlines())

        def compose(*args):
            result = subprocess.run(
                ["docker", "compose", "--env-file", file, "-p", project,
                 "-f", ROOT / "compose.yaml", *args],
                check=True, text=True, env=env, stdout=subprocess.PIPE,
            )
            return result.stdout.strip()

        def replica(action, container):
            require(re.fullmatch("[0-9a-f]{12,64}", container), "Invalid project container ID")
            subprocess.run(["docker", "container", action, container], check=True, env=env,
                           stdout=subprocess.DEVNULL)
            if action == "start":
                for _ in range(40):
                    if subprocess.run(["docker", "exec", container, "/vibeone", "health"],
                                      env=env, stderr=subprocess.DEVNULL).returncode == 0:
                        return
                    time.sleep(0.25)
                raise RuntimeError("Restarted API failed its readiness check")

        compose("config", "--quiet")
        try:
            compose("up", "-d", "--no-build")
            verify_roles(compose)
            exercise(compose, replica, port, keys)
            for slug in ("delivery-checks", "dependency-inspector"):
                verify_plugin(compose, port, keys, slug)
        finally:
            compose("down", "--volumes")
    print("Passed gateway, two replicas per role, both failovers, intake, replay, revocation and App lifecycle")


if __name__ == "__main__":
    main()
