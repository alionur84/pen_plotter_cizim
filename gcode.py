"""Cizgileri (kagit uzerinde mm, sol ust kose 0,0) Ender plotter G-code'una cevirir."""
import math

BIRLESTIRME = 0.05  # mm; uclari bu kadar yakin cizgiler kalem kalkmadan birlesir


class AlanDisi(ValueError):
    pass


def _temizle(cizgiler):
    temiz = []
    for c in cizgiler:
        yol = []
        for x, y in c:
            p = (float(x), float(y))
            if not (math.isfinite(p[0]) and math.isfinite(p[1])):
                raise ValueError("Çizimde geçersiz koordinat var.")
            if not yol or math.dist(yol[-1], p) > 0.005:
                yol.append(p)
        if len(yol) == 1:
            yol.append((yol[0][0] + 0.05, yol[0][1]))  # nokta
        if yol:
            temiz.append(yol)
    return temiz


def _sirala(cizgiler):
    """Kalemin havada gezdigi yolu kisaltir (en yakin uc, izgara aramasiyla)."""
    if not cizgiler:
        return []
    hucre = 5.0
    izgara = {}
    for i, c in enumerate(cizgiler):
        for uc in (0, 1):
            p = c[-uc]
            izgara.setdefault((int(p[0] // hucre), int(p[1] // hucre)), set()).add((i, uc))
    enfazla = max(max(abs(a), abs(b)) for a, b in izgara) * 2 + 2
    konum, sonuc, kalan = (0.0, 0.0), [], len(cizgiler)
    while kalan:
        ox, oy = int(konum[0] // hucre), int(konum[1] // hucre)
        en_iyi, r = None, 0
        while r <= enfazla:
            for gx in range(ox - r, ox + r + 1):
                kenar = abs(gx - ox) == r
                for gy in range(oy - r, oy + r + 1) if kenar else {oy - r, oy + r}:
                    for i, uc in izgara.get((gx, gy), ()):
                        d = math.dist(konum, cizgiler[i][-uc])
                        if en_iyi is None or (d, i, uc) < en_iyi:
                            en_iyi = (d, i, uc)
            if en_iyi and en_iyi[0] <= r * hucre:
                break
            r += 1
        _, i, uc = en_iyi
        c = cizgiler[i]
        for u in (0, 1):
            p = c[-u]
            izgara[(int(p[0] // hucre), int(p[1] // hucre))].discard((i, u))
        yol = c[::-1] if uc else c
        if sonuc and math.dist(sonuc[-1][-1], yol[0]) <= BIRLESTIRME:
            sonuc[-1] = sonuc[-1] + yol[1:]
        else:
            sonuc.append(list(yol))
        konum = yol[-1]
        kalan -= 1
    return sonuc


# X/Y sifirlanirken kalem kagit kiskaclarinin ustunden gecsin (mm)
BASTA_KALK = 15


def uret(cizgiler, ayar, ad="cizim", sirala=True):
    """(gcode metni, ozet) dondurur. Kagit disina cikan cizimde AlanDisi verir.
    sirala=False: cizgiler verildigi sirayla cizilir (Yap Ay mektup, yaziyi soldan saga yazdirir)."""
    x0, y0, x1, y1 = (float(ayar[k]) for k in ("x0", "y0", "x1", "y1"))
    en, boy = x1 - x0, y1 - y0
    cizgiler = _temizle(cizgiler)
    if not cizgiler:
        raise ValueError("Kâğıtta çizilecek bir şey yok.")
    pay = 0.01
    for c in cizgiler:
        for x, y in c:
            if x < -pay or y < -pay or x > en + pay or y > boy + pay:
                raise AlanDisi("Çizimin bir kısmı kâğıdın dışında. Taşan yerleri içeri al ya da küçült.")
    yollar = _sirala(cizgiler) if sirala else cizgiler

    ust, fz = float(ayar["z_ust"]), int(ayar["hiz_z"])
    fc, fg = int(ayar["hiz_ciz"]), int(ayar["hiz_gez"])
    ad = "".join(h for h in ad if h.isprintable() and h not in ";\r\n")
    ad = ad.translate(str.maketrans("çğıöşüÇĞİÖŞÜ", "cgiosuCGIOSU")).encode("ascii", "ignore").decode()
    s = [f"; Pen plotter - {ad}",
         f"; Kagit: X {x0:g}-{x1:g}, Y {y0:g}-{y1:g}. Z0 = kalem kagitta.",
         "; Isitma ve Z home komutu yok.",
         "G21", "G90", "M84 S0", f"G1 Z{max(ust, BASTA_KALK):g} F{fz}", "G28 X Y", "G90"]
    ciz = gez = 0.0
    konum = (0.0, 0.0)
    for yol in yollar:
        # Ekranda y asagi, tablada y arkaya dogru artar
        t = [(x0 + min(max(x, 0), en), y1 - min(max(y, 0), boy)) for x, y in yol]
        gez += math.dist(konum, t[0])
        s += [f"G1 X{t[0][0]:.2f} Y{t[0][1]:.2f} F{fg}", f"G1 Z0 F{fz}"]
        for i, p in enumerate(t[1:]):
            ciz += math.dist(t[i], p)
            s.append(f"G1 X{p[0]:.2f} Y{p[1]:.2f}" + (f" F{fc}" if i == 0 else ""))
        s.append(f"G1 Z{ust:g} F{fz}")
        konum = t[-1]
    s.append(f"G1 Z{max(ust, 10):g} F{fz}")
    dakika = ciz / fc + gez / fg + len(yollar) * 2 * ust / fz
    ozet = {"yol": len(yollar), "metre": round(ciz / 1000, 2), "dakika": round(dakika, 1)}
    return "\n".join(s) + "\n", ozet
