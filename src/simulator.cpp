#include "evnet/simulator.hpp"

#include <algorithm>
#include <cmath>
#include <queue>
#include <utility>

namespace evnet {
namespace {

/// One scheduled moment: agent `index` becomes ready to act at `time`, having
/// reached whatever node it was travelling to (or finished charging where it was).
struct Event {
    Hours time{0.0};
    std::size_t index{0};

    /// Ties broken by index so the run is reproducible. Determinism matters here
    /// more than usual: the whole output is a comparison between planners, and a
    /// comparison against a coin flip measures nothing.
    bool operator>(const Event& other) const {
        if (time != other.time) return time > other.time;
        return index > other.index;
    }
};

/// An agent in flight.
struct Runner {
    NodeId at{kNoNode};
    NodeId headingFor{kNoNode};  ///< the station the last decision drove towards
    Resource level{0.0};
    int steps{0};
    bool done{false};
    TimedTrip trip;
};

}  // namespace

Simulator::Simulator(const Network& network, const Router& router, SimulatorConfig config)
    : network_(&network), router_(&router), config_(config) {
    config_.validate();
}

std::vector<TimedTrip> Simulator::run(const std::vector<Demand>& demands,
                                      const Planner& planner,
                                      StationRuntime& runtime) const {
    const FeasibilityConfig feasibility = config_.feasibility();

    std::vector<Runner> runners(demands.size());
    std::priority_queue<Event, std::vector<Event>, std::greater<Event>> schedule;

    for (std::size_t i = 0; i < demands.size(); ++i) {
        const Demand& demand = demands[i];
        demand.validate();
        Runner& runner = runners[i];
        runner.at = demand.origin;
        runner.level = demand.level;
        runner.trip.demandId = demand.id;
        runner.trip.releaseTime = demand.releaseHour;
        runner.trip.finishTime = demand.releaseHour;

        if (!network_->contains(demand.origin) || !network_->contains(demand.destination)) {
            runner.done = true;
            runner.trip.failure = "origin or destination is not a node in this network";
            continue;
        }
        schedule.push(Event{demand.releaseHour, i});
    }

    while (!schedule.empty()) {
        const Event event = schedule.top();
        schedule.pop();

        Runner& runner = runners[event.index];
        if (runner.done) continue;
        const Demand& demand = demands[event.index];

        if (++runner.steps > config_.maxStepsPerVehicle) {
            runner.done = true;
            runner.trip.failure = "exceeded " + std::to_string(config_.maxStepsPerVehicle) +
                                  " steps without reaching the destination";
            continue;
        }

        AgentState agent;
        agent.id = demand.id;
        agent.at = runner.at;
        agent.destination = demand.destination;
        agent.level = runner.level;
        agent.capacity = demand.capacity;
        agent.consumption = demand.consumption;
        agent.now = event.time;

        // Arrived where we were heading, and it filled up on the way. Whatever
        // decides next will see the refusal and route elsewhere; this only records it.
        const bool arrived = runner.headingFor != kNoNode && runner.at == runner.headingFor;
        const bool refused = arrived && runtime.expectedWait(runner.at, event.time) == kNoAdmission;
        if (refused) ++runner.trip.turnedAway;
        runner.headingFor = kNoNode;

        // Charge here, now, and return when the agent is free again. The station, not
        // the planner, decides what is delivered: ask the domain what this request
        // actually leaves the agent with. Where it grants the request as made, the
        // requested amount is used unchanged, so no rounding is introduced by asking
        // -- unless the battery had no room for all of it, in which case only what
        // fitted was delivered, and only that is billed.
        const auto serve = [&](Resource amount) {
            const Resource requested = std::min(demand.capacity, runner.level + amount);
            const bool fits = runner.level + amount <= demand.capacity;
            const Resource after =
                network_->domain().levelAfterService(runner.level, requested, demand.capacity);
            const Resource delivered = after == requested && fits ? amount : after - runner.level;

            const ServiceRecord record = runtime.admit(runner.at, demand.id, event.time, delivered);
            const Dollars cost = delivered * network_->node(runner.at).station->pricePerUnit;
            runner.level = after;
            runner.trip.stops.push_back(
                Stop{runner.at, delivered, cost, record.wait(), record.service(), after,
                     record.arrival});
            runner.trip.energyCost += cost;
            runner.trip.waitHours += record.wait();
            runner.trip.serviceHours += record.service();
            return record.finish;
        };
        const auto drive = [&](Km leg) {
            const Hours travel = drivingTime(leg, config_.speedKmh);
            runner.level -= network_->domain().resourceForDistance(leg, demand.consumption);
            runner.trip.distanceKm += leg;
            runner.trip.drivingHours += travel;
            runner.trip.travelCost = runner.trip.distanceKm * config_.travelCostPerKm;
            return travel;
        };

        // A top-up mission is one decision -- where to charge -- and then two events:
        // reaching the station, and being served. They have to be separate events. It
        // was once resolved in a single step, reserving the charger at departure, so a
        // car two hours away could hold up one standing next to it.
        if (demand.isTopUp()) {
            if (!arrived || refused) {
                const auto candidates = buildTopUpCandidates(*network_, *router_, runtime, agent,
                                                             demand.requiredAmount, feasibility);
                const Candidate* chosen =
                    candidates.empty() ? nullptr : planner.scoringPolicy().choose(candidates);
                if (chosen == nullptr) {
                    runner.done = true;
                    runner.trip.failure = "no reachable charging station can serve a " +
                                          std::to_string(static_cast<int>(demand.requiredAmount)) +
                                          " kWh top-up from " + network_->node(runner.at).name;
                    continue;
                }
                if (chosen->node != runner.at) {
                    const Hours travel = drive(chosen->detourKm);
                    runner.at = chosen->node;
                    runner.headingFor = chosen->node;
                    schedule.push(Event{event.time + travel, event.index});
                    continue;
                }
            }

            const Hours unplugged = serve(demand.requiredAmount);
            runner.trip.shortfall =
                topUpShortfall(demand.requiredAmount, runner.trip.stops.back().amount);
            runner.trip.finishTime =
                unplugged + drive(router_->distance(runner.at, demand.destination));  // and home again
            runner.trip.levelAtFinish = runner.level;
            runner.trip.completed = true;
            runner.done = true;
            continue;
        }

        const Action action = planner.decide(agent, runtime);

        switch (action.kind) {
            case Action::Kind::DriveToDestination: {
                runner.trip.finishTime =
                    event.time + drive(router_->distance(runner.at, demand.destination));
                runner.trip.levelAtFinish = runner.level;
                runner.trip.completed = true;
                runner.done = true;
                break;
            }

            case Action::Kind::DriveToStation: {
                const Km leg = router_->distance(runner.at, action.target);
                if (leg == Router::kUnreachable) {
                    runner.done = true;
                    runner.trip.failure = "planner chose an unreachable station";
                    break;
                }
                const Hours travel = drive(leg);
                runner.at = action.target;
                runner.headingFor = action.target;
                // Decide again on arrival: congestion may have moved on since.
                schedule.push(Event{event.time + travel, event.index});
                break;
            }

            case Action::Kind::ServiceHere: {
                if (!network_->canServe(runner.at)) {
                    runner.done = true;
                    runner.trip.failure = "planner chose to charge where there is no working station";
                    break;
                }
                // The agent is occupied until it unplugs.
                schedule.push(Event{serve(action.amount), event.index});
                break;
            }

            case Action::Kind::Infeasible:
            default: {
                runner.done = true;
                runner.trip.failure = action.reason;
                break;
            }
        }
    }

    std::vector<TimedTrip> trips;
    trips.reserve(runners.size());
    for (auto& runner : runners) trips.push_back(std::move(runner.trip));
    return trips;
}

TimedSummary Simulator::summarise(const std::vector<TimedTrip>& trips,
                                  const StationRuntime& runtime,
                                  const std::string& plannerName) const {
    TimedSummary summary;
    summary.planner = plannerName;
    summary.demands = static_cast<int>(trips.size());

    std::vector<Hours> waits;
    double totalStops = 0.0;
    for (const auto& trip : trips) {
        summary.turnedAway += trip.turnedAway;
        if (!trip.completed) {
            ++summary.stranded;
            continue;
        }
        ++summary.completed;
        if (trip.shortfall > 0.0) ++summary.underfilled;
        summary.meanMoneyCost += trip.moneyCost();
        summary.meanGeneralisedCost += trip.generalisedCost(config_.valueOfTimePerHour);
        summary.meanWaitHours += trip.waitHours;
        summary.meanElapsedHours += trip.elapsed();
        totalStops += static_cast<double>(trip.stops.size());
        waits.push_back(trip.waitHours);
        summary.makespan = std::max(summary.makespan, trip.finishTime);
    }

    if (summary.completed > 0) {
        const auto n = static_cast<double>(summary.completed);
        summary.meanMoneyCost /= n;
        summary.meanGeneralisedCost /= n;
        summary.meanWaitHours /= n;
        summary.meanElapsedHours /= n;
        summary.meanStops = totalStops / n;

        std::sort(waits.begin(), waits.end());
        const auto rank = static_cast<std::size_t>(std::ceil(0.95 * n));
        summary.p95WaitHours = waits[std::min(waits.size() - 1, rank == 0 ? 0 : rank - 1)];
        summary.maxWaitHours = waits.back();
    }

    summary.peakStation = "-";
    summary.busiestStation = "-";
    for (const NodeId id : network_->stationNodes()) {
        const auto [peak, when] = runtime.peakWaiting(id);
        (void)when;
        if (peak > summary.peakWaiting) {
            summary.peakWaiting = peak;
            summary.peakStation = network_->node(id).name;
        }
        const double used = runtime.utilisation(id, summary.makespan);
        if (used > summary.peakUtilisation) {
            summary.peakUtilisation = used;
            summary.busiestStation = network_->node(id).name;
        }
    }
    return summary;
}

std::vector<TimeSeriesSample> sampleTimeSeries(const Network& network,
                                               const StationRuntime& runtime,
                                               Hours horizon,
                                               Hours interval) {
    std::vector<TimeSeriesSample> samples;
    if (interval <= 0.0 || horizon < 0.0) return samples;

    const auto stations = network.stationNodes();
    for (Hours t = 0.0; t <= horizon + 1e-9; t += interval) {
        for (const NodeId id : stations) {
            TimeSeriesSample sample;
            sample.time = t;
            sample.node = id;
            sample.station = network.node(id).name;
            sample.waiting = runtime.waitingAt(id, t);
            sample.charging = runtime.chargingAt(id, t);
            sample.servers = network.node(id).station->servers;
            samples.push_back(sample);
        }
    }
    return samples;
}

}  // namespace evnet
