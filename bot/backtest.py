"""
Backtest der Mean-Reversion-Swing-Strategie auf historischen Alpaca-Daten.

Nutzung:
    export ALPACA_API_KEY=...            # niemals in Code/Git!
    export ALPACA_SECRET_KEY=...
    python bot/backtest.py --symbol AAPL --years 5 --timeframe day

Kennzahlen orientieren sich am Paper: annualisierte Rendite, Volatilitaet,
Sharpe-Ratio und MEK (maximal eingesetztes Kapital).
"""

from __future__ import annotations

import argparse
import os
from datetime import datetime, timedelta, timezone

import numpy as np

from strategy import StrategyConfig, decide


def load_bars(symbol: str, years: int, timeframe: str):
    """Historische Bars von Alpaca laden (nur Data-API, kein Handel)."""
    from alpaca.data.historical import StockHistoricalDataClient
    from alpaca.data.requests import StockBarsRequest
    from alpaca.data.timeframe import TimeFrame

    key = os.environ["ALPACA_API_KEY"]
    secret = os.environ["ALPACA_SECRET_KEY"]
    client = StockHistoricalDataClient(key, secret)

    tf = {"day": TimeFrame.Day, "hour": TimeFrame.Hour, "minute": TimeFrame.Minute}[timeframe]
    start = datetime.now(timezone.utc) - timedelta(days=int(years * 365.25) + 5)

    req = StockBarsRequest(symbol_or_symbols=symbol, timeframe=tf, start=start)
    bars = client.get_stock_bars(req)
    df = bars.df
    if df.empty:
        raise SystemExit(f"Keine Daten fuer {symbol} erhalten.")
    # MultiIndex (symbol, timestamp) -> nur Close-Serie
    closes = df.loc[symbol]["close"].to_numpy(dtype=float)
    return closes


def run_backtest(closes: np.ndarray, cfg: StrategyConfig, warmup: int = 120):
    """
    Einfacher, ehrlicher Backtest:
      - pro Bar target-Position berechnen (nur Info bis zum aktuellen Bar)
      - Order = Differenz zur Vorposition, ausgefuehrt zum Close
      - PnL = Position(t) * (Preis(t+1) - Preis(t))
    """
    equity = 0.0
    position = 0
    same_side_bars = 0
    prev_step_sign = 0

    equity_curve = []
    capital_used = []   # gebundenes Kapital je Bar (fuer MEK)
    n_trades = 0

    for t in range(warmup, len(closes) - 1):
        window_prices = closes[: t + 1]
        d = decide(window_prices, position, cfg, same_side_bars)

        # Position-Drift-Zaehler (fuer Hard-Stop)
        step_sign = np.sign(d.diagnostics["mu"] - closes[t])
        if step_sign == prev_step_sign and step_sign != 0:
            same_side_bars += 1
        else:
            same_side_bars = 0
        prev_step_sign = step_sign

        if d.target_position != position:
            n_trades += abs(d.target_position - position)
            position = d.target_position

        # PnL bis zum naechsten Bar
        equity += position * (closes[t + 1] - closes[t])
        equity_curve.append(equity)
        capital_used.append(abs(position) * closes[t])

    return {
        "equity_curve": np.array(equity_curve),
        "capital_used": np.array(capital_used),
        "n_trades": n_trades,
    }


def metrics(res: dict, closes: np.ndarray, timeframe: str) -> dict:
    eq = res["equity_curve"]
    cap = res["capital_used"]
    if eq.size < 2:
        return {"error": "zu wenig Daten"}

    pnl = np.diff(eq, prepend=0.0)
    bars_per_year = {"day": 252, "hour": 252 * 7, "minute": 252 * 390}[timeframe]

    # MEK = 95%-Quantil des maximal gebundenen Kapitals (Naeherung)
    mek = float(np.quantile(cap, 0.95)) if cap.size else 0.0
    base = mek if mek > 0 else float(np.mean(closes))

    total_return = eq[-1] / base
    ann_factor = bars_per_year / eq.size
    ann_return = total_return * ann_factor

    vol = float(np.std(pnl, ddof=1))
    ann_vol = vol * np.sqrt(bars_per_year) / base if base else float("nan")
    sharpe = (ann_return / ann_vol) if ann_vol else float("nan")

    running_max = np.maximum.accumulate(eq)
    max_dd = float(np.min(eq - running_max))

    return {
        "final_pnl": float(eq[-1]),
        "MEK_95": mek,
        "total_return_pct": total_return * 100,
        "ann_return_pct": ann_return * 100,
        "ann_vol_pct": ann_vol * 100,
        "sharpe": sharpe,
        "max_drawdown_abs": max_dd,
        "n_trades": res["n_trades"],
        "bars": int(eq.size),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--symbol", default="AAPL")
    ap.add_argument("--years", type=int, default=5)
    ap.add_argument("--timeframe", default="day", choices=["day", "hour", "minute"])
    ap.add_argument("--delta-pct", type=float, default=0.01)
    ap.add_argument("--n", type=int, default=1)
    ap.add_argument("--max-steps", type=int, default=10)
    args = ap.parse_args()

    cfg = StrategyConfig(delta_pct=args.delta_pct, n=args.n, max_steps=args.max_steps)
    closes = load_bars(args.symbol, args.years, args.timeframe)
    print(f"Geladen: {len(closes)} Bars fuer {args.symbol} ({args.timeframe})")

    res = run_backtest(closes, cfg)
    m = metrics(res, closes, args.timeframe)

    print("\n=== Backtest-Ergebnis ===")
    for k, v in m.items():
        print(f"{k:>20}: {v:,.4f}" if isinstance(v, float) else f"{k:>20}: {v}")
    print("\nBuy&Hold Vergleich (Rendite %):",
          f"{(closes[-1] / closes[0] - 1) * 100:,.2f}")


if __name__ == "__main__":
    main()
