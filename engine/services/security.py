"""PDF Security service: Probe encryption, Unlock PDF, and AES-256 Protect PDF."""

from __future__ import annotations

import shutil
from pathlib import Path
from typing import Any

import pikepdf

from core.jobs import JobContext


def _extract_permissions(pk: pikepdf.Pdf) -> dict[str, bool]:
    allow = pk.allow
    return {
        "print_lowres": bool(allow.print_lowres),
        "print_highres": bool(allow.print_highres),
        "copy_extract": bool(allow.extract),
        "modify_other": bool(allow.modify_other),
        "modify_annotation": bool(allow.modify_annotation),
        "modify_assembly": bool(allow.modify_assembly),
        "modify_form": bool(allow.modify_form),
        "accessibility": bool(allow.accessibility),
    }


def probe_pdf_security(
    file_path: str, password: str | None = None
) -> dict[str, Any]:
    """Safely inspect PDF encryption, open-password requirements, and permissions."""
    path = Path(file_path)
    if not path.exists() or not path.is_file():
        raise FileNotFoundError(f"PDF file not found: {file_path}")

    size_bytes = path.stat().st_size
    try:
        with pikepdf.open(str(path), password="") as pk:
            is_enc = bool(pk.is_encrypted)
            enc_bits = int(pk.encryption.bits) if is_enc else 0
            return {
                "file_name": path.name,
                "file_path": str(path.resolve()),
                "file_size_bytes": size_bytes,
                "is_encrypted": is_enc,
                "needs_open_password": False,
                "password_valid": True,
                "encryption_bits": enc_bits,
                "page_count": len(pk.pages),
                "permissions": _extract_permissions(pk),
            }
    except pikepdf.PasswordError:
        if password:
            try:
                with pikepdf.open(str(path), password=password) as pk:
                    return {
                        "file_name": path.name,
                        "file_path": str(path.resolve()),
                        "file_size_bytes": size_bytes,
                        "is_encrypted": True,
                        "needs_open_password": True,
                        "password_valid": True,
                        "encryption_bits": int(pk.encryption.bits)
                        if pk.is_encrypted
                        else 0,
                        "page_count": len(pk.pages),
                        "permissions": _extract_permissions(pk),
                    }
            except pikepdf.PasswordError:
                return {
                    "file_name": path.name,
                    "file_path": str(path.resolve()),
                    "file_size_bytes": size_bytes,
                    "is_encrypted": True,
                    "needs_open_password": True,
                    "password_valid": False,
                    "encryption_bits": 0,
                    "page_count": 0,
                    "permissions": {},
                }

        return {
            "file_name": path.name,
            "file_path": str(path.resolve()),
            "file_size_bytes": size_bytes,
            "is_encrypted": True,
            "needs_open_password": True,
            "password_valid": None,
            "encryption_bits": 0,
            "page_count": 0,
            "permissions": {},
        }


def unlock_pdf_job(
    ctx: JobContext,
    file_path: str,
    output_path: str,
    password: str | None = None,
) -> dict[str, Any]:
    """Decrypt an authorized PDF and strip usage restrictions."""
    path = Path(file_path)
    if not path.exists() or not path.is_file():
        raise FileNotFoundError(f"PDF file not found: {file_path}")

    ctx.update_progress(15, f"Authenticating {path.name}...")
    staging = ctx.temp_dir / "unlocked.pdf"

    try:
        with pikepdf.open(str(path), password=password or "") as pk:
            ctx.check_cancelled()
            was_encrypted = bool(pk.is_encrypted)
            page_count = len(pk.pages)
            ctx.update_progress(60, "Writing decrypted PDF...")
            pk.save(str(staging))
    except pikepdf.PasswordError as exc:
        raise ValueError("Incorrect password for encrypted PDF.") from exc

    ctx.update_progress(85, "Verifying decrypted PDF opens without restrictions...")
    with pikepdf.open(str(staging)) as verify_pk:
        if verify_pk.is_encrypted:
            raise RuntimeError("Failed to remove encryption from PDF.")

    dest = Path(output_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(staging), str(dest))

    return {
        "output_path": str(dest.resolve()),
        "was_encrypted": was_encrypted,
        "page_count": page_count,
        "size_bytes": dest.stat().st_size,
    }


def protect_pdf_job(
    ctx: JobContext,
    file_path: str,
    output_path: str,
    user_password: str = "",
    owner_password: str = "",
    allow_print: bool = True,
    allow_copy: bool = False,
    allow_modify: bool = False,
    allow_annotate: bool = True,
    encrypt_metadata: bool = True,
    source_password: str | None = None,
) -> dict[str, Any]:
    """Encrypt a PDF with AES-256 (R=6) passwords and granular permission flags."""
    if not (user_password or owner_password):
        raise ValueError(
            "Provide at least a Document Open Password or a Permissions Owner Password."
        )

    path = Path(file_path)
    if not path.exists() or not path.is_file():
        raise FileNotFoundError(f"PDF file not found: {file_path}")

    effective_owner = owner_password if owner_password else user_password
    ctx.update_progress(20, "Applying AES-256 encryption and permissions...")
    staging = ctx.temp_dir / "protected.pdf"

    try:
        with pikepdf.open(str(path), password=source_password or "") as pk:
            ctx.check_cancelled()
            page_count = len(pk.pages)
            perms = pikepdf.Permissions(
                accessibility=True,
                extract=allow_copy,
                modify_annotation=allow_annotate,
                modify_assembly=allow_modify,
                modify_form=allow_annotate,
                modify_other=allow_modify,
                print_lowres=allow_print,
                print_highres=allow_print,
            )
            enc = pikepdf.Encryption(
                owner=effective_owner,
                user=user_password,
                R=6,
                allow=perms,
                aes=True,
                metadata=encrypt_metadata,
            )
            pk.save(str(staging), encryption=enc)
    except pikepdf.PasswordError as exc:
        raise ValueError("Source PDF requires a valid open password.") from exc

    ctx.update_progress(90, "Finalizing encrypted PDF...")
    dest = Path(output_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(staging), str(dest))

    return {
        "output_path": str(dest.resolve()),
        "algorithm": "AES-256 (R=6)",
        "requires_open_password": bool(user_password),
        "has_owner_password": True,
        "page_count": page_count,
        "size_bytes": dest.stat().st_size,
    }
