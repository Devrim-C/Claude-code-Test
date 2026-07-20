# Mean-Reversion Swing Bot (Alpaca)

Umsetzung der Mean-Reversion-Swing-Strategie (d'Alembert-Grid) aus der
Dissertation *"Mean Reversion-orientiertes Swing Trading"* (V. Grossmann,
KCSS 2019/2), ergaenzt um einen Variance-Ratio-Regime-Filter.

## Idee in einem Satz

Um einen rollierend geschaetzten **fairen Preis** wird ein Preisraster gelegt:
unter dem fairen Preis wird schrittweise Long gekauft, darueber Short — bei
Rueckkehr zum fairen Preis werden die Positionen mit Gewinn geschlossen.
Gehandelt wird **nur**, wenn ein Variance-Ratio-Test tatsaechlich
Mean-Reversion misst (VR < 0.9), sonst wird die Position abgebaut.

## Dateien

| Datei | Zweck |
|-------|-------|
| `strategy.py`   | Kernlogik (Variance Ratio, Half-Life, fairer Preis, Grid). Broker-frei & testbar. |
| `backtest.py`   | Backtest auf historischen Alpaca-Bars, Kennzahlen wie im Paper (Rendite, Vola, Sharpe, MEK). |
| `live_paper.py` | Live-Runner gegen Alpaca **Paper**-Trading. |

## Setup

```bash
pip install -r requirements.txt
cp .env.example .env          # Paper-Keys eintragen (NICHT einchecken)
export ALPACA_API_KEY=...      # oder .env via direnv/dotenv laden
export ALPACA_SECRET_KEY=...
```

## Backtest

```bash
python backtest.py --symbol AAPL --years 5 --timeframe day
```

## Live Paper-Trading

```bash
# Trockenlauf (zeigt nur, was gehandelt wuerde):
python live_paper.py --symbol AAPL --once --dry-run

# echt gegen Paper-Konto, ein Durchlauf:
python live_paper.py --symbol AAPL --once

# stuendlich in Schleife:
python live_paper.py --symbol AAPL --interval 3600
```

`live_paper.py` nutzt `TradingClient(..., paper=True)` und spricht damit
ausschliesslich `https://paper-api.alpaca.markets` an — kein Echtgeld.

## Wichtigste Parameter (`StrategyConfig`)

| Parameter | Default | Bedeutung |
|-----------|---------|-----------|
| `delta_pct`   | 0.01  | Rasterabstand in % vom fairen Preis |
| `n`           | 1     | Einheiten pro Rasterschritt (linear, kein Verdoppeln) |
| `max_steps`   | 10    | Lmax/Smax = max_steps · n (Risiko-Cap) |
| `vr_lag`      | 20    | Lag k des Variance-Ratio-Tests |
| `vr_threshold`| 0.9   | nur handeln, wenn VR(k) < threshold |
| `hard_stop_pct`| 0.20 | Notausstieg bei dauerhaftem Wegdriften vom fairen Preis |

## Risiko-Hinweise

- **Grid-/Martingal-Risiko:** faellt der Kurs anhaltend (Strukturbruch), baut
  das Grid Verlustpositionen auf. `vr_threshold` und `hard_stop_pct` sind die
  Schutzmechanismen — nicht abschalten.
- Immer erst ausgiebig im Backtest und im Paper-Modus testen.
- Keys gehoeren in `.env` / Umgebungsvariablen, niemals in den Code oder Git.

## Validierung

`strategy.py` wurde gegen synthetische Daten geprueft: auf einem
Ornstein-Uhlenbeck-Prozess (Mean Reversion) handelt der Bot profitabel, auf
einem Random Walk unterdrueckt der Regime-Filter den Handel (Erwartungswert 0,
wie im Paper bewiesen).
