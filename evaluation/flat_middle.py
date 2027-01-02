"""Does filling the hole in the middle of the circles cost anything? Hikers, leave-one-out.

A lognormal falls to nothing at the last-seen point. Here all ground inside its densest
distance counts as much as the densest ground. Prints the mean gain in log density.
"""
import math

import numpy as np

from common import load_cases


def log_density(metres, mu, sigma, fill):
    def density(r):
        return np.exp(-(np.log(r) - mu) ** 2 / 2 / sigma ** 2) / r ** 2 / sigma / (2 * math.pi) ** 1.5

    if not fill:
        return math.log(density(max(metres, 50)))
    flat = math.exp(mu - 2 * sigma ** 2)
    inside = 0.5 * (1 + math.erf((math.log(flat) - mu) / sigma / math.sqrt(2)))
    total = 1 - inside + density(flat) * math.pi * flat ** 2
    return math.log(density(max(metres, flat)) / total)


found = np.array([case["d"] for case in load_cases()[0]])
gains = []
for i, metres in enumerate(found):
    others = np.log(np.delete(found, i))
    fit = others.mean(), others.std()
    gains.append(log_density(metres, *fit, True) - log_density(metres, *fit, False))
gains = np.array(gains)
draws = gains[np.random.default_rng(0).integers(0, len(gains), (20000, len(gains)))].mean(1)
low, high = np.percentile(draws, [2.5, 97.5])
print(f"{len(found)} hikers, gain {gains.mean():+.3f} ({low:+.3f}, {high:+.3f})")
