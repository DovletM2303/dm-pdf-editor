"""ISO PDF/A-2b structural conversion, sRGB OutputIntent, font embedding, and self-check."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

import pikepdf
from fontTools.ttLib import TTFont
from pikepdf import Array, Dictionary, Name
from PIL import ImageCms

from core.jobs import JobContext

_FONT_DIR = Path(r"C:\Windows\Fonts")

_FONT_MAP: dict[str, str] = {
    "helvetica": "arial.ttf",
    "helvetica-bold": "arialbd.ttf",
    "helvetica-oblique": "ariali.ttf",
    "helvetica-boldoblique": "arialbi.ttf",
    "arial": "arial.ttf",
    "arialmt": "arial.ttf",
    "arial-bold": "arialbd.ttf",
    "arial-boldmt": "arialbd.ttf",
    "arial-italic": "ariali.ttf",
    "arial-italicmt": "ariali.ttf",
    "arial-bolditalic": "arialbi.ttf",
    "arial-bolditalicmt": "arialbi.ttf",
    "times-roman": "times.ttf",
    "times": "times.ttf",
    "times-bold": "timesbd.ttf",
    "times-italic": "timesi.ttf",
    "times-bolditalic": "timesbi.ttf",
    "timesnewroman": "times.ttf",
    "timesnewromanpsmt": "times.ttf",
    "timesnewromanps-boldmt": "timesbd.ttf",
    "timesnewromanps-italicmt": "timesi.ttf",
    "timesnewromanps-bolditalicmt": "timesbi.ttf",
    "courier": "cour.ttf",
    "courier-bold": "courbd.ttf",
    "courier-oblique": "couri.ttf",
    "courier-boldoblique": "courbi.ttf",
    "couriernew": "cour.ttf",
    "couriernewpsmt": "cour.ttf",
    "couriernewps-boldmt": "courbd.ttf",
    "couriernewps-italicmt": "couri.ttf",
    "couriernewps-bolditalicmt": "courbi.ttf",
}


def _strip_font_prefix(raw_name: str) -> str:
    clean = raw_name.lstrip("/")
    return re.sub(r"^[A-Z]{6}\+", "", clean).strip()


def _resolve_windows_ttf(base_font_name: str) -> Path | None:
    norm = _strip_font_prefix(base_font_name).lower().replace(" ", "")
    candidate_file = _FONT_MAP.get(norm)
    if not candidate_file:
        if "helvetica" in norm or "arial" in norm:
            bold = "bold" in norm or "black" in norm or "demi" in norm
            italic = "oblique" in norm or "italic" in norm
            candidate_file = (
                "arialbi.ttf" if (bold and italic) else "arialbd.ttf" if bold else "ariali.ttf" if italic else "arial.ttf"
            )
        elif "times" in norm:
            bold = "bold" in norm
            italic = "italic" in norm or "oblique" in norm
            candidate_file = (
                "timesbi.ttf" if (bold and italic) else "timesbd.ttf" if bold else "timesi.ttf" if italic else "times.ttf"
            )
        elif "courier" in norm:
            bold = "bold" in norm
            italic = "oblique" in norm or "italic" in norm
            candidate_file = (
                "courbi.ttf" if (bold and italic) else "courbd.ttf" if bold else "couri.ttf" if italic else "cour.ttf"
            )

    if not candidate_file:
        return None
    path = _FONT_DIR / candidate_file
    return path if path.exists() and path.is_file() else None


def _is_js_action(action_obj: Any) -> bool:
    if not isinstance(action_obj, Dictionary):
        return False
    return action_obj.get(Name.S) == Name.JavaScript or Name.JS in action_obj


def _iter_resource_fonts(
    resources: Any,
    visited_xobjects: set[tuple[int, int]],
):
    """Yield (font_key, font_dict) from a Resources dict and nested Form XObjects."""
    if not isinstance(resources, Dictionary):
        return
    fonts = resources.get(Name.Font)
    if isinstance(fonts, Dictionary):
        for k, v in fonts.items():
            if isinstance(v, Dictionary):
                yield str(k), v

    xobjects = resources.get(Name.XObject)
    if isinstance(xobjects, Dictionary):
        for _k, xobj in xobjects.items():
            if not hasattr(xobj, "objgen"):
                continue
            og = xobj.objgen
            if og in visited_xobjects:
                continue
            visited_xobjects.add(og)
            if isinstance(xobj, pikepdf.Stream) and xobj.get(Name.Subtype) == Name.Form:
                yield from _iter_resource_fonts(xobj.get(Name.Resources), visited_xobjects)


def _embed_ttf_into_font_dict(
    pdf: pikepdf.Pdf,
    font_dict: Dictionary,
    ttf_path: Path,
    font_cache: dict[Path, dict[str, Any]],
    warnings: list[str],
) -> bool:
    """Embed a licensed Windows TrueType font into a simple PDF font dictionary."""
    cached = font_cache.get(ttf_path)
    if cached is None:
        tt = TTFont(str(ttf_path))
        try:
            os2 = tt["OS/2"] if "OS/2" in tt else None
            fs_type = int(getattr(os2, "fsType", 0) or 0)
            if fs_type & 0x0002:
                warnings.append(
                    f"Skipped embedding '{ttf_path.name}' due to restricted OS/2 fsType license."
                )
                return False

            ttf_bytes = ttf_path.read_bytes()
            font_stream = pdf.make_stream(ttf_bytes)
            font_stream[Name.Length1] = len(ttf_bytes)

            head = tt["head"]
            hhea = tt["hhea"]
            post = tt["post"] if "post" in tt else None
            units = float(head.unitsPerEm or 1000)
            scale = 1000.0 / units

            ps_name = ""
            if "name" in tt:
                ps_name = tt["name"].getDebugName(6) or ""
            ps_name = re.sub(r"\s+", "", ps_name) or ttf_path.stem

            bbox = [
                int(round(head.xMin * scale)),
                int(round(head.yMin * scale)),
                int(round(head.xMax * scale)),
                int(round(head.yMax * scale)),
            ]
            italic_angle = float(getattr(post, "italicAngle", 0.0) or 0.0)
            ascent = int(round(hhea.ascent * scale))
            descent = int(round(hhea.descent * scale))
            raw_cap = getattr(os2, "sCapHeight", 0) if os2 else 0
            cap_height = int(round((raw_cap or int(round(units * 0.7))) * scale))

            cmap = tt.getBestCmap() or {}
            hmtx = tt["hmtx"].metrics
            sp_glyph = cmap.get(ord(" "))
            default_w = int(round(hmtx[sp_glyph][0] * scale)) if sp_glyph in hmtx else 278

            widths: list[int] = []
            for code in range(32, 256):
                ch = bytes([code]).decode("cp1252", errors="replace")
                w = default_w
                if len(ch) == 1 and ch != "\ufffd":
                    g_name = cmap.get(ord(ch))
                    if g_name and g_name in hmtx:
                        w = int(round(hmtx[g_name][0] * scale))
                widths.append(w)

            cached = {
                "ps_name": ps_name,
                "font_stream": font_stream,
                "bbox": bbox,
                "italic_angle": italic_angle,
                "ascent": ascent,
                "descent": descent,
                "cap_height": cap_height,
                "widths": widths,
            }
            font_cache[ttf_path] = cached
        finally:
            tt.close()

    ps_name = cached["ps_name"]
    descriptor = Dictionary(
        Type=Name.FontDescriptor,
        FontName=Name(f"/{ps_name}"),
        Flags=32,
        FontBBox=Array(cached["bbox"]),
        ItalicAngle=cached["italic_angle"],
        Ascent=cached["ascent"],
        Descent=cached["descent"],
        CapHeight=cached["cap_height"],
        StemV=80,
        FontFile2=cached["font_stream"],
    )

    font_dict[Name.Subtype] = Name.TrueType
    font_dict[Name.BaseFont] = Name(f"/{ps_name}")
    font_dict[Name.FirstChar] = 32
    font_dict[Name.LastChar] = 255
    font_dict[Name.Widths] = Array(list(cached["widths"]))
    font_dict[Name.FontDescriptor] = pdf.make_indirect(descriptor)

    existing_enc = font_dict.get(Name.Encoding)
    if not isinstance(existing_enc, Dictionary):
        font_dict[Name.Encoding] = Name.WinAnsiEncoding
    return True


def _run_self_checks(out_path: Path) -> list[dict[str, Any]]:
    """Re-open saved PDF/A output with pikepdf and run structural compliance checks."""
    checks: list[dict[str, Any]] = []
    with pikepdf.open(str(out_path)) as pdf:
        # 1. Encryption absent
        checks.append(
            {
                "check": "Encryption absent",
                "passed": not pdf.is_encrypted,
                "detail": "Document is unencrypted." if not pdf.is_encrypted else "Encryption still present.",
            }
        )

        # 2. OutputIntent GTS_PDFA1
        intents = pdf.Root.get(Name.OutputIntents)
        has_intent = False
        if isinstance(intents, Array) and len(intents) > 0:
            first = intents[0]
            if isinstance(first, Dictionary) and first.get(Name.S) == Name.GTS_PDFA1:
                has_intent = Name.DestOutputProfile in first
        checks.append(
            {
                "check": "sRGB OutputIntent (GTS_PDFA1)",
                "passed": has_intent,
                "detail": "Embedded sRGB IEC61966-2.1 ICC OutputIntent." if has_intent else "Missing GTS_PDFA1 OutputIntent.",
            }
        )

        # 3. XMP pdfaid part 2 conformance B
        with pdf.open_metadata(set_pikepdf_as_editor=False) as meta:
            part = str(meta.get("pdfaid:part", "")).strip()
            conf = str(meta.get("pdfaid:conformance", "")).strip().upper()
        xmp_ok = part == "2" and conf == "B"
        checks.append(
            {
                "check": "XMP PDF/A-2b Identification",
                "passed": xmp_ok,
                "detail": f"pdfaid:part={part or '-'}, conformance={conf or '-'}",
            }
        )

        # 4. No JavaScript / EmbeddedFiles
        forbidden_hits: list[str] = []
        names = pdf.Root.get(Name.Names)
        if isinstance(names, Dictionary):
            if Name.JavaScript in names:
                forbidden_hits.append("Names.JavaScript")
            if Name.EmbeddedFiles in names:
                forbidden_hits.append("Names.EmbeddedFiles")
        if _is_js_action(pdf.Root.get(Name.OpenAction)):
            forbidden_hits.append("Root.OpenAction(JS)")
        if Name.AA in pdf.Root:
            forbidden_hits.append("Root.AA")
        checks.append(
            {
                "check": "No JavaScript or EmbeddedFiles",
                "passed": len(forbidden_hits) == 0,
                "detail": "Clean." if not forbidden_hits else f"Found: {', '.join(forbidden_hits)}",
            }
        )

        # 5. All fonts embedded
        unembedded: list[str] = []
        visited_xobj: set[tuple[int, int]] = set()
        for idx, page in enumerate(pdf.pages, start=1):
            for _key, fdict in _iter_resource_fonts(page.get(Name.Resources), visited_xobj):
                subtype = str(fdict.get(Name.Subtype, ""))
                if subtype == "/Type3":
                    continue
                fd = fdict.get(Name.FontDescriptor)
                if subtype == "/Type0":
                    desc_arr = fdict.get(Name.DescendantFonts)
                    if isinstance(desc_arr, Array) and len(desc_arr) > 0 and isinstance(desc_arr[0], Dictionary):
                        fd = desc_arr[0].get(Name.FontDescriptor)
                has_stream = isinstance(fd, Dictionary) and (
                    Name.FontFile in fd or Name.FontFile2 in fd or Name.FontFile3 in fd
                )
                if not has_stream:
                    bname = str(fdict.get(Name.BaseFont, "Unknown"))
                    unembedded.append(f"p.{idx}:{bname}")
        checks.append(
            {
                "check": "All Fonts Embedded",
                "passed": len(unembedded) == 0,
                "detail": "All font streams embedded." if not unembedded else f"Unembedded: {', '.join(unembedded[:8])}",
            }
        )

        # 6. All annotations have Print flag
        bad_annots: list[str] = []
        for idx, page in enumerate(pdf.pages, start=1):
            annots = page.get(Name.Annots)
            if not isinstance(annots, Array):
                continue
            for annot in annots:
                if not isinstance(annot, Dictionary):
                    continue
                if annot.get(Name.Subtype) == Name.Popup:
                    continue
                f_val = int(annot.get(Name.F, 0))
                if not (f_val & 4):
                    bad_annots.append(f"p.{idx}:{annot.get(Name.Subtype, 'Annot')}")
        checks.append(
            {
                "check": "Annotations Print Flag Set",
                "passed": len(bad_annots) == 0,
                "detail": "All non-popup annotations flagged Print." if not bad_annots else f"Missing Print flag: {', '.join(bad_annots[:6])}",
            }
        )

    return checks


def pdf_to_pdfa_job(
    ctx: JobContext,
    *,
    file_path: str,
    output_path: str,
    embed_missing_fonts: bool = True,
    password: str | None = None,
) -> dict[str, Any]:
    """Convert a PDF into ISO PDF/A-2b structure with sRGB ICC, XMP, and embedded fonts."""
    src = Path(file_path)
    if not src.exists() or not src.is_file():
        raise FileNotFoundError(f"PDF file not found: {file_path}")

    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    ctx.update_progress(10, "Opening PDF for PDF/A-2b conversion...")

    try:
        pdf = pikepdf.open(str(src), password=password or "")
    except pikepdf.PasswordError as exc:
        raise ValueError(f"Invalid or missing password for '{src.name}'.") from exc

    warnings: list[str] = []
    fonts_embedded = 0
    font_cache: dict[Path, dict[str, Any]] = {}
    processed_fonts: set[tuple[int, int]] = set()
    visited_xobjects: set[tuple[int, int]] = set()

    try:
        # 1. Strip forbidden interactive/script structures
        ctx.update_progress(25, "Stripping JavaScript, embedded files, and dynamic actions...")
        names = pdf.Root.get(Name.Names)
        if isinstance(names, Dictionary):
            if Name.JavaScript in names:
                del names[Name.JavaScript]
                warnings.append("Removed document JavaScript name tree.")
            if Name.EmbeddedFiles in names:
                del names[Name.EmbeddedFiles]
                warnings.append("Removed non-archival EmbeddedFiles attachments.")
        if _is_js_action(pdf.Root.get(Name.OpenAction)):
            del pdf.Root[Name.OpenAction]
        if Name.AA in pdf.Root:
            del pdf.Root[Name.AA]
        if Name.NeedsRendering in pdf.Root:
            del pdf.Root[Name.NeedsRendering]
        acro = pdf.Root.get(Name.AcroForm)
        if isinstance(acro, Dictionary) and Name.XFA in acro:
            del acro[Name.XFA]
            warnings.append("Removed XFA dynamic form stream.")

        # 2. Pages: clean annotations & embed missing fonts
        total_pages = len(pdf.pages)
        for p_idx, page in enumerate(pdf.pages, start=1):
            ctx.update_progress(
                int((p_idx - 1) / max(1, total_pages) * 45) + 30,
                f"Processing page {p_idx}/{total_pages}...",
            )
            if Name.AA in page:
                del page[Name.AA]

            annots = page.get(Name.Annots)
            if isinstance(annots, Array):
                for annot in annots:
                    if not isinstance(annot, Dictionary):
                        continue
                    if Name.AA in annot:
                        del annot[Name.AA]
                    if _is_js_action(annot.get(Name.A)):
                        del annot[Name.A]
                    if annot.get(Name.Subtype) != Name.Popup:
                        cur_f = int(annot.get(Name.F, 0))
                        annot[Name.F] = (cur_f | 4) & ~(1 | 2 | 32)

            if embed_missing_fonts:
                for _fkey, fdict in _iter_resource_fonts(page.get(Name.Resources), visited_xobjects):
                    og = getattr(fdict, "objgen", (0, 0))
                    if og != (0, 0):
                        if og in processed_fonts:
                            continue
                        processed_fonts.add(og)

                    subtype = fdict.get(Name.Subtype)
                    if subtype in (Name.Type1, Name.TrueType, Name.MMType1):
                        fd = fdict.get(Name.FontDescriptor)
                        already_embedded = isinstance(fd, Dictionary) and (
                            Name.FontFile in fd or Name.FontFile2 in fd or Name.FontFile3 in fd
                        )
                        if already_embedded:
                            continue

                        base_name = str(fdict.get(Name.BaseFont, ""))
                        ttf_path = _resolve_windows_ttf(base_name)
                        if ttf_path is None:
                            warnings.append(
                                f"Page {p_idx}: no local TrueType replacement for unembedded font '{base_name}'."
                            )
                            continue
                        if _embed_ttf_into_font_dict(pdf, fdict, ttf_path, font_cache, warnings):
                            fonts_embedded += 1
                    elif subtype in (Name.Type0, Name.Type3):
                        fd = fdict.get(Name.FontDescriptor)
                        if subtype == Name.Type0:
                            desc_arr = fdict.get(Name.DescendantFonts)
                            if isinstance(desc_arr, Array) and len(desc_arr) > 0 and isinstance(desc_arr[0], Dictionary):
                                fd = desc_arr[0].get(Name.FontDescriptor)
                        has_stream = isinstance(fd, Dictionary) and (
                            Name.FontFile in fd or Name.FontFile2 in fd or Name.FontFile3 in fd
                        )
                        if not has_stream and subtype != Name.Type3:
                            warnings.append(
                                f"Page {p_idx}: composite font '{fdict.get(Name.BaseFont, 'Type0')}' has no embedded font program."
                            )

        # 3. Embed sRGB OutputIntent
        ctx.update_progress(82, "Embedding sRGB IEC61966-2.1 OutputIntent & XMP metadata...")
        icc_bytes = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
        icc_stream = pdf.make_stream(icc_bytes)
        icc_stream[Name.N] = 3
        intent_dict = Dictionary(
            Type=Name.OutputIntent,
            S=Name.GTS_PDFA1,
            OutputConditionIdentifier="sRGB IEC61966-2.1",
            Info="sRGB IEC61966-2.1",
            DestOutputProfile=icc_stream,
        )
        pdf.Root[Name.OutputIntents] = Array([pdf.make_indirect(intent_dict)])

        # 4. Write PDF/A-2b XMP identification
        with pdf.open_metadata(set_pikepdf_as_editor=False) as meta:
            meta.load_from_docinfo(pdf.docinfo)
            meta["pdfaid:part"] = "2"
            meta["pdfaid:conformance"] = "B"
            meta["xmp:CreatorTool"] = "DM PDF Editor"

        ctx.update_progress(92, "Saving PDF/A-2b document...")
        pdf.save(
            str(out),
            fix_metadata_version=True,
            object_stream_mode=pikepdf.ObjectStreamMode.generate,
        )
    finally:
        pdf.close()

    ctx.update_progress(96, "Running structural PDF/A-2b self-check...")
    checks = _run_self_checks(out)
    fully_compliant = all(c["passed"] for c in checks)

    ctx.update_progress(100, "PDF to PDF/A-2b completed.")
    return {
        "output_path": str(out),
        "compliance_checks": checks,
        "fonts_embedded": fonts_embedded,
        "warnings": warnings,
        "fully_compliant": fully_compliant,
        "output_bytes": out.stat().st_size,
    }
