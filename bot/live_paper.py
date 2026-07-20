"""
Live Paper-Trading-Runner fuer die Mean-Reversion-Swing-Strategie auf Alpaca.

Sicherheit:
  - laeuft NUR gegen die Paper-URL (kein Echtgeld)
  - Keys ausschliesslich aus Umgebungsvariablen
  - ein Durchlauf pro Aufruf ("--once") oder Endlosschleife mit Intervall

Nutzung:
    export ALPACA_API_KEY=...
    export ALPACA_SECRET_KEY=...
    python bot/live_paper.py --symbol AAPL --once
    python bot/live_paper.py --symbol AAPL --interval 3600   # stuendlich
"""

from __future__ import annotations

import argparse
import os
import time
from datetime import datetime, timedelta, timezone

import numpy as np

from strategy import StrategyConfig, decide

PAPER_URL = "https://paper-api.alpaca.markets"


def get_clients():
    from alpaca.data.historical import StockHistoricalDataClient
    from alpaca.trading.client import TradingClient

    key = os.environ["ALPACA_API_KEY"]
    secret = os.environ["ALPACA_SECRET_KEY"]

    trading = TradingClient(key, secret, paper=True)  # erzwingt Paper-Endpoint
    data = StockHistoricalDataClient(key, secret)
    return trading, data


def recent_closes(data, symbol: str, timeframe: str, lookback_bars: int = 600):
    from alpaca.data.requests import StockBarsRequest
    from alpaca.data.timeframe import TimeFrame

    tf = {"day": TimeFrame.Day, "hour": TimeFrame.Hour, "minute": TimeFrame.Minute}[timeframe]
    # genug Historie fuer Fenster + Warmup ziehen
    days = {"day": lookback_bars * 2, "hour": lookback_bars // 5 + 10,
            "minute": lookback_bars // 300 + 5}[timeframe]
    start = datetime.now(timezone.utc) - timedelta(days=max(days, 30))
    req = StockBarsRequest(symbol_or_symbols=symbol, timeframe=tf, start=start)
    df = data.get_stock_bars(req).df
    if df.empty:
        raise RuntimeError(f"Keine Bars fuer {symbol}")
    return df.loc[symbol]["close"].to_numpy(dtype=float)


def current_position(trading, symbol: str) -> int:
    try:
        pos = trading.get_open_position(symbol)
        return int(float(pos.qty))  # long positiv, short negativ
    except Exception:
        return 0


def submit_delta(trading, symbol: str, delta_qty: int):
    """Order = Differenz zwischen Ziel- und Ist-Position."""
    from alpaca.trading.enums import OrderSide, TimeInForce
    from alpaca.trading.requests import MarketOrderRequest

    if delta_qty == 0:
        return None
    side = OrderSide.BUY if delta_qty > 0 else OrderSide.SELL
    order = MarketOrderRequest(
        symbol=symbol,
        qty=abs(delta_qty),
        side=side,
        time_in_force=TimeInForce.DAY,
    )
    return trading.submit_order(order)


def run_once(cfg: StrategyConfig, symbol: str, timeframe: str, dry_run: bool):
    trading, data = get_clients()

    closes = recent_closes(data, symbol, timeframe)
    pos = current_position(trading, symbol)
    d = decide(closes, pos, cfg)

    ts = datetime.now(timezone.utc).isoformat(timespec="seconds")
    print(f"[{ts}] {symbol} price={closes[-1]:.2f} mu={d.fair_price:.2f} "
          f"VR={d.variance_ratio:.3f} hl={d.half_life:.1f} win={d.window} "
          f"regime_ok={d.regime_ok} pos={pos} target={d.target_position} :: {d.reason}")

    delta = d.target_position - pos
    if delta == 0:
        print("  -> keine Aenderung")
        return

    if dry_run:
        print(f"  -> DRY-RUN: wuerde {delta:+d} {symbol} handeln")
        return

    order = submit_delta(trading, symbol, delta)
    print(f"  -> Order gesendet: {delta:+d} {symbol} (id={getattr(order, 'id', '?')})")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--symbol", default="AAPL")
    ap.add_argument("--timeframe", default="day", choices=["day", "hour", "minute"])
    ap.add_argument("--delta-pct", type=float, default=0.01)
    ap.add_argument("--n", type=int, default=1)
    ap.add_argument("--max-steps", type=int, default=10)
    ap.add_argument("--once", action="store_true", help="nur ein Durchlauf")
    ap.add_argument("--interval", type=int, default=0, help="Sekunden zwischen Laeufen")
    ap.add_argument("--dry-run", action="store_true", help="keine echten Orders")
    args = ap.parse_args()

    cfg = StrategyConfig(delta_pct=args.delta_pct, n=args.n, max_steps=args.max_steps)
    print(f"Paper-Endpoint: {PAPER_URL} | Symbol: {args.symbol} | dry_run={args.dry_run}")

    if args.once or args.interval <= 0:
        run_once(cfg, args.symbol, args.timeframe, args.dry_run)
        return

    while True:
        try:
            run_once(cfg, args.symbol, args.timeframe, args.dry_run)
        except Exception as e:  # Bot soll bei Einzelfehlern nicht sterben
            print(f"  !! Fehler: {e}")
        time.sleep(args.interval)


if __name__ == "__main__":
    main()
