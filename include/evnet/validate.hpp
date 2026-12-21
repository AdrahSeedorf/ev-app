#pragma once

#include <cmath>
#include <stdexcept>
#include <string>

namespace evnet {

/// Throw std::invalid_argument unless `ok`. Phrase conditions positively
/// (`x >= 0.0`, not `!(x < 0.0)`): every comparison with NaN is false, so a
/// positive condition rejects it and a negated one lets it through.
inline void require(bool ok, const std::string& message) {
    if (!ok) throw std::invalid_argument(message);
}

/// Finite and at least zero -- what every price, rate and duration must be. The
/// planners run Dijkstra over these, and one negative cost makes a cycle that
/// never stops paying.
inline bool nonNegative(double x) { return std::isfinite(x) && x >= 0.0; }
inline bool positive(double x) { return std::isfinite(x) && x > 0.0; }

}  // namespace evnet
