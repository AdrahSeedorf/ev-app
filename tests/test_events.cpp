// The event log is checked by playing it back: a replay that knows nothing but the
// events and the road map must arrive at the numbers the engine measured directly.

#include <catch2/catch_test_macros.hpp>
#include <catch2/matchers/catch_matchers_floating_point.hpp>

#include <algorithm>
#include <map>
#include <string>
#include <vector>

#include "evnet/json.hpp"
#include "evnet/scenario.hpp"

using namespace evnet;
using Catch::Matchers::WithinAbs;
using Kind = TripEvent::Kind;

namespace {

Scenario dataset(const std::string& name) {
    const std::string dir = std::string(EVNET_PROJECT_ROOT) + "/data/" + name;
    return loadScenario(dir, dir + "/demands.csv", {});
}

FleetRun logged(const Scenario& scenario, const std::string& planner) {
    RunOptions options;
    options.recordEvents = true;
    return runFleet(scenario, planner, options);
}

bool roadBetween(const Network& network, NodeId a, NodeId b, Km length) {
    for (const Edge& e : network.neighbours(a)) {
        if (e.to == b && std::abs(e.distanceKm - length) < 1e-6) return true;
    }
    return false;
}

struct Vehicle {
    enum class Doing { Nothing, Idle, Driving, Waiting, Charging, Over };
    Doing doing{Doing::Nothing};
    NodeId at{kNoNode};
    TripEvent last;
    Km driven{0.0};
    Hours waited{0.0};
    Hours served{0.0};
    int stops{0};
    int refusals{0};
};

struct Station {
    int waiting{0}, charging{0}, served{0}, peakWaiting{0};
};

/// Walks the log, failing the test on anything that could not follow from what came
/// before. Counts go up and down event by event, so an ordering that briefly puts
/// two vehicles on one charger is caught even when both events share an instant.
void replay(const Scenario& scenario, const FleetRun& run) {
    using Doing = Vehicle::Doing;
    const Network& network = scenario.network;
    std::map<int, Vehicle> vehicles;
    std::map<NodeId, Station> stations;
    std::vector<std::string> wrong;  // collected, as a CHECK per event is slow
    const auto expect = [&](bool ok, const TripEvent& e, const char* what) {
        if (!ok && wrong.size() < 5) {
            wrong.push_back(std::string(what) + " (vehicle " + std::to_string(e.demandId) + ", hour " +
                            std::to_string(e.hour) + ")");
        }
    };

    Hours now = 0.0;
    for (const TripEvent& e : run.events) {
        expect(e.hour >= now, e, "time ran backwards");
        now = e.hour;
        Vehicle& v = vehicles[e.demandId];
        Station& s = stations[e.node];
        const bool first = v.doing == Doing::Nothing;
        expect(first == (e.kind == Kind::Released), e, "a trip must begin with its release, once");
        if (!first && e.kind != Kind::Arrived) expect(e.node == v.at, e, "moved without driving");
        if (!first && e.kind != Kind::Arrived && e.kind != Kind::ServiceEnded) {
            expect(e.level == v.last.level, e, "level changed for no reason");
        }

        switch (e.kind) {
            case Kind::Released:
                v.doing = Doing::Idle;
                break;
            case Kind::Departed: {
                expect(v.doing == Doing::Idle, e, "departed while busy");
                const bool shaped = e.path.size() >= 2 && e.path.size() == e.pathKm.size();
                expect(shaped, e, "a leg needs a path");
                if (!shaped) break;
                expect(e.path.front() == e.node && e.pathKm.front() == 0.0, e, "path starts elsewhere");
                for (std::size_t i = 1; i < e.path.size(); ++i) {
                    expect(roadBetween(network, e.path[i - 1], e.path[i], e.pathKm[i] - e.pathKm[i - 1]), e,
                           "path leaves the road");
                }
                expect(std::abs((e.arrivalHour - e.hour) * scenario.config.speedKmh - e.pathKm.back()) < 1e-6,
                       e, "arrival time does not match the distance");
                v.driven += e.pathKm.back();
                v.doing = Doing::Driving;
                break;
            }
            case Kind::Arrived:
                expect(v.doing == Doing::Driving && e.node == v.last.path.back(), e, "arrived elsewhere");
                expect(e.hour == v.last.arrivalHour, e, "arrived at another time");
                expect(e.level < v.last.level, e, "drove for free");
                v.doing = Doing::Idle;
                break;
            case Kind::TurnedAway:
                expect(v.last.kind == Kind::Arrived, e, "refused without arriving");
                ++v.refusals;
                break;
            case Kind::Queued:
                expect(v.doing == Doing::Idle, e, "queued while busy");
                v.doing = Doing::Waiting;
                s.peakWaiting = std::max(s.peakWaiting, ++s.waiting);
                break;
            case Kind::ServiceStarted:
                expect(v.doing == Doing::Idle || v.doing == Doing::Waiting, e, "served while busy");
                if (v.doing == Doing::Waiting) {
                    v.waited += e.hour - v.last.hour;
                    --s.waiting;
                }
                v.doing = Doing::Charging;
                ++s.charging;
                expect(network.node(e.node).station && s.charging <= network.node(e.node).station->servers, e,
                       "more vehicles charging than chargers");
                break;
            case Kind::ServiceEnded:
                expect(v.doing == Doing::Charging, e, "unplugged without plugging in");
                v.served += e.hour - v.last.hour;
                v.doing = Doing::Idle;
                --s.charging;
                ++s.served;
                ++v.stops;
                break;
            case Kind::Completed:
            case Kind::Failed:
                expect(v.doing == Doing::Idle, e, "ended mid-journey");
                v.doing = Doing::Over;
                break;
        }
        v.at = e.node;
        v.last = e;
    }
    for (const auto& what : wrong) FAIL_CHECK(what);

    CHECK(vehicles.size() == run.trips.size());
    for (const TimedTrip& trip : run.trips) {
        INFO("vehicle " << trip.demandId);
        const Vehicle& v = vehicles.at(trip.demandId);
        REQUIRE(v.last.kind == (trip.completed ? Kind::Completed : Kind::Failed));
        CHECK(v.stops == static_cast<int>(trip.stops.size()));
        CHECK(v.refusals == trip.turnedAway);
        CHECK_THAT(v.driven, WithinAbs(trip.distanceKm, 1e-6));
        CHECK_THAT(v.waited, WithinAbs(trip.waitHours, 1e-6));
        CHECK_THAT(v.served, WithinAbs(trip.serviceHours, 1e-6));
        if (trip.completed) {
            CHECK(v.last.hour == trip.finishTime);
            CHECK(v.last.level == trip.levelAtFinish);
        }
    }
    for (const StationLoad& load : run.stations) {
        INFO(network.node(load.node).name);
        const Station& s = stations[load.node];
        CHECK(s.served == load.served);
        CHECK(s.peakWaiting == load.peakWaiting);
        CHECK(s.waiting == 0);
        CHECK(s.charging == 0);
    }
}

}  // namespace

TEST_CASE("a fleet replayed from its events is the fleet that ran", "[events]") {
    // Queues, top-ups that drive out and home, and stations that turn vehicles away.
    for (const char* name : {"hume", "sydney", "hume-trucks"}) {
        const Scenario scenario = dataset(name);
        for (const char* planner : {"farthest", "cheapest", "min-wait", "generalised", "optimal"}) {
            DYNAMIC_SECTION(name << " under " << planner) { replay(scenario, logged(scenario, planner)); }
        }
    }
}

TEST_CASE("the replayed fleets really queued, and really were turned away", "[events]") {
    const auto count = [](const FleetRun& run, Kind kind) {
        return std::count_if(run.events.begin(), run.events.end(),
                             [&](const TripEvent& e) { return e.kind == kind; });
    };
    CHECK(count(logged(dataset("hume"), "farthest"), Kind::Queued) > 0);
    CHECK(count(logged(dataset("hume-trucks"), "farthest"), Kind::TurnedAway) > 0);
    CHECK(count(logged(dataset("hume-trucks"), "farthest"), Kind::Failed) > 0);
}

TEST_CASE("recording changes nothing, and is off unless asked for", "[events]") {
    const Scenario scenario = dataset("hume");
    const FleetRun quiet = runFleet(scenario, "optimal");
    FleetRun loud = logged(scenario, "optimal");
    CHECK(quiet.events.empty());
    CHECK_FALSE(loud.events.empty());
    loud.events.clear();
    CHECK(json::write(scenario, loud) == json::write(scenario, quiet));
}

TEST_CASE("trips that go nowhere still begin and end", "[events]") {
    Scenario scenario = dataset("hume");
    Demand lost;
    lost.id = 1;
    lost.origin = 0;
    lost.destination = 999;
    lost.capacity = 60.0;
    lost.level = 60.0;
    Demand home = lost;  // already there, so there is no leg to drive
    home.id = 2;
    home.destination = 0;
    Demand nowhere = lost;
    nowhere.id = 3;
    nowhere.origin = 999;
    scenario.demands = {lost, home, nowhere};

    const FleetRun run = logged(scenario, "farthest");
    std::map<int, std::vector<Kind>> seen;
    for (const TripEvent& e : run.events) {
        seen[e.demandId].push_back(e.kind);
        CHECK(e.node == (e.demandId == 3 ? kNoNode : 0));
    }
    CHECK(seen[1] == std::vector<Kind>{Kind::Released, Kind::Failed});
    CHECK(seen[2] == std::vector<Kind>{Kind::Released, Kind::Completed});
    CHECK(seen[3] == std::vector<Kind>{Kind::Released, Kind::Failed});
    CHECK(json::write(scenario, run).find("\"type\":\"failed\",\"demandId\":3,\"node\":null") !=
          std::string::npos);
}
