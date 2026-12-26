"""Plotter cizim uygulamasi. Dell'de calisir, yaziciyla Pi'deki OctoPrint uzerinden konusur."""
import json
import os
import re
import threading
import time
import uuid
from pathlib import Path

import requests
from flask import Flask, Response, jsonify, render_template, request

import gcode
import svg_oku

KOK = Path(__file__).resolve().parent
VERI = Path(os.environ.get("PLOTTER_VERI", KOK / "veri"))
CIZIMLER = VERI / "cizimler"
CIZIMLER.mkdir(parents=True, exist_ok=True)
AYAR_DOSYA = VERI / "ayarlar.json"

OCTO = os.environ.get("OCTOPRINT_URL", "http://192.168.1.31:5001").rstrip("/")
ANAHTAR = os.environ.get("OCTOPRINT_API_KEY", "")

# ad: (varsayilan, en az, en cok)
AYARLAR = {
    "z_ofset": (0.3, 0, 2), "z_ust": (2, 0.5, 20),
    "hiz_ciz": (1200, 60, 6000), "hiz_gez": (3000, 60, 9000), "hiz_z": (900, 60, 1200),
}

KALEMLER = [("#1b1b1f", "Siyah"), ("#1f4fd1", "Mavi"), ("#4aa3e0", "Açık mavi"), ("#d3302c", "Kırmızı"),
            ("#e8792b", "Turuncu"), ("#dfb312", "Sarı"), ("#2f9a4b", "Yeşil"), ("#7b3fb5", "Mor"),
            ("#dd5a9c", "Pembe"), ("#7a4b2a", "Kahverengi")]
KOSELER = ("x0", "y0", "x1", "y1")
ILK_PROFIL = {"x0": 39, "y0": 26.8, "x1": 199, "y1": 206.8}

TABLA = 235

# Kalemin son gonderilen [x, y] yeri. X/Y sifirlanmadan ya da cizimden sonra bilinmez (None).
konum = None
KAGIT_KALK = 50  # mm; "Kagidi alacagim" kalemi bu kadar kaldirir
yukselme = 0  # o dugmeyle cikilan ve henuz inilmeyen mm; ust uste basilip Z sonuna dayanmasin
kilit = threading.Lock()

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 64 * 1024 * 1024
app.json.ensure_ascii = False


ADLAR = {"z_ofset": "Z ofseti", "z_ust": "Kalem havada Z", "hiz_ciz": "Çizim hızı",
         "hiz_gez": "Boşta hız", "hiz_z": "Z hızı"}


class Hata(Exception):
    def __init__(self, mesaj, kod=400):
        super().__init__(mesaj)
        self.kod = kod


@app.errorhandler(Hata)
def _hata(e):
    return jsonify(hata=str(e)), e.kod


@app.errorhandler(ValueError)
def _deger(e):
    return jsonify(hata=str(e)), 400


@app.errorhandler(413)
def _buyuk(e):
    return jsonify(hata="Dosya çok büyük (en fazla 64 MB)."), 413


def govde():
    d = request.get_json()
    if not isinstance(d, dict):
        raise Hata("Geçersiz istek.")
    return d


def yaz(dosya, veri):
    gecici = dosya.with_suffix(".tmp")
    gecici.write_text(json.dumps(veri, ensure_ascii=False), encoding="utf-8")
    gecici.replace(dosya)


def ayarlar():
    """Hiz/Z ayarlari, kagit profilleri ve secili profilin koseleri."""
    a = {k: v[0] for k, v in AYARLAR.items()}
    d = json.loads(AYAR_DOSYA.read_text("utf-8")) if AYAR_DOSYA.exists() else {}
    a.update({k: v for k, v in d.items() if k in a})
    a["profiller"] = d.get("profiller")
    if not a["profiller"]:
        # Ilk surumun ayar dosyasinda koseler dogrudan duruyordu
        ilk = {k: d.get(k, ILK_PROFIL[k]) for k in KOSELER}
        ad = f"{ilk['x1'] - ilk['x0']:g} × {ilk['y1'] - ilk['y0']:g} mm"
        a["profiller"] = {ad: ilk}
    a["kalemler"] = d.get("kalemler") or [{"id": r, "ad": ad, "renk": r, "uc": 0.4} for r, ad in KALEMLER]
    a["profil"] = d.get("profil")
    if a["profil"] not in a["profiller"]:
        a["profil"] = next(iter(a["profiller"]))
    a.update(a["profiller"][a["profil"]])
    return a


def ayar_yaz(a):
    yaz(AYAR_DOSYA, {k: v for k, v in a.items() if k not in KOSELER})
    return jsonify(ayarlar())


def aralik(ad, v, az, cok):
    try:
        v = float(v)
    except (TypeError, ValueError):
        raise Hata("Ayarlarda sayı olmayan bir değer var.")
    if not az <= v <= cok:
        raise Hata(f"{ad} {az:g} ile {cok:g} arasında olmalı.".replace(".", ",", str(az).count(".") if az % 1 else 0))
    return v


def octo(yontem, yol, **kw):
    if not ANAHTAR:
        raise Hata("OctoPrint anahtarı girilmemiş (OCTOPRINT_API_KEY).", 503)
    try:
        r = requests.request(yontem, OCTO + yol, headers={"X-Api-Key": ANAHTAR},
                             timeout=kw.pop("timeout", 8), **kw)
    except requests.RequestException:
        raise Hata("Pi'deki OctoPrint'e ulaşılamıyor.", 502)
    if r.status_code in (401, 403):
        raise Hata("OctoPrint anahtarı kabul etmedi.", 502)
    if r.status_code == 409:
        raise Hata("Plotter şu an buna uygun değil (bağlı değil ya da çizim sürüyor).", 409)
    if not r.ok:
        raise Hata(f"OctoPrint hata verdi ({r.status_code}).", 502)
    return r.json() if r.content else {}


def durum_bayrak():
    d = octo("GET", "/api/job")
    metin = d.get("state") or ""
    if metin.startswith(("Printing", "Starting", "Resuming")):
        kod = "ciziyor"
    elif metin.startswith("Pausing"):
        kod = "duruyor"
    elif metin.startswith("Paused"):
        kod = "duraklatildi"
    elif metin.startswith(("Cancelling", "Finishing")):
        kod = "bitiyor"
    elif metin.startswith("Operational"):
        kod = "hazir"
    else:
        kod = "bagli_degil"
    return kod, d


def bosta_olmali():
    kod, _ = durum_bayrak()
    if kod == "bagli_degil":
        raise Hata("Plotter bağlı değil. Önce Bağlan'a bas.", 409)
    if kod != "hazir":
        raise Hata("Çizim sürerken bu yapılamaz.", 409)


def komut(*satirlar):
    octo("POST", "/api/printer/command", json={"commands": list(satirlar)})


@app.get("/")
def sayfa():
    return render_template("index.html")


@app.get("/api/ayarlar")
def ayar_ver():
    return jsonify(ayarlar())


@app.post("/api/ayarlar")
def ayar_kaydet():
    a = ayarlar()
    for k, v in govde().items():
        if k not in AYARLAR:
            continue
        a[k] = aralik(ADLAR[k], v, *AYARLAR[k][1:])
    return ayar_yaz(a)


@app.post("/api/kalemler")
def kalem_kaydet():
    liste, kimlikler, adlar = [], set(), set()
    for k in govde().get("kalemler") or []:
        kimlik, renk, ad = str(k.get("id")), str(k.get("renk")), str(k.get("ad") or "").strip()[:30]
        if not re.fullmatch(r"#[0-9a-f]{6}(-\d{1,3})?", kimlik) or renk != kimlik[:7] or kimlik in kimlikler:
            raise Hata("Geçersiz kalem.")
        if not ad:
            raise Hata("Kaleme bir ad ver.")
        if ad.casefold() in adlar:
            raise Hata(f"“{ad}” adında başka bir kalem var.")
        kimlikler.add(kimlik)
        adlar.add(ad.casefold())
        liste.append({"id": kimlik, "ad": ad, "renk": renk, "uc": aralik("Uç kalınlığı", k.get("uc"), 0.1, 5)})
    if not {r for r, _ in KALEMLER} <= kimlikler:
        raise Hata("Hazır kalemler silinemez.")
    a = ayarlar()
    a["kalemler"] = liste
    return ayar_yaz(a)


@app.post("/api/profil")
def profil_kaydet():
    """Yeni kagit ekler ya da ayni adlisini gunceller, sonra onu secer."""
    d, a = govde(), ayarlar()
    ad = str(d.get("ad") or "").strip()[:40]
    if not ad:
        raise Hata("Kâğıda bir ad ver.")
    x0, y0 = aralik("Sol ön köşe X", d.get("x0"), 0, 235), aralik("Sol ön köşe Y", d.get("y0"), 0, 235)
    en, boy = aralik("Kâğıdın eni", d.get("en"), 10, 235), aralik("Kâğıdın boyu", d.get("boy"), 10, 235)
    if x0 + en > 235 or y0 + boy > 235:
        raise Hata("Kâğıt bu konumda tablanın dışına taşıyor (en fazla X 235, Y 235).")
    a["profiller"][ad] = {"x0": x0, "y0": y0, "x1": round(x0 + en, 3), "y1": round(y0 + boy, 3)}
    a["profil"] = ad
    return ayar_yaz(a)


@app.post("/api/profil/sec")
def profil_sec():
    a, ad = ayarlar(), govde().get("ad")
    if ad not in a["profiller"]:
        raise Hata("Bu kâğıt bulunamadı.", 404)
    a["profil"] = ad
    return ayar_yaz(a)


@app.post("/api/profil/sil")
def profil_sil():
    a, ad = ayarlar(), govde().get("ad")
    if len(a["profiller"]) < 2:
        raise Hata("Son kâğıt silinemez.")
    a["profiller"].pop(ad, None)
    return ayar_yaz(a)


@app.post("/api/svg")
def svg():
    f = request.files.get("dosya")
    if not f:
        raise Hata("Dosya gelmedi.")
    try:
        cizgiler, renkler, atlanan = svg_oku.oku(f.read())
    except svg_oku.SvgHata:
        raise
    except Exception:
        app.logger.exception("SVG okunamadi")
        raise Hata("Bu dosya SVG olarak okunamadı. Dosya bozuk ya da desteklenmeyen bir özellik içeriyor olabilir.")
    return jsonify(cizgiler=cizgiler, renkler=renkler, atlanan=atlanan)


def cizim_yolu(kimlik):
    if not re.fullmatch(r"[0-9a-f]{12}", kimlik):
        raise Hata("Çizim bulunamadı.", 404)
    return CIZIMLER / f"{kimlik}.json"


@app.get("/api/cizimler")
def cizim_liste():
    liste = []
    for d in CIZIMLER.glob("*.json"):
        v = json.loads(d.read_text("utf-8"))
        liste.append({"id": d.stem, "ad": v["ad"], "tarih": v["tarih"]})
    return jsonify(sorted(liste, key=lambda v: -v["tarih"]))


@app.post("/api/cizimler")
def cizim_kaydet():
    d = govde()
    ad = str(d.get("ad") or "").strip()[:80]
    if not ad:
        raise Hata("Çizime bir ad ver.")
    if not isinstance(d.get("nesneler"), list):
        raise Hata("Geçersiz çizim.")
    kimlik = d.get("id") or uuid.uuid4().hex[:12]
    yaz(cizim_yolu(kimlik), {"ad": ad, "tarih": time.time(), "nesneler": d["nesneler"]})
    return jsonify(id=kimlik, ad=ad)


@app.get("/api/cizimler/<kimlik>")
def cizim_ac(kimlik):
    y = cizim_yolu(kimlik)
    if not y.exists():
        raise Hata("Çizim bulunamadı.", 404)
    return jsonify(id=kimlik, **json.loads(y.read_text("utf-8")))


@app.delete("/api/cizimler/<kimlik>")
def cizim_sil(kimlik):
    cizim_yolu(kimlik).unlink(missing_ok=True)
    return jsonify(tamam=True)


def _uret():
    d = govde()
    ad = str(d.get("ad") or "cizim").strip()[:60] or "cizim"
    metin, ozet = gcode.uret(d.get("cizgiler") or [], ayarlar(), ad, d.get("sirala") is not False)
    sade = ad.translate(str.maketrans("çğıöşüÇĞİÖŞÜ", "cgiosuCGIOSU"))
    dosya = (re.sub(r"[^A-Za-z0-9]+", "_", sade).strip("_") or "cizim") + ".gcode"
    return metin, ozet, dosya


@app.post("/api/gcode")
def gcode_indir():
    metin, _, dosya = _uret()
    return Response(metin, mimetype="text/plain",
                    headers={"Content-Disposition": f'attachment; filename="{dosya}"'})


@app.post("/api/ozet")
def ozetle():
    return jsonify(_uret()[1])


@app.post("/api/gonder")
def gonder():
    global konum, yukselme
    metin, ozet, dosya = _uret()
    bosta_olmali()
    konum, yukselme = None, 0
    octo("POST", "/api/files/local", timeout=60,
         files={"file": (dosya, metin.encode())}, data={"select": "true", "print": "true"})
    return jsonify(dosya=dosya, **ozet)


@app.get("/api/durum")
def durum():
    global konum, yukselme
    kod, d = durum_bayrak()
    if kod != "hazir":
        konum, yukselme = None, 0
    p = d.get("progress") or {}
    return jsonify(durum=kod, metin=d.get("state"),
                   dosya=((d.get("job") or {}).get("file") or {}).get("name"),
                   yuzde=p.get("completion"), kalan=p.get("printTimeLeft"), konum=konum)


@app.post("/api/plotter/<is_>")
def plotter(is_):
    with kilit:
        return _plotter(is_, govde())


def _plotter(is_, d):
    global konum, yukselme
    a = ayarlar()
    if is_ == "baglan":
        konum, yukselme = None, 0
        octo("POST", "/api/connection", json={"command": "connect"})
    elif is_ == "duraklat":
        octo("POST", "/api/job", json={"command": "pause", "action": "pause"})
    elif is_ == "devam":
        octo("POST", "/api/job", json={"command": "pause", "action": "resume"})
    elif is_ == "iptal":
        octo("POST", "/api/job", json={"command": "cancel"})
    else:
        bosta_olmali()
        if is_ == "hazirla":
            komut("M84 S0", "G91", f"G1 Z10 F{a['hiz_z']:g}", "G90", "G28 X Y")
            konum = [0, 0]
        elif is_ == "ortaya":
            hedef = [round((a["x0"] + a["x1"]) / 2, 2), round((a["y0"] + a["y1"]) / 2, 2)]
            komut("G90", f"G1 X{hedef[0]:.2f} Y{hedef[1]:.2f} F{a['hiz_gez']:g}")
            konum = hedef
        elif is_ == "degiyor":
            komut(f"G92 Z{a['z_ofset']:g}")
            yukselme = 0
        elif is_ == "kaldir":
            komut("G90", f"G1 Z{a['z_ust']:g} F{a['hiz_z']:g}")
            yukselme = 0
        elif is_ == "kagit":
            if yukselme:
                raise Hata("Kalem zaten yukarıda.")
            komut("M84 S0", "G91", f"G1 Z{KAGIT_KALK} F{a['hiz_z']:g}", "G90")
            yukselme = KAGIT_KALK
        elif is_ == "jog":
            eksen, mm = d.get("eksen"), float(d.get("mm", 0))
            if eksen not in ("x", "y", "z") or not 0 < abs(mm) <= 50:
                raise Hata("Geçersiz hareket.")
            hiz = a["hiz_z"] if eksen == "z" else a["hiz_gez"]
            if eksen == "z" or konum is None:
                komut("G91", f"G1 {eksen.upper()}{mm:g} F{hiz:g}", "G90")
                if eksen == "z" and yukselme:
                    yukselme = max(0, yukselme + mm)
            else:
                # Mutlak hareket: ekrandaki konum plotter'inkiyle ayni kalir
                hedef, i = list(konum), "xy".index(eksen)
                hedef[i] = round(min(max(hedef[i] + mm, 0), TABLA), 2)
                if hedef == konum:
                    raise Hata("Tablanın sınırına geldin.")
                komut("G90", f"G1 X{hedef[0]:.2f} Y{hedef[1]:.2f} F{hiz:g}")
                konum = hedef
        else:
            raise Hata("Bilinmeyen komut.", 404)
    return jsonify(tamam=True, konum=konum)


if __name__ == "__main__":
    from waitress import serve
    serve(app, host="0.0.0.0", port=int(os.environ.get("PORT", 5002)), threads=8)
