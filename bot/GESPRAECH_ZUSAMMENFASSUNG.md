# Zusammenfassung unseres Gesprächs

_Datum: 2026-07-20_

## 1. Ausgangspunkt: Dissertation zusammenfassen

Du hast eine ~450 KB große Datei hochgeladen — die Dissertation **„Mean
Reversion-orientiertes Swing Trading"** von Vasco Grossmann (Christian-Albrechts-
Universität Kiel, 2018, Kiel Computer Science Series 2019/2).

**Kerninhalt der Arbeit:**
- Ein automatisiertes Handelssystem, das **Mean Reversion** ausnutzt: Kurse
  kehren nach irrationalen Über-/Unterreaktionen langfristig zu einem „fairen
  Preis" (Gleichgewicht µ) zurück.
- Der **faire Preis** wird stochastisch über (erweiterte) Ornstein-Uhlenbeck-
  Prozesse modelliert.
- Die **Swing-Strategie** basiert auf der „Progression d'Alembert" (linear
  steigender Einsatz statt Verdoppeln): je weiter der Kurs vom fairen Preis
  entfernt, desto mehr Positionen (Long unter µ, Short über µ).
- Erweiterungen: **Kointegration** (mehrere Assets), Handelskosten-Minimierung
  via dynamischer Programmierung, **Portfolio** aus mehreren Swing-Strategien.
- Evaluation auf realen Daten (Aktien, Rohstoffe, Devisen) 1968–2018; das
  untersuchte Portfolio erzielte 2008–2018 stetige Gewinne bei moderatem Risiko
  (~4–5 % p.a. bei 100 % Margin, deutlich mehr mit Hebel).
- **Wichtigste Einschränkung:** Nur profitabel, wenn tatsächlich Mean Reversion
  vorliegt — auf einem Random Walk ist der Erwartungswert exakt 0.

## 2. Strategie für einen Trading Bot erarbeitet

Aus dem Paper + gängiger Praxis wurde eine umsetzbare Strategie destilliert:

| Baustein | Inhalt |
|----------|--------|
| **A – Fairer Preis** | Rollierender Median über ein Fenster, dessen Breite an der Half-Life der Mean Reversion (OU-Regression) ausgerichtet ist. |
| **B – Regime-Filter** | Lo/MacKinlay **Variance-Ratio-Test**: nur handeln, wenn VR(k) < 0.9 (echte Mean Reversion). Ergänzt das Paper — verhindert Handel auf Trends/Random Walks. |
| **C – Grid** | Zielposition = `round((µ − Preis) / Δ) · N`, begrenzt durch Lmax/Smax (Formel 3.4.1 des Papers). |
| **D – Risiko** | Positionsgrößen so, dass MEK (max. eingesetztes Kapital) < Kapital; Hard-Stop bei dauerhaftem Wegdriften vom fairen Preis. |

Startparameter u. a.: `delta_pct=1 %`, `N=1`, `max_steps=10`, `VR(20)<0.9`.

## 3. Bot implementiert (Alpaca)

Ein lauffähiges Python-Projekt im Ordner `bot/` wurde erstellt und auf den
Branch `claude/datei-zusammenfassen-fcxnzd` gepusht:

| Datei | Zweck |
|-------|-------|
| `strategy.py`   | Broker-freie Kernlogik (Variance Ratio, Half-Life, fairer Preis, Grid, Hard-Stop). |
| `backtest.py`   | Backtest auf historischen Alpaca-Bars, Kennzahlen wie im Paper (Rendite, Vola, Sharpe, MEK). |
| `live_paper.py` | Live-Runner **nur** gegen Alpaca Paper-Trading (`TradingClient(paper=True)`). |
| `requirements.txt`, `.env.example`, `README.md` | Setup & Doku. |

**Validierung (offline, synthetische Daten):**
- Ornstein-Uhlenbeck (Mean Reversion): VR=0.85 → handelt aktiv, +600 PnL, Sharpe 0.82.
- Random Walk: VR=1.01 → Regime-Filter blockt Handel, PnL ≈ 0 (wie im Paper bewiesen).

**Sicherheit:** API-Keys werden ausschließlich aus Umgebungsvariablen gelesen,
niemals im Code/Git gespeichert (`.env` steht in `.gitignore`).
➜ Empfehlung: die im Chat geteilten Paper-Keys im Alpaca-Dashboard rotieren.

## 4. Thema Netzwerk / Alpaca gesperrt

- In dieser Cloud-Session laufen alle Verbindungen über einen **Egress-Proxy**
  mit Allowlist. **Alle Alpaca-Hosts** (`paper-api`, `api`, `data`) sowie
  Yahoo/Stooq werden mit **403** blockiert — eine Organisations-Policy der
  Umgebung, die nicht umgangen werden darf.
- Deshalb konnte der Bot hier **nicht** live gegen Alpaca getestet werden, nur
  offline validiert. Ein Backtest auf **DOW Inc.** war aus demselben Grund hier
  nicht direkt möglich.

## 5. Was du tun musst, um es über Alpaca laufen zu lassen

**Weg 1 – Lokal (empfohlen, sofort):**
```bash
git clone https://github.com/Devrim-C/Claude-code-Test
cd Claude-code-Test && git checkout claude/datei-zusammenfassen-fcxnzd && cd bot
pip install -r requirements.txt
export ALPACA_API_KEY=dein_key
export ALPACA_SECRET_KEY=dein_secret
python backtest.py --symbol DOW --years 5 --timeframe day
python live_paper.py --symbol DOW --once --dry-run
```

**Weg 2 – Web-Umgebung freischalten:** Netzwerk-/Egress-Policy der Umgebung so
setzen, dass `paper-api.alpaca.markets`, `api.alpaca.markets`,
`data.alpaca.markets` erlaubt sind (Claude-Code-Web-Einstellungen).
Doku: https://code.claude.com/docs/en/claude-code-on-the-web

## Offene nächste Schritte (optional)

- DOW-Backtest lokal ausführen (Hinweis: DOW ist erst seit 2019 börsennotiert →
  begrenzte Historie, ggf. Parameter anpassen).
- CSV-Loader für Backtest ohne Alpaca-Datenzugang.
- Erweiterung auf Pairs-/Kointegrations-Variante (Kap. 6) oder Multi-Asset-
  Portfolio (Kap. 7).
