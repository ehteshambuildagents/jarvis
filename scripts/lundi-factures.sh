#!/bin/bash
# Tâche du lundi 7 h : relit le HT et les dates des factures (PDF) et réécrit CA_facture_2026_HT.csv.
# Lancée par launchd ; trace dans ~/Library/Logs/jarvis-factures.log.
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
D="$HOME/Desktop/La vie en Bois"
LOG="$HOME/Library/Logs/jarvis-factures.log"
EXTRA=()
[ -f "$D/CA_facture_exclusions.txt" ] && EXTRA+=(--exclusions "$D/CA_facture_exclusions.txt")
[ -f "$D/CA_facture_dates.txt" ] && EXTRA+=(--dates "$D/CA_facture_dates.txt")
{
  echo "=== $(date '+%F %T')"
  /usr/bin/python3 -I "$HOME/Documents/jarvis-cc/scripts/factures-ht.py" \
    "$D/CA_facture_2026_complet.csv" "$D/clients" "$D/CA_facture_2026_HT.csv" "${EXTRA[@]}"
  echo "code=$?"
} >> "$LOG" 2>&1
