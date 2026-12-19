"""Sign PDF service: Visual drawn/typed/image signatures + PKCS#12 cryptographic signing & verification."""

from __future__ import annotations

import base64
import datetime
import io
import shutil
import uuid
from pathlib import Path
from typing import Any

import pymupdf as fitz
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives.serialization import pkcs12
from cryptography.x509.oid import NameOID
from PIL import Image, ImageDraw, ImageFont
from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
from pyhanko.pdf_utils.reader import PdfFileReader
from pyhanko.sign import fields, signers
from pyhanko.sign.validation import validate_pdf_signature

from core.jobs import JobContext
from services.edit_page_ops import hex_to_rgb_float


def _resolve_signature_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = [
        Path(r"C:\Windows\Fonts\segoesc.ttf"),
        Path(r"C:\Windows\Fonts\georgiai.ttf"),
        Path(r"C:\Windows\Fonts\ariali.ttf"),
        Path(r"C:\Windows\Fonts\arial.ttf"),
    ]
    for p in candidates:
        if p.exists():
            return ImageFont.truetype(str(p), size)
    return ImageFont.load_default()


def _resolve_meta_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for p in (Path(r"C:\Windows\Fonts\arial.ttf"), Path(r"C:\Windows\Fonts\segoeui.ttf")):
        if p.exists():
            return ImageFont.truetype(str(p), size)
    return ImageFont.load_default()


def generate_self_signed_p12(
    output_p12_path: str,
    common_name: str,
    passphrase: str = "",
    email: str = "",
    organization: str = "DM PDF Editor",
    valid_days: int = 365,
) -> dict[str, Any]:
    """Generate a local self-signed RSA-2048 PKCS#12 (.p12) digital certificate."""
    clean_cn = (common_name or "").strip()
    if not clean_cn:
        raise ValueError("Common Name (Signer Name) is required.")

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)

    name_attrs = [
        x509.NameAttribute(NameOID.COMMON_NAME, clean_cn),
        x509.NameAttribute(NameOID.ORGANIZATION_NAME, organization or "DM PDF Editor"),
    ]
    if email and email.strip():
        name_attrs.append(x509.NameAttribute(NameOID.EMAIL_ADDRESS, email.strip()))
    subject = issuer = x509.Name(name_attrs)

    now = datetime.datetime.now(datetime.timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(issuer)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - datetime.timedelta(minutes=5))
        .not_valid_after(now + datetime.timedelta(days=max(1, int(valid_days))))
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .add_extension(
            x509.KeyUsage(
                digital_signature=True,
                content_commitment=True,
                key_encipherment=False,
                data_encipherment=False,
                key_agreement=False,
                key_cert_sign=False,
                crl_sign=False,
                encipher_only=False,
                decipher_only=False,
            ),
            critical=True,
        )
        .sign(key, hashes.SHA256())
    )

    enc_alg = (
        serialization.BestAvailableEncryption(passphrase.encode("utf-8"))
        if passphrase
        else serialization.NoEncryption()
    )
    p12_bytes = pkcs12.serialize_key_and_certificates(
        name=clean_cn.encode("utf-8"),
        key=key,
        cert=cert,
        cas=None,
        encryption_algorithm=enc_alg,
    )

    dest = Path(output_p12_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(p12_bytes)

    return {
        "p12_path": str(dest.resolve()),
        "common_name": clean_cn,
        "valid_days": valid_days,
    }


def verify_pdf_signatures(file_path: str) -> dict[str, Any]:
    """Verify embedded cryptographic CMS signatures inside a PDF offline."""
    path = Path(file_path)
    if not path.exists() or not path.is_file():
        raise FileNotFoundError(f"PDF file not found: {file_path}")

    signatures: list[dict[str, Any]] = []
    with path.open("rb") as fh:
        reader = PdfFileReader(fh, strict=False)
        for sig in reader.embedded_signatures:
            status = validate_pdf_signature(sig)
            subject = "Unknown Signer"
            try:
                if sig.signer_cert is not None:
                    subject = sig.signer_cert.subject.human_friendly
            except Exception:
                pass
            signatures.append(
                {
                    "field_name": str(sig.field_name),
                    "signer_subject": subject,
                    "intact": bool(status.intact),
                    "valid": bool(status.valid),
                    "summary": str(status.summary()),
                }
            )

    return {
        "signature_count": len(signatures),
        "signatures": signatures,
    }


def _build_visual_signature_png(
    visual_mode: str,
    signature_data_url: str | None,
    signature_image_path: str | None,
    typed_text: str,
    color_hex: str,
    include_stamp_meta: bool,
    signer_name: str,
) -> bytes | None:
    if visual_mode == "none":
        return None

    r_f, g_f, b_f = hex_to_rgb_float(color_hex, default=(0.12, 0.23, 0.54))
    ink_rgba = (int(r_f * 255), int(g_f * 255), int(b_f * 255), 255)

    sig_img: Image.Image
    if visual_mode == "draw":
        if not signature_data_url:
            raise ValueError("Draw a signature on the pad or switch signature mode.")
        b64 = signature_data_url.split(",", 1)[1] if "," in signature_data_url else signature_data_url
        with Image.open(io.BytesIO(base64.b64decode(b64))) as loaded:
            sig_img = loaded.convert("RGBA")
    elif visual_mode == "image":
        if not signature_image_path or not Path(signature_image_path).exists():
            raise FileNotFoundError("Select a valid PNG/JPG signature image.")
        with Image.open(signature_image_path) as loaded:
            sig_img = loaded.convert("RGBA")
    elif visual_mode == "type":
        clean_text = (typed_text or signer_name or "").strip()
        if not clean_text:
            raise ValueError("Enter your signature text.")
        sig_img = Image.new("RGBA", (720, 220), (255, 255, 255, 0))
        draw = ImageDraw.Draw(sig_img)
        font = _resolve_signature_font(92)
        draw.text((24, 52), clean_text, fill=ink_rgba, font=font)
        bbox = sig_img.getbbox()
        if bbox:
            pad = 16
            crop = (
                max(0, bbox[0] - pad),
                max(0, bbox[1] - pad),
                min(sig_img.width, bbox[2] + pad),
                min(sig_img.height, bbox[3] + pad),
            )
            sig_img = sig_img.crop(crop)
    else:
        raise ValueError(f"Unsupported visual_mode: '{visual_mode}'")

    if include_stamp_meta:
        target_w = max(560, sig_img.width + 40)
        footer_h = 56
        target_h = sig_img.height + footer_h + 24
        canvas = Image.new("RGBA", (target_w, target_h), (255, 255, 255, 215))
        draw = ImageDraw.Draw(canvas)
        draw.rounded_rectangle(
            [2, 2, target_w - 3, target_h - 3],
            radius=12,
            outline=(148, 163, 184, 190),
            width=2,
        )
        paste_x = (target_w - sig_img.width) // 2
        canvas.paste(sig_img, (paste_x, 12), sig_img)
        meta_font = _resolve_meta_font(22)
        date_str = datetime.date.today().isoformat()
        label = (
            f"Signed by {signer_name.strip()} • {date_str}"
            if signer_name.strip()
            else f"Digitally Signed • {date_str}"
        )
        draw.text((22, target_h - 40), label, fill=(51, 65, 85, 240), font=meta_font)
        sig_img = canvas

    buf = io.BytesIO()
    sig_img.save(buf, format="PNG")
    return buf.getvalue()


def sign_pdf_job(
    ctx: JobContext,
    file_path: str,
    output_path: str,
    page_number: int = 1,
    rect_norm: list[float] | None = None,
    visual_mode: str = "draw",
    signature_data_url: str | None = None,
    signature_image_path: str | None = None,
    typed_text: str = "",
    color_hex: str = "#1E3A8A",
    include_stamp_meta: bool = True,
    signer_name: str = "",
    reason: str = "Document Approval",
    location: str = "",
    pfx_path: str | None = None,
    pfx_passphrase: str = "",
    password: str | None = None,
) -> dict[str, Any]:
    """Apply a visual signature stamp and/or PKCS#12 cryptographic digital signature."""
    src_path = Path(file_path)
    if not src_path.exists() or not src_path.is_file():
        raise FileNotFoundError(f"PDF file not found: {file_path}")

    has_pfx = bool(pfx_path and str(pfx_path).strip())
    if visual_mode == "none" and not has_pfx:
        raise ValueError("Provide a visual signature or a PKCS#12 (.pfx/.p12) certificate.")

    box_norm = rect_norm or [0.58, 0.78, 0.92, 0.91]
    ctx.update_progress(15, "Preparing signature appearance...")
    visual_png = _build_visual_signature_png(
        visual_mode=visual_mode,
        signature_data_url=signature_data_url,
        signature_image_path=signature_image_path,
        typed_text=typed_text,
        color_hex=color_hex,
        include_stamp_meta=include_stamp_meta,
        signer_name=signer_name,
    )

    stage_visual = ctx.temp_dir / "stage_visual.pdf"
    doc = fitz.open(str(src_path))
    try:
        if doc.needs_pass and (not password or not doc.authenticate(password)):
            raise ValueError(f"Invalid or missing password for '{src_path.name}'.")
        if page_number < 1 or page_number > len(doc):
            raise ValueError(f"Page {page_number} out of bounds (1..{len(doc)}).")

        page = doc[page_number - 1]
        if page.rotation != 0:
            page.remove_rotation()
        pw, ph = float(page.rect.width), float(page.rect.height)
        nx0, ny0, nx1, ny1 = [float(v) for v in box_norm]
        fitz_rect = fitz.Rect(nx0 * pw, ny0 * ph, nx1 * pw, ny1 * ph)

        # Convert top-left origin rect to PDF bottom-left origin box for pyHanko
        pyhanko_box = (
            float(fitz_rect.x0),
            float(ph - fitz_rect.y1),
            float(fitz_rect.x1),
            float(ph - fitz_rect.y0),
        )

        if visual_png is not None:
            page.insert_image(fitz_rect, stream=visual_png, keep_proportion=True, overlay=True)

        doc.save(str(stage_visual), garbage=3, deflate=True)
    finally:
        doc.close()

    ctx.check_cancelled()
    stage_final = stage_visual
    field_name: str | None = None

    if has_pfx:
        cert_file = Path(str(pfx_path))
        if not cert_file.exists():
            raise FileNotFoundError(f"PKCS#12 certificate not found: {pfx_path}")
        ctx.update_progress(55, "Signing PDF cryptographically with PKCS#12 certificate...")
        pass_bytes = pfx_passphrase.encode("utf-8") if pfx_passphrase else None
        signer = signers.SimpleSigner.load_pkcs12(
            pfx_file=str(cert_file), passphrase=pass_bytes
        )
        field_name = f"DMSig_{uuid.uuid4().hex[:8]}"
        stage_signed = ctx.temp_dir / "stage_signed.pdf"

        with stage_visual.open("rb") as inf:
            writer = IncrementalPdfFileWriter(inf, strict=False)
            pdf_signer = signers.PdfSigner(
                signers.PdfSignatureMetadata(
                    field_name=field_name,
                    reason=reason.strip() or None,
                    location=location.strip() or None,
                    name=signer_name.strip() or None,
                ),
                signer=signer,
                new_field_spec=fields.SigFieldSpec(
                    sig_field_name=field_name,
                    on_page=page_number - 1,
                    box=pyhanko_box,
                ),
            )
            with stage_signed.open("wb") as outf:
                pdf_signer.sign_pdf(writer, output=outf)
        stage_final = stage_signed

    ctx.update_progress(92, "Finalizing signed PDF...")
    dest = Path(output_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(stage_final), str(dest))

    return {
        "output_path": str(dest.resolve()),
        "visual_applied": visual_png is not None,
        "cryptographic_signed": has_pfx,
        "field_name": field_name,
        "size_bytes": dest.stat().st_size,
    }
