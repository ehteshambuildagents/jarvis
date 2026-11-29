#!/usr/bin/env python3
"""
Ajoute le montant HT, lu sur chaque facture PDF, au CSV des factures.

    python3 -I scripts/factures-ht.py ENTREE.csv DOSSIER_CLIENTS SORTIE.csv [--exclure REF ...] [--exclusions FICHIER] [--dates FICHIER]

- ENTREE.csv : « Client;Type;Ref;Montant;Fichier » (Montant = TTC).
- Chaque PDF est cherché dans DOSSIER_CLIENTS/<Client>/Facture/<Fichier>.
- Le HT est la ligne « Sous-total HT » ; le numéro de facture et le TTC du PDF sont
  comparés à ceux du CSV, et toute différence est signalée (rien n'est deviné).
- SORTIE.csv reprend les colonnes d'origine et ajoute « MontantHT » et « Date » (date
  d'émission lue sur le PDF : le numéro de facture ne la porte pas toujours). Les fichiers
  d'origine ne sont jamais modifiés : on lit les PDF, on écrit un nouveau CSV.
- --exclure REF : lignes à ne pas reprendre (doublon de facture, par exemple).
- --exclusions FICHIER : même chose, une référence par ligne (« # » = commentaire).
- --dates FICHIER : dates à imposer, une ligne « REF AAAA-MM-JJ » (« # » = commentaire), pour une
  facture dont le PDF porte une mauvaise date et que l'on ne peut plus modifier (déjà envoyée).
  Le PDF n'est pas touché ; l'écart est écrit dans le rapport.
- Écriture sûre : SORTIE.csv est écrit à côté puis renommé (JARVIS ne lit jamais un fichier à
  moitié écrit), l'ancienne version reste dans SORTIE.csv.precedent, et un rapport lisible est
  écrit dans SORTIE.csv.rapport.txt. En cas d'échec avant l'écriture, SORTIE.csv n'est pas touché.

Lecture des PDF : scripts/pdf-texte.swift (PDFKit, intégré à macOS).
"""
import csv
import datetime
import glob
import shutil
import os
import re
import subprocess
import sys

ICI = os.path.dirname(os.path.abspath(__file__))
MONTANT = r"(-?\d[\d   ]*,\d{2})\s*€"


MOIS = {"janvier": 1, "février": 2, "fevrier": 2, "mars": 3, "avril": 4, "mai": 5, "juin": 6, "juillet": 7,
        "août": 8, "aout": 8, "septembre": 9, "octobre": 10, "novembre": 11, "décembre": 12, "decembre": 12}


def date_emission(t):
    m = re.search(r"Date d'émission\s*:\s*(\d{1,2})\s+(\S+)\s+(\d{4})", t)
    mois = MOIS.get(m.group(2).lower()) if m else None
    return f"{int(m.group(3)):04d}-{mois:02d}-{int(m.group(1)):02d}" if mois else ""


def sous_total_ht(t):
    """« Sous-total HT 1 428,99 € », ou, quand la mise en page éclate la ligne, le premier
    montant seul sur sa ligne après l'en-tête « Sous-total HT % TVA Montant TVA »."""
    m = re.search(r"Sous-total HT\s+" + MONTANT, t)
    if m:
        return euros(m.group(1))
    m = re.search(r"Sous-total HT[^\n]*\n\s*" + MONTANT + r"\s*\n", t)
    return euros(m.group(1)) if m else None


def euros(s):
    return float(re.sub(r"[\s  ]", "", s).replace(",", "."))


def trouver(dossier, client, fichier):
    """PDF d'une ligne du CSV : d'abord <client>/Facture/<fichier>, sinon n'importe où sous
    le dossier du client (une seule correspondance, ou une seule dans un dossier « Facture* »)."""
    racine = os.path.join(dossier, client)
    exact = os.path.join(racine, "Facture", fichier)
    if os.path.isfile(exact):
        return exact
    nom = os.path.splitext(fichier)[0]
    if fichier.lower().endswith(("pd", "p")) and not fichier.lower().endswith(".pdf"):
        nom = fichier.rstrip(".pd")  # nom tronqué dans le CSV (« ...pd »)
    candidats = []
    for chemin, _dossiers, fichiers in os.walk(racine):
        for f in fichiers:
            base, ext = os.path.splitext(f)
            if ext.lower() == ".pdf" and (base.lower() == nom.lower() or (nom != os.path.splitext(fichier)[0] and base.lower().startswith(nom.lower()))):
                candidats.append(os.path.join(chemin, f))
    if len(candidats) > 1:
        candidats = [c for c in candidats if re.search(r"/Facture", c.replace(racine, ""))] or candidats
    return candidats[0] if len(candidats) == 1 else None


def textes(chemins):
    out = {}
    if not chemins:
        return out
    res = subprocess.run(["swift", os.path.join(ICI, "pdf-texte.swift"), *chemins],
                         capture_output=True, text=True, timeout=600)
    if res.returncode != 0:
        sys.exit("Lecture des PDF impossible : " + res.stderr.strip()[:300])
    cour = None
    for ligne in res.stdout.splitlines():
        if ligne.startswith("### "):
            cour = ligne[4:]
            out[cour] = []
        elif cour is not None:
            out[cour].append(ligne)
    return {k: "\n".join(v) for k, v in out.items()}


def main(argv):
    exclus = set()
    dates_forcees = {}
    args = []
    i = 0
    while i < len(argv):
        if argv[i] == "--dates":
            i += 1
            if i >= len(argv):
                sys.exit("--dates demande un fichier")
            with open(argv[i], encoding="utf-8") as fx:
                for ligne in fx:
                    morceaux = ligne.split("#", 1)[0].split()
                    if len(morceaux) == 2 and re.fullmatch(r"\d{4}-\d{2}-\d{2}", morceaux[1]):
                        dates_forcees[morceaux[0]] = morceaux[1]
                    elif morceaux:
                        sys.exit(f"--dates : ligne illisible « {ligne.strip()} » (attendu : REF AAAA-MM-JJ)")
            i += 1
        elif argv[i] == "--exclusions":
            i += 1
            if i >= len(argv):
                sys.exit("--exclusions demande un fichier")
            with open(argv[i], encoding="utf-8") as fx:
                for ligne in fx:
                    ref = ligne.split("#", 1)[0].strip()
                    if ref:
                        exclus.add(ref)
            i += 1
        elif argv[i] == "--exclure":
            i += 1
            while i < len(argv) and not argv[i].startswith("--"):
                exclus.add(argv[i])
                i += 1
        else:
            args.append(argv[i])
            i += 1
    if len(args) != 3:
        sys.exit(__doc__)
    entree, dossier, sortie = args

    try:
        with open(entree, encoding="utf-8", newline="") as f:
            lignes = list(csv.reader(f, delimiter=";"))
        entete, lignes = lignes[0], lignes[1:]
        if not lignes or len(entete) < 5:
            raise ValueError("en-tête ou lignes manquantes")
    except (OSError, ValueError, IndexError) as e:
        sys.exit(f"CSV d'entrée illisible ({entree}) : {e}. Rien n'a été écrit.")

    chemins = {}
    for l in lignes:
        if l[2] in exclus:
            continue
        chemins[l[2]] = trouver(dossier, l[0], l[4])
    lus = textes([p for p in chemins.values() if p])

    out, problemes = [], []
    for l in lignes:
        client, type_, ref, ttc, fichier = l[:5]
        if ref in exclus:
            problemes.append(f"{ref} : exclue (--exclure)")
            continue
        p = chemins.get(ref)
        ht = ""
        date = ""
        if not p:
            problemes.append(f"{ref} : PDF introuvable ({client} / {fichier})")
        else:
            t = lus.get(p, "")
            mref = re.search(r"N° facture\s+(\S+)", t)
            mttc = re.search(r"Montant total TTC\s+" + MONTANT, t)
            mtva = re.search(r"\nTVA\s+" + MONTANT, t)
            valeur = sous_total_ht(t)
            if re.search(r"auto\s*-?\s*liquid", t, re.I):
                # autoliquidation : pas de TVA facturée, le HT est le montant de la facture
                valeur = float(ttc)
                problemes.append(f"{ref} : TVA autoliquidée, HT = montant ({ttc})")
            if valeur is None:
                problemes.append(f"{ref} : « Sous-total HT » introuvable dans {os.path.basename(p)}")
            else:
                ht = f"{valeur:.2f}"
                if mttc and mtva and abs(valeur + euros(mtva.group(1)) - euros(mttc.group(1))) > 0.02:
                    problemes.append(f"{ref} : HT {valeur:.2f} + TVA {mtva.group(1)} ne font pas le TTC {mttc.group(1)}")
            date = date_emission(t)
            if ref in dates_forcees:
                if date != dates_forcees[ref]:
                    problemes.append(f"{ref} : date du PDF {date or 'illisible'}, remplacée par {dates_forcees[ref]} (fichier --dates)")
                date = dates_forcees[ref]
            elif not date:
                problemes.append(f"{ref} : date d'émission illisible")
            else:
                mr = re.search(r"(\d{4})(\d{2})(\d{2})", ref)
                if mr and f"{mr.group(1)}-{mr.group(2)}-{mr.group(3)}" != date:
                    problemes.append(f"{ref} : émise le {date}, pas le jour du numéro")
            mauvais_pdf = False
            if mref and mref.group(1) != ref:
                problemes.append(f"{ref} : le PDF porte le numéro {mref.group(1)}")
                mauvais_pdf = True
            if mttc and abs(euros(mttc.group(1)) - float(ttc)) > 0.005:
                problemes.append(f"{ref} : TTC du PDF {mttc.group(1)} différent du CSV {ttc}")
                mauvais_pdf = True
            if mauvais_pdf:
                # ce n'est pas la facture de la ligne : on n'en reprend ni le HT ni la date
                problemes.append(f"{ref} : HT et date laissés vides (PDF d'une autre facture)")
                ht = date = ""
        out.append([*l[:5], ht, date])

    tmp = sortie + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f, delimiter=";", lineterminator="\n")
        w.writerow([*entete[:5], "MontantHT", "Date"])
        w.writerows(out)
    if os.path.exists(sortie):
        shutil.copy2(sortie, sortie + ".precedent")
    os.replace(tmp, sortie)

    resume = [
        f"{len(out)} lignes écrites dans {sortie}",
        f"HT lu : {sum(1 for o in out if o[5])} / {len(out)} ; date lue : {sum(1 for o in out if o[6])} / {len(out)}",
        *["  ! " + pb for pb in problemes],
    ]
    with open(sortie + ".rapport.txt", "w", encoding="utf-8") as f:
        f.write(f"Rapport du {datetime.datetime.now():%d/%m/%Y %H:%M}\n" + "\n".join(resume) + "\n")
    print("\n".join(resume))


if __name__ == "__main__":
    main(sys.argv[1:])
