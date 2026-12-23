#pragma once

#include <string>

#include "evnet/scenario.hpp"

namespace evnet::json {

/// Version of the documents below, in every one as `schemaVersion`. Adding a field
/// is not a new version; removing, renaming or changing the meaning of one is.
/// docs/json-output.md describes them.
inline constexpr int kSchemaVersion = 1;

// Each returns one complete JSON document on a single line. Nodes are referred to
// by id throughout; `describe` gives the names, places and roads that go with them.
// A number with no meaningful value is null, since JSON has no infinity or NaN.

std::string describe(const Scenario& scenario);
std::string write(const Scenario& scenario, const FleetRun& run);
std::string write(const Scenario& scenario, const Comparison& comparison);
std::string write(const Scenario& scenario, const RoutePlan& plan);
std::string write(const Scenario& scenario, const SitingStudy& study);

/// The assumptions to start from; not one of the versioned documents above.
std::string write(const DomainDefaults& defaults);

/// A string as a JSON literal, quotes included.
std::string quote(const std::string& text);
/// The shortest decimal that reads back as exactly `value`; "null" if not finite.
std::string number(double value);

}  // namespace evnet::json
