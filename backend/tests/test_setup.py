"""Release packaging regression tests for first-run configuration."""
import os
import subprocess
import sys
import hashlib
import hmac
from pathlib import Path


def test_setup_template_is_included_and_generates_private_secrets(tmp_path):
    source = Path(__file__).resolve().parents[1]
    target = tmp_path / "backend"
    target.mkdir()
    for filename in ("setup.py", ".env.example"):
        (target / filename).write_bytes((source / filename).read_bytes())

    completed = subprocess.run(
        [sys.executable, "setup.py"],
        cwd=target,
        input="admin@ris.example\nRIS Release Admin\nTest!AdminPassphrase2026\n",
        text=True,
        capture_output=True,
        check=True,
        env={**os.environ, "PYTHONIOENCODING": "utf-8"},
    )
    env_text = (target / ".env").read_text(encoding="utf-8")
    assert "RIS_BOOTSTRAP_ADMIN_EMAIL=admin@ris.example" in env_text
    assert "RIS_BOOTSTRAP_ADMIN_NAME=RIS Release Admin" in env_text
    assert "GENERATE_" not in env_text
    assert "RIS_SECRET_KEY=" in env_text
    assert "RIS_PASSWORD_PEPPER=" in env_text
    assert "RIS_OTP_PEPPER=" in env_text
    assert "RIS_CREDENTIALS_KEY=" in env_text
    assert "RIS_BOOTSTRAP_ADMIN_PASSWORD_HASH=pbkdf2_sha256$" in env_text
    assert "RIS_BOOTSTRAP_ADMIN_PASSWORD=" not in env_text
    assert "Test!AdminPassphrase2026" not in env_text
    assert "Test!AdminPassphrase2026" not in completed.stdout
    env_values = dict(line.split("=", 1) for line in env_text.splitlines() if "=" in line)
    password = "Test!AdminPassphrase2026"
    _, salt, expected = env_values["RIS_BOOTSTRAP_ADMIN_PASSWORD_HASH"].split("$", 2)
    actual = hashlib.pbkdf2_hmac(
        "sha256",
        (password + env_values["RIS_PASSWORD_PEPPER"]).encode("utf-8"),
        salt.encode("ascii"),
        310_000,
    ).hex()
    assert hmac.compare_digest(actual, expected)


def test_setup_does_not_overwrite_existing_environment(tmp_path):
    source = Path(__file__).resolve().parents[1]
    target = tmp_path / "backend"
    target.mkdir()
    (target / "setup.py").write_bytes((source / "setup.py").read_bytes())
    env_file = target / ".env"
    env_file.write_text("KEEP_ME=unchanged\n", encoding="utf-8")
    subprocess.run([sys.executable, "setup.py"], cwd=target, text=True, capture_output=True, check=True)
    assert env_file.read_text(encoding="utf-8") == "KEEP_ME=unchanged\n"
