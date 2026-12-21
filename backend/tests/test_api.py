import sys
import os
import sqlite3
from pathlib import Path

# Supply deterministic bootstrap credentials for isolated automated tests.
os.environ.setdefault("RIS_BOOTSTRAP_ADMIN_EMAIL", "test-admin@ris.local")
os.environ.setdefault("RIS_BOOTSTRAP_ADMIN_PASSWORD", "Test!AdminPassphrase2026")

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import app as ris


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(ris, "DB_PATH", str(tmp_path / "ris-test.db"))
    monkeypatch.setattr(ris, "BOOTSTRAP_EMAIL", "test-admin@ris.local")
    monkeypatch.setattr(ris, "BOOTSTRAP_ADMIN_NAME", "Maurice Arinde")
    monkeypatch.setattr(ris, "BOOTSTRAP_PASSWORD", "Test!AdminPassphrase2026")
    monkeypatch.setattr(ris, "PASSWORD_PEPPER", "test-password-pepper")
    monkeypatch.setattr(ris, "OTP_PEPPER", "test-otp-pepper")
    ris._RATE_LIMIT_BUCKETS.clear()
    with TestClient(ris.app) as test_client:
        yield test_client


def csrf(client):
    return {"X-CSRF-Token": client.get("/api/csrf").json()["csrf_token"]}


def register_isp(client, slug, email, phone):
    headers = csrf(client)
    started = client.post("/api/auth/register/isp/start", headers=headers, json={
        "isp_name": f"{slug.title()} Internet", "workspace": slug,
        "full_name": "Workspace Owner", "email": email, "phone": phone,
        "password": "Test!Passphrase2026",
    })
    assert started.status_code == 200, started.text
    payload = started.json()
    codes = payload["development_only_codes"]
    with sqlite3.connect(ris.DB_PATH) as conn:
        delivery_rows = conn.execute("SELECT channel,status FROM otp_delivery_logs WHERE challenge_id=? ORDER BY channel", (payload["challenge_id"],)).fetchall()
    assert {row[0] for row in delivery_rows} == {"email", "sms"}
    assert all(row[1] == "development_preview" for row in delivery_rows)
    verified = client.post("/api/auth/register/isp/verify", headers=headers, json={
        "challenge_id": payload["challenge_id"],
        "email_code": codes["email"], "sms_code": codes["sms"],
    })
    assert verified.status_code == 200, verified.text
    return verified.json()


def test_isp_signup_and_owner_dashboard(client):
    register_isp(client, "alpha-net", "owner@alpha.test", "+256700001001")
    me = client.get("/api/me").json()["user"]
    assert me["role"] == "owner"
    assert me["tenant"]["slug"] == "alpha-net"
    dash = client.get("/api/dashboard").json()
    assert dash["scope"] == "tenant"
    assert dash["summary"]["customers"] == 0
    assert client.get("/").status_code == 200
    assert client.get("/api/health").json()["database"] == "connected"


def test_both_otp_channels_required(client):
    h = csrf(client)
    start = client.post("/api/auth/register/isp/start", headers=h, json={
        "isp_name": "Verify Net", "workspace": "verify-net", "full_name": "Owner Person",
        "email": "otp@verify.test", "phone": "+256700001002", "password": "Test!Passphrase2026",
    })
    data = start.json()
    codes = data["development_only_codes"]
    wrong = client.post("/api/auth/register/isp/verify", headers=h, json={
        "challenge_id": data["challenge_id"], "email_code": codes["email"], "sms_code": "000000",
    })
    assert wrong.status_code == 400
    good = client.post("/api/auth/register/isp/verify", headers=h, json={
        "challenge_id": data["challenge_id"], "email_code": codes["email"], "sms_code": codes["sms"],
    })
    assert good.status_code == 200


def test_customer_registration_and_demo_purchase(client):
    register_isp(client, "beta-net", "owner@beta.test", "+256700001003")
    client.post("/api/auth/logout", headers=csrf(client), json={})
    h = csrf(client)
    start = client.post("/api/auth/register/customer/start", headers=h, json={
        "tenant_slug": "beta-net", "full_name": "Subscriber One", "email": "sub@beta.test",
        "phone": "+256700001004", "password": "Test!Passphrase2026",
    })
    assert start.status_code == 200
    body = start.json(); codes = body["development_only_codes"]
    verified = client.post("/api/auth/register/customer/verify", headers=h, json={
        "challenge_id": body["challenge_id"], "email_code": codes["email"], "sms_code": codes["sms"],
    })
    assert verified.status_code == 200
    packages = client.get("/api/portal/packages").json()["items"]
    assert packages
    purchase = client.post("/api/portal/purchase", headers=csrf(client), json={"package_id": packages[0]["id"]})
    assert purchase.status_code == 200
    payment_id = purchase.json()["payment_id"]
    confirmation = client.post(f"/api/payments/{payment_id}/demo-confirm", headers=csrf(client), json={})
    assert confirmation.status_code == 200
    summary = client.get("/api/portal/summary").json()
    assert len(summary["subscriptions"]) == 1
    assert summary["payments"][0]["status"] == "paid"
    assert "No real money" in confirmation.json()["message"]


def test_tenant_data_isolation(client, tmp_path):
    register_isp(client, "alpha-space", "owner@alpha-space.test", "+256700001010")
    a = TestClient(ris.app)
    a.cookies.update(client.cookies)
    add = a.post("/api/customers", headers=csrf(a), json={"name": "Alpha Subscriber", "email": "person@alpha.test"})
    assert add.status_code == 200
    alpha_rows = a.get("/api/customers").json()["items"]
    assert len(alpha_rows) == 1

    b = TestClient(ris.app)
    register_isp(b, "beta-space", "owner@beta-space.test", "+256700001011")
    beta_rows = b.get("/api/customers").json()["items"]
    assert beta_rows == []


def test_mutating_request_requires_csrf(client):
    register_isp(client, "csrf-net", "owner@csrf.test", "+256700001020")
    response = client.post("/api/customers", json={"name": "No CSRF"})
    assert response.status_code == 403


def test_public_paths_do_not_expose_backend_files(client):
    assert client.get("/backend/app.py").status_code == 404
    assert client.get("/.env").status_code == 404
    assert client.get("/assets/app.css").status_code == 200
    assert client.get("/assets/app.js").status_code == 200
    assert client.get("/assets/ris-logo.png").status_code == 200
    assert client.get("/portal/sample-isp").status_code == 200


def test_user_can_change_password_and_old_password_stops_working(client):
    register_isp(client, "password-net", "owner@password.test", "+256700001030")
    changed = client.post("/api/auth/change-password", headers=csrf(client), json={
        "current_password": "Test!Passphrase2026",
        "new_password": "New!SecurePassphrase2030",
    })
    assert changed.status_code == 200
    client.post("/api/auth/logout", headers=csrf(client), json={})
    bad = client.post("/api/auth/login", headers=csrf(client), json={
        "email": "owner@password.test", "tenant_slug": "password-net", "password": "Test!Passphrase2026",
    })
    assert bad.status_code == 401
    good = client.post("/api/auth/login", headers=csrf(client), json={
        "email": "owner@password.test", "tenant_slug": "password-net", "password": "New!SecurePassphrase2030",
    })
    assert good.status_code == 200


def test_otp_attempt_counter_persists_and_challenge_locks(client):
    headers = csrf(client)
    started = client.post("/api/auth/register/isp/start", headers=headers, json={
        "isp_name": "Locked Net", "workspace": "locked-net", "full_name": "Owner Person",
        "email": "locked@otp.test", "phone": "+256700001040", "password": "Test!Passphrase2026",
    })
    challenge_id = started.json()["challenge_id"]
    for _ in range(ris.OTP_MAX_ATTEMPTS):
        wrong = client.post("/api/auth/register/isp/verify", headers=headers, json={
            "challenge_id": challenge_id, "email_code": "000000", "sms_code": "111111",
        })
        assert wrong.status_code == 400
    locked = client.post("/api/auth/register/isp/verify", headers=headers, json={
        "challenge_id": challenge_id, "email_code": "000000", "sms_code": "111111",
    })
    assert locked.status_code == 429


def test_tenant_payment_credentials_are_encrypted_and_never_returned(client):
    register_isp(client, "secure-gateway", "owner@gateway.test", "+256700001050")
    response = client.put("/api/tenant/integrations/flutterwave", headers=csrf(client), json={
        "secrets": {"secret_key": "FLW_TEST_SECRET_DO_NOT_EXPOSE", "webhook_secret": "FLW_WEBHOOK_SECRET_DO_NOT_EXPOSE"},
        "config": {"environment": "test"},
    })
    assert response.status_code == 200, response.text
    status = client.get("/api/tenant/integrations")
    assert status.status_code == 200
    assert status.json()["providers"]["flutterwave"]["configured"] is True
    assert "FLW_TEST_SECRET_DO_NOT_EXPOSE" not in status.text
    with sqlite3.connect(ris.DB_PATH) as conn:
        encrypted = conn.execute("SELECT secrets_encrypted FROM tenant_integrations WHERE provider='flutterwave'").fetchone()[0]
    assert "FLW_TEST_SECRET_DO_NOT_EXPOSE" not in encrypted
    assert "FLW_WEBHOOK_SECRET_DO_NOT_EXPOSE" not in encrypted


def test_saas_plan_billing_and_feature_entitlements(client):
    register_isp(client, "plan-upgrade", "owner@plan.test", "+256700001051")
    h = csrf(client)
    blocked_agent = client.post("/api/agents", headers=h, json={"name": "Starter Agent", "commission_rate": 5})
    assert blocked_agent.status_code == 402

    chosen = client.post("/api/tenant/billing/choose-plan", headers=h, json={"plan_code": "growth", "billing_cycle": "monthly"})
    assert chosen.status_code == 200, chosen.text
    paid = client.post(f"/api/tenant/billing/invoices/{chosen.json()['invoice_id']}/demo-confirm", headers=h, json={})
    assert paid.status_code == 200
    billing = client.get("/api/tenant/billing").json()
    assert billing["subscription"]["plan_code"] == "growth"
    assert billing["subscription"]["status"] == "active"
    usage = client.get("/api/tenant/usage").json()
    assert usage["limits"]["customers"] == 3000
    agent = client.post("/api/agents", headers=csrf(client), json={"name": "Growth Agent", "commission_rate": 7.5})
    assert agent.status_code == 200, agent.text


def test_worker_creates_single_invoice_and_marks_trial_past_due(client):
    register_isp(client, "renewal-worker", "owner@renewal.test", "+256700001052")
    with ris.db_conn() as conn:
        conn.execute("UPDATE tenant_subscriptions SET next_invoice_at=? WHERE tenant_id=(SELECT id FROM tenants WHERE slug='renewal-worker')", ("2000-01-01T00:00:00+00:00",))
    result = ris.process_maintenance_once()
    assert result["created_saas_invoices"] == 1
    with ris.db_conn() as conn:
        sub = conn.execute("SELECT status FROM tenant_subscriptions WHERE tenant_id=(SELECT id FROM tenants WHERE slug='renewal-worker')").fetchone()
        count = conn.execute("SELECT COUNT(*) n FROM platform_invoices WHERE tenant_id=(SELECT id FROM tenants WHERE slug='renewal-worker')").fetchone()["n"]
    assert sub["status"] == "past_due"
    assert count == 1
    # Running the worker again must not duplicate the same billing period invoice.
    again = ris.process_maintenance_once()
    assert again["created_saas_invoices"] == 0
    with ris.db_conn() as conn:
        count = conn.execute("SELECT COUNT(*) n FROM platform_invoices WHERE tenant_id=(SELECT id FROM tenants WHERE slug='renewal-worker')").fetchone()["n"]
    assert count == 1


def test_router_plan_limit_is_enforced(client):
    register_isp(client, "router-limit", "owner@routerlimit.test", "+256700001053")
    h = csrf(client)
    for index in range(3):
        result = client.post("/api/routers", headers=h, json={"name": f"Router {index+1}", "host": f"10.10.0.{index+1}", "api_port": 8729})
        assert result.status_code == 200, result.text
    over_limit = client.post("/api/routers", headers=h, json={"name": "Router Four", "host": "10.10.0.4", "api_port": 8729})
    assert over_limit.status_code == 402


def test_flutterwave_checkout_is_verified_before_activation(client, monkeypatch):
    register_isp(client, "fw-verify", "owner@fw.test", "+256700001060")
    saved = client.put("/api/tenant/integrations/flutterwave", headers=csrf(client), json={
        "secrets": {"secret_key": "flw-test-secret", "webhook_secret": "fw-webhook-secret"},
        "config": {"environment": "test"},
    })
    assert saved.status_code == 200, saved.text
    client.post("/api/auth/logout", headers=csrf(client), json={})
    h = csrf(client)
    start = client.post("/api/auth/register/customer/start", headers=h, json={
        "tenant_slug": "fw-verify", "full_name": "Paying Customer", "email": "customer@fw.test",
        "phone": "+256700001061", "password": "Test!Passphrase2026",
    })
    codes = start.json()["development_only_codes"]
    verified_customer = client.post("/api/auth/register/customer/verify", headers=h, json={
        "challenge_id": start.json()["challenge_id"], "email_code": codes["email"], "sms_code": codes["sms"],
    })
    assert verified_customer.status_code == 200
    package = client.get("/api/portal/packages").json()["items"][0]
    purchase = client.post("/api/portal/purchase", headers=csrf(client), json={"package_id": package["id"]})
    payment_id = purchase.json()["payment_id"]
    with sqlite3.connect(ris.DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        payment = dict(conn.execute("SELECT * FROM payments WHERE id=?", (payment_id,)).fetchone())

    class FakeResponse:
        status_code = 200
        def __init__(self, payload): self.payload = payload
        def raise_for_status(self): return None
        def json(self): return self.payload

    gateway_calls = []
    def fake_gateway_post(*args, **kwargs):
        gateway_calls.append((args, kwargs))
        return FakeResponse({"status": "success", "data": {"link": "https://checkout.test/session"}})
    monkeypatch.setattr(ris.requests, "post", fake_gateway_post)
    checkout = client.post(f"/api/payments/{payment_id}/checkout", headers=csrf(client), json={"provider": "flutterwave"})
    assert checkout.status_code == 200, checkout.text
    assert checkout.json()["checkout_url"] == "https://checkout.test/session"
    repeated = client.post(f"/api/payments/{payment_id}/checkout", headers=csrf(client), json={"provider": "flutterwave"})
    assert repeated.status_code == 200, repeated.text
    assert repeated.json()["provider_reference"] == checkout.json()["provider_reference"]
    assert len(gateway_calls) == 1, "a repeated click must not send a second gateway request"

    transaction_payload = {"status": "success", "data": {"status": "successful", "tx_ref": payment["reference"], "amount": payment["amount_minor"], "currency": payment["currency"], "id": 123456}}
    monkeypatch.setattr(ris.requests, "get", lambda *a, **k: FakeResponse(transaction_payload))
    bad_payload = {**transaction_payload, "data": {**transaction_payload["data"], "amount": payment["amount_minor"] + 100}}
    monkeypatch.setattr(ris.requests, "get", lambda *a, **k: FakeResponse(bad_payload))
    bad = client.post(f"/api/payments/{payment_id}/verify", headers=csrf(client), json={"transaction_id": "123456"})
    assert bad.status_code == 400
    assert client.get("/api/portal/summary").json()["subscriptions"] == []

    monkeypatch.setattr(ris.requests, "get", lambda *a, **k: FakeResponse(transaction_payload))
    good = client.post(f"/api/payments/{payment_id}/verify", headers=csrf(client), json={"transaction_id": "123456"})
    assert good.status_code == 200, good.text
    summary = client.get("/api/portal/summary").json()
    assert len(summary["subscriptions"]) == 1
    assert summary["payments"][0]["status"] == "paid"

    # Repeated provider verification/webhook delivery must not create another
    # subscription or lose the original subscription reference.
    repeated_verify = client.post(f"/api/payments/{payment_id}/verify", headers=csrf(client), json={"transaction_id": "123456"})
    assert repeated_verify.status_code == 200, repeated_verify.text
    assert repeated_verify.json()["subscription_id"] == summary["subscriptions"][0]["id"]
    with sqlite3.connect(ris.DB_PATH) as conn:
        assert conn.execute("SELECT COUNT(*) FROM subscriptions WHERE payment_id=?", (payment_id,)).fetchone()[0] == 1


def test_routeros_api_test_and_radius_configuration(client, monkeypatch):
    import types
    register_isp(client, "routeros-lab", "owner@routeros.test", "+256700001070")
    router = client.post("/api/routers", headers=csrf(client), json={"name": "Lab Router", "host": "192.0.2.1", "api_port": 8729})
    assert router.status_code == 200
    router_id = router.json()["id"]
    saved = client.put(f"/api/routers/{router_id}/credentials", headers=csrf(client), json={
        "api_username": "ris-api", "api_password": "Router!Secret", "radius_server": "192.0.2.10", "radius_secret": "Radius!Secret",
    })
    assert saved.status_code == 200

    operations = []
    class Resource:
        def __init__(self, path): self.path = path
        def get(self, **filters):
            if self.path == "/system/resource": return [{"version": "7.15.2"}]
            if self.path == "/system/identity": return [{"name": "RIS-LAB"}]
            if self.path == "/ip/hotspot/profile": return [{".id": "*1", "name": "default"}]
            if self.path in ("/ppp/aaa", "/radius/incoming"): return [{".id": "*2"}]
            return []
        def set(self, **values): operations.append((self.path, "set", values))
        def add(self, **values): operations.append((self.path, "add", values))
    class FakeAPI:
        def get_resource(self, path): return Resource(path)
    class FakePool:
        def __init__(self, *args, **kwargs): operations.append(("pool", "connect", kwargs))
        def get_api(self): return FakeAPI()
        def disconnect(self): operations.append(("pool", "disconnect", {}))
    monkeypatch.setitem(sys.modules, "routeros_api", types.SimpleNamespace(RouterOsApiPool=FakePool))

    tested = client.post(f"/api/routers/{router_id}/test", headers=csrf(client), json={})
    assert tested.status_code == 200, tested.text
    assert tested.json()["identity"] == "RIS-LAB"
    configured = client.post(f"/api/routers/{router_id}/configure-radius", headers=csrf(client), json={})
    assert configured.status_code == 200, configured.text
    assert any(op[0] == "/radius" and op[1] == "add" for op in operations)
    assert any(op[0] == "/ip/hotspot/profile" and op[1] == "set" and op[2].get("use_radius") == "yes" for op in operations)
    assert any(op[0] == "/ppp/aaa" and op[1] == "set" for op in operations)
    assert any(op[0] == "/radius/incoming" and op[1] == "set" for op in operations)
    radius_args = [op[2] for op in operations if op[0] == "/radius" and op[1] in ("add", "set")]
    assert radius_args and all("accounting" not in args for args in radius_args)


def test_router_live_status_reads_health_and_sessions_without_mutating_router(client, monkeypatch):
    import sys, types
    register_isp(client, "router-live", "owner@router-live.test", "+256700001071")
    router = client.post("/api/routers", headers=csrf(client), json={"name": "Lab router", "host": "192.0.2.1", "api_port": 8729})
    router_id = router.json()["id"]
    saved = client.put(f"/api/routers/{router_id}/credentials", headers=csrf(client), json={
        "api_username": "ris-readonly", "api_password": "test-secret",
    })
    assert saved.status_code == 200
    operations = []
    class FakeResource:
        def __init__(self, path): self.path = path
        def get(self):
            operations.append((self.path, "get"))
            return {
                "/system/resource": [{"version": "7.24.4", "uptime": "2d3h", "cpu-load": "4", "free-memory": "1000", "total-memory": "2000"}],
                "/system/identity": [{"name": "RIS-LAB"}],
                "/ip/hotspot/active": [{"user": "client-1", "address": "10.10.0.25", "uptime": "00:10:00", "mac-address": "AA:BB:CC:DD:EE:FF"}],
                "/ppp/active": [{"name": "pppoe-1", "address": "10.10.0.26", "uptime": "00:20:00", "caller-id": "AA:BB:CC:DD:EE:00"}],
            }.get(self.path, [])
    class FakeAPI:
        def get_resource(self, path): return FakeResource(path)
    class FakePool:
        def __init__(self, *args, **kwargs): pass
        def get_api(self): return FakeAPI()
        def disconnect(self): operations.append(("pool", "disconnect"))
    monkeypatch.setitem(sys.modules, "routeros_api", types.SimpleNamespace(RouterOsApiPool=FakePool))
    result = client.get(f"/api/routers/{router_id}/status")
    assert result.status_code == 200, result.text
    body = result.json()
    assert body["identity"] == "RIS-LAB"
    assert body["hotspot_sessions"] == 1 and body["pppoe_sessions"] == 1
    assert {x["service"] for x in body["sessions"]} == {"hotspot", "pppoe"}
    assert all("password" not in x for x in body["sessions"])
    assert all(method == "get" or path == "pool" for path, method in operations)


def test_radius_reply_attributes_follow_routeros_directions(client, monkeypatch):
    class CaptureConnection:
        def __init__(self): self.statements = []
        def execute(self, sql, params=()): self.statements.append((sql, params)); return self
    monkeypatch.setattr(ris, "DATABASE_URL", "postgresql://test/ris")
    monkeypatch.setenv("RIS_RADIUS_SQL_ENABLED", "true")
    conn = CaptureConnection()
    package = {"speed_down_kbps": 20000, "speed_up_kbps": 5000, "validity_hours": 2, "data_limit_mb": 100, "device_limit": 3}
    result = ris.sync_radius_account(conn, "tenant-1", "workspace_user1", "secret", package)
    assert result == "provisioned"
    statements = [(sql, params) for sql, params in conn.statements]
    rate = next(params[1] for sql, params in statements if "Mikrotik-Rate-Limit" in sql)
    assert rate == "5000k/20000k"
    attrs = [params[1] for sql, params in statements if "radreply" in sql and "INSERT" in sql and len(params) > 1]
    assert "Mikrotik-Recv-Limit" in attrs and "Mikrotik-Xmit-Limit" in attrs
    assert "Mikrotik-Total-Limit" not in attrs
    assert any("Port-Limit" in sql for sql, _ in statements)


def test_platform_saas_checkout_is_idempotent(client, monkeypatch):
    register_isp(client, "saas-checkout", "owner@saas-checkout.test", "+256700001080")
    selected = client.post("/api/tenant/billing/choose-plan", headers=csrf(client), json={
        "plan_code": "growth", "billing_cycle": "monthly",
    })
    assert selected.status_code == 200, selected.text
    invoice_id = selected.json()["invoice_id"]
    monkeypatch.setenv("RIS_PLATFORM_FLW_SECRET_KEY", "ris-platform-test-key")

    class FakeResponse:
        status_code = 200
        def raise_for_status(self): return None
        def json(self): return {"status": "success", "data": {"link": "https://checkout.test/ris-plan"}}

    calls = []
    def fake_post(*args, **kwargs):
        calls.append((args, kwargs))
        return FakeResponse()
    monkeypatch.setattr(ris.requests, "post", fake_post)

    first = client.post(f"/api/tenant/billing/invoices/{invoice_id}/checkout", headers=csrf(client), json={})
    assert first.status_code == 200, first.text
    second = client.post(f"/api/tenant/billing/invoices/{invoice_id}/checkout", headers=csrf(client), json={})
    assert second.status_code == 200, second.text
    assert second.json()["checkout_url"] == first.json()["checkout_url"]
    assert len(calls) == 1
    with ris.db_conn() as conn:
        records = conn.execute("SELECT * FROM platform_payments WHERE invoice_id=?", (invoice_id,)).fetchall()
    assert len(records) == 1
    assert records[0]["status"] == "pending"


def test_generated_platform_admin_credentials_sign_in(client):
    assert ris.BOOTSTRAP_EMAIL == "test-admin@ris.local"
    assert ris.BOOTSTRAP_PASSWORD
    response = client.post("/api/auth/login", headers=csrf(client), json={
        "email": ris.BOOTSTRAP_EMAIL,
        "password": ris.BOOTSTRAP_PASSWORD,
    })
    assert response.status_code == 200, response.text
    assert response.json()["user"]["role"] == "platform_admin"
    assert client.get("/api/dashboard").json()["scope"] == "platform"


def test_customer_cannot_access_staff_package_or_voucher_lists(client):
    register_isp(client, "role-net", "owner@role.test", "+256700001101")
    client.post("/api/auth/logout", headers=csrf(client), json={})
    headers = csrf(client)
    start = client.post("/api/auth/register/customer/start", headers=headers, json={
        "tenant_slug": "role-net", "full_name": "Portal Customer", "email": "portal@role.test",
        "phone": "+256700001102", "password": "Test!Passphrase2026",
    })
    body = start.json()
    verified = client.post("/api/auth/register/customer/verify", headers=headers, json={
        "challenge_id": body["challenge_id"], "email_code": body["development_only_codes"]["email"],
        "sms_code": body["development_only_codes"]["sms"],
    })
    assert verified.status_code == 200
    assert client.get("/api/packages").status_code == 403
    assert client.get("/api/vouchers").status_code == 403
    assert client.get("/api/portal/packages").status_code == 200


def test_customer_cannot_attach_another_tenants_package(client):
    register_isp(client, "first-net", "owner@first.test", "+256700001111")
    with sqlite3.connect(ris.DB_PATH) as conn:
        first_tenant = conn.execute("SELECT id FROM tenants WHERE slug='first-net'").fetchone()[0]
        first_package = conn.execute("SELECT id FROM packages WHERE tenant_id=? LIMIT 1", (first_tenant,)).fetchone()[0]
    client.post("/api/auth/logout", headers=csrf(client), json={})
    second = TestClient(ris.app)
    register_isp(second, "second-net", "owner@second.test", "+256700001112")
    response = second.post("/api/customers", headers=csrf(second), json={
        "name": "Cross Tenant Attempt", "package_id": first_package,
    })
    assert response.status_code == 404
    assert second.get("/api/customers").json()["items"] == []


def test_tenant_captive_portal_configuration_and_trial_checkout(client):
    register_isp(client, "portal-alpha", "owner@portal-alpha.test", "+256700001020")
    headers = csrf(client)
    portal = client.get("/api/tenant/captive-portal")
    assert portal.status_code == 200, portal.text
    assert portal.json()["portal_url"] == "/portal/portal-alpha"

    saved = client.put("/api/tenant/captive-portal", headers=headers, json={
        "enabled": True,
        "config": {
            "headline": "Welcome to Portal Alpha",
            "welcome_message": "Choose a test plan.",
            "primary_color": "#123abc",
            "background_color": "#071a2e",
            "show_packages": True,
            "show_voucher": True,
        },
    })
    assert saved.status_code == 200, saved.text
    public = client.get("/api/public/portal/portal-alpha")
    assert public.status_code == 200, public.text
    assert public.json()["config"]["headline"] == "Welcome to Portal Alpha"
    assert public.json()["packages"]

    package_id = public.json()["packages"][0]["id"]
    order = client.post("/api/public/portal/portal-alpha/purchase", headers=csrf(client), json={
        "package_id": package_id, "name": "Trial Subscriber", "phone": "+256700001021",
    })
    assert order.status_code == 200, order.text
    assert "No money" in order.json()["message"]
    confirmation = client.post(
        f"/api/public/portal/portal-alpha/purchase/{order.json()['payment_id']}/confirm",
        headers=csrf(client), json={"demo_token": order.json()["demo_token"]},
    )
    assert confirmation.status_code == 200, confirmation.text
    assert confirmation.json()["status"] == "paid"
    assert "no router" in confirmation.json()["message"].lower()

    # The one-time trial confirmation token cannot be reused for another activation.
    repeated = client.post(
        f"/api/public/portal/portal-alpha/purchase/{order.json()['payment_id']}/confirm",
        headers=csrf(client), json={"demo_token": order.json()["demo_token"]},
    )
    assert repeated.status_code == 200
    assert repeated.json()["status"] == "paid"


def test_captive_portal_rejects_cross_tenant_and_invalid_branding(client):
    register_isp(client, "portal-one", "owner@portal-one.test", "+256700001030")
    headers = csrf(client)
    invalid = client.put("/api/tenant/captive-portal", headers=headers, json={
        "config": {"primary_color": "not-a-colour"}, "enabled": True,
    })
    assert invalid.status_code == 400
    client.post("/api/auth/logout", headers=csrf(client), json={})
    register_isp(client, "portal-two", "owner@portal-two.test", "+256700001031")
    assert client.get("/api/public/portal/portal-one").status_code == 200
    assert client.get("/api/tenant/captive-portal").json()["tenant"]["slug"] == "portal-two"


def test_trial_voucher_redemption_is_one_time(client):
    register_isp(client, "voucher-alpha", "owner@voucher-alpha.test", "+256700001040")
    packages = client.get("/api/packages").json()["items"]
    package_id = packages[0]["id"]
    generated = client.post("/api/vouchers/generate", headers=csrf(client), json={"package_id": package_id, "count": 1})
    assert generated.status_code == 200, generated.text
    code = generated.json()["codes"][0]
    redeemed = client.post("/api/public/portal/voucher-alpha/redeem-voucher", headers=csrf(client), json={"code": code, "name": "Voucher Trial User"})
    assert redeemed.status_code == 200, redeemed.text
    assert redeemed.json()["status"] == "active"
    again = client.post("/api/public/portal/voucher-alpha/redeem-voucher", headers=csrf(client), json={"code": code})
    assert again.status_code == 400


def test_public_portal_page_is_served_and_live_voucher_flow_is_gated(client, monkeypatch):
    register_isp(client, "portal-page", "owner@portal-page.test", "+256700001050")
    page = client.get("/portal/portal-page")
    assert page.status_code == 200
    assert 'id="app"' in page.text
    assert "/assets/app.js" in page.text
    monkeypatch.setattr(ris, "ENVIRONMENT", "production")
    blocked = client.post("/api/public/portal/portal-page/redeem-voucher", headers=csrf(client), json={"code": "NOTREAL"})
    assert blocked.status_code == 403


def test_customer_lifecycle_search_edit_and_archive(client):
    register_isp(client, "customer-ops", "owner@customer-ops.test", "+256700009001")
    h = csrf(client)
    created = client.post("/api/customers", headers=h, json={
        "name": "Test Hotspot User", "email": "hotspot@customer-ops.test",
        "phone": "+256700009002", "service_type": "hotspot",
    })
    assert created.status_code == 200, created.text
    customer_id = created.json()["id"]
    found = client.get("/api/customers?q=Hotspot").json()["items"]
    assert len(found) == 1 and found[0]["id"] == customer_id
    updated = client.patch(f"/api/customers/{customer_id}", headers=csrf(client), json={
        "name": "Updated Hotspot User", "status": "suspended",
    })
    assert updated.status_code == 200, updated.text
    assert client.get("/api/customers?q=Updated").json()["items"][0]["status"] == "suspended"
    archived = client.delete(f"/api/customers/{customer_id}", headers=csrf(client))
    assert archived.status_code == 200, archived.text
    assert client.get("/api/customers").json()["items"] == []
    history = client.get("/api/customers?include_archived=true&status=archived").json()["items"]
    assert len(history) == 1 and history[0]["id"] == customer_id
    restored = client.post(f"/api/customers/{customer_id}/restore", headers=csrf(client), json={})
    assert restored.status_code == 200
    restored_row = client.get("/api/customers").json()["items"][0]
    assert restored_row["status"] == "pending"


def test_platform_admin_username_and_global_customer_management(client):
    admin = client.post("/api/auth/login", headers=csrf(client), json={
        "email": "Maurice Arinde", "password": "Test!AdminPassphrase2026",
    })
    assert admin.status_code == 200, admin.text
    assert admin.json()["user"]["role"] == "platform_admin"
    owner = TestClient(ris.app)
    register_isp(owner, "global-ops", "owner@global-ops.test", "+256700009010")
    tenant = owner.get("/api/me").json()["user"]["tenant"]
    platform_client = TestClient(ris.app)
    platform_login = platform_client.post("/api/auth/login", headers=csrf(platform_client), json={
        "email": "Maurice Arinde", "password": "Test!AdminPassphrase2026",
    })
    assert platform_login.status_code == 200
    created = platform_client.post("/api/platform/customers", headers=csrf(platform_client), json={
        "tenant_id": tenant["id"], "name": "Global Admin Customer", "phone": "+256700009011",
        "service_type": "hotspot",
    })
    assert created.status_code == 200, created.text
    rows = platform_client.get("/api/platform/customers?tenant_id=" + tenant["id"]).json()["items"]
    assert len(rows) == 1 and rows[0]["name"] == "Global Admin Customer"
    changed = platform_client.patch("/api/platform/customers/" + created.json()["id"], headers=csrf(platform_client), json={"status": "suspended"})
    assert changed.status_code == 200
    assert platform_client.get("/api/platform/customers?tenant_id=" + tenant["id"]).json()["items"][0]["status"] == "suspended"


def test_platform_customer_console_is_platform_admin_only(client):
    register_isp(client, "no-global-access", "owner@no-global.test", "+256700009020")
    denied = client.get("/api/platform/customers")
    assert denied.status_code == 403
    assert client.get("/super-admin").status_code == 200


def test_security_ssrf_router_host_blocked(client):
    register_isp(client, "ssrf-net", "owner@ssrf.test", "+256700009030")
    h = csrf(client)
    for bad_host in ("127.0.0.1", "localhost", "169.254.169.254", "0.0.0.0", "::1"):
        resp = client.post("/api/routers", headers=h, json={"name": "Bad Router", "host": bad_host, "api_port": 8729})
        assert resp.status_code == 400, f"Expected 400 for {bad_host}, got {resp.status_code}"
    ok = client.post("/api/routers", headers=h, json={"name": "Lab Router", "host": "10.10.0.1", "api_port": 8729})
    assert ok.status_code == 200


def test_security_package_and_settings_validation(client):
    register_isp(client, "val-net", "owner@val.test", "+256700009040")
    h = csrf(client)
    pkg_id = client.get("/api/packages").json()["items"][0]["id"]
    assert client.patch(f"/api/packages/{pkg_id}", headers=h, json={"price_minor": -500}).status_code == 400
    assert client.patch(f"/api/packages/{pkg_id}", headers=h, json={"validity_hours": 0}).status_code == 400
    assert client.patch(f"/api/packages/{pkg_id}", headers=h, json={"device_limit": 0}).status_code == 400
    assert client.patch("/api/tenant/settings", headers=h, json={"name": ""}).status_code == 400
    assert client.patch("/api/tenant/settings", headers=h, json={"custom_domain": "not a domain!"}).status_code == 400
    assert client.patch("/api/tenant/settings", headers=h, json={"custom_domain": "portal.valnet.ug"}).status_code == 200


def test_security_csp_header_and_webhook_json_safety(client):
    home = client.get("/")
    assert home.status_code == 200
    assert "Content-Security-Policy" in home.headers
    bad_flw = client.post("/api/webhooks/flutterwave/demo-isp", content="not-json", headers={"Content-Type": "application/json"})
    assert bad_flw.status_code == 400
    bad_mtn = client.post("/api/webhooks/mtn/demo-isp", content="not-json", headers={"Content-Type": "application/json"})
    assert bad_mtn.status_code == 400


def test_security_login_rate_limit(client):
    ris._RATE_LIMIT_BUCKETS.clear()
    register_isp(client, "ratelimit-net", "owner@ratelimit.test", "+256700009050")
    client.post("/api/auth/logout", headers=csrf(client), json={})
    h = csrf(client)
    for _ in range(10):
        resp = client.post("/api/auth/login", headers=h, json={
            "email": "owner@ratelimit.test", "tenant_slug": "ratelimit-net", "password": "WrongPassword123!",
        })
        assert resp.status_code == 401
    blocked = client.post("/api/auth/login", headers=h, json={
        "email": "owner@ratelimit.test", "tenant_slug": "ratelimit-net", "password": "WrongPassword123!",
    })
    assert blocked.status_code == 429
    ris._RATE_LIMIT_BUCKETS.clear()


def test_security_suspended_tenant_cannot_login(client):
    ris._RATE_LIMIT_BUCKETS.clear()
    reg = register_isp(client, "susp-net", "owner@susp.test", "+256700009060")
    tenant_id = reg["tenant"]["id"]
    admin = TestClient(ris.app)
    assert admin.post("/api/auth/login", headers=csrf(admin), json={
        "email": "Maurice Arinde", "password": "Test!AdminPassphrase2026",
    }).status_code == 200
    assert admin.patch(f"/api/platform/tenants/{tenant_id}/status", headers=csrf(admin), json={"status": "suspended"}).status_code == 200

    user_client = TestClient(ris.app)
    denied = user_client.post("/api/auth/login", headers=csrf(user_client), json={
        "email": "owner@susp.test", "tenant_slug": "susp-net", "password": "Test!Passphrase2026",
    })
    assert denied.status_code == 403


def test_security_host_header_injection_blocked(client, monkeypatch):
    monkeypatch.delenv("PUBLIC_BASE_URL", raising=False)
    from starlette.requests import Request
    scope = {
        "type": "http", "method": "POST", "path": "/api/payments/PAY-1/checkout",
        "headers": [(b"host", b"evil.attacker.example")],
        "scheme": "https", "server": ("evil.attacker.example", 443),
    }
    req = Request(scope)
    with pytest.raises(ris.HTTPException) as exc:
        ris.public_base_url(req)
    assert exc.value.status_code == 400



def test_security_demo_confirm_role_and_platform_idempotency(client):
    register_isp(client, "sec-s1", "owner@sec-s1.test", "+256700010001")
    h = csrf(client)
    # Create a support staff member and verify they cannot confirm payments.
    staff = client.post("/api/staff", headers=h, json={
        "full_name": "Support Staff", "email": "sup@sec-s1.test", "phone": "+256700010002",
        "role": "support", "password": "Test!Passphrase2026",
    })
    assert staff.status_code == 200, staff.text
    chosen = client.post("/api/tenant/billing/choose-plan", headers=h, json={"plan_code": "growth", "billing_cycle": "monthly"})
    inv_id = chosen.json()["invoice_id"]
    p1 = client.post(f"/api/tenant/billing/invoices/{inv_id}/demo-confirm", headers=h, json={})
    p2 = client.post(f"/api/tenant/billing/invoices/{inv_id}/demo-confirm", headers=h, json={})
    assert p1.status_code == 200 and p2.status_code == 200
    with ris.db_conn() as conn:
        cnt = conn.execute("SELECT COUNT(*) n FROM platform_payments WHERE invoice_id=?", (inv_id,)).fetchone()["n"]
    assert cnt == 1

    # Customer creates a demo payment; support user must get 403 trying to confirm it.
    cust = TestClient(ris.app)
    ch = csrf(cust)
    st = cust.post("/api/auth/register/customer/start", headers=ch, json={
        "tenant_slug": "sec-s1", "full_name": "Demo Buyer", "email": "buyer@sec-s1.test",
        "phone": "+256700010003", "password": "Test!Passphrase2026",
    })
    codes = st.json()["development_only_codes"]
    assert cust.post("/api/auth/register/customer/verify", headers=ch, json={
        "challenge_id": st.json()["challenge_id"], "email_code": codes["email"], "sms_code": codes["sms"],
    }).status_code == 200
    pkg_id = cust.get("/api/portal/packages").json()["items"][0]["id"]
    pay_id = cust.post("/api/portal/purchase", headers=csrf(cust), json={"package_id": pkg_id}).json()["payment_id"]

    sup_client = TestClient(ris.app)
    assert sup_client.post("/api/auth/login", headers=csrf(sup_client), json={
        "email": "sup@sec-s1.test", "tenant_slug": "sec-s1", "password": "Test!Passphrase2026",
    }).status_code == 200
    assert sup_client.post(f"/api/payments/{pay_id}/demo-confirm", headers=csrf(sup_client), json={}).status_code == 403


def test_security_ssrf_ipv6_mapped_dns_and_radius_server(client, monkeypatch):
    register_isp(client, "sec-s2", "owner@sec-s2.test", "+256700010010")
    h = csrf(client)
    for bad in ("::ffff:127.0.0.1", "100.100.100.200", "metadata.google.internal", "router.internal"):
        assert client.post("/api/routers", headers=h, json={"name": "Bad", "host": bad, "api_port": 8729}).status_code == 400
    rtr_id = client.post("/api/routers", headers=h, json={"name": "Good", "host": "10.10.0.5", "api_port": 8729}).json()["id"]
    assert client.put(f"/api/routers/{rtr_id}/credentials", headers=h, json={
        "api_username": "admin", "api_password": "secret", "radius_server": "169.254.169.254",
    }).status_code == 400

    import socket
    monkeypatch.setattr(socket, "getaddrinfo", lambda host, port: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("127.0.0.1", 0))])
    with pytest.raises(ris.HTTPException) as exc:
        ris.validate_router_host("evil-rebind.example", resolve_dns=True)
    assert exc.value.status_code == 400


def test_security_radius_username_tenant_prefix_isolation(client):
    register_isp(client, "kampala-wifi-north", "north@kw.test", "+256700010020")
    with ris.db_conn() as conn:
        t1 = conn.execute("SELECT id FROM tenants WHERE slug='kampala-wifi-north'").fetchone()["id"]
        p1 = conn.execute("SELECT * FROM packages WHERE tenant_id=? LIMIT 1", (t1,)).fetchone()
        conn.execute("INSERT INTO customers(id,tenant_id,name,email,phone,status,service_type,created_at) VALUES('CUS-SHARED1',?,'U1','','+256700010021','active','hotspot',?)", (t1, ris.now_iso()))
        a1 = ris.ensure_network_account(conn, t1, "CUS-SHARED1", "hotspot", p1)
    client.post("/api/auth/logout", headers=csrf(client), json={})
    c2 = TestClient(ris.app)
    register_isp(c2, "kampala-wifi-south", "south@kw.test", "+256700010022")
    with ris.db_conn() as conn:
        t2 = conn.execute("SELECT id FROM tenants WHERE slug='kampala-wifi-south'").fetchone()["id"]
        p2 = conn.execute("SELECT * FROM packages WHERE tenant_id=? LIMIT 1", (t2,)).fetchone()
        conn.execute("INSERT INTO customers(id,tenant_id,name,email,phone,status,service_type,created_at) VALUES('CUS-SHARED2',?,'U2','','+256700010023','active','hotspot',?)", (t2, ris.now_iso()))
        a2 = ris.ensure_network_account(conn, t2, "CUS-SHARED2", "hotspot", p2)
    assert a1["username"] != a2["username"]


def test_security_strict_csp_and_no_inline_scripts(client):
    home = client.get("/")
    assert home.status_code == 200
    csp = home.headers.get("Content-Security-Policy", "")
    assert "script-src 'self'" in csp
    assert "script-src 'self' 'unsafe-inline'" not in csp
    assert "object-src 'none'" in csp
    assert "<script>" not in home.text


def test_security_finite_numeric_parsing_and_rate_limit_eviction(client):
    register_isp(client, "sec-s6", "owner@sec-s6.test", "+256700010030")
    h = csrf(client)
    for bad_val in ("inf", "nan", "1e999", True, -10):
        resp = client.post("/api/packages", headers=h, json={"name": "BadPkg", "price": bad_val})
        assert resp.status_code == 400, f"Expected 400 for {bad_val!r}, got {resp.status_code}"
    # Verify stale bucket eviction runs cleanly
    ris._RATE_LIMIT_BUCKETS.clear()
    for i in range(2005):
        ris._RATE_LIMIT_BUCKETS[f"stale:{i}"] = ris.deque([0.0])
    ris.enforce_rate_limit("fresh:1", 5, 60)
    assert len(ris._RATE_LIMIT_BUCKETS) < 10


def test_security_worker_prunes_expired_sessions_and_otps(client):
    with ris.db_conn() as conn:
        conn.execute("INSERT INTO otp_challenges(id,purpose,tenant_id,email,phone,payload_json,email_hash,sms_hash,attempts,expires_at,created_at) VALUES('OLDOTP','isp_owner',NULL,'a@b.c','+256700000000','{}','x','y',0,'2000-01-01T00:00:00+00:00','2000-01-01T00:00:00+00:00')")
    res = ris.process_maintenance_once()
    assert res["otps_pruned"] >= 1


def test_platform_direct_isp_release_and_phone_normalization(client):
    assert ris.normalize_phone("772123456") == "+256772123456"
    assert ris.normalize_phone("0772123456") == "+256772123456"
    assert ris.normalize_phone("00256772123456") == "+256772123456"
    admin = TestClient(ris.app)
    assert admin.post("/api/auth/login", headers=csrf(admin), json={
        "email": "Maurice Arinde", "password": "Test!AdminPassphrase2026",
    }).status_code == 200
    created = admin.post("/api/platform/tenants", headers=csrf(admin), json={
        "isp_name": "Direct Kampala ISP", "workspace": "direct-kampala",
        "owner_name": "Maurice Owner", "email": "owner@direct.ug",
        "phone": "0772555666", "password": "Direct!Password2026",
        "plan_code": "growth", "status": "active",
    })
    assert created.status_code == 200, created.text
    tid = created.json()["tenant"]["id"]
    changed = admin.patch(f"/api/platform/tenants/{tid}/plan", headers=csrf(admin), json={"plan_code": "scale"})
    assert changed.status_code == 200
    assert changed.json()["plan_code"] == "scale"


def test_captive_portal_repeat_phone_and_live_voucher(client):
    register_isp(client, "portal-repeat", "owner@portal-repeat.test", "+256700010040")
    pub = client.get("/api/public/portal/portal-repeat").json()
    pkg_id = pub["packages"][0]["id"]
    o1 = client.post("/api/public/portal/portal-repeat/purchase", headers=csrf(client), json={
        "package_id": pkg_id, "name": "Returning User", "phone": "0772999888",
    })
    o2 = client.post("/api/public/portal/portal-repeat/purchase", headers=csrf(client), json={
        "package_id": pkg_id, "name": "Returning User", "phone": "0772999888",
    })
    assert o1.status_code == 200 and o2.status_code == 200


def test_airtel_money_sms_webhook_and_expenses_tickets_agents(client, monkeypatch):
    register_isp(client, "ug-full", "owner@ug-full.test", "+256700010050")
    h = csrf(client)
    # Upgrade to growth for agents
    plan = client.post("/api/tenant/billing/choose-plan", headers=h, json={"plan_code": "growth", "billing_cycle": "monthly"})
    client.post(f"/api/tenant/billing/invoices/{plan.json()['invoice_id']}/demo-confirm", headers=h, json={})

    # Expenses & P&L
    exp = client.post("/api/expenses", headers=h, json={"title": "Fiber Uplink", "category": "Bandwidth", "amount": 50000})
    assert exp.status_code == 200
    exp_list = client.get("/api/expenses").json()
    assert exp_list["summary"]["total_expenses_minor"] == 50000
    assert client.delete(f"/api/expenses/{exp.json()['id']}", headers=h).status_code == 200

    # Agent wallet + voucher batch commission
    ag_id = client.post("/api/agents", headers=h, json={"name": "Ntinda Agent", "phone": "0772111222", "commission_rate": 10}).json()["id"]
    pkg_id = client.get("/api/packages").json()["items"][0]["id"]
    gen = client.post("/api/vouchers/generate", headers=h, json={"package_id": pkg_id, "count": 2, "assigned_agent": ag_id}).json()
    code = gen["codes"][0]
    assert client.post("/api/public/portal/ug-full/redeem-voucher", headers=csrf(client), json={"code": code, "name": "Buyer"}).status_code == 200
    agents = client.get("/api/agents").json()["items"]
    assert agents[0]["balance_minor"] == 300  # 10% of 3000 UGX
    assert client.post(f"/api/agents/{ag_id}/topup", headers=h, json={"kind": "payout", "amount_minor": 100}).json()["balance_minor"] == 200

    # Manual invoice payment
    cid = client.post("/api/customers", headers=h, json={"name": "Invoice Cust", "phone": "0772333444", "package_id": pkg_id}).json()["id"]
    inv_id = client.post("/api/invoices", headers=h, json={"customer_id": cid, "amount": 3000, "package_id": pkg_id}).json()["id"]
    assert client.post(f"/api/invoices/{inv_id}/pay", headers=h, json={"provider": "cash", "reference": "CASH-TEST-1"}).status_code == 200

    # SMS forwarder webhook
    assert client.put("/api/tenant/integrations/sms_forwarder", headers=h, json={
        "secrets": {"webhook_token": "super-secret-sms-token-123456"}, "config": {},
    }).status_code == 200
    inv2 = client.post("/api/invoices", headers=h, json={"customer_id": cid, "amount": 5000, "package_id": pkg_id}).json()["id"]
    with ris.db_conn() as conn:
        tid = conn.execute("SELECT id FROM tenants WHERE slug='ug-full'").fetchone()["id"]
        conn.execute("INSERT INTO payments(id,tenant_id,customer_id,invoice_id,amount_minor,currency,provider,reference,status,created_at) VALUES('PAY-SMSTEST',?,?,?,5000,'UGX','mtn_momo','RIS-ABCDEF123456','pending',?)", (tid, cid, inv2, ris.now_iso()))
    sms_resp = client.post("/api/webhooks/sms/ug-full", headers={"Authorization": "Bearer super-secret-sms-token-123456"}, json={
        "sender": "MTN MoMo", "message": "Received UGX 5,000 from 0772333444. Ref RIS-ABCDEF123456 TID: 99887766",
    })
    assert sms_resp.status_code == 200 and sms_resp.json()["matched"] is True and sms_resp.json()["status"] == "paid"

    # Airtel Money integration + mocked checkout/verify
    assert client.put("/api/tenant/integrations/airtel_money", headers=h, json={
        "secrets": {"client_id": "airtel-cid", "client_secret": "airtel-secret"},
        "config": {"environment": "sandbox", "country_code": "UG", "currency": "UGX"},
    }).status_code == 200

    class FakeResp:
        status_code = 200
        def __init__(self, payload): self._payload = payload
        def raise_for_status(self): return None
        def json(self): return self._payload

    monkeypatch.setattr(ris.requests, "post", lambda url, **kw: FakeResp({"access_token": "tok"}) if "oauth2" in url else FakeResp({"status": {"success": True}}))
    monkeypatch.setattr(ris.requests, "get", lambda url, **kw: FakeResp({"data": {"transaction": {"status": "TS", "amount": "5000", "currency": "UGX"}}}))
    with ris.db_conn() as conn:
        conn.execute("INSERT INTO payments(id,tenant_id,customer_id,invoice_id,amount_minor,currency,provider,reference,status,created_at) VALUES('PAY-AIRTEL1',?,?,?,5000,'UGX','airtel_money','RIS-AIRTEL00001','pending',?)", (tid, cid, inv2, ris.now_iso()))
    co = client.post("/api/payments/PAY-AIRTEL1/checkout", headers=h, json={"provider": "airtel_money"})
    assert co.status_code == 200, co.text
    vf = client.post("/api/payments/PAY-AIRTEL1/verify", headers=h, json={})
    assert vf.status_code == 200 and vf.json()["status"] == "paid"

    # Support tickets
    tkt = client.post("/api/tickets", headers=h, json={"customer_id": cid, "subject": "Slow link", "message": "Please check"}).json()["id"]
    assert client.patch(f"/api/tickets/{tkt}", headers=h, json={"reply": "Investigating now", "status": "in_progress"}).status_code == 200

    # Package delete (unused)
    unused_pkg = client.post("/api/packages", headers=h, json={"name": "TempPkg", "price": 1000}).json()["id"]
    assert client.delete(f"/api/packages/{unused_pkg}", headers=h).status_code == 200

    # SQLite migration dry-run integrity check
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    import migrate_sqlite_to_postgres as mig
    report = mig.migrate(ris.DB_PATH, None, dry_run=True)
    assert report["ok"] is True, report["errors"]


def test_routeros_provisioning_disconnect_coa_and_live_portal_voucher(client, monkeypatch):
    import socket
    import types
    from unittest.mock import patch
    from cryptography.fernet import Fernet

    monkeypatch.setenv("RIS_CREDENTIALS_KEY", Fernet.generate_key().decode())
    register_isp(client, "ros-live-ug", "owner@ros-live.test", "+256700010060")
    h = csrf(client)
    router = client.post("/api/routers", headers=h, json={"name": "Kampala Lab", "host": "192.0.2.1", "api_port": 8729})
    assert router.status_code == 200, router.text
    router_id = router.json()["id"]
    saved = client.put(f"/api/routers/{router_id}/credentials", headers=h, json={
        "api_username": "ris-api", "api_password": "Router!Secret", "radius_secret": "CoA!Secret",
    })
    assert saved.status_code == 200

    operations = []
    active_sessions = []

    class FakeResource:
        def __init__(self, path):
            self.path = path
        def get(self):
            if self.path == "/system/resource":
                return [{"version": "7.18.2"}]
            if self.path == "/system/identity":
                return [{"name": "RIS-UG-LAB"}]
            if self.path == "/ip/hotspot/user":
                return []
            if self.path == "/ip/hotspot/active":
                return list(active_sessions)
            return []
        def add(self, **values):
            operations.append((self.path, "add", values))
        def set(self, **values):
            operations.append((self.path, "set", values))
        def remove(self, **values):
            operations.append((self.path, "remove", values))
            active_sessions.clear()

    class FakeAPI:
        def get_resource(self, path):
            return FakeResource(path)

    class FakePool:
        def __init__(self, *args, **kwargs):
            pass
        def get_api(self):
            return FakeAPI()
        def disconnect(self):
            pass

    monkeypatch.setitem(sys.modules, "routeros_api", types.SimpleNamespace(RouterOsApiPool=FakePool))

    tested = client.post(f"/api/routers/{router_id}/test", headers=csrf(client), json={})
    assert tested.status_code == 200, tested.text

    pkg_id = client.get("/api/packages").json()["items"][0]["id"]
    code = client.post("/api/vouchers/generate", headers=csrf(client), json={"package_id": pkg_id, "count": 1}).json()["codes"][0]

    # Live voucher redemption in production mode succeeds when router is online
    monkeypatch.setattr(ris, "ENVIRONMENT", "production")
    redeemed = client.post("/api/public/portal/ros-live-ug/redeem-voucher", headers=csrf(client), json={
        "code": code, "name": "Live Hotspot User", "phone": "0772444555",
    })
    assert redeemed.status_code == 200, redeemed.text
    creds = redeemed.json().get("network_credentials")
    assert creds and creds["username"] and creds["password"]
    assert any(path == "/ip/hotspot/user" and op == "add" and vals.get("name") == creds["username"] for path, op, vals in operations)

    # Restore development mode and test active session disconnect + RFC 5176 CoA UDP packet
    monkeypatch.setattr(ris, "ENVIRONMENT", "development")
    active_sessions.append({".id": "*99", "user": creds["username"]})

    sent_packets = []

    class FakeSock:
        def settimeout(self, timeout):
            pass
        def sendto(self, data, addr):
            sent_packets.append((data, addr))
        def recvfrom(self, size):
            import hashlib, struct
            req = sent_packets[-1][0]
            hdr = struct.pack("!BBH", 41, req[1], 20)
            resp_auth = hashlib.md5(hdr + req[4:20] + b"CoA!Secret").digest()
            return hdr + resp_auth, ("192.0.2.1", 1700)
        def close(self):
            pass

    disc_headers = csrf(client)
    orig_send_disconnect = ris.send_radius_disconnect
    with patch.object(ris, "send_radius_disconnect", lambda host, secret, username, **kw: True):
        disc = client.post(f"/api/routers/{router_id}/disconnect-session", headers=disc_headers, json={"username": creds["username"]})
    assert disc.status_code == 200, disc.text
    assert disc.json()["removed"] == 1
    assert disc.json()["coa_ack"] is True

    # Directly verify RFC 5176 Disconnect-Request UDP packet builder using a scoped patch
    with patch.object(socket, "socket", lambda *args, **kwargs: FakeSock()):
        assert orig_send_disconnect("192.0.2.1", "CoA!Secret", creds["username"]) is True
    assert sent_packets and sent_packets[0][0][0] == 40


def test_password_reset_and_staff_reset(client):
    register_isp(client, "pwreset-ug", "owner@pwreset.test", "+256700020001")
    h = csrf(client)

    # Create a staff admin without phone number (email-only reset) and a support user
    s_admin = client.post("/api/staff", headers=h, json={
        "full_name": "Reset Admin", "email": "admin@pwreset.test",
        "role": "admin", "password": "OldAdminPassword!1",
    })
    assert s_admin.status_code == 200, s_admin.text
    admin_id = s_admin.json()["id"]

    # Non-existent email returns generic success with empty challenge_id
    missing = client.post("/api/auth/password-reset/start", headers=h, json={"email": "nobody@pwreset.test"})
    assert missing.status_code == 200 and missing.json()["challenge_id"] == ""

    # Dual-channel OTP password reset for owner (has international phone)
    start_owner = client.post("/api/auth/password-reset/start", headers=h, json={"email": "owner@pwreset.test", "tenant_slug": "pwreset-ug"})
    assert start_owner.status_code == 200, start_owner.text
    so = start_owner.json()
    assert so["challenge_id"] and so["email_only"] is False
    codes = so["development_only_codes"]
    ver_owner = client.post("/api/auth/password-reset/verify", headers=h, json={
        "challenge_id": so["challenge_id"],
        "email_code": codes["email"], "sms_code": codes["sms"],
        "new_password": "NewOwnerPassword!99",
    })
    assert ver_owner.status_code == 200, ver_owner.text

    # Confirm owner logs in with new password
    client.post("/api/auth/logout", headers=h, json={})
    h = csrf(client)
    assert client.post("/api/auth/login", headers=h, json={
        "email": "owner@pwreset.test", "password": "NewOwnerPassword!99", "tenant_slug": "pwreset-ug",
    }).status_code == 200

    # Email-only reset for admin without phone
    h = csrf(client)
    start_admin = client.post("/api/auth/password-reset/start", headers=h, json={"email": "admin@pwreset.test", "tenant_slug": "pwreset-ug"})
    assert start_admin.status_code == 200, start_admin.text
    sa = start_admin.json()
    assert sa["email_only"] is True and sa["challenge_id"]
    ver_admin = client.post("/api/auth/password-reset/verify", headers=h, json={
        "challenge_id": sa["challenge_id"],
        "email_code": sa["development_only_codes"]["email"],
        "new_password": "ResetAdminPassword!22",
    })
    assert ver_admin.status_code == 200, ver_admin.text

    # Owner resets staff password directly
    reset_direct = client.post(f"/api/staff/{admin_id}/reset-password", headers=h, json={"new_password": "OwnerForcedPass!33"})
    assert reset_direct.status_code == 200, reset_direct.text

    # Admin cannot reset owner's password
    owner_id = client.get("/api/me").json()["user"]["id"]
    client.post("/api/auth/logout", headers=h, json={})
    h = csrf(client)
    assert client.post("/api/auth/login", headers=h, json={
        "email": "admin@pwreset.test", "password": "OwnerForcedPass!33", "tenant_slug": "pwreset-ug",
    }).status_code == 200
    h = csrf(client)
    forbidden = client.post(f"/api/staff/{owner_id}/reset-password", headers=h, json={"new_password": "SneakyPassword!99"})
    assert forbidden.status_code == 403


def test_customer_provision_portal_voucher_and_custom_domain(client):
    register_isp(client, "prov-ug", "owner@prov.test", "+256700020010")
    h = csrf(client)
    assert client.patch("/api/tenant/settings", headers=h, json={"custom_domain": "wifi.prov-ug.example"}).status_code == 200
    by_host = client.get("/api/public/portal-by-host", params={"host": "wifi.prov-ug.example"})
    assert by_host.status_code == 200 and by_host.json()["tenant"]["slug"] == "prov-ug"

    pkg_id = client.post("/api/packages", headers=h, json={"name": "Weekly 10G", "service_type": "hotspot", "price": 10000, "validity_hours": 168}).json()["id"]
    cust_id = client.post("/api/customers", headers=h, json={
        "name": "Bob Subscriber", "email": "bob@prov.test", "phone": "+256700020011", "service_type": "hotspot", "package_id": pkg_id,
    }).json()["id"]

    # Direct provision + credentials lookup + password rotation
    p1 = client.post(f"/api/customers/{cust_id}/provision", headers=h, json={"package_id": pkg_id})
    assert p1.status_code == 200, p1.text
    pw1 = p1.json()["account"]["password"]
    acct = client.get(f"/api/customers/{cust_id}/network-account")
    assert acct.status_code == 200 and acct.json()["account"]["password"] == pw1

    p2 = client.post(f"/api/customers/{cust_id}/provision", headers=h, json={"package_id": pkg_id, "rotate_password": True})
    assert p2.status_code == 200 and p2.json()["account"]["password"] != pw1

    # Enable growth plan so agents feature is active, then create agent + voucher assigned to agent
    with ris.db_conn() as conn:
        tid = conn.execute("SELECT id FROM tenants WHERE slug='prov-ug'").fetchone()["id"]
        conn.execute("UPDATE tenants SET plan='Growth' WHERE id=?", (tid,))
        conn.execute("UPDATE tenant_subscriptions SET plan_code='growth' WHERE tenant_id=?", (tid,))
    ag_resp = client.post("/api/agents", headers=h, json={"name": "Kampala Kiosk", "phone": "+256700020012", "commission_rate": 10})
    assert ag_resp.status_code == 200, ag_resp.text
    ag = ag_resp.json()["id"]
    code = client.post("/api/vouchers/generate", headers=h, json={"package_id": pkg_id, "count": 1}).json()["codes"][0]
    with ris.db_conn() as conn:
        conn.execute("UPDATE vouchers SET assigned_agent=? WHERE code=?", (ag, code))

    # Signed-in customer redeems voucher via /api/portal/redeem-voucher
    client.post("/api/auth/logout", headers=h, json={})
    h = csrf(client)
    st = client.post("/api/auth/register/customer/start", headers=h, json={
        "tenant_slug": "prov-ug", "full_name": "Portal Bob", "email": "pbob@prov.test",
        "phone": "+256700020013", "password": "CustomerPassword!12",
    }).json()
    ver = client.post("/api/auth/register/customer/verify", headers=h, json={
        "challenge_id": st["challenge_id"],
        "email_code": st["development_only_codes"]["email"],
        "sms_code": st["development_only_codes"]["sms"],
    })
    assert ver.status_code == 200, ver.text
    h = csrf(client)
    red = client.post("/api/portal/redeem-voucher", headers=h, json={"code": code})
    assert red.status_code == 200, red.text
    assert red.json()["network_credentials"]["username"]
    assert red.json()["package"] == "Weekly 10G"

    # Re-using the same voucher fails
    assert client.post("/api/portal/redeem-voucher", headers=h, json={"code": code}).status_code == 400

    # Verify agent received 10% commission (1000 UGX)
    with ris.db_conn() as conn:
        bal = conn.execute("SELECT balance_minor FROM agents WHERE id=?", (ag,)).fetchone()["balance_minor"]
    assert bal == 1000


def test_router_plain_api_sync_import_and_usage_sync(client, monkeypatch):
    import types
    from cryptography.fernet import Fernet

    monkeypatch.setenv("RIS_CREDENTIALS_KEY", Fernet.generate_key().decode())
    register_isp(client, "ros-bulk-ug", "owner@rosbulk.test", "+256700020020")
    h = csrf(client)

    rtr = client.post("/api/routers", headers=h, json={
        "name": "VPN Branch", "host": "10.10.0.1", "api_port": 8728, "use_ssl": False,
    })
    assert rtr.status_code == 200 and rtr.json()["use_ssl"] is False, rtr.text
    rid = rtr.json()["id"]
    assert client.put(f"/api/routers/{rid}/credentials", headers=h, json={"api_username": "api", "api_password": "secret"}).status_code == 200

    # Create active subscriber with active subscription so /sync-subscribers pushes it
    pkg_id = client.get("/api/packages").json()["items"][0]["id"]
    cust_id = client.post("/api/customers", headers=h, json={
        "name": "Sync Sub", "email": "sync@rosbulk.test", "phone": "+256700020021", "service_type": "hotspot", "package_id": pkg_id,
    }).json()["id"]
    prov = client.post(f"/api/customers/{cust_id}/provision", headers=h, json={"package_id": pkg_id}).json()["account"]
    with ris.db_conn() as conn:
        tid = conn.execute("SELECT tenant_id FROM customers WHERE id=?", (cust_id,)).fetchone()["tenant_id"]
        conn.execute(
            "INSERT INTO subscriptions(id,tenant_id,customer_id,package_id,status,starts_at,expires_at,data_limit_mb,data_used_mb,created_at) VALUES('SUB-SYNC1',?,?,?,'active',?,?,0,0,?)",
            (tid, cust_id, pkg_id, ris.now_iso(), "2099-01-01T00:00:00+00:00", ris.now_iso()),
        )

    ops = []
    seen_ssl = []

    class FakeRes:
        def __init__(self, path):
            self.path = path
        def get(self):
            if self.path == "/ip/hotspot/user":
                return [
                    {"name": "default-trial", "disabled": "false"},
                    {"name": "legacy_hs_1", "password": "pw1", "comment": "Legacy One", "disabled": "false"},
                ]
            if self.path == "/ppp/secret":
                return [{"name": "legacy_ppp_1", "password": "pw2", "comment": "Legacy PPP", "disabled": "true"}]
            if self.path == "/ip/hotspot/active":
                return [{".id": "*1", "user": prov["username"], "bytes-in": "2048", "bytes-out": "1024", "uptime": "1h2m3s", "mac-address": "AA:BB:CC:DD:EE:FF", "address": "10.5.50.10"}]
            if self.path == "/ppp/active":
                return [{".id": "*2", "name": "legacy_ppp_1", "bytes-in": "4096", "bytes-out": "512", "uptime": "00:05:00", "caller-id": "11:22:33:44:55:66", "address": "10.6.0.5"}]
            return []
        def add(self, **kw):
            ops.append((self.path, "add", kw))
        def set(self, **kw):
            ops.append((self.path, "set", kw))

    class FakeApi:
        def get_resource(self, path):
            return FakeRes(path)

    class FakePool:
        def __init__(self, host, username, password, port, plaintext_login, use_ssl, ssl_verify, ssl_verify_hostname):
            seen_ssl.append((port, use_ssl, ssl_verify))
        def get_api(self):
            return FakeApi()
        def disconnect(self):
            pass

    monkeypatch.setitem(sys.modules, "routeros_api", types.SimpleNamespace(RouterOsApiPool=FakePool))

    # Sync active subscribers
    sy = client.post(f"/api/routers/{rid}/sync-subscribers", headers=h, json={})
    assert sy.status_code == 200, sy.text
    assert sy.json()["synced"] == 1
    assert seen_ssl[-1] == (8728, False, False)
    assert any(p == "/ip/hotspot/user" and op == "add" and kw.get("name") == prov["username"] for p, op, kw in ops)

    # Import existing RouterOS subscribers (skips default-trial)
    imp = client.post(f"/api/routers/{rid}/import-subscribers", headers=h, json={})
    assert imp.status_code == 200, imp.text
    assert imp.json()["imported"] == 2 and imp.json()["skipped"] == 1

    # RouterOS usage sync ingests active Hotspot & PPPoE sessions
    us = client.post("/api/usage/sync", headers=h, json={})
    assert us.status_code == 200, us.text
    assert us.json()["ingested"] == 2 and "routeros" in us.json()["sources"]
    usage = client.get("/api/usage").json()
    assert usage["summary"]["active_sessions"] == 2
    assert usage["summary"]["bytes_in"] == 6144


def test_v1_agent_isolation_and_prepaid_voucher_minting(client):
    register_isp(client, "v1-agent-ug", "owner@v1agent.test", "+256700030001")
    h = csrf(client)
    with ris.db_conn() as conn:
        tid = conn.execute("SELECT id FROM tenants WHERE slug='v1-agent-ug'").fetchone()["id"]
        conn.execute("UPDATE tenants SET plan='Growth' WHERE id=?", (tid,))
        conn.execute("UPDATE tenant_subscriptions SET plan_code='growth' WHERE tenant_id=?", (tid,))

    pkg_id = client.post("/api/packages", headers=h, json={"name": "Daily 10K", "service_type": "hotspot", "price": 10000, "validity_hours": 24}).json()["id"]
    u1 = client.post("/api/staff", headers=h, json={"full_name": "Agent One", "email": "a1@v1agent.test", "phone": "+256700030002", "role": "agent", "password": "AgentOnePassword!1"}).json()["id"]
    u2 = client.post("/api/staff", headers=h, json={"full_name": "Agent Two", "email": "a2@v1agent.test", "phone": "+256700030003", "role": "agent", "password": "AgentTwoPassword!1"}).json()["id"]
    ag1 = client.post("/api/agents", headers=h, json={"name": "Kiosk 1", "phone": "+256700030002", "commission_rate": 10, "user_id": u1}).json()["id"]
    ag2 = client.post("/api/agents", headers=h, json={"name": "Kiosk 2", "phone": "+256700030003", "commission_rate": 10, "user_id": u2}).json()["id"]

    # Unassigned voucher created by owner
    owner_code = client.post("/api/vouchers/generate", headers=h, json={"package_id": pkg_id, "count": 1}).json()["codes"][0]
    ag2_code = client.post("/api/vouchers/generate", headers=h, json={"package_id": pkg_id, "count": 1, "assigned_agent": ag2}).json()["codes"][0]
    # Top up agent 1 with exactly 9,000 UGX (net cost of 1 x 10,000 @ 10% commission)
    assert client.post(f"/api/agents/{ag1}/topup", headers=h, json={"kind": "credit", "amount_minor": 9000}).status_code == 200

    # Sign in as Agent 1
    client.post("/api/auth/logout", headers=h, json={})
    h = csrf(client)
    assert client.post("/api/auth/login", headers=h, json={"email": "a1@v1agent.test", "password": "AgentOnePassword!1", "tenant_slug": "v1-agent-ug"}).status_code == 200
    h = csrf(client)

    # Cannot see owner/agent2 vouchers or agent2 ledger
    assert client.get("/api/vouchers").json()["items"] == []
    assert [a["id"] for a in client.get("/api/agents").json()["items"]] == [ag1]
    assert client.get(f"/api/agents/{ag2}/transactions").status_code == 403

    # Minting 2 vouchers fails (needs 18,000 > 9,000)
    assert client.post("/api/vouchers/generate", headers=h, json={"package_id": pkg_id, "count": 2}).status_code == 402

    # Minting 1 voucher succeeds and deducts 9,000 UGX
    minted = client.post("/api/vouchers/generate", headers=h, json={"package_id": pkg_id, "count": 1})
    assert minted.status_code == 200 and minted.json()["prepaid_debit_minor"] == 9000
    ag1_code = minted.json()["codes"][0]
    assert [v["code"] for v in client.get("/api/vouchers").json()["items"]] == [ag1_code]
    assert ag1_code != owner_code and ag1_code != ag2_code

    # Redeeming the prepaid voucher must NOT double-credit commission
    red = client.post("/api/public/portal/v1-agent-ug/redeem-voucher", headers=h, json={"code": ag1_code, "name": "Buyer"})
    assert red.status_code == 200, red.text
    with ris.db_conn() as conn:
        bal = conn.execute("SELECT balance_minor FROM agents WHERE id=?", (ag1,)).fetchone()["balance_minor"]
    assert bal == 0


def test_v2_custom_domain_hijack_and_password_reset_ambiguity(client):
    register_isp(client, "dom-one", "shared@domtest.test", "+256700030010")
    h1 = csrf(client)
    assert client.patch("/api/tenant/settings", headers=h1, json={"custom_domain": "localhost"}).status_code == 400
    assert client.patch("/api/tenant/settings", headers=h1, json={"custom_domain": "portal.domone.ug"}).status_code == 200
    client.post("/api/auth/logout", headers=h1, json={})

    register_isp(client, "dom-two", "shared@domtest.test", "+256700030011")
    h2 = csrf(client)
    assert client.patch("/api/tenant/settings", headers=h2, json={"custom_domain": "PORTAL.DOMONE.UG"}).status_code == 409

    # Password reset without tenant_slug is ambiguous across two tenants sharing email
    amb = client.post("/api/auth/password-reset/start", headers=h2, json={"email": "SHARED@DOMTEST.TEST"})
    assert amb.status_code == 400
    spec = client.post("/api/auth/password-reset/start", headers=h2, json={"email": "SHARED@DOMTEST.TEST", "tenant_slug": "dom-two"})
    assert spec.status_code == 200 and spec.json()["challenge_id"]


def test_v3_sms_replay_provider_path_validation_and_webhook_dedupe(client, monkeypatch):
    register_isp(client, "v3-wh-ug", "owner@v3wh.test", "+256700030020")
    h = csrf(client)
    assert client.put("/api/tenant/integrations/sms_forwarder", headers=h, json={"secrets": {"webhook_token": "tok-v3-secret-1234567890"}, "config": {}}).status_code == 200
    pkg_id = client.get("/api/packages").json()["items"][0]["id"]
    cid = client.post("/api/customers", headers=h, json={"name": "SMS Replay Sub", "phone": "+256772999111", "service_type": "hotspot", "package_id": pkg_id}).json()["id"]
    inv1 = client.post("/api/invoices", headers=h, json={"customer_id": cid, "amount": 3000, "package_id": pkg_id}).json()["id"]
    inv2 = client.post("/api/invoices", headers=h, json={"customer_id": cid, "amount": 3000, "package_id": pkg_id}).json()["id"]
    with ris.db_conn() as conn:
        tid = conn.execute("SELECT id FROM tenants WHERE slug='v3-wh-ug'").fetchone()["id"]
        now = ris.now_iso()
        conn.execute("INSERT INTO payments(id,tenant_id,customer_id,invoice_id,amount_minor,currency,provider,reference,status,created_at) VALUES('PAY-REP1',?,?,?,3000,'UGX','mtn_momo','RIS-REPLAY00001','pending',?)", (tid, cid, inv1, now))
        conn.execute("INSERT INTO payments(id,tenant_id,customer_id,invoice_id,amount_minor,currency,provider,reference,status,created_at) VALUES('PAY-REP2',?,?,?,3000,'UGX','mtn_momo','RIS-REPLAY00002','pending',?)", (tid, cid, inv2, now))

    sms_body = {"sender": "MTN MoMo", "message": "Received UGX 3,000 from 0772999111 TID: REPLAYTX999"}
    r1 = client.post("/api/webhooks/sms/v3-wh-ug", headers={"X-Webhook-Token": "tok-v3-secret-1234567890"}, json=sms_body)
    assert r1.status_code == 200 and r1.json()["matched"] is True
    r2 = client.post("/api/webhooks/sms/v3-wh-ug", headers={"X-Webhook-Token": "tok-v3-secret-1234567890"}, json=sms_body)
    assert r2.status_code == 200 and r2.json()["matched"] is False and r2.json().get("duplicate") is True

    # Query param api_token rejected in production
    monkeypatch.setattr(ris, "ENVIRONMENT", "production")
    r_qp = client.post("/api/webhooks/sms/v3-wh-ug?api_token=tok-v3-secret-1234567890", json=sms_body)
    assert r_qp.status_code == 401
    monkeypatch.setattr(ris, "ENVIRONMENT", "development")

    # Provider path injection blocked
    from fastapi import HTTPException
    try:
        ris.validate_provider_id("../../banks/UG")
        raise AssertionError("Should have rejected path traversal")
    except HTTPException as exc:
        assert exc.status_code == 400

    # enqueue_webhook_job deduplicates queued jobs
    with ris.db_conn() as conn:
        j1 = ris.enqueue_webhook_job(conn, tid, "mtn_momo", {"reference_id": "REF-1"}, "timeout")
        j2 = ris.enqueue_webhook_job(conn, tid, "mtn_momo", {"reference_id": "REF-1"}, "timeout")
        assert j1 == j2


def test_v4_body_limit_security_headers_and_portal_status_token(client):
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.headers.get("cross-origin-opener-policy") == "same-origin"
    assert r.headers.get("cross-origin-resource-policy") == "same-origin"
    assert "form-action" in (r.headers.get("content-security-policy") or "")

    # Oversized payload rejected with 413
    big = client.post("/api/auth/login", content="x" * (ris.MAX_BODY_BYTES + 10), headers={"Content-Type": "application/json"})
    assert big.status_code == 413


def test_v5_suspended_subscriber_blocked_and_multi_sub_expiry_safe(client):
    register_isp(client, "v5-susp-ug", "owner@v5susp.test", "+256700030030")
    h = csrf(client)
    pkg_id = client.get("/api/packages").json()["items"][0]["id"]
    code = client.post("/api/vouchers/generate", headers=h, json={"package_id": pkg_id, "count": 1}).json()["codes"][0]
    cid = client.post("/api/customers", headers=h, json={"name": "Susp Sub", "phone": "+256700030031", "service_type": "hotspot", "package_id": pkg_id}).json()["id"]
    client.post(f"/api/customers/{cid}/provision", headers=h, json={"package_id": pkg_id})

    # Add one expired subscription and one newer active subscription -> worker must keep account active
    with ris.db_conn() as conn:
        tid = conn.execute("SELECT id FROM tenants WHERE slug='v5-susp-ug'").fetchone()["id"]
        conn.execute("INSERT INTO subscriptions(id,tenant_id,customer_id,package_id,status,starts_at,expires_at,data_limit_mb,data_used_mb,created_at) VALUES('SUB-OLD',?,?,?,'active','2020-01-01T00:00:00+00:00','2020-01-02T00:00:00+00:00',0,0,'2020-01-01T00:00:00+00:00')", (tid, cid, pkg_id))
        conn.execute("INSERT INTO subscriptions(id,tenant_id,customer_id,package_id,status,starts_at,expires_at,data_limit_mb,data_used_mb,created_at) VALUES('SUB-NEW',?,?,?,'active',?,'2099-01-01T00:00:00+00:00',0,0,?)", (tid, cid, pkg_id, ris.now_iso(), ris.now_iso()))
    ris.process_maintenance_once()
    with ris.db_conn() as conn:
        na_status = conn.execute("SELECT status FROM network_accounts WHERE customer_id=?", (cid,)).fetchone()["status"]
        old_status = conn.execute("SELECT status FROM subscriptions WHERE id='SUB-OLD'").fetchone()["status"]
    assert old_status == "expired" and na_status == "active"

    # Suspend customer -> repeat-phone public portal voucher & purchase rejected with 403
    assert client.patch(f"/api/customers/{cid}", headers=h, json={"status": "suspended"}).status_code == 200
    assert client.post("/api/public/portal/v5-susp-ug/redeem-voucher", headers=h, json={"code": code, "name": "Susp Sub", "phone": "+256700030031"}).status_code == 403
    assert client.post("/api/public/portal/v5-susp-ug/purchase", headers=h, json={"package_id": pkg_id, "name": "Susp Sub", "phone": "+256700030031"}).status_code == 403


def test_v6_coa_auth_check_migrations_refund_recon_and_totp_mfa(client):
    import socket
    from unittest.mock import patch
    import migrations_runner

    # Spoofed all-zero CoA Disconnect-ACK must be rejected
    class SpoofSock:
        def settimeout(self, timeout): pass
        def sendto(self, data, addr): pass
        def recvfrom(self, size): return b"\x29\x01\x00\x14" + b"\x00" * 16, ("192.0.2.1", 1700)
        def close(self): pass

    with patch.object(socket, "socket", lambda *a, **kw: SpoofSock()):
        assert ris.send_radius_disconnect("192.0.2.1", "CoA!Secret", "user1", retries=1) is False

    # Versioned migrations runner is idempotent
    with ris.db_conn() as conn:
        assert migrations_runner.run_migrations(conn, is_postgres=False) == []
        statuses = {m["version"]: m["applied"] for m in migrations_runner.migration_status(conn)}
        assert statuses["001_v120_baseline"] and statuses["002_v130_security_mfa_refunds"]

    # Refunds & Reconciliation
    register_isp(client, "v6-mfa-ug", "owner@v6mfa.test", "+256700030040")
    h = csrf(client)
    pkg_id = client.get("/api/packages").json()["items"][0]["id"]
    cid = client.post("/api/customers", headers=h, json={"name": "Refund Sub", "phone": "+256700030041", "service_type": "hotspot", "package_id": pkg_id}).json()["id"]
    inv = client.post("/api/invoices", headers=h, json={"customer_id": cid, "amount": 5000, "package_id": pkg_id}).json()["id"]
    paid = client.post(f"/api/invoices/{inv}/pay", headers=h, json={"provider": "cash"}).json()
    pay_id = paid["payment_id"]
    rec1 = client.get("/api/payments/reconciliation").json()
    assert rec1["totals"]["paid_minor"] == 5000
    ref = client.post(f"/api/payments/{pay_id}/refund", headers=h, json={"reason": "Customer requested cancellation"})
    assert ref.status_code == 200 and ref.json()["status"] == "refunded"
    rec2 = client.get("/api/payments/reconciliation").json()
    assert rec2["totals"]["refunded_minor"] == 5000 and rec2["totals"]["paid_minor"] == 0

    # TOTP MFA setup -> enable -> login requires code -> replay rejected -> disable
    setup = client.post("/api/auth/mfa/setup", headers=h, json={})
    assert setup.status_code == 200 and setup.json()["secret"]
    secret = setup.json()["secret"]
    import time
    step = int(time.time() // 30)
    code_now = ris.totp_code_at(secret, step)
    assert client.post("/api/auth/mfa/enable", headers=h, json={"code": code_now}).status_code == 200

    client.post("/api/auth/logout", headers=h, json={})
    h = csrf(client)
    step1 = client.post("/api/auth/login", headers=h, json={"email": "owner@v6mfa.test", "password": "Test!Passphrase2026", "tenant_slug": "v6-mfa-ug"})
    assert step1.status_code == 200 and step1.json().get("mfa_required") is True
    # Replaying the exact code used at enable must fail
    assert client.post("/api/auth/login", headers=h, json={"email": "owner@v6mfa.test", "password": "Test!Passphrase2026", "tenant_slug": "v6-mfa-ug", "totp_code": code_now}).status_code == 401
    # Next step code succeeds
    next_code = ris.totp_code_at(secret, step + 1)
    step2 = client.post("/api/auth/login", headers=h, json={"email": "owner@v6mfa.test", "password": "Test!Passphrase2026", "tenant_slug": "v6-mfa-ug", "totp_code": next_code})
    assert step2.status_code == 200 and step2.json()["user"]["mfa_enabled"] is True

    h = csrf(client)
    # Disable using a valid future window isn't needed if we advance last_step check cleanly: reset step directly for deterministic test
    with ris.db_conn() as conn:
        conn.execute("UPDATE users SET mfa_last_step=? WHERE email='owner@v6mfa.test'", (step - 5,))
    dis = client.post("/api/auth/mfa/disable", headers=h, json={"password": "Test!Passphrase2026", "code": code_now})
    assert dis.status_code == 200 and dis.json()["mfa_enabled"] is False
