"""Create a local .env with strong random keys and the initial RIS platform admin."""
from pathlib import Path
import secrets
import base64
import getpass
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

HERE = Path(__file__).resolve().parent
ENV = HERE / ".env"
EXAMPLE = HERE / ".env.example"


def random_secret(n=64):
    return secrets.token_urlsafe(n)


def main():
    if ENV.exists():
        print(f"Configuration already exists: {ENV}")
        print("Existing secrets were not overwritten.")
        return
    content = EXAMPLE.read_text(encoding="utf-8")
    default_admin_email = "admin@example.com"
    try:
        admin_email = input(f"Initial RIS platform administrator email [{default_admin_email}]: ").strip().lower()
    except EOFError:
        admin_email = ""
    admin_email = admin_email or default_admin_email
    if "@" not in admin_email or "." not in admin_email.rsplit("@", 1)[-1]:
        raise SystemExit("Please provide a valid administrator email address and run setup again.")
    content = content.replace("RIS_BOOTSTRAP_ADMIN_EMAIL=" + default_admin_email, "RIS_BOOTSTRAP_ADMIN_EMAIL=" + admin_email)
    try:
        admin_name = input("Initial RIS platform administrator name [Maurice Arinde]: ").strip()
    except EOFError:
        admin_name = ""
    admin_name = admin_name or "Maurice Arinde"
    content = content.replace("RIS_BOOTSTRAP_ADMIN_NAME=Maurice Arinde", "RIS_BOOTSTRAP_ADMIN_NAME=" + admin_name.replace("\n", " ").strip())
    try:
        bootstrap_password = getpass.getpass("Initial RIS platform administrator password (at least 12 characters): ")
    except EOFError:
        bootstrap_password = ""
    if len(bootstrap_password) < 12:
        raise SystemExit("Please provide an initial administrator password of at least 12 characters.")
    password_pepper = random_secret()
    password_salt = secrets.token_hex(16)
    password_digest = PBKDF2HMAC(
        algorithm=hashes.SHA256(),
        length=32,
        salt=password_salt.encode("ascii"),
        iterations=310_000,
    ).derive((bootstrap_password + password_pepper).encode("utf-8")).hex()
    password_hash = f"pbkdf2_sha256${password_salt}${password_digest}"
    replacements = {
        "GENERATE_A_RANDOM_SECRET": random_secret(),
        "GENERATE_A_DIFFERENT_RANDOM_SECRET": password_pepper,
        "GENERATE_ANOTHER_RANDOM_SECRET": random_secret(),
        "GENERATE_A_FERNET_KEY": base64.urlsafe_b64encode(secrets.token_bytes(32)).decode("ascii"),
        "GENERATE_A_POSTGRES_PASSWORD": random_secret(36),
        "GENERATE_A_BOOTSTRAP_PASSWORD_HASH": password_hash,
    }
    for old, new in replacements.items():
        content = content.replace(old, new)
    ENV.write_text(content, encoding="utf-8")
    print("RIS local configuration created.")
    print("Local OTP preview and simulated payments are enabled for development only.")
    print("A separate Fernet key was generated for encrypted provider/router credentials.")
    print("A PostgreSQL password was generated for the Docker Compose deployment.")
    print("Do not commit backend/.env to GitHub.")


if __name__ == "__main__":
    main()
