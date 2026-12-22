"""SVG'yi mm cinsinden cizgilere cevirir (sol ust kose 0,0)."""
import io
import math
import re
import xml.etree.ElementTree as ET

from svgelements import SVG, Close, Image, Line, Move, Path, Shape, Text

MM = 25.4 / 96  # SVG pikseli -> mm
HATA = 0.06     # mm; egrilerde izin verilen sapma


class SvgHata(ValueError):
    """Kullaniciya gosterilecek, anlasilir hata."""


def _olcu_duzelt(veri):
    """En/boyu em, % gibi goreli birimle verilmis (ikon sitelerindeki) SVG'de olcuyu viewBox'tan alir."""
    kok = ET.fromstring(veri)
    kutu = re.split(r"[\s,]+", (kok.get("viewBox") or "").strip())
    if len(kutu) != 4:
        return veri
    stil = [p.split(":", 1) for p in (kok.get("style") or "").split(";") if ":" in p]
    stil = [(a.strip(), b.strip()) for a, b in stil]
    deger = {ad: dict(stil).get(ad, kok.get(ad) or "") for ad in ("width", "height")}
    if all(re.fullmatch(r"\s*\+?[\d.]+(e[+-]?\d+)?\s*(px|mm|cm|in|pt|pc)?\s*", v, re.I) for v in deger.values()):
        return veri
    kok.set("style", ";".join(f"{a}:{b}" for a, b in stil if a not in deger))
    kok.set("width", kutu[2])
    kok.set("height", kutu[3])
    return ET.tostring(kok)


def _duz(seg):
    if isinstance(seg, (Line, Close)):
        return [seg.end]
    try:
        boy = seg.length(error=1e-2) * MM
    except Exception:
        boy = 20
    n = max(4, min(400, int(math.ceil(boy / 0.4)))) if boy > 0.4 else 3
    return [seg.point(i / n) for i in range(1, n + 1)]


def _sade(p, hata):
    """Ramer-Douglas-Peucker, ozyinelemesiz."""
    if len(p) < 3:
        return p
    tut, yigin = {0, len(p) - 1}, [(0, len(p) - 1)]
    while yigin:
        a, b = yigin.pop()
        (ax, ay), (bx, by) = p[a], p[b]
        dx, dy = bx - ax, by - ay
        k = dx * dx + dy * dy
        en, yer = hata, None
        for i in range(a + 1, b):
            px, py = p[i]
            t = 0 if k == 0 else max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / k))
            d = math.hypot(px - ax - t * dx, py - ay - t * dy)
            if d > en:
                en, yer = d, i
        if yer is not None:
            tut.add(yer)
            yigin += [(a, yer), (yer, b)]
    return [p[i] for i in sorted(tut)]


def _gizli(e):
    v = e.values
    return v.get("display") == "none" or v.get("visibility") == "hidden"


def _renk(e):
    """Kalem rengi: once kenar, yoksa dolgu. Gorunmeyen ya da yalniz beyaz dolgulu sekil None."""
    k, d = e.stroke, e.fill
    if k is not None and k.value is not None:
        return k.hexrgb.lower()
    if d is None:
        return "#000000"  # SVG varsayilani siyah dolgu
    if d.value is None or d.hexrgb.lower() == "#ffffff":
        return None
    return d.hexrgb.lower()


def oku(veri):
    svg = SVG.parse(io.BytesIO(_olcu_duzelt(veri)), reify=True, ppi=96)
    cizgiler, renkler, atlanan = [], [], set()
    for e in svg.elements():
        if isinstance(e, Text):
            atlanan.add("yazı")
        elif isinstance(e, Image):
            atlanan.add("resim")
        if not isinstance(e, Shape) or _gizli(e):
            continue
        renk = _renk(e)
        if renk is None:
            continue
        yol = []
        for seg in Path(e).segments():
            if isinstance(seg, Move):
                if len(yol) > 1:
                    cizgiler.append(yol)
                yol = [(seg.end.x * MM, seg.end.y * MM)] if seg.end is not None else []
            else:
                if isinstance(seg, Close) and seg.end is None:
                    continue
                yol += [(q.x * MM, q.y * MM) for q in _duz(seg)]
        if len(yol) > 1:
            cizgiler.append(yol)
        renkler += [renk] * (len(cizgiler) - len(renkler))
    cizgiler = [_sade(c, HATA) for c in cizgiler]
    cizgiler = [[[round(x, 3), round(y, 3)] for x, y in c] for c in cizgiler]
    if not cizgiler:
        ek = " Dosyada yalnızca " + " ve ".join(sorted(atlanan)) + " var." if atlanan else ""
        raise SvgHata("Bu SVG'de çizilebilecek çizgi bulunamadı." + ek)
    return cizgiler, renkler, sorted(atlanan)
