#!/usr/bin/env python3
"""Read-only sandbox bridge CLI for Offdesk Embed Sandbox APIs.

Speaks the Hub `/api/embed/sandbox/*` contract using ONLY Python 3 stdlib and
the Hub-minted customer-locked `OFFDESK_SANDBOX_TOKEN` JWT (never a host token).
"""

import argparse
import contextlib
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

try:
    import fcntl
except ImportError:
    fcntl = None

KITIK_CACHE_TTL_SECS = 60.0
KITIK_VERIFY_TIMEOUT_SECS = 15.0
DEFAULT_HTTP_TIMEOUT_SECS = 30.0


def fail_json(message, status=None, code=None):
    payload = {"error": message}
    if code is not None:
        payload["code"] = code
    if status is not None:
        payload["status"] = status
    sys.stderr.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.exit(1)


def get_capability_profile():
    return (os.environ.get("OFFDESK_SANDBOX_CAPABILITY_PROFILE") or "").strip().lower()


def is_read_only_profile():
    return get_capability_profile() == "read_only"


def _resolve_kitik_auth_lock_path(kitik_config_dir):
    override = (os.environ.get("OFFDESK_KITIK_AUTH_LOCK_FILE") or "").strip()
    if override:
        return override
    if kitik_config_dir:
        return os.path.join(kitik_config_dir, ".kitik-auth.lock")
    return ""


@contextlib.contextmanager
def _kitik_auth_flock(kitik_config_dir):
    lock_path = _resolve_kitik_auth_lock_path(kitik_config_dir)
    if not lock_path or fcntl is None:
        yield
        return
    parent = os.path.dirname(lock_path)
    if parent:
        os.makedirs(parent, mode=0o700, exist_ok=True)
    fd = os.open(lock_path, os.O_CREAT | os.O_RDWR, 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(fd, fcntl.LOCK_UN)
    finally:
        os.close(fd)


def get_sandbox_config():
    api_url = (os.environ.get("OFFDESK_SANDBOX_API_URL") or "").strip().rstrip("/")
    token = (os.environ.get("OFFDESK_SANDBOX_TOKEN") or "").strip()
    if not api_url:
        fail_json("OFFDESK_SANDBOX_API_URL is not set")
    if not token:
        fail_json("OFFDESK_SANDBOX_TOKEN is not set")
    return api_url, token


def _extract_kitik_items(payload):
    if isinstance(payload, list):
        return payload
    if isinstance(payload, dict):
        if payload.get("ok") is False:
            return None
        if payload.get("error"):
            return None
        for status_key in ("status", "statusCode", "status_code"):
            status_val = payload.get(status_key)
            if isinstance(status_val, int) and status_val >= 400:
                return None
        for key in ("items", "workspaceItems", "results", "records"):
            val = payload.get(key)
            if isinstance(val, list):
                return val
        data = payload.get("data")
        if isinstance(data, list):
            return data
        if isinstance(data, dict):
            return _extract_kitik_items(data)
    return None


def _item_matches_customer(item, customer_id):
    if isinstance(item, str):
        return item == customer_id
    if isinstance(item, dict):
        for key in ("id", "customerId", "customer_id"):
            val = item.get(key)
            if val is not None and str(val) == customer_id:
                return True
    return False


def verify_kitik_customer_access():
    """Fail-closed read-only Kitik visibility check before memory operations."""
    if os.environ.get("OFFDESK_EMBED_VERIFY_KITIK_CUSTOMER", "") == "0":
        return

    customer_id = (os.environ.get("OFFDESK_SANDBOX_CUSTOMER_ID") or "").strip()
    if not customer_id:
        return
    kitik_config_dir = (os.environ.get("KITIK_CONFIG_DIR") or "").strip()
    if not kitik_config_dir:
        return

    creds_path = os.path.join(kitik_config_dir, "credentials.json")
    if not os.path.isfile(creds_path):
        return

    kitik_bin = shutil.which("kitik")
    if not kitik_bin:
        return

    try:
        creds_stat = os.stat(creds_path)
        key_src = (
            f"{kitik_config_dir}|{creds_stat.st_mtime_ns}|{creds_stat.st_size}|{customer_id}"
        ).encode("utf-8")
    except OSError:
        key_src = f"{kitik_config_dir}|{customer_id}".encode("utf-8")

    cache_hash = hashlib.sha256(key_src).hexdigest()
    cache_path = f"/tmp/.offdesk-kitik-verify-{cache_hash}.json"

    try:
        with open(cache_path, "r", encoding="utf-8") as fh:
            cached = json.load(fh)
        if (
            isinstance(cached, dict)
            and cached.get("ok") is True
            and cached.get("customerId") == customer_id
            and (time.time() - float(cached.get("ts", 0))) < KITIK_CACHE_TTL_SECS
        ):
            return
    except (OSError, ValueError, TypeError):
        pass

    filter_query = "filter=" + json.dumps(
        {"id": customer_id}, separators=(",", ":"), ensure_ascii=False
    )
    try:
        with _kitik_auth_flock(kitik_config_dir):
            proc = subprocess.run(
                [
                    kitik_bin,
                    "customer-accounts",
                    "workspaceItems",
                    "--query",
                    filter_query,
                    "--json",
                ],
                capture_output=True,
                text=True,
                timeout=KITIK_VERIFY_TIMEOUT_SECS,
            )
    except (OSError, subprocess.SubprocessError):
        fail_json("customer access not authorized in Kitik")

    if proc.returncode != 0:
        fail_json("customer access not authorized in Kitik")

    try:
        parsed = json.loads(proc.stdout)
    except ValueError:
        fail_json("customer access not authorized in Kitik")

    items = _extract_kitik_items(parsed)
    if not items or not any(_item_matches_customer(item, customer_id) for item in items):
        fail_json("customer access not authorized in Kitik")

    # Cache positive verification for 60s inside sandbox /tmp.
    tmp_path = f"{cache_path}.tmp.{os.getpid()}"
    try:
        with open(tmp_path, "w", encoding="utf-8") as fh:
            json.dump({"ok": True, "customerId": customer_id, "ts": time.time()}, fh)
        os.replace(tmp_path, cache_path)
    except OSError:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass


def http_request(method, path, query=None, body=None, timeout=DEFAULT_HTTP_TIMEOUT_SECS):
    api_url, token = get_sandbox_config()
    url = f"{api_url}{path}"
    if query:
        encoded = urllib.parse.urlencode(query)
        if encoded:
            url = f"{url}?{encoded}"

    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/json",
    }
    data = None
    if body is not None:
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json"

    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace").strip()
            if not raw:
                print("{}")
                return
            try:
                parsed = json.loads(raw)
                print(json.dumps(parsed, ensure_ascii=False))
            except ValueError:
                print(json.dumps({"raw": raw}, ensure_ascii=False))
    except urllib.error.HTTPError as err:
        raw = ""
        try:
            raw = err.read().decode("utf-8", errors="replace").strip()
        except Exception:
            raw = ""
        if raw:
            try:
                parsed = json.loads(raw)
                if isinstance(parsed, dict):
                    parsed.setdefault("status", err.code)
                    sys.stderr.write(json.dumps(parsed, ensure_ascii=False) + "\n")
                    sys.exit(1)
            except ValueError:
                pass
        fail_json(raw or str(err.reason or "HTTP error"), status=err.code)
    except (urllib.error.URLError, TimeoutError, OSError) as err:
        fail_json(str(err))


def build_parser():
    parser = argparse.ArgumentParser(
        prog="offdesk-embed-tool",
        description="Read-only Offdesk Embed Sandbox CLI",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("consult-targets", help="List allowed read-only consultation targets")

    p_consult = sub.add_parser("consult", help="Send a read-only cross-bot consultation")
    p_consult.add_argument(
        "--to", required=True, dest="to", help="Target bot handle (e.g. @bot-81b4)"
    )
    p_consult.add_argument(
        "--wait",
        type=float,
        default=45.0,
        help="Seconds to wait for reply (default: 45)",
    )
    p_consult.add_argument("question", nargs="+", help="Consultation question")

    p_status = sub.add_parser("consult-status", help="Check status of a consultation")
    p_status.add_argument("consult_id", help="Consultation ID")

    p_memory = sub.add_parser("memory", help="Manage current customer long-term memory")
    mem_sub = p_memory.add_subparsers(dest="memory_command", required=True)

    p_mem_list = mem_sub.add_parser("list", help="List memories")
    p_mem_list.add_argument("--topic", default=None, help="Filter by topic")
    p_mem_list.add_argument(
        "--customer-only",
        action="store_true",
        help="Exclude global mother-bot memories",
    )

    p_mem_search = mem_sub.add_parser("search", help="Search memories")
    p_mem_search.add_argument("query", nargs="+", help="Search query")
    p_mem_search.add_argument(
        "--limit", type=int, default=10, help="Max results (default: 10)"
    )
    p_mem_search.add_argument(
        "--scope",
        choices=["customer", "global", "all"],
        default="all",
        help="Memory scope (default: all)",
    )

    p_mem_add = mem_sub.add_parser("add", help="Add a customer-scoped memory")
    p_mem_add.add_argument("--topic", required=True, help="Memory topic")
    p_mem_add.add_argument(
        "--kind",
        choices=["note", "profile", "decision", "preference"],
        default="note",
        help="Memory kind (default: note)",
    )
    p_mem_add.add_argument(
        "--fact-key", dest="fact_key", default=None, help="Optional fact key"
    )
    p_mem_add.add_argument("--pinned", action="store_true", help="Pin memory")
    p_mem_add.add_argument("text", nargs="+", help="Memory content")

    p_mem_forget = mem_sub.add_parser("forget", help="Forget a customer-scoped memory")
    p_mem_forget.add_argument("memory_id", help="Memory ID")

    return parser


def main(argv=None):
    parser = build_parser()
    args = parser.parse_args(argv)

    if args.command == "consult-targets":
        http_request("GET", "/api/embed/sandbox/consult/targets")
        return

    if args.command == "consult":
        question = " ".join(args.question).strip()
        wait_secs = max(0.0, float(args.wait))
        payload = {
            "targetHandle": args.to,
            "question": question,
            "customerId": os.environ.get("OFFDESK_SANDBOX_CUSTOMER_ID") or None,
            "waitTimeoutMs": int(round(wait_secs * 1000)),
        }
        http_request(
            "POST",
            "/api/embed/sandbox/consult",
            body=payload,
            timeout=max(DEFAULT_HTTP_TIMEOUT_SECS, wait_secs + 15.0),
        )
        return

    if args.command == "consult-status":
        consult_id = urllib.parse.quote(args.consult_id, safe="")
        http_request("GET", f"/api/embed/sandbox/consult/{consult_id}")
        return

    if args.command == "memory":
        if args.memory_command in ("add", "forget") and is_read_only_profile():
            fail_json(
                "write operation blocked in read_only capability profile",
                code="read_only_capability_profile",
            )

        verify_kitik_customer_access()

        if args.memory_command == "list":
            query = []
            if args.topic:
                query.append(("topic", args.topic))
            if args.customer_only:
                query.append(("include_global", "false"))
            http_request("GET", "/api/embed/sandbox/memory", query=query)
            return

        if args.memory_command == "search":
            query_text = " ".join(args.query).strip()
            http_request(
                "GET",
                "/api/embed/sandbox/memory/search",
                query=[
                    ("q", query_text),
                    ("limit", str(args.limit)),
                    ("scope", args.scope),
                ],
            )
            return

        if args.memory_command == "add":
            text = " ".join(args.text).strip()
            payload = {
                "topic": args.topic,
                "text": text,
                "kind": args.kind,
                "fact_key": args.fact_key,
                "pinned": bool(args.pinned),
            }
            http_request("POST", "/api/embed/sandbox/memory", body=payload)
            return

        if args.memory_command == "forget":
            memory_id = urllib.parse.quote(args.memory_id, safe="")
            http_request(
                "POST",
                f"/api/embed/sandbox/memory/{memory_id}/forget",
                body={},
            )
            return


if __name__ == "__main__":
    main()
