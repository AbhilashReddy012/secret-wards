"""Authenticated AES-256-GCM encrypted staging vault for raw uploaded batches.

Design guarantees:
- Purely used by tools/live_monitor.py for Workflow A uploaded raw files so
  main.py stays 100% pure-stdlib and standalone offline.
- Key separation: NEVER reuses RAKSHA_SECRET. Generates or receives an isolated
  32-byte in-RAM master key and derives per-vault AES-256-GCM keys via HKDF-SHA256
  with a fresh 16-byte CSPRNG salt and run-scoped info/AAD binding.
- Fails closed whenever cryptography is unavailable or AEAD tag verification fails.
- Securely zeroes and unlinks ephemeral plaintext staging files on exit or error.
"""
from __future__ import annotations

import json
import os
import secrets
import shutil
from pathlib import Path

try:
    from cryptography.exceptions import InvalidTag
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from cryptography.hazmat.primitives.kdf.hkdf import HKDF
    CRYPTO_AVAILABLE = True
except ImportError:  # pragma: no cover - guarded fail-closed path
    InvalidTag = Exception  # type: ignore[assignment,misc]
    hashes = None  # type: ignore[assignment]
    AESGCM = None  # type: ignore[assignment]
    HKDF = None  # type: ignore[assignment]
    CRYPTO_AVAILABLE = False


_MAGIC = b"SWV1"
_SALT_LEN = 16
_NONCE_LEN = 12
_HEADER_LEN = len(_MAGIC) + _SALT_LEN + _NONCE_LEN
_MIN_VAULT_BYTES = _HEADER_LEN + 16  # 16-byte GCM authentication tag


class VaultError(RuntimeError):
    """Base error for encrypted staging vault failures."""


class VaultUnavailableError(VaultError):
    """Raised when AES-256-GCM / HKDF cryptographic primitives are unavailable."""


class VaultIntegrityError(VaultError):
    """Raised when ciphertext format, AAD binding, or GCM authentication fails."""


def _harden_mode(path: Path, *, is_dir: bool) -> None:
    if os.name != "posix":
        return
    try:
        os.chmod(path, 0o700 if is_dir else 0o600)
    except OSError:
        pass


def secure_wipe_file(path: Path) -> None:
    """Overwrite a plaintext file with zero bytes and unlink it."""
    try:
        if not path.is_file() or path.is_symlink():
            path.unlink(missing_ok=True)
            return
        size = path.stat().st_size
        if 0 < size <= 64 * 1024 * 1024:
            with path.open("r+b") as fh:
                chunk = b"\x00" * min(size, 65536)
                remaining = size
                while remaining > 0:
                    n = min(remaining, len(chunk))
                    fh.write(chunk[:n])
                    remaining -= n
                fh.flush()
                os.fsync(fh.fileno())
        path.unlink(missing_ok=True)
    except OSError:
        try:
            path.unlink(missing_ok=True)
        except OSError:
            pass


def secure_wipe_dir(target_dir: Path) -> None:
    """Overwrite and remove an entire ephemeral plaintext staging tree."""
    if not target_dir.exists():
        return
    for root, dirs, files in os.walk(target_dir, topdown=False, followlinks=False):
        root_path = Path(root)
        for name in files:
            secure_wipe_file(root_path / name)
        for name in dirs:
            d = root_path / name
            if d.is_symlink():
                d.unlink(missing_ok=True)
            else:
                try:
                    d.rmdir()
                except OSError:
                    pass
    shutil.rmtree(target_dir, ignore_errors=True)


class StagingVault:
    """In-memory-keyed AES-256-GCM staging vault with HKDF-SHA256 key derivation."""

    def __init__(self, master_secret: bytes | None = None) -> None:
        if master_secret is None:
            master_secret = secrets.token_bytes(32)
        if not isinstance(master_secret, (bytes, bytearray)) or len(master_secret) != 32:
            raise ValueError("master_secret must be exactly 32 bytes")
        # Reject accidental reuse of raw RAKSHA_SECRET material when caller passes it explicitly
        raksha_env = os.environ.get("RAKSHA_SECRET", "").encode("utf-8")
        if raksha_env and bytes(master_secret) == raksha_env:
            raise ValueError("Vault master secret must be isolated from RAKSHA_SECRET")
        self._master = bytes(master_secret)

    def _require_crypto(self) -> None:
        if not CRYPTO_AVAILABLE or AESGCM is None or HKDF is None or hashes is None:
            raise VaultUnavailableError(
                "cryptography AES-256-GCM/HKDF backend is required for encrypted upload staging."
            )

    def _derive_key(self, salt: bytes, run_id: str) -> bytes:
        self._require_crypto()
        info = b"secret-wards:staging-vault:aes-256-gcm:v1:" + run_id.encode("utf-8")
        hkdf = HKDF(
            algorithm=hashes.SHA256(),
            length=32,
            salt=salt,
            info=info,
        )
        return hkdf.derive(self._master)

    @staticmethod
    def _aad(run_id: str) -> bytes:
        return f"secret-wards:staging-vault:aad:v1:{run_id}".encode("utf-8")

    def seal_to_file(self, vault_path: Path, run_id: str, files: list[tuple[str, str]]) -> dict:
        """Encrypt staged [(rel_path, utf8_text), ...] into vault_path atomically."""
        self._require_crypto()
        salt = secrets.token_bytes(_SALT_LEN)
        nonce = secrets.token_bytes(_NONCE_LEN)
        key = self._derive_key(salt, run_id)
        payload = json.dumps(
            {"v": 1, "run_id": run_id, "files": [[r, c] for r, c in files]},
            ensure_ascii=False,
            separators=(",", ":"),
        ).encode("utf-8")
        ct = AESGCM(key).encrypt(nonce, payload, self._aad(run_id))

        vault_path.parent.mkdir(parents=True, exist_ok=True)
        _harden_mode(vault_path.parent, is_dir=True)
        tmp_path = vault_path.with_name(f".{vault_path.name}.{os.getpid()}.tmp")
        with tmp_path.open("wb") as fh:
            fh.write(_MAGIC + salt + nonce + ct)
            fh.flush()
            os.fsync(fh.fileno())
        _harden_mode(tmp_path, is_dir=False)
        os.replace(tmp_path, vault_path)
        _harden_mode(vault_path, is_dir=False)

        return {
            "cipher": "AES-256-GCM",
            "kdf": "HKDF-SHA256",
            "nonce_bytes": _NONCE_LEN,
            "salt_bytes": _SALT_LEN,
            "file_count": len(files),
        }

    def open_to_ephemeral_dir(self, vault_path: Path, run_id: str, dest_dir: Path) -> int:
        """Authenticate and decrypt vault_path into 0700 ephemeral dest_dir. Fails closed on tamper."""
        self._require_crypto()
        if not vault_path.is_file() or vault_path.is_symlink():
            raise VaultIntegrityError("Encrypted vault artifact is missing or unsafe.")
        blob = vault_path.read_bytes()
        if len(blob) < _MIN_VAULT_BYTES or blob[:len(_MAGIC)] != _MAGIC:
            raise VaultIntegrityError("Vault header or minimum length check failed.")

        salt = blob[len(_MAGIC):len(_MAGIC) + _SALT_LEN]
        nonce = blob[len(_MAGIC) + _SALT_LEN:_HEADER_LEN]
        ct = blob[_HEADER_LEN:]
        key = self._derive_key(salt, run_id)
        try:
            plaintext = AESGCM(key).decrypt(nonce, ct, self._aad(run_id))
            obj = json.loads(plaintext.decode("utf-8"))
        except Exception as exc:  # noqa: BLE001 - convert any InvalidTag/JSON error into fail-closed VaultIntegrityError
            raise VaultIntegrityError("Vault ciphertext authentication failed.") from exc

        if not isinstance(obj, dict) or obj.get("v") != 1 or obj.get("run_id") != run_id:
            raise VaultIntegrityError("Vault envelope metadata mismatch.")
        entries = obj.get("files")
        if not isinstance(entries, list):
            raise VaultIntegrityError("Vault file list is malformed.")

        if dest_dir.exists():
            secure_wipe_dir(dest_dir)
        dest_dir.mkdir(parents=True, exist_ok=True)
        _harden_mode(dest_dir, is_dir=True)
        root_res = dest_dir.resolve()

        written = 0
        try:
            for item in entries:
                if not isinstance(item, list) or len(item) != 2:
                    raise VaultIntegrityError("Malformed vault entry.")
                rel, content = item
                if not isinstance(rel, str) or not isinstance(content, str):
                    raise VaultIntegrityError("Malformed vault entry types.")
                target = (root_res / rel).resolve()
                if not target.is_relative_to(root_res) or target == root_res:
                    raise VaultIntegrityError("Unsafe destination path inside vault.")
                target.parent.mkdir(parents=True, exist_ok=True)
                _harden_mode(target.parent, is_dir=True)
                target.write_text(content, encoding="utf-8")
                _harden_mode(target, is_dir=False)
                written += 1
        except Exception:
            secure_wipe_dir(dest_dir)
            raise
        return written
