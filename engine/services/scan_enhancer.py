"""Scan to PDF service: Windows WIA hardware scanner, webcam capture, auto-deskew & cleanup."""

from __future__ import annotations

import base64
import gc
import io
import shutil
import sys
import uuid
from pathlib import Path
from typing import Any

import numpy as np
import pymupdf as fitz
from PIL import Image, ImageFilter, ImageOps

from core.jobs import JobContext

PAGE_SIZES_PT: dict[str, tuple[float, float]] = {
    "A4": (595.0, 842.0),
    "Letter": (612.0, 792.0),
}


def estimate_skew_angle(img: Image.Image) -> float:
    """Estimate text-line skew angle in degrees (-15..+15) immune to uneven lighting."""
    gray = img.convert("L")
    w, h = gray.size
    max_side = max(w, h)
    if max_side > 750:
        scale = 750.0 / float(max_side)
        gray = gray.resize(
            (max(32, int(w * scale)), max(32, int(h * scale))),
            Image.Resampling.BILINEAR,
        )

    blur = gray.filter(ImageFilter.GaussianBlur(radius=15))
    gray_arr = np.asarray(gray, dtype=np.int16)
    blur_arr = np.asarray(blur, dtype=np.int16)

    # Foreground ink mask via local background subtraction
    ink_mask = np.where((blur_arr - gray_arr) > 18, 255, 0).astype(np.uint8)
    if int(np.count_nonzero(ink_mask)) < 50:
        return 0.0

    ink_pil = Image.fromarray(ink_mask, mode="L")

    def _score(angle: float) -> float:
        rotated = ink_pil.rotate(
            angle, resample=Image.Resampling.BILINEAR, expand=False, fillcolor=0
        )
        arr = np.asarray(rotated, dtype=np.uint8)
        row_sums = np.sum(arr, axis=1, dtype=np.float64)
        return float(np.var(row_sums))

    coarse_angles = [float(a) for a in range(-15, 16, 1)]
    best_coarse = max(coarse_angles, key=_score)

    fine_angles = [round(best_coarse + (step * 0.15), 2) for step in range(-8, 9)]
    best_angle = max(fine_angles, key=_score)
    if abs(best_angle) < 0.25:
        return 0.0
    return round(float(best_angle), 2)


def auto_trim_dark_borders(img: Image.Image) -> Image.Image:
    """Trim dark outer table/scanner margins around a brighter paper document."""
    gray = img.convert("L")
    w, h = gray.size
    thumb_w = min(400, w)
    scale = float(thumb_w) / float(w)
    thumb_h = max(1, int(h * scale))
    small = gray.resize((thumb_w, thumb_h), Image.Resampling.BILINEAR)
    arr = np.asarray(small, dtype=np.uint8)

    bright_mask = arr > 110
    ys, xs = np.nonzero(bright_mask)
    if ys.size == 0 or xs.size == 0:
        return img

    y0, y1 = int(ys.min()), int(ys.max()) + 1
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    area_ratio = float((x1 - x0) * (y1 - y0)) / float(thumb_w * thumb_h)
    if area_ratio < 0.25 or area_ratio > 0.96:
        return img

    pad_x = max(2, int(w * 0.008))
    pad_y = max(2, int(h * 0.008))
    crop_box = (
        max(0, int(x0 / scale) - pad_x),
        max(0, int(y0 / scale) - pad_y),
        min(w, int(x1 / scale) + pad_x),
        min(h, int(y1 / scale) + pad_y),
    )
    if crop_box[2] - crop_box[0] < 40 or crop_box[3] - crop_box[1] < 40:
        return img
    return img.crop(crop_box)


def enhance_document_image(
    img: Image.Image,
    auto_deskew: bool = True,
    enhancement_mode: str = "magic_clean",
    auto_trim_borders: bool = False,
    rotation: int = 0,
) -> tuple[Image.Image, float]:
    """Enhance, deskew, and clean a scanned document or photo."""
    work = ImageOps.exif_transpose(img).convert("RGB")

    rot_norm = int(rotation) % 360
    if rot_norm in (90, 180, 270):
        work = work.rotate(-rot_norm, expand=True)

    if auto_trim_borders:
        work = auto_trim_dark_borders(work)

    detected_angle = 0.0
    if auto_deskew:
        detected_angle = estimate_skew_angle(work)
        if abs(detected_angle) >= 0.25:
            work = work.rotate(
                detected_angle,
                resample=Image.Resampling.BICUBIC,
                expand=True,
                fillcolor=(255, 255, 255),
            )

    if enhancement_mode == "original":
        return work, detected_angle

    w, h = work.size
    if enhancement_mode == "magic_clean":
        small_w = max(16, w // 8)
        small_h = max(16, h // 8)
        bg = (
            work.resize((small_w, small_h), Image.Resampling.BILINEAR)
            .filter(ImageFilter.GaussianBlur(radius=10))
            .resize((w, h), Image.Resampling.BILINEAR)
        )
        arr = np.asarray(work, dtype=np.float32)
        bg_arr = np.maximum(np.asarray(bg, dtype=np.float32), 32.0)
        norm = np.clip((arr / bg_arr) * 255.0, 0.0, 255.0)
        # Boost contrast and push clean paper highlights to pure white
        norm = np.clip((norm - 32.0) * (255.0 / 205.0), 0.0, 255.0)
        norm = np.where(norm > 224.0, 255.0, norm)
        return Image.fromarray(norm.astype(np.uint8), mode="RGB"), detected_angle

    if enhancement_mode == "grayscale":
        gray = work.convert("L")
        small_w = max(16, w // 8)
        small_h = max(16, h // 8)
        bg = (
            gray.resize((small_w, small_h), Image.Resampling.BILINEAR)
            .filter(ImageFilter.GaussianBlur(radius=10))
            .resize((w, h), Image.Resampling.BILINEAR)
        )
        arr = np.asarray(gray, dtype=np.float32)
        bg_arr = np.maximum(np.asarray(bg, dtype=np.float32), 32.0)
        norm = np.clip((arr / bg_arr) * 255.0, 0.0, 255.0)
        norm = np.clip((norm - 32.0) * (255.0 / 205.0), 0.0, 255.0)
        norm = np.where(norm > 224.0, 255.0, norm)
        return Image.fromarray(norm.astype(np.uint8), mode="L").convert("RGB"), detected_angle

    if enhancement_mode == "bw_high_contrast":
        gray = work.convert("L")
        blur = gray.filter(ImageFilter.GaussianBlur(radius=15))
        gray_arr = np.asarray(gray, dtype=np.int16)
        blur_arr = np.asarray(blur, dtype=np.int16)
        bw = np.where((blur_arr - gray_arr) > 14, 0, 255).astype(np.uint8)
        return Image.fromarray(bw, mode="L").convert("RGB"), detected_angle

    raise ValueError(f"Unknown enhancement mode: '{enhancement_mode}'")


def _encode_jpeg_data_url(img: Image.Image, quality: int = 84) -> str:
    buf = io.BytesIO()
    img.convert("RGB").save(buf, format="JPEG", quality=quality)
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/jpeg;base64,{b64}"


def generate_scan_preview(
    image_path: str,
    auto_deskew: bool = True,
    enhancement_mode: str = "magic_clean",
    auto_trim_borders: bool = False,
    rotation: int = 0,
) -> dict[str, Any]:
    """Generate fast side-by-side before/after preview data URLs for a scan page."""
    path = Path(image_path)
    if not path.exists() or not path.is_file():
        raise FileNotFoundError(f"Image file not found: {image_path}")

    with Image.open(path) as raw_img:
        orig = ImageOps.exif_transpose(raw_img).convert("RGB")
        if max(orig.size) > 1000:
            orig.thumbnail((1000, 1000), Image.Resampling.BILINEAR)

        rot_norm = int(rotation) % 360
        orig_rotated = orig.rotate(-rot_norm, expand=True) if rot_norm else orig

        enhanced, detected_angle = enhance_document_image(
            orig,
            auto_deskew=auto_deskew,
            enhancement_mode=enhancement_mode,
            auto_trim_borders=auto_trim_borders,
            rotation=rotation,
        )

        return {
            "original_data_url": _encode_jpeg_data_url(orig_rotated, quality=80),
            "enhanced_data_url": _encode_jpeg_data_url(enhanced, quality=84),
            "detected_skew_deg": detected_angle,
        }


def save_base64_capture(data_url: str, staging_dir: Path) -> dict[str, Any]:
    """Persist a webcam data URL capture into session staging storage."""
    if "," in data_url:
        _header, b64_payload = data_url.split(",", 1)
    else:
        b64_payload = data_url

    raw_bytes = base64.b64decode(b64_payload)
    staging_dir.mkdir(parents=True, exist_ok=True)
    out_path = staging_dir / f"webcam_{uuid.uuid4().hex[:10]}.png"
    with Image.open(io.BytesIO(raw_bytes)) as img:
        rgb = img.convert("RGB")
        rgb.save(out_path, format="PNG")
        w, h = rgb.size

    return {
        "file_path": str(out_path.resolve()),
        "file_name": out_path.name,
        "width": w,
        "height": h,
    }


def list_wia_scanners() -> dict[str, Any]:
    """Enumerate connected Windows Image Acquisition (WIA) scanners."""
    if sys.platform != "win32":
        return {"available": False, "scanners": [], "message": "WIA is Windows-only."}

    try:
        import pythoncom
        import win32com.client
    except ImportError:
        return {
            "available": False,
            "scanners": [],
            "message": "pywin32 is not installed for WIA scanning.",
        }

    def _enumerate() -> dict[str, Any]:
        manager = win32com.client.Dispatch("WIA.DeviceManager")
        infos = manager.DeviceInfos
        scanners: list[dict[str, str]] = []
        for idx in range(1, int(infos.Count) + 1):
            info = infos.Item(idx)
            # Type 1 == ScannerDeviceType
            if int(getattr(info, "Type", 0)) == 1:
                name = "Windows Scanner"
                try:
                    name = str(info.Properties("Name").Value)
                except Exception:
                    pass
                scanners.append({"device_id": str(info.DeviceID), "name": name})
        return {
            "available": True,
            "scanners": scanners,
            "message": (
                f"Found {len(scanners)} scanner(s)."
                if scanners
                else "No WIA hardware scanner connected."
            ),
        }

    pythoncom.CoInitialize()
    try:
        return _enumerate()
    except Exception as exc:
        return {
            "available": False,
            "scanners": [],
            "message": f"WIA unavailable: {exc}",
        }
    finally:
        # Release all local COM wrappers in _enumerate before CoUninitialize
        gc.collect()
        pythoncom.CoUninitialize()


def acquire_wia_scan(staging_dir: Path, device_id: str | None = None) -> dict[str, Any]:
    """Trigger Windows WIA scanner acquisition and save PNG into staging storage."""
    if sys.platform != "win32":
        return {"acquired": False, "message": "WIA scanning is only supported on Windows."}

    try:
        import pythoncom
        import win32com.client
    except ImportError:
        return {"acquired": False, "message": "pywin32 is not installed."}

    def _acquire() -> dict[str, Any]:
        dialog = win32com.client.Dispatch("WIA.CommonDialog")
        image_file = None

        if device_id:
            manager = win32com.client.Dispatch("WIA.DeviceManager")
            infos = manager.DeviceInfos
            for idx in range(1, int(infos.Count) + 1):
                info = infos.Item(idx)
                if str(info.DeviceID) == device_id:
                    device = info.Connect()
                    item = device.Items[1]
                    image_file = dialog.ShowTransfer(item)
                    break

        if image_file is None:
            # 1 = ScannerDeviceType
            image_file = dialog.ShowAcquireImage(1)

        if image_file is None:
            return {"acquired": False, "message": "Scan cancelled or no scanner selected."}

        raw_bytes = bytes(image_file.FileData.BinaryData)
        staging_dir.mkdir(parents=True, exist_ok=True)
        out_path = staging_dir / f"wia_scan_{uuid.uuid4().hex[:10]}.png"
        with Image.open(io.BytesIO(raw_bytes)) as img:
            rgb = img.convert("RGB")
            rgb.save(out_path, format="PNG")
            w, h = rgb.size

        return {
            "acquired": True,
            "file_path": str(out_path.resolve()),
            "file_name": out_path.name,
            "width": w,
            "height": h,
        }

    pythoncom.CoInitialize()
    try:
        return _acquire()
    except Exception as exc:
        return {"acquired": False, "message": f"Scanner acquisition stopped: {exc}"}
    finally:
        gc.collect()
        pythoncom.CoUninitialize()


def scan_to_pdf_job(
    ctx: JobContext,
    items: list[dict[str, Any]],
    output_path: str,
    page_size: str = "A4",
    margin_pt: float = 18.0,
    default_auto_deskew: bool = True,
    default_enhancement_mode: str = "magic_clean",
    default_auto_trim: bool = False,
    jpeg_quality: int = 88,
) -> dict[str, Any]:
    """Process scanned images (deskew + clean) and compile into a PDF."""
    if not items:
        raise ValueError("Add at least one scanned image or photo.")

    out_doc = fitz.open()
    detected_angles: list[float] = []

    try:
        total = len(items)
        for idx, item in enumerate(items):
            ctx.check_cancelled()
            img_path = Path(item["image_path"])
            if not img_path.exists():
                raise FileNotFoundError(f"Scan image not found: {img_path}")

            auto_deskew = (
                default_auto_deskew
                if item.get("auto_deskew") is None
                else bool(item["auto_deskew"])
            )
            enhancement_mode = item.get("enhancement_mode") or default_enhancement_mode
            auto_trim = (
                default_auto_trim
                if item.get("auto_trim_borders") is None
                else bool(item["auto_trim_borders"])
            )
            rotation = int(item.get("rotation", 0))

            with Image.open(img_path) as raw:
                enhanced, angle = enhance_document_image(
                    raw,
                    auto_deskew=auto_deskew,
                    enhancement_mode=enhancement_mode,
                    auto_trim_borders=auto_trim,
                    rotation=rotation,
                )
            detected_angles.append(angle)

            img_w, img_h = enhanced.size
            if page_size in PAGE_SIZES_PT:
                base_w, base_h = PAGE_SIZES_PT[page_size]
                if img_w > img_h:
                    page_w, page_h = max(base_w, base_h), min(base_w, base_h)
                else:
                    page_w, page_h = min(base_w, base_h), max(base_w, base_h)
            else:
                # Fit to image dimensions at 150 DPI
                page_w = max(72.0, (float(img_w) * 72.0) / 150.0 + margin_pt * 2)
                page_h = max(72.0, (float(img_h) * 72.0) / 150.0 + margin_pt * 2)

            page = out_doc.new_page(width=page_w, height=page_h)
            avail_w = max(20.0, page_w - margin_pt * 2)
            avail_h = max(20.0, page_h - margin_pt * 2)
            scale = min(avail_w / float(img_w), avail_h / float(img_h))
            draw_w = float(img_w) * scale
            draw_h = float(img_h) * scale
            x0 = (page_w - draw_w) / 2.0
            y0 = (page_h - draw_h) / 2.0
            target_rect = fitz.Rect(x0, y0, x0 + draw_w, y0 + draw_h)

            buf = io.BytesIO()
            enhanced.convert("RGB").save(buf, format="JPEG", quality=jpeg_quality)
            page.insert_image(target_rect, stream=buf.getvalue())

            pct = 10 + int(((idx + 1) / total) * 82)
            ctx.update_progress(pct, f"Processed scan {idx + 1} of {total}")

        dest = Path(output_path)
        dest.parent.mkdir(parents=True, exist_ok=True)
        staging = ctx.temp_dir / "scanned.pdf"
        out_doc.save(str(staging), garbage=3, deflate=True)
        shutil.move(str(staging), str(dest))

        return {
            "output_path": str(dest.resolve()),
            "page_count": len(out_doc),
            "detected_angles": detected_angles,
            "size_bytes": dest.stat().st_size,
        }
    finally:
        out_doc.close()
