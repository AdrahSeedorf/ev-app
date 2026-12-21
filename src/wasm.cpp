// The engine's browser entry point: scenario.hpp and json.hpp, bound to JavaScript.
// Compiled only by Emscripten. web/engine/engine.js is the friendly side of it.
//
// Every call returns an envelope, {"ok":true,"result":...} or {"ok":false,"error":"..."},
// so no C++ exception ever crosses into JavaScript, where it would arrive as a bare
// pointer. Numbers come in as doubles and are checked here: left to itself, the
// binding layer turns 1.5 chargers into 1 and NaN into 0 without a word.

#include <emscripten/bind.h>

#include <cmath>
#include <exception>
#include <limits>
#include <optional>
#include <stdexcept>
#include <string>
#include <utility>

#include "evnet/json.hpp"
#include "evnet/scenario.hpp"
#include "evnet/validate.hpp"

namespace {

using namespace evnet;

int whole(double value, const char* what) {
    require(std::isfinite(value) && std::floor(value) == value &&
                std::abs(value) <= std::numeric_limits<int>::max(),
            std::string(what) + " must be a whole number");
    return static_cast<int>(value);
}

struct Config {
    double travelCostPerKm, valueOfTimePerHour, reserveFraction, speedKmh, stopOverheadHours, maxStepsPerVehicle;
};
struct Vehicle {
    double origin, destination, capacity, level, consumption;
};
struct NewStation {
    double pricePerUnit, servers, ratePerHour;
};

class Engine {
public:
    /// Replaces the dataset, unless the new one is faulty, in which case the old one
    /// stays. `demands` and `domain` may be empty.
    std::string load(const std::string& name, const std::string& nodes, const std::string& edges,
                     const std::string& demands, const std::string& domain) {
        return guarded([&] {
            const DomainDefaults defaults = defaultsFor(parseDomainName(domain));
            scenario_ = parseScenario(name, nodes, edges, demands, domain, defaults.config);
            unbuilt_ = scenario_->network;
            return json::write(defaults);
        });
    }
    std::string configure(const Config& c) {
        return guarded([&] {
            SimulatorConfig config;
            config.travelCostPerKm = c.travelCostPerKm;
            config.valueOfTimePerHour = c.valueOfTimePerHour;
            config.reserveFraction = c.reserveFraction;
            config.speedKmh = c.speedKmh;
            config.stopOverheadHours = c.stopOverheadHours;
            config.maxStepsPerVehicle = whole(c.maxStepsPerVehicle, "the step limit");
            reconfigure(loaded(), config);
            return std::string("null");
        });
    }
    /// Build one station on the network as it was loaded, undoing any built before it.
    std::string build(double node, const NewStation& s) {
        return guarded([&] {
            Scenario next = asLoaded();
            buildStation(next, whole(node, "the place to build"), toStation(s));
            scenario_ = std::move(next);
            return std::string("null");
        });
    }
    std::string unbuild() {
        return guarded([&] {
            scenario_ = asLoaded();
            return std::string("null");
        });
    }
    std::string describe() {
        return guarded([&] { return json::describe(loaded()); });
    }
    std::string simulate(const std::string& planner, bool events) {
        return guarded([&] {
            RunOptions options;
            options.recordEvents = events;
            return json::write(loaded(), runFleet(loaded(), planner, options));
        });
    }
    std::string compare() {
        return guarded([&] { return json::write(loaded(), comparePlanners(loaded())); });
    }
    std::string route(const std::string& planner, const Vehicle& v) {
        return guarded([&] {
            Demand demand;
            demand.id = 1;
            demand.origin = whole(v.origin, "the origin");
            demand.destination = whole(v.destination, "the destination");
            demand.capacity = v.capacity;
            demand.level = v.level;
            demand.consumption = v.consumption;
            return json::write(loaded(), planRoute(loaded(), demand, planner));
        });
    }
    std::string site(const std::string& planner, const NewStation& s, double top) {
        return guarded([&] {
            const Station prototype = toStation(s);
            const int keep = whole(top, "the number of sites to return");
            require(keep >= 0, "the number of sites to return must be zero or more");
            return json::write(loaded(), rankSites(loaded(), planner, prototype, static_cast<std::size_t>(keep)));
        });
    }

private:
    template <typename Call>
    static std::string guarded(Call call) {
        try {
            return "{\"ok\":true,\"result\":" + call() + "}";
        } catch (const std::exception& e) {
            return "{\"ok\":false,\"error\":" + json::quote(e.what()) + "}";
        }
    }
    static Station toStation(const NewStation& s) {
        return Station{s.pricePerUnit, whole(s.servers, "the number of chargers"), s.ratePerHour};
    }
    /// The scenario with nothing built, under the current assumptions.
    Scenario asLoaded() {
        Scenario out = loaded();
        out.network = *unbuilt_;
        reconfigure(out, out.config);  // the assumptions may have changed since loading
        return out;
    }
    Scenario& loaded() {
        if (!scenario_) throw std::logic_error("no dataset is loaded");
        return *scenario_;
    }

    std::optional<Scenario> scenario_;
    std::optional<Network> unbuilt_;  ///< the roads and stations as loaded
};

std::string planners() {
    std::string out = "[";
    for (const auto& name : plannerNames()) out += (out.size() > 1 ? "," : "") + json::quote(name);
    return out + "]";
}

}  // namespace

EMSCRIPTEN_BINDINGS(evnet) {
    emscripten::value_object<Config>("Config")
        .field("travelCostPerKm", &Config::travelCostPerKm)
        .field("valueOfTimePerHour", &Config::valueOfTimePerHour)
        .field("reserveFraction", &Config::reserveFraction)
        .field("speedKmh", &Config::speedKmh)
        .field("stopOverheadHours", &Config::stopOverheadHours)
        .field("maxStepsPerVehicle", &Config::maxStepsPerVehicle);
    emscripten::value_object<Vehicle>("Vehicle")
        .field("origin", &Vehicle::origin)
        .field("destination", &Vehicle::destination)
        .field("capacity", &Vehicle::capacity)
        .field("level", &Vehicle::level)
        .field("consumption", &Vehicle::consumption);
    emscripten::value_object<NewStation>("NewStation")
        .field("pricePerUnit", &NewStation::pricePerUnit)
        .field("servers", &NewStation::servers)
        .field("ratePerHour", &NewStation::ratePerHour);
    emscripten::class_<Engine>("Engine")
        .constructor<>()
        .function("load", &Engine::load)
        .function("configure", &Engine::configure)
        .function("build", &Engine::build)
        .function("unbuild", &Engine::unbuild)
        .function("describe", &Engine::describe)
        .function("simulate", &Engine::simulate)
        .function("compare", &Engine::compare)
        .function("route", &Engine::route)
        .function("site", &Engine::site);
    emscripten::function("planners", &planners);
}
