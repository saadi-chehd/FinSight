"""Start the built foundation on free loopback ports, run E2E HTTP/DB/forecast checks, then stop cleanly.
Run from any directory with: python3 scripts/smoke_check.py (after exporting root .env). No extra packages.
"""
from datetime import date, timedelta
from decimal import Decimal
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import signal
import socket
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
MONEY_RE = re.compile(r"^-?\d+\.\d{2}$")
PROHIBITED_BANKPILOT_RE = re.compile(
    r"credit\s*score|risk\s*grade|default\s*probability|loan\s*approval|creditworthiness|auto[-\s]?approve",
    re.IGNORECASE,
)
EXPECTED_ADVISORY_NOTICE = (
    "Advisory review copilot grounded in verified ledger evidence and conditional estimates. "
    "Human analysts retain full decision accountability."
)


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def request_json(opener, url, method="GET", payload=None, expected_status=200, headers=None, timeout=20):
    data = None if payload is None else json.dumps(payload).encode("utf-8")
    req_headers = dict(headers or {})
    if payload is not None:
        req_headers.setdefault("Content-Type", "application/json")
        req_headers.setdefault("Accept", "application/json")
    req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
    try:
        with opener.open(req, timeout=timeout) as response:
            body = response.read().decode("utf-8")
            assert response.status == expected_status, (
                f"Expected {expected_status}, got {response.status} for {method} {url}: {body}"
            )
            return json.loads(body) if body else None
    except urllib.error.HTTPError as err:
        body = err.read().decode("utf-8")
        assert err.code == expected_status, (
            f"Expected {expected_status}, got {err.code} for {method} {url}: {body}"
        )
        return json.loads(body) if body else None


def build_synthetic_history(days=120, start=date(2024, 1, 1)):
    balance = Decimal("5000.00")
    entries = []
    for idx in range(days):
        day = start + timedelta(days=idx)
        balance += Decimal("35.00") if day.weekday() != 6 else Decimal("-50.00")
        entries.append({"date": day.isoformat(), "closing_balance": format(balance, ".2f")})
    return entries


def resolve_psql_path():
    found = shutil.which("psql")
    if found:
        return found
    for candidate in ("/opt/homebrew/opt/postgresql@18/bin/psql", "/opt/homebrew/bin/psql"):
        if Path(candidate).is_file():
            return candidate
    return None


def cleanup_smoke_records(db_url, db_user, db_password, sme_id, user_id, email):
    if sme_id is None and user_id is None:
        return
    psql = resolve_psql_path()
    if not psql:
        raise RuntimeError("Cannot clean up smoke test records: psql executable not found")
    if not db_url.startswith("jdbc:postgresql://"):
        raise RuntimeError(f"Unsupported DB_URL for smoke cleanup: {db_url}")
    parsed = urllib.parse.urlparse(db_url[len("jdbc:"):])
    host = parsed.hostname or "127.0.0.1"
    port = str(parsed.port or 5432)
    database = parsed.path.lstrip("/")
    if not database:
        raise RuntimeError("Missing database name in DB_URL")

    statements = ["BEGIN;"]
    if sme_id is not None:
        sid = int(sme_id)
        statements.extend([
            f"DELETE FROM scenario_inputs WHERE sme_id = {sid};",
            f"DELETE FROM scenarios WHERE sme_id = {sid};",
            f"DELETE FROM financial_transactions WHERE sme_id = {sid};",
            f"DELETE FROM invoices WHERE sme_id = {sid};",
            f"DELETE FROM sme_opening_balance_audit WHERE sme_id = {sid};",
            f"DELETE FROM user_smes WHERE sme_id = {sid};",
            f"DELETE FROM smes WHERE id = {sid} AND is_synthetic = FALSE;",
        ])
    if user_id is not None and email:
        uid = int(user_id)
        safe_email = email.replace("'", "''")
        statements.extend([
            f"DELETE FROM auth_sessions WHERE user_id = {uid};",
            f"DELETE FROM user_smes WHERE user_id = {uid};",
            f"DELETE FROM app_users WHERE id = {uid} AND email = '{safe_email}';",
        ])
    statements.append("COMMIT;")

    pg_env = {k: v for k, v in os.environ.items() if not k.startswith("PG")}
    pg_env["PGPASSWORD"] = db_password
    result = subprocess.run(
        [psql, "-X", "-w", "-v", "ON_ERROR_STOP=1", "-h", host, "-p", port, "-U", db_user, "-d", database],
        input="\n".join(statements) + "\n",
        text=True,
        env=pg_env,
        capture_output=True,
    )
    if result.returncode != 0:
        err = result.stderr.replace(db_password, "[REDACTED]")
        raise RuntimeError(f"Failed to clean up smoke test DB records: {err}")


def assert_two_decimal_money(value, label):
    assert isinstance(value, str) and MONEY_RE.match(value), f"Expected 2-decimal string for {label}, got {value!r}"


def main():
    if not all(os.environ.get(key) for key in ("DB_URL", "DB_USER", "DB_PASSWORD")):
        raise SystemExit("Export root .env before running the smoke check; see README.")
    ports = set()
    while len(ports) < 3:
        ports.add(free_port())
    backend_port, python_port, frontend_port = sorted(ports)
    env = os.environ.copy()
    env.update(
        BACKEND_HOST="127.0.0.1",
        BACKEND_PORT=str(backend_port),
        FORECAST_PORT=str(python_port),
        VITE_PORT=str(frontend_port),
        VITE_BACKEND_TARGET=f"http://127.0.0.1:{backend_port}",
    )
    demo_enabled = env.get("AUTH_DEMO_ENABLED", "false").strip().lower() == "true"

    log_dir = ROOT / ".cache" / "smoke"
    log_dir.mkdir(parents=True, exist_ok=True)
    commands = [
        ("backend", ["java", "-jar", str(ROOT / "backend/target/backend-0.0.1-SNAPSHOT.jar")], ROOT),
        (
            "forecasting",
            [
                str(ROOT / "forecasting/.venv/bin/python"),
                "-m",
                "uvicorn",
                "forecasting.app.main:app",
                "--host",
                "127.0.0.1",
                "--port",
                str(python_port),
            ],
            ROOT,
        ),
        ("frontend", ["node", str(ROOT / "frontend/node_modules/vite/bin/vite.js")], ROOT / "frontend"),
    ]
    processes, logs = [], []
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    smoke_user_id = None
    smoke_sme_id = None
    smoke_email = None
    try:
        for name, command, cwd in commands:
            log = (log_dir / f"{name}.log").open("w")
            logs.append(log)
            processes.append(
                subprocess.Popen(
                    command,
                    cwd=cwd,
                    env=env,
                    stdout=log,
                    stderr=subprocess.STDOUT,
                    start_new_session=True,
                )
            )
        checks = [
            ("Java health", backend_port, "/api/health", {"status": "UP", "service": "backend"}),
            ("Database readiness", backend_port, "/api/health/database", {"status": "UP", "service": "database"}),
            ("Python health", python_port, "/health", {"status": "UP", "service": "forecasting"}),
            ("Vite → Java proxy", frontend_port, "/api/health", {"status": "UP", "service": "backend"}),
            ("Frontend HTML", frontend_port, "/", None),
        ]
        deadline = time.monotonic() + 45
        for label, port, path, expected in checks:
            while True:
                if any(p.poll() is not None for p in processes):
                    raise RuntimeError(f"A server exited; inspect {log_dir}")
                try:
                    with opener.open(f"http://127.0.0.1:{port}{path}", timeout=2) as response:
                        body = response.read().decode()
                        assert response.status == 200
                        if expected is not None:
                            assert json.loads(body) == expected, body
                        else:
                            assert '<div id="root">' in body and "/src/main.jsx" in body, body
                    print(f"PASS: {label}", flush=True)
                    break
                except (OSError, AssertionError, ValueError):
                    if time.monotonic() >= deadline:
                        raise RuntimeError(f"{label} timed out; inspect {log_dir}")
                    time.sleep(0.3)

        # Exercise all application API checks through Vite's /api proxy -> Spring Boot -> PostgreSQL + FastAPI.
        vite_api = f"http://127.0.0.1:{frontend_port}/api"

        unauth_err = request_json(opener, f"{vite_api}/smes", expected_status=401)
        assert unauth_err.get("status") == 401, unauth_err
        print("PASS: GET /api/smes (via Vite proxy) without token -> 401", flush=True)

        unauth_copilot_err = request_json(
            opener,
            f"{vite_api}/smes/1/bankpilot/chat",
            method="POST",
            payload={
                "openingDate": "2024-01-01",
                "openingAmount": "5000.00",
                "currency": "USD",
                "endDate": "2025-12-31",
                "model": "ensemble_ml",
                "messages": [{"role": "user", "content": "What should I check next for this SME?"}],
            },
            expected_status=401,
        )
        assert unauth_copilot_err.get("status") == 401, unauth_copilot_err
        print("PASS: POST /api/smes/1/bankpilot/chat without token -> 401", flush=True)

        nonce = secrets.token_hex(6)
        priv_reg_err = request_json(
            opener,
            f"{vite_api}/auth/register",
            method="POST",
            payload={
                "email": f"smoke-analyst-{nonce}@finsight.test",
                "fullName": "Unauthorized Analyst Attempt",
                "password": secrets.token_urlsafe(18),
                "role": "BANK_ANALYST",
            },
            expected_status=403,
        )
        assert priv_reg_err.get("error") == "PRIVILEGED_ROLE_NOT_ALLOWED", priv_reg_err
        print("PASS: POST /api/auth/register (BANK_ANALYST) rejected -> 403", flush=True)

        if not demo_enabled:
            demo_disabled = request_json(
                opener,
                f"{vite_api}/auth/demo",
                method="POST",
                payload={"role": "SME_OWNER"},
                expected_status=403,
            )
            assert demo_disabled.get("error") == "DEMO_AUTH_DISABLED", demo_disabled
            print("PASS: POST /api/auth/demo disabled by default -> 403", flush=True)

        # Real-user E2E workflow: register real SME_OWNER -> create SME -> invoice + payment + tx -> reports + live forecast.
        smoke_email = f"smoke-owner-{nonce}@finsight.test"
        smoke_password = f"SmokePass!{secrets.token_hex(8)}"
        reg_resp = request_json(
            opener,
            f"{vite_api}/auth/register",
            method="POST",
            payload={
                "email": smoke_email,
                "fullName": "Smoke E2E Owner",
                "password": smoke_password,
                "role": "SME_OWNER",
            },
            expected_status=201,
        )
        smoke_user_id = reg_resp.get("user", {}).get("id")
        token = reg_resp.get("token")
        assert smoke_user_id and token and reg_resp.get("user", {}).get("role") == "SME_OWNER", reg_resp
        auth_headers = {"Authorization": f"Bearer {token}"}
        print(f"PASS: Registered real SME_OWNER user {smoke_user_id} via Vite proxy", flush=True)

        me = request_json(opener, f"{vite_api}/auth/me", expected_status=200, headers=auth_headers)
        assert me.get("user", {}).get("email") == smoke_email, me
        print("PASS: GET /api/auth/me -> 200", flush=True)

        initial_smes = request_json(opener, f"{vite_api}/smes", expected_status=200, headers=auth_headers)
        assert initial_smes == [], f"New real SME_OWNER should have clean tenant isolation ([]), got {initial_smes}"
        print("PASS: New real SME_OWNER tenant isolation verified (0 SMEs initially)", flush=True)

        missing_query = urllib.parse.urlencode({
            "openingDate": "2025-01-01",
            "openingAmount": "10000.00",
            "currency": "USD",
            "endDate": "2025-05-30",
        })
        denied_err = request_json(
            opener,
            f"{vite_api}/smes/999999/forecast?{missing_query}",
            expected_status=403,
            headers=auth_headers,
        )
        assert denied_err.get("status") == 403, denied_err
        print("PASS: Cross-tenant GET /api/smes/999999/forecast denied -> 403", flush=True)

        opening_date = date(2025, 1, 1)
        end_date = date(2025, 5, 30)  # 150 inclusive calendar days (satisfies CM1 and CM2 +30d minimums).
        created_sme = request_json(
            opener,
            f"{vite_api}/smes",
            method="POST",
            payload={
                "name": f"Smoke Real SME {nonce}",
                "currency": "USD",
                "openingCashDate": opening_date.isoformat(),
                "openingCashAmount": "10000.00",
                "openingBalanceNote": "Smoke E2E opening cash balance",
            },
            expected_status=201,
            headers=auth_headers,
        )
        smoke_sme_id = created_sme.get("id")
        assert smoke_sme_id and created_sme.get("isSynthetic") is False, created_sme
        assert created_sme.get("openingCashAmount") == "10000.00", created_sme
        print(f"PASS: Created real SME {smoke_sme_id} with persisted opening cash", flush=True)

        owned_smes = request_json(opener, f"{vite_api}/smes", expected_status=200, headers=auth_headers)
        assert len(owned_smes) == 1 and owned_smes[0]["id"] == smoke_sme_id, owned_smes

        # Verify SME_OWNER is strictly blocked from BankPilot endpoints.
        sme_bankpilot_err = request_json(
            opener,
            f"{vite_api}/smes/{smoke_sme_id}/bankpilot/chat",
            method="POST",
            payload={
                "openingDate": opening_date.isoformat(),
                "openingAmount": "10000.00",
                "currency": "USD",
                "endDate": end_date.isoformat(),
                "model": "ensemble_ml",
                "messages": [{"role": "user", "content": "What should I review?"}],
            },
            expected_status=403,
            headers=auth_headers,
        )
        assert sme_bankpilot_err.get("status") == 403, sme_bankpilot_err
        print("PASS: SME_OWNER blocked from BankPilot copilot -> 403", flush=True)

        # Create real receivable invoice (2000.00 subtotal + 200.00 tax = 2200.00).
        invoice = request_json(
            opener,
            f"{vite_api}/smes/{smoke_sme_id}/invoices",
            method="POST",
            payload={
                "reference": f"SMOKE-INV-{nonce}",
                "direction": "INFLOW",
                "counterparty": "Acme Smoke Client",
                "issueDate": "2025-05-01",
                "dueDate": "2025-06-05",
                "currency": "USD",
                "subtotal": "2000.00",
                "taxAmount": "200.00",
                "amount": "2200.00",
                "notes": "Smoke E2E receivable",
            },
            expected_status=201,
            headers=auth_headers,
        )
        invoice_id = invoice.get("id")
        assert invoice_id and invoice.get("totalAmount") == "2200.00", invoice
        assert invoice.get("outstanding") == "2200.00" and invoice.get("effectiveStatus") == "UNPAID", invoice
        print(f"PASS: Created real invoice {invoice_id} (2200.00 USD)", flush=True)

        # Record partial payment of 1000.00 -> leaves 1200.00 open receivable.
        payment_resp = request_json(
            opener,
            f"{vite_api}/smes/{smoke_sme_id}/invoices/{invoice_id}/payments",
            method="POST",
            payload={
                "bookedDate": "2025-05-10",
                "amount": "1000.00",
                "currency": "USD",
                "description": "Smoke partial receipt",
                "idempotencyKey": f"smoke-pay-{nonce}",
            },
            expected_status=201,
            headers=auth_headers,
        )
        updated_inv = payment_resp.get("invoice", {})
        assert updated_inv.get("paidToDate") == "1000.00", payment_resp
        assert updated_inv.get("outstanding") == "1200.00", payment_resp
        assert updated_inv.get("effectiveStatus") == "PARTIALLY_PAID", payment_resp
        print("PASS: Recorded partial invoice payment (1000.00 paid, 1200.00 outstanding)", flush=True)

        # Record standalone outflow transaction (450.25 payroll) to verify exact 2-decimal arithmetic.
        tx_resp = request_json(
            opener,
            f"{vite_api}/smes/{smoke_sme_id}/transactions",
            method="POST",
            payload={
                "bookedDate": "2025-05-15",
                "direction": "OUTFLOW",
                "transactionType": "PAYROLL",
                "amount": "450.25",
                "currency": "USD",
                "description": "Smoke May payroll",
                "idempotencyKey": f"smoke-tx-{nonce}",
            },
            expected_status=201,
            headers=auth_headers,
        )
        assert tx_resp.get("amount") == "450.25" and tx_resp.get("direction") == "OUTFLOW", tx_resp
        print("PASS: Created standalone outflow transaction (450.25 USD)", flush=True)

        # Fetch deterministic cash flow: 10000.00 + 1000.00 - 450.25 = 10549.75.
        cf_query = urllib.parse.urlencode({
            "openingDate": opening_date.isoformat(),
            "openingAmount": "10000.00",
            "currency": "USD",
            "endDate": end_date.isoformat(),
        })
        cash_flow = request_json(
            opener,
            f"{vite_api}/smes/{smoke_sme_id}/cash-flow?{cf_query}",
            expected_status=200,
            headers=auth_headers,
        )
        days = cash_flow.get("days", [])
        assert len(days) == 150, f"Expected 150 daily rows, got {len(days)}"
        assert days[-1].get("closingBalance") == "10549.75", days[-1]
        print("PASS: Verified exact 2-decimal cash flow roll-forward (closing 10549.75 USD)", flush=True)

        # Fetch invoice summary as of cutoff date.
        inv_summary = request_json(
            opener,
            f"{vite_api}/smes/{smoke_sme_id}/invoices/summary?asOfDate={end_date.isoformat()}",
            expected_status=200,
            headers=auth_headers,
        )
        positions = inv_summary.get("invoices", [])
        assert len(positions) == 1 and positions[0].get("id") == invoice_id, inv_summary
        assert positions[0].get("paidToDate") == "1000.00", positions[0]
        assert positions[0].get("outstanding") == "1200.00", positions[0]
        assert positions[0].get("effectiveStatus") == "PARTIALLY_PAID", positions[0]
        print("PASS: Verified invoice summary reconciliation (1200.00 open AR)", flush=True)

        # Verify forecast readiness and live Java -> Python CM1 & CM2 forecasts using persisted SME opening cash.
        readiness = request_json(
            opener,
            f"{vite_api}/smes/{smoke_sme_id}/forecast/readiness?endDate={end_date.isoformat()}&model=ensemble_ml",
            expected_status=200,
            headers=auth_headers,
        )
        assert readiness.get("ready") is True and readiness.get("availableHistoryDays") == 150, readiness
        assert readiness.get("recordedTransactionCount") == 2, readiness
        print("PASS: Forecast readiness verified for real SME (150 days, 2 active transactions)", flush=True)

        live_cm1 = request_json(
            opener,
            f"{vite_api}/smes/{smoke_sme_id}/forecast?endDate={end_date.isoformat()}",
            expected_status=200,
            headers=auth_headers,
        )
        assert len(live_cm1.get("forecasts", [])) == 2 and live_cm1.get("disclaimer"), live_cm1
        assert live_cm1.get("openingAmount") == "10000.00" and live_cm1.get("historyDays") == 150, live_cm1
        for item in live_cm1["forecasts"]:
            assert_two_decimal_money(item.get("predictedClosingBalance"), "CM1 predictedClosingBalance")
        print(f"PASS: Live Vite -> Java -> Python CM1 forecast for real SME {smoke_sme_id}", flush=True)

        live_cm2 = request_json(
            opener,
            f"{vite_api}/smes/{smoke_sme_id}/forecast?endDate={end_date.isoformat()}&model=ensemble_ml",
            expected_status=200,
            headers=auth_headers,
        )
        assert len(live_cm2.get("forecasts", [])) == 2, live_cm2
        assert live_cm2.get("model", {}).get("name") == "ensemble_ml", live_cm2
        assert live_cm2.get("model", {}).get("version") == "CM2", live_cm2
        assert live_cm2.get("model", {}).get("usesOpenInvoices") is True, live_cm2
        assert live_cm2.get("model", {}).get("openInvoiceCount") == 1, live_cm2
        for item in live_cm2["forecasts"]:
            assert_two_decimal_money(item.get("predictedClosingBalance"), "CM2 predictedClosingBalance")
        print(f"PASS: Live Vite -> Java -> Python CM2 ensemble_ml forecast for real SME {smoke_sme_id} (1 open invoice)", flush=True)

        # Logout real owner and confirm token revocation.
        request_json(
            opener,
            f"{vite_api}/auth/logout",
            method="POST",
            expected_status=204,
            headers=auth_headers,
        )
        print("PASS: POST /api/auth/logout -> 204", flush=True)

        revoked_err = request_json(
            opener,
            f"{vite_api}/auth/me",
            expected_status=401,
            headers=auth_headers,
        )
        assert revoked_err.get("status") == 401, revoked_err
        print("PASS: GET /api/auth/me with revoked token -> 401", flush=True)

        # When demo auth is explicitly enabled, also verify BANK_ANALYST demo isolation and BankPilot copilot governance.
        if demo_enabled:
            demo_auth = request_json(
                opener,
                f"{vite_api}/auth/demo",
                method="POST",
                payload={"role": "BANK_ANALYST"},
                expected_status=200,
            )
            demo_token = demo_auth.get("token")
            assert demo_token and demo_auth.get("user", {}).get("role") == "BANK_ANALYST", demo_auth
            demo_headers = {"Authorization": f"Bearer {demo_token}"}
            demo_smes = request_json(opener, f"{vite_api}/smes", expected_status=200, headers=demo_headers)
            assert all(item.get("isSynthetic") is True for item in demo_smes), demo_smes
            assert all(item.get("id") != smoke_sme_id for item in demo_smes), (
                "Demo analyst unexpectedly saw real SME"
            )
            print(f"PASS: Demo BANK_ANALYST isolated to {len(demo_smes)} synthetic SME(s)", flush=True)

            if demo_smes:
                demo_sme = demo_smes[0]
                copilot_resp = request_json(
                    opener,
                    f"{vite_api}/smes/{demo_sme['id']}/bankpilot/chat",
                    method="POST",
                    payload={
                        "openingDate": "2024-01-01",
                        "openingAmount": "5000.00",
                        "currency": demo_sme["currency"],
                        "endDate": "2025-12-31",
                        "model": "ensemble_ml",
                        "messages": [{"role": "user", "content": "What should I check next for this SME?"}],
                    },
                    expected_status=200,
                    headers=demo_headers,
                )
                assert copilot_resp.get("smeId") == demo_sme["id"], copilot_resp
                assert copilot_resp.get("smeName") and copilot_resp.get("reply"), copilot_resp
                assert isinstance(copilot_resp.get("recommendedNextSteps"), list) and copilot_resp["recommendedNextSteps"], copilot_resp
                assert isinstance(copilot_resp.get("citedEvidence"), dict), copilot_resp
                assert copilot_resp.get("engineMode") in ("GEMINI_AI", "DETERMINISTIC_COPILOT"), copilot_resp
                assert copilot_resp.get("advisoryNotice") == EXPECTED_ADVISORY_NOTICE, copilot_resp
                serialized_copilot = json.dumps(copilot_resp)
                assert not PROHIBITED_BANKPILOT_RE.search(serialized_copilot), (
                    f"Prohibited phrase in copilot response: {serialized_copilot}"
                )
                print(
                    f"PASS: BankPilot copilot chat for synthetic SME {demo_sme['id']} ({copilot_resp['engineMode']})",
                    flush=True,
                )

            request_json(
                opener,
                f"{vite_api}/auth/logout",
                method="POST",
                expected_status=204,
                headers=demo_headers,
            )
            print("PASS: Demo BANK_ANALYST logout -> 204", flush=True)

        # Direct Python forecasting health/contract check (independent of DB contents).
        py_ml_forecast = request_json(
            opener,
            f"http://127.0.0.1:{python_port}/forecast",
            method="POST",
            payload={"currency": "USD", "history": build_synthetic_history(150), "model": "gbdt_direct"},
            expected_status=200,
        )
        assert len(py_ml_forecast.get("forecasts", [])) == 2, py_ml_forecast
        assert py_ml_forecast.get("model", {}).get("version") == "CM2", py_ml_forecast
        print("PASS: Direct Python POST /forecast CM2 gbdt_direct", flush=True)

        print("All E2E HTTP, real-SME ledger, tenant-isolation, and forecast smoke checks passed.")
    finally:
        for process in processes:
            if process.poll() is None:
                os.killpg(process.pid, signal.SIGTERM)
        for process in processes:
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGKILL)
                process.wait()
        for log in logs:
            log.close()
        cleanup_smoke_records(
            os.environ.get("DB_URL", ""),
            os.environ.get("DB_USER", ""),
            os.environ.get("DB_PASSWORD", ""),
            smoke_sme_id,
            smoke_user_id,
            smoke_email,
        )
        if smoke_sme_id is not None or smoke_user_id is not None:
            print(f"PASS: Cleaned up isolated smoke records (user={smoke_user_id}, sme={smoke_sme_id})", flush=True)


if __name__ == "__main__":
    main()
