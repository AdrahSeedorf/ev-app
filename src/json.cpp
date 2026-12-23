#include "evnet/json.hpp"

#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <type_traits>
#include <vector>

namespace evnet::json {
namespace {

/// Just enough of a writer to keep commas and quoting right. Output only, a fixed
/// set of documents, so a library would be the toolkit's first dependency for very
/// little.
class Writer {
public:
    Writer& open(char bracket) {
        separate();
        out_ += bracket;
        first_.push_back(true);
        return *this;
    }
    Writer& close(char bracket) {
        out_ += bracket;
        first_.pop_back();
        return *this;
    }
    Writer& key(const char* name) {
        separate();
        out_ += quote(name);
        out_ += ':';
        afterKey_ = true;
        return *this;
    }

    void value(double v) { raw(number(v)); }
    void value(bool v) { raw(v ? "true" : "false"); }
    void value(const std::string& v) { raw(quote(v)); }
    // Without this a string literal would prefer the bool overload.
    void value(const char* v) { raw(quote(v)); }
    void null() { raw("null"); }
    template <typename T>
    std::enable_if_t<std::is_integral_v<T> && !std::is_same_v<T, bool>> value(T v) {
        raw(std::to_string(v));
    }

    template <typename T>
    Writer& field(const char* name, const T& v) {
        key(name).value(v);
        return *this;
    }
    template <typename T>
    void list(const char* name, const std::vector<T>& items) {
        key(name).open('[');
        for (const auto& item : items) value(item);
        close(']');
    }

    std::string take() { return std::move(out_); }

private:
    void separate() {
        if (afterKey_) {
            afterKey_ = false;
            return;
        }
        if (first_.empty()) return;
        if (!first_.back()) out_ += ',';
        first_.back() = false;
    }
    void raw(const std::string& text) {
        separate();
        out_ += text;
    }

    std::string out_;
    std::vector<bool> first_;
    bool afterKey_ = false;
};

void config(Writer& w, const SimulatorConfig& c) {
    w.open('{')
        .field("travelCostPerKm", c.travelCostPerKm)
        .field("valueOfTimePerHour", c.valueOfTimePerHour)
        .field("reserveFraction", c.reserveFraction)
        .field("speedKmh", c.speedKmh)
        .field("stopOverheadHours", c.stopOverheadHours)
        .field("maxStepsPerVehicle", c.maxStepsPerVehicle)
        .close('}');
}

/// The part every document shares: what was asked, and under which assumptions.
void begin(Writer& w, const char* kind, const Scenario& s) {
    w.open('{').field("schemaVersion", kSchemaVersion).field("kind", kind);
    w.key("scenario").open('{').field("name", s.name).field("domain", s.network.domain().name());
    w.field("vehicles", s.demands.size());
    w.key("config");
    config(w, s.config);
    w.close('}');
}

std::string end(Writer& w) {
    w.close('}');
    return w.take();
}

void station(Writer& w, const Station& s) {
    w.open('{')
        .field("pricePerUnit", s.pricePerUnit)
        .field("servers", s.servers)
        .field("ratePerHour", s.ratePerHour)
        .close('}');
}

/// Means are over completed trips, so with none there is no mean -- as opposed to a
/// mean of zero, which is what the struct holds.
void summary(Writer& w, const TimedSummary& s) {
    const auto mean = [&](const char* name, double v) {
        if (s.completed > 0) w.field(name, v);
        else w.key(name).null();
    };
    w.open('{')
        .field("demands", s.demands)
        .field("completed", s.completed)
        .field("incomplete", s.stranded)
        .field("turnedAway", s.turnedAway)
        .field("underfilled", s.underfilled);
    mean("meanMoneyCost", s.meanMoneyCost);
    mean("meanGeneralisedCost", s.meanGeneralisedCost);
    mean("meanWaitHours", s.meanWaitHours);
    mean("p95WaitHours", s.p95WaitHours);
    mean("maxWaitHours", s.maxWaitHours);
    mean("meanStops", s.meanStops);
    mean("meanElapsedHours", s.meanElapsedHours);
    w.field("makespanHours", s.makespan)
        .field("peakWaiting", s.peakWaiting)
        .field("peakUtilisation", s.peakUtilisation)
        .close('}');
}

void trip(Writer& w, const TimedTrip& t, Dollars valueOfTime) {
    w.open('{').field("demandId", t.demandId).field("completed", t.completed);
    if (t.completed) w.key("failure").null();
    else w.field("failure", t.failure);
    w.field("releaseHour", t.releaseTime);
    // Neither is measured for a trip that never arrived.
    if (t.completed) w.field("finishHour", t.finishTime).field("levelAtFinish", t.levelAtFinish);
    else {
        w.key("finishHour").null();
        w.key("levelAtFinish").null();
    }
    w.field("distanceKm", t.distanceKm)
        .field("drivingHours", t.drivingHours)
        .field("waitHours", t.waitHours)
        .field("serviceHours", t.serviceHours)
        .field("travelCost", t.travelCost)
        .field("energyCost", t.energyCost)
        .field("generalisedCost", t.generalisedCost(valueOfTime))
        .field("turnedAway", t.turnedAway)
        .field("shortfall", t.shortfall);
    w.key("stops").open('[');
    for (const Stop& s : t.stops) {
        w.open('{')
            .field("node", s.node)
            .field("arrivalHour", s.arrivalHour)
            .field("waitHours", s.waitHours)
            .field("serviceHours", s.serviceHours)
            .field("amount", s.amount)
            .field("levelAfter", s.levelAfter)
            .field("cost", s.energyCost)
            .close('}');
    }
    w.close(']').close('}');
}

const char* kindName(TripEvent::Kind kind) {
    switch (kind) {
        case TripEvent::Kind::Released: return "released";
        case TripEvent::Kind::Departed: return "departed";
        case TripEvent::Kind::Arrived: return "arrived";
        case TripEvent::Kind::TurnedAway: return "turnedAway";
        case TripEvent::Kind::Queued: return "queued";
        case TripEvent::Kind::ServiceStarted: return "serviceStarted";
        case TripEvent::Kind::ServiceEnded: return "serviceEnded";
        case TripEvent::Kind::Completed: return "completed";
        case TripEvent::Kind::Failed: return "failed";
    }
    return "unknown";
}

void events(Writer& w, const std::vector<TripEvent>& log) {
    w.key("events").open('[');
    for (const TripEvent& e : log) {
        w.open('{').field("hour", e.hour).field("type", kindName(e.kind)).field("demandId", e.demandId);
        if (e.node == kNoNode) w.key("node").null();
        else w.field("node", e.node);
        w.field("level", e.level);
        if (e.kind == TripEvent::Kind::Departed) {
            w.field("arrivalHour", e.arrivalHour);
            w.list("path", e.path);
            w.list("pathKm", e.pathKm);
        }
        w.close('}');
    }
    w.close(']');
}

}  // namespace

std::string quote(const std::string& text) {
    std::string out = "\"";
    for (const char c : text) {
        switch (c) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (static_cast<unsigned char>(c) < 0x20) {
                    char escaped[8];
                    std::snprintf(escaped, sizeof escaped, "\\u%04x", static_cast<unsigned>(c));
                    out += escaped;
                } else {
                    out += c;  // UTF-8 passes through as it is
                }
        }
    }
    return out + '"';
}

std::string number(double value) {
    if (!std::isfinite(value)) return "null";
    char text[32];
    for (int digits = 15; digits <= 17; ++digits) {
        std::snprintf(text, sizeof text, "%.*g", digits, value);
        if (std::strtod(text, nullptr) == value) break;
    }
    return text;
}

std::string write(const DomainDefaults& defaults) {
    Writer w;
    w.open('{').key("config");
    config(w, defaults.config);
    w.key("vehicle")
        .open('{')
        .field("capacity", defaults.vehicle.capacity)
        .field("level", defaults.vehicle.level)
        .field("consumption", defaults.vehicle.consumption)
        .close('}');
    w.key("station");
    station(w, defaults.station);
    return end(w);
}

std::string describe(const Scenario& scenario) {
    Writer w;
    const Network& network = scenario.network;
    begin(w, "network", scenario);
    w.key("nodes").open('[');
    for (const Node& n : network.nodes()) {
        w.open('{').field("id", n.id).field("name", n.name);
        if (n.location) w.field("latitude", n.location->latitude).field("longitude", n.location->longitude);
        else {
            w.key("latitude").null();
            w.key("longitude").null();
        }
        w.key("station");
        if (n.station) station(w, *n.station);
        else w.null();
        w.close('}');
    }
    w.close(']');

    // One entry per road. Every edge is stored from both ends; drop the second copy.
    w.key("edges").open('[');
    for (const Node& n : network.nodes()) {
        for (const Edge& e : network.neighbours(n.id)) {
            if (e.to < n.id) continue;
            w.open('{').field("from", n.id).field("to", e.to).field("distanceKm", e.distanceKm).close('}');
        }
    }
    w.close(']');
    w.list("warnings", network.validate());
    return end(w);
}

std::string write(const Scenario& scenario, const FleetRun& run) {
    Writer w;
    begin(w, "fleet", scenario);
    w.field("planner", run.planner).field("horizonHours", run.horizon);
    w.key("summary");
    summary(w, run.summary);
    w.key("stations").open('[');
    for (const StationLoad& s : run.stations) {
        w.open('{')
            .field("node", s.node)
            .field("servers", s.servers)
            .field("served", s.served)
            .field("peakWaiting", s.peakWaiting)
            .field("meanWaitHours", s.meanWaitHours)
            .field("maxWaitHours", s.maxWaitHours)
            .field("utilisation", s.utilisation)
            .close('}');
    }
    w.close(']');
    w.key("trips").open('[');
    for (const TimedTrip& t : run.trips) trip(w, t, scenario.config.valueOfTimePerHour);
    w.close(']');
    if (!run.events.empty()) events(w, run.events);
    return end(w);
}

std::string write(const Scenario& scenario, const Comparison& comparison) {
    Writer w;
    begin(w, "comparison", scenario);
    w.key("planners").open('[');
    for (const FleetRun& run : comparison.runs) {
        w.open('{').field("planner", run.planner).key("summary");
        summary(w, run.summary);
        w.close('}');
    }
    w.close(']');
    w.list("ranked", comparison.ranking.ranked);
    w.list("notRanked", comparison.ranking.notRanked);
    return end(w);
}

std::string write(const Scenario& scenario, const RoutePlan& plan) {
    Writer w;
    begin(w, "route", scenario);
    w.field("planner", plan.planner);
    w.key("demand")
        .open('{')
        .field("origin", plan.demand.origin)
        .field("destination", plan.demand.destination)
        .field("capacity", plan.demand.capacity)
        .field("level", plan.demand.level)
        .field("consumption", plan.demand.consumption)
        .close('}');
    w.field("reachable", plan.reachable());
    w.list("path", plan.path);
    w.key("shortestKm");
    if (plan.reachable()) w.value(plan.shortestKm);
    else w.null();
    w.key("trip");
    if (plan.trip) trip(w, *plan.trip, scenario.config.valueOfTimePerHour);
    else w.null();
    events(w, plan.events);
    return end(w);
}

std::string write(const Scenario& scenario, const SitingStudy& study) {
    Writer w;
    begin(w, "siting", scenario);
    w.field("planner", study.planner).key("prototype");
    station(w, study.prototype);
    w.key("baseline");
    summary(w, study.baseline);
    w.key("sites").open('[');
    for (const SiteScore& s : study.sites) {
        w.open('{').field("node", s.node).field("completed", s.completed);
        // Comparable only when both runs finished the same number of trips.
        w.key("generalisedCostChange");
        if (s.completed > 0 && s.completed == study.baseline.completed) {
            w.value(s.meanGeneralisedCost - study.baseline.meanGeneralisedCost);
        } else {
            w.null();
        }
        w.field("meanGeneralisedCost", s.meanGeneralisedCost)
            .field("meanMoneyCost", s.meanMoneyCost)
            .field("meanWaitHours", s.meanWaitHours)
            .field("peakWaiting", s.peakQueue)
            .field("adoptionShare", s.adoptionShare)
            .close('}');
    }
    w.close(']');
    return end(w);
}

}  // namespace evnet::json
