"""
Mean-Reversion Swing Strategy (d'Alembert-Grid).

Kernlogik aus der Dissertation "Mean Reversion-orientiertes Swing Trading"
(V. Grossmann, KCSS 2019/2), kombiniert mit einem Regime-Filter
(Variance-Ratio-Test) aus der gaengigen Praxis.

Dieses Modul ist bewusst frei von Broker-/IO-Code, damit es fuer Backtest
und Live-Betrieb identisch verwendet und leicht getestet werden kann.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np


@dataclass
class StrategyConfig:
    """Alle Stellschrauben der Strategie an einem Ort."""

    delta_pct: float = 0.01          # Rasterabstand in % vom fairen Preis
    n: int = 1                       # Einheiten pro Rasterschritt
    max_steps: int = 10              # Lmax/Smax = max_steps * n
    vr_lag: int = 20                 # Lag k fuer den Variance-Ratio-Test
    vr_threshold: float = 0.9        # nur handeln, wenn VR(k) < threshold
    hl_window_mult: float = 2.0      # Fensterbreite = mult * half_life
    min_window: int = 60             # untere Grenze der Fensterbreite (Bars)
    max_window: int = 500            # obere Grenze der Fensterbreite (Bars)
    hard_stop_pct: float = 0.20      # Notausstieg, wenn Kurs so weit von mu weg
    use_log_prices: bool = True      # Schaetzungen auf log-Kursen (empfohlen)

    @property
    def max_position(self) -> int:
        return self.max_steps * self.n


@dataclass
class Decision:
    """Ergebnis eines Strategie-Ticks."""

    target_position: int
    fair_price: float
    variance_ratio: float
    half_life: float
    window: int
    regime_ok: bool
    hard_stop: bool
    reason: str = ""
    diagnostics: dict = field(default_factory=dict)


def variance_ratio(prices: np.ndarray, k: int) -> float:
    """
    Lo/MacKinlay Variance Ratio VR(k).

    VR(k) = Var(p_t - p_{t-k}) / (k * Var(p_t - p_{t-1}))
      < 1  -> Mean Reversion  (fuer diese Strategie erwuenscht)
      ~ 1  -> Random Walk
      > 1  -> Trend / Momentum
    """
    prices = np.asarray(prices, dtype=float)
    if prices.size < k + 2:
        return float("nan")

    one_step = np.diff(prices)
    var_1 = np.var(one_step, ddof=1)
    if var_1 == 0:
        return float("nan")

    k_step = prices[k:] - prices[:-k]
    var_k = np.var(k_step, ddof=1)
    return float(var_k / (k * var_1))


def estimate_half_life(prices: np.ndarray) -> float:
    """
    Half-life der Mean Reversion ueber eine OU-Regression (AR(1)):

        dp_t = a + b * p_{t-1} + eps
        theta = -ln(1 + b)        (Mean-Reversion-Rate)
        half_life = ln(2) / theta

    Gibt inf zurueck, wenn keine Rueckkehrtendenz messbar ist (b >= 0).
    """
    prices = np.asarray(prices, dtype=float)
    if prices.size < 20:
        return float("inf")

    p_lag = prices[:-1]
    dp = np.diff(prices)
    # OLS: dp = a + b * p_lag
    x = np.column_stack([np.ones_like(p_lag), p_lag])
    coef, *_ = np.linalg.lstsq(x, dp, rcond=None)
    b = coef[1]
    if b >= 0:
        return float("inf")  # kein Mean Reversion
    theta = -np.log1p(b)
    if theta <= 0:
        return float("inf")
    return float(np.log(2) / theta)


def fair_price(prices: np.ndarray, window: int) -> float:
    """Fairer Preis = Median ueber das Fenster (robust gegen Spikes)."""
    prices = np.asarray(prices, dtype=float)
    w = min(window, prices.size)
    return float(np.median(prices[-w:]))


def decide(
    prices: np.ndarray,
    current_position: int,
    cfg: StrategyConfig,
    same_side_bars: int = 0,
) -> Decision:
    """
    Zentrale Entscheidungsfunktion: liefert die Zielposition (in Einheiten).

    prices:            Kurshistorie (aeltester -> neuester), letzter Wert = aktueller Kurs
    current_position:  aktuell gehaltene Einheiten (+long / -short)
    same_side_bars:    wie viele Bars die Position schon auf derselben Seite driftet
    """
    prices = np.asarray(prices, dtype=float)
    price = float(prices[-1])

    # Schaetzungen optional auf log-Kursen (multiplikatives Verhalten)
    est_series = np.log(prices) if cfg.use_log_prices else prices

    # 1) Regime bestimmen
    vr = variance_ratio(est_series, cfg.vr_lag)
    hl = estimate_half_life(est_series)

    window = cfg.min_window
    if np.isfinite(hl):
        window = int(np.clip(cfg.hl_window_mult * hl, cfg.min_window, cfg.max_window))

    mu = fair_price(prices, window)

    regime_ok = np.isfinite(vr) and vr < cfg.vr_threshold and np.isfinite(hl)

    diagnostics = {"price": price, "vr": vr, "half_life": hl, "window": window, "mu": mu}

    # 2) Notausstieg: Kurs zu weit vom fairen Preis + laeuft schon lange weg
    hard_stop = (
        abs(price - mu) > cfg.hard_stop_pct * mu
        and same_side_bars > window
    )
    if hard_stop:
        return Decision(0, mu, vr, hl, window, regime_ok, True,
                        "hard_stop: Kurs driftet dauerhaft von mu weg", diagnostics)

    # 3) Kein Mean-Reversion-Regime -> keine neuen Positionen, nur abbauen
    if not regime_ok:
        target = _decay_toward_zero(current_position, cfg.n)
        return Decision(target, mu, vr, hl, window, regime_ok, False,
                        f"kein MR-Regime (VR={vr:.3f}) -> Abbau", diagnostics)

    # 4) Grid: Zielposition aus Abstand zum fairen Preis (Formel 3.4.1)
    delta = cfg.delta_pct * mu
    if delta <= 0:
        return Decision(current_position, mu, vr, hl, window, regime_ok, False,
                        "delta<=0", diagnostics)

    steps = int(round((mu - price) / delta))  # >0 unter mu -> Long, <0 -> Short
    target = int(np.clip(steps * cfg.n, -cfg.max_position, cfg.max_position))

    return Decision(target, mu, vr, hl, window, regime_ok, False,
                    f"grid steps={steps} -> target={target}", diagnostics)


def _decay_toward_zero(position: int, n: int) -> int:
    """Position schrittweise Richtung 0 abbauen (max n pro Tick)."""
    if position > 0:
        return max(0, position - n)
    if position < 0:
        return min(0, position + n)
    return 0
