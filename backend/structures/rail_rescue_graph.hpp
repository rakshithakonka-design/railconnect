#pragma once

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <limits>
#include <map>
#include <set>
#include <string>
#include <vector>

#include "../json.hpp"
#include "../validation.hpp"

namespace rc::structures {

/**
 * Custom Binary Min-Heap Priority Queue for Dijkstra's Shortest-Path Algorithm.
 * Implemented manually in C++17 (no std::priority_queue used).
 *
 * Time Complexities:
 *   - push (heapify_up):   O(log n)
 *   - pop  (heapify_down): O(log n)
 *   - top / empty / size:  O(1)
 */
template <typename T, typename Less>
class CustomMinHeap {
public:
    explicit CustomMinHeap(Less cmp = Less{}) : cmp_(cmp) {}

    bool empty() const { return data_.empty(); }
    size_t size() const { return data_.size(); }
    const T& top() const { return data_[0]; }

    void push(T item) {
        data_.push_back(std::move(item));
        heapify_up_(data_.size() - 1);
    }

    bool pop(T& out) {
        if (data_.empty()) return false;
        out = std::move(data_[0]);
        if (data_.size() == 1) {
            data_.pop_back();
            return true;
        }
        data_[0] = std::move(data_.back());
        data_.pop_back();
        heapify_down_(0);
        return true;
    }

private:
    std::vector<T> data_;
    Less cmp_;

    void heapify_up_(size_t idx) {
        while (idx > 0) {
            size_t parent = (idx - 1) / 2;
            if (cmp_(data_[idx], data_[parent])) {
                std::swap(data_[idx], data_[parent]);
                idx = parent;
            } else {
                break;
            }
        }
    }

    void heapify_down_(size_t idx) {
        size_t n = data_.size();
        while (true) {
            size_t smallest = idx;
            size_t left = 2 * idx + 1;
            size_t right = 2 * idx + 2;
            if (left < n && cmp_(data_[left], data_[smallest])) smallest = left;
            if (right < n && cmp_(data_[right], data_[smallest])) smallest = right;
            if (smallest != idx) {
                std::swap(data_[idx], data_[smallest]);
                idx = smallest;
            } else {
                break;
            }
        }
    }
};

struct GraphEdge {
    int64_t edge_id = 0;
    size_t from_idx = 0;
    size_t to_idx = 0;
    std::string from_station;
    std::string to_station;
    std::string from_code;
    std::string to_code;

    int64_t train_id = 0;
    std::string train_number;
    std::string train_name;
    std::string travel_class = "3A";
    int64_t boarding_index = 0;
    int64_t destination_index = 1;

    std::string departure_time;
    std::string arrival_time;
    int64_t dep_minutes = 0;       // 0..1439
    int64_t arr_minutes = 0;       // may exceed 1440 if overnight
    int64_t duration_minutes = 60;
    int64_t distance_km = 0;
    int64_t fare = 0;

    int64_t available_seats = 0;
    int64_t rac_available = 0;
    int64_t waiting_count = 0;

    Json to_json(int64_t layover_before_min = -1, const std::string& leg_date = "") const {
        Json o = Json::object();
        o["edge_id"] = edge_id;
        o["from_station"] = from_station;
        o["to_station"] = to_station;
        o["from_code"] = from_code;
        o["to_code"] = to_code;
        o["train_id"] = train_id;
        o["train_number"] = train_number;
        o["train_name"] = train_name;
        o["travel_class"] = travel_class;
        o["boarding_index"] = boarding_index;
        o["destination_index"] = destination_index;
        o["departure_time"] = departure_time;
        o["arrival_time"] = arrival_time;
        o["duration_minutes"] = duration_minutes;
        o["distance_km"] = distance_km;
        o["fare"] = fare;
        o["available_seats"] = available_seats;
        o["rac_available"] = rac_available;
        o["waiting_count"] = waiting_count;
        if (layover_before_min >= 0) o["transfer_wait_minutes"] = layover_before_min;
        else o["transfer_wait_minutes"] = nullptr;
        if (!leg_date.empty()) o["journey_date"] = leg_date;
        return o;
    }
};

struct StationVertex {
    size_t index = 0;
    std::string name;
    std::string code;
    std::vector<size_t> adj_edges; // indices into edges_

    Json to_json() const {
        Json o = Json::object();
        o["index"] = static_cast<int64_t>(index);
        o["name"] = name;
        o["code"] = code;
        o["out_degree"] = static_cast<int64_t>(adj_edges.size());
        return o;
    }
};

struct AlternativeJourney {
    std::vector<GraphEdge> legs;
    std::vector<int64_t> layovers_min;
    std::vector<std::string> leg_dates;
    int64_t total_duration_min = 0;
    int64_t total_travel_min = 0;
    int64_t total_wait_min = 0;
    int64_t total_fare = 0;
    int64_t total_distance_km = 0;
    int64_t transfers = 0;
    int64_t min_available_seats = 0;
    bool all_confirmed_available = false;
    double score = 0.0;
    std::string signature;
    std::string recommendation_tag;

    Json to_json() const {
        Json o = Json::object();
        o["transfers"] = transfers;
        o["total_duration_minutes"] = total_duration_min;
        o["total_travel_minutes"] = total_travel_min;
        o["total_wait_minutes"] = total_wait_min;
        o["total_fare"] = total_fare;
        o["total_distance_km"] = total_distance_km;
        o["min_available_seats"] = min_available_seats;
        o["all_confirmed_available"] = all_confirmed_available;
        o["availability_status"] = all_confirmed_available ? "Confirmed Seats Available"
                                 : (min_available_seats > 0 ? "Limited" : "RAC / Waiting Fallback");
        o["score"] = score;
        o["tag"] = recommendation_tag;
        o["signature"] = signature;

        Json larr = Json::array();
        for (size_t i = 0; i < legs.size(); ++i) {
            int64_t wait_before = (i == 0) ? -1 : layovers_min[i - 1];
            std::string ld = (i < leg_dates.size()) ? leg_dates[i] : "";
            larr.push_back(legs[i].to_json(wait_before, ld));
        }
        o["legs"] = std::move(larr);

        Json stations = Json::array();
        if (!legs.empty()) {
            stations.push_back(legs[0].from_station);
            for (const auto& lg : legs) stations.push_back(lg.to_station);
        }
        o["stations"] = std::move(stations);
        return o;
    }
};

struct DijkstraTraceStep {
    std::string action; // "visit" or "relax"
    std::string station;
    std::string via_train;
    int64_t cost = 0;
    std::string detail;

    Json to_json() const {
        Json o = Json::object();
        o["action"] = action;
        o["station"] = station;
        o["via_train"] = via_train;
        o["cost"] = cost;
        o["detail"] = detail;
        return o;
    }
};

struct RailRescueResult {
    std::vector<AlternativeJourney> alternatives;
    std::vector<DijkstraTraceStep> trace;
    std::vector<std::string> visited_order;
    std::vector<std::string> shortest_path_stations;
    size_t vertices_count = 0;
    size_t edges_count = 0;
    size_t min_heap_pops = 0;
    size_t relaxations = 0;
    double algorithm_time_us = 0.0;
    std::string weight_mode = "balanced";

    Json to_json() const {
        Json o = Json::object();
        o["weight_mode"] = weight_mode;
        o["vertices_count"] = static_cast<int64_t>(vertices_count);
        o["edges_count"] = static_cast<int64_t>(edges_count);
        o["min_heap_pops"] = static_cast<int64_t>(min_heap_pops);
        o["relaxations"] = static_cast<int64_t>(relaxations);
        o["algorithm_time_us"] = algorithm_time_us;
        o["complexity"] = "O((V + E) log V)";

        Json alt_arr = Json::array();
        for (const auto& a : alternatives) alt_arr.push_back(a.to_json());
        o["alternatives"] = std::move(alt_arr);

        Json vis = Json::array();
        for (const auto& s : visited_order) vis.push_back(s);
        o["visited_order"] = std::move(vis);

        Json sp = Json::array();
        for (const auto& s : shortest_path_stations) sp.push_back(s);
        o["shortest_path_stations"] = std::move(sp);

        Json tr = Json::array();
        for (size_t i = 0; i < trace.size() && i < 60; ++i) tr.push_back(trace[i].to_json());
        o["dijkstra_trace"] = std::move(tr);
        return o;
    }
};

inline int64_t parse_hhmm_to_minutes(const std::string& t, int64_t fallback = 0) {
    if (t.size() < 4 || t == "--:--" || t == "-") return fallback;
    size_t colon = t.find(':');
    if (colon == std::string::npos) return fallback;
    try {
        int h = std::stoi(t.substr(0, colon));
        int m = std::stoi(t.substr(colon + 1));
        if (h < 0 || h > 23 || m < 0 || m > 59) return fallback;
        return h * 60 + m;
    } catch (...) {
        return fallback;
    }
}

inline std::string add_days_to_iso_date(const std::string& iso_date, int64_t add_days) {
    if (add_days <= 0 || iso_date.size() != 10) return iso_date;
    std::tm tm_val{};
    tm_val.tm_year = std::atoi(iso_date.substr(0, 4).c_str()) - 1900;
    tm_val.tm_mon = std::atoi(iso_date.substr(5, 2).c_str()) - 1;
    tm_val.tm_mday = std::atoi(iso_date.substr(8, 2).c_str());
    tm_val.tm_hour = 12;
    std::time_t t = std::mktime(&tm_val) + add_days * 86400;
    std::tm out = utc_tm_from_time(t);
    char buf[32];
    std::snprintf(buf, sizeof(buf), "%04d-%02d-%02d",
                  out.tm_year + 1900, out.tm_mon + 1, out.tm_mday);
    return std::string(buf);
}

class StationGraph {
public:
    size_t ensure_vertex(const std::string& name, const std::string& code) {
        std::string key = to_lower(trim(name));
        auto it = name_to_idx_.find(key);
        if (it != name_to_idx_.end()) return it->second;
        size_t idx = vertices_.size();
        vertices_.push_back({idx, trim(name), to_upper(trim(code)), {}});
        name_to_idx_[key] = idx;
        if (!code.empty()) code_to_idx_[to_lower(trim(code))] = idx;
        return idx;
    }

    int64_t find_vertex_index(const std::string& query) const {
        std::string q = to_lower(trim(query));
        if (q.empty()) return -1;
        auto it = name_to_idx_.find(q);
        if (it != name_to_idx_.end()) return static_cast<int64_t>(it->second);
        auto cit = code_to_idx_.find(q);
        if (cit != code_to_idx_.end()) return static_cast<int64_t>(cit->second);
        for (const auto& v : vertices_) {
            if (to_lower(v.name).find(q) != std::string::npos) return static_cast<int64_t>(v.index);
        }
        return -1;
    }

    void add_edge(GraphEdge edge) {
        edge.edge_id = static_cast<int64_t>(edges_.size() + 1);
        size_t eidx = edges_.size();
        vertices_[edge.from_idx].adj_edges.push_back(eidx);
        edges_.push_back(std::move(edge));
    }

    const std::vector<StationVertex>& vertices() const { return vertices_; }
    const std::vector<GraphEdge>& edges() const { return edges_; }

    // Visualizer JSON snapshot of the weighted railway graph (nodes + unique corridor edges)
    Json to_visualizer_json() const {
        Json o = Json::object();
        o["vertex_count"] = static_cast<int64_t>(vertices_.size());
        o["edge_count"] = static_cast<int64_t>(edges_.size());

        Json nodes = Json::array();
        for (const auto& v : vertices_) nodes.push_back(v.to_json());
        o["vertices"] = std::move(nodes);

        // Include direct consecutive/summary edges cleanly for visualization
        Json edge_arr = Json::array();
        for (size_t i = 0; i < edges_.size(); ++i) {
            const auto& e = edges_[i];
            if (e.destination_index == e.boarding_index + 1) {
                Json eo = e.to_json();
                eo["weight_minutes"] = e.duration_minutes;
                edge_arr.push_back(std::move(eo));
            }
        }
        o["edges"] = std::move(edge_arr);
        return o;
    }

    /**
     * Runs Dijkstra's algorithm with a CustomMinHeap to discover and rank multiple
     * feasible direct & connecting journeys respecting arrival/departure times,
     * overnight crossings, minimum transfer wait time, and real seat availability.
     */
    RailRescueResult find_alternatives(
        const std::string& source_q,
        const std::string& dest_q,
        const std::string& journey_date,
        int64_t passengers = 1,
        int64_t min_transfer_min = 30,
        int64_t max_transfer_min = 720,
        int64_t max_transfers = 2,
        const std::string& weight_mode = "balanced",
        size_t max_results = 6,
        bool include_unavailable_direct = false) const {

        auto t0 = std::chrono::steady_clock::now();
        RailRescueResult result;
        result.vertices_count = vertices_.size();
        result.edges_count = edges_.size();
        result.weight_mode = weight_mode;

        int64_t src_i = find_vertex_index(source_q);
        int64_t dst_i = find_vertex_index(dest_q);
        if (src_i < 0 || dst_i < 0 || src_i == dst_i) {
            auto t1 = std::chrono::steady_clock::now();
            result.algorithm_time_us = std::chrono::duration<double, std::micro>(t1 - t0).count();
            return result;
        }
        size_t src = static_cast<size_t>(src_i);
        size_t dst = static_cast<size_t>(dst_i);

        struct SearchState {
            double cost = 0.0;
            size_t vertex = 0;
            int64_t last_train_id = -1;
            int64_t abs_arr_min = 0;
            int64_t total_travel_min = 0;
            int64_t total_wait_min = 0;
            int64_t total_fare = 0;
            int64_t total_dist = 0;
            std::vector<size_t> edge_path;
            std::vector<int64_t> layovers;
            std::vector<size_t> visited_vertices;
        };

        auto cmp = [](const SearchState& a, const SearchState& b) {
            if (a.cost != b.cost) return a.cost < b.cost;
            return a.edge_path.size() < b.edge_path.size();
        };

        auto compute_step_cost = [&](const GraphEdge& e, int64_t layover, bool is_transfer) -> double {
            double dur = static_cast<double>(e.duration_minutes + (is_transfer ? layover : 0));
            double fare = static_cast<double>(e.fare);
            double transfer_pen = is_transfer ? 120.0 : 0.0;
            double seat_pen = (e.available_seats >= passengers) ? 0.0 : 900.0;
            if (weight_mode == "fastest") return dur + (is_transfer ? 15.0 : 0.0) + seat_pen;
            if (weight_mode == "cheapest") return fare + dur * 0.05 + seat_pen;
            if (weight_mode == "min_transfers") return (is_transfer ? 5000.0 : 0.0) + dur + seat_pen * 0.2;
            // Balanced multi-objective score
            return dur * 0.65 + fare * 0.35 + transfer_pen + seat_pen;
        };

        // Run Dijkstra with custom binary min-heap allowing bounded state expansions to capture top-K alternatives
        CustomMinHeap<SearchState, decltype(cmp)> pq(cmp);
        SearchState start;
        start.vertex = src;
        start.visited_vertices.push_back(src);
        pq.push(std::move(start));

        std::map<std::pair<size_t, size_t>, int> expand_count; // (vertex, transfers) -> count
        std::set<std::string> seen_signatures;
        std::set<size_t> recorded_visited;

        constexpr size_t MAX_HEAP_POPS = 1200;
        while (!pq.empty() && result.min_heap_pops < MAX_HEAP_POPS && result.alternatives.size() < max_results * 3) {
            SearchState cur;
            pq.pop(cur);
            result.min_heap_pops++;

            if (recorded_visited.insert(cur.vertex).second) {
                result.visited_order.push_back(vertices_[cur.vertex].name);
                if (result.trace.size() < 40) {
                    result.trace.push_back({
                        "visit",
                        vertices_[cur.vertex].name,
                        cur.edge_path.empty() ? "ORIGIN" : edges_[cur.edge_path.back()].train_number,
                        static_cast<int64_t>(cur.cost),
                        "Popped minimum-cost state from CustomMinHeap"
                    });
                }
            }

            if (cur.vertex == dst && !cur.edge_path.empty()) {
                AlternativeJourney alt;
                alt.transfers = static_cast<int64_t>(cur.edge_path.size()) - 1;
                alt.total_travel_min = cur.total_travel_min;
                alt.total_wait_min = cur.total_wait_min;
                alt.total_duration_min = cur.total_travel_min + cur.total_wait_min;
                alt.total_fare = cur.total_fare;
                alt.total_distance_km = cur.total_dist;
                alt.layovers_min = cur.layovers;
                alt.min_available_seats = std::numeric_limits<int64_t>::max();
                alt.all_confirmed_available = true;

                std::string sig;
                int64_t cur_abs = 0;
                for (size_t i = 0; i < cur.edge_path.size(); ++i) {
                    const auto& e = edges_[cur.edge_path[i]];
                    alt.legs.push_back(e);
                    if (!sig.empty()) sig += "|";
                    sig += std::to_string(e.train_id) + ":" + e.from_code + "->" + e.to_code;
                    if (e.available_seats < alt.min_available_seats) alt.min_available_seats = e.available_seats;
                    if (e.available_seats < passengers) alt.all_confirmed_available = false;

                    int64_t day_offset = 0;
                    if (i == 0) {
                        cur_abs = e.dep_minutes;
                        day_offset = 0;
                    } else {
                        cur_abs += cur.layovers[i - 1];
                        day_offset = cur_abs / 1440;
                    }
                    alt.leg_dates.push_back(add_days_to_iso_date(journey_date, day_offset));
                    cur_abs += e.duration_minutes;
                }
                if (alt.min_available_seats == std::numeric_limits<int64_t>::max()) alt.min_available_seats = 0;
                alt.signature = sig;
                alt.score = std::round(cur.cost * 10.0) / 10.0;

                if (seen_signatures.insert(sig).second) {
                    if (alt.all_confirmed_available || (include_unavailable_direct && alt.transfers == 0)) {
                        if (result.shortest_path_stations.empty()) {
                            result.shortest_path_stations.push_back(alt.legs[0].from_station);
                            for (const auto& lg : alt.legs) result.shortest_path_stations.push_back(lg.to_station);
                        }
                        result.alternatives.push_back(std::move(alt));
                    }
                }
                continue;
            }

            size_t hops = cur.edge_path.size();
            if (static_cast<int64_t>(hops) > max_transfers) continue;
            auto ek = std::make_pair(cur.vertex, hops);
            if (++expand_count[ek] > 18) continue;

            for (size_t eidx : vertices_[cur.vertex].adj_edges) {
                const auto& e = edges_[eidx];
                // Skip unavailable legs for connecting rescues unless explicitly allowed
                if (e.available_seats < passengers && !(include_unavailable_direct && hops == 0 && e.to_idx == dst)) {
                    continue;
                }
                // Avoid taking the same train on two consecutive legs (already covered by segment edges)
                if (cur.last_train_id == e.train_id) continue;
                // Avoid cycles
                if (std::find(cur.visited_vertices.begin(), cur.visited_vertices.end(), e.to_idx) != cur.visited_vertices.end()) {
                    continue;
                }

                int64_t layover = 0;
                int64_t next_abs_arr = 0;
                bool is_transfer = !cur.edge_path.empty();
                if (!is_transfer) {
                    next_abs_arr = e.dep_minutes + e.duration_minutes;
                } else {
                    int64_t prev_mod = ((cur.abs_arr_min % 1440) + 1440) % 1440;
                    layover = e.dep_minutes - prev_mod;
                    if (layover < min_transfer_min) {
                        layover += 1440; // next-day connection
                    }
                    if (layover < min_transfer_min || layover > max_transfer_min) continue;
                    next_abs_arr = cur.abs_arr_min + layover + e.duration_minutes;
                }

                double step_cost = compute_step_cost(e, layover, is_transfer);
                SearchState nxt;
                nxt.cost = cur.cost + step_cost;
                nxt.vertex = e.to_idx;
                nxt.last_train_id = e.train_id;
                nxt.abs_arr_min = next_abs_arr;
                nxt.total_travel_min = cur.total_travel_min + e.duration_minutes;
                nxt.total_wait_min = cur.total_wait_min + layover;
                nxt.total_fare = cur.total_fare + e.fare;
                nxt.total_dist = cur.total_dist + e.distance_km;
                nxt.edge_path = cur.edge_path;
                nxt.edge_path.push_back(eidx);
                nxt.layovers = cur.layovers;
                if (is_transfer) nxt.layovers.push_back(layover);
                nxt.visited_vertices = cur.visited_vertices;
                nxt.visited_vertices.push_back(e.to_idx);

                result.relaxations++;
                if (result.trace.size() < 40) {
                    result.trace.push_back({
                        "relax",
                        e.from_station + " → " + e.to_station,
                        e.train_number,
                        static_cast<int64_t>(nxt.cost),
                        is_transfer
                            ? ("Transfer layover " + std::to_string(layover) + "m valid (≥" + std::to_string(min_transfer_min) + "m)")
                            : ("Initial departure " + e.departure_time + " (" + std::to_string(e.available_seats) + " seats open)")
                    });
                }
                pq.push(std::move(nxt));
            }
        }

        // Rank alternatives cleanly and tag highlights
        std::sort(result.alternatives.begin(), result.alternatives.end(), [](const AlternativeJourney& a, const AlternativeJourney& b) {
            if (a.all_confirmed_available != b.all_confirmed_available) return a.all_confirmed_available > b.all_confirmed_available;
            return a.score < b.score;
        });
        if (result.alternatives.size() > max_results) result.alternatives.resize(max_results);

        if (!result.alternatives.empty()) {
            size_t fast_i = 0, cheap_i = 0, min_t_i = 0;
            for (size_t i = 1; i < result.alternatives.size(); ++i) {
                if (result.alternatives[i].total_duration_min < result.alternatives[fast_i].total_duration_min) fast_i = i;
                if (result.alternatives[i].total_fare < result.alternatives[cheap_i].total_fare) cheap_i = i;
                if (result.alternatives[i].transfers < result.alternatives[min_t_i].transfers) min_t_i = i;
            }
            for (size_t i = 0; i < result.alternatives.size(); ++i) {
                if (i == 0) result.alternatives[i].recommendation_tag = "Best Overall";
                else if (i == fast_i) result.alternatives[i].recommendation_tag = "Fastest";
                else if (i == cheap_i) result.alternatives[i].recommendation_tag = "Lowest Fare";
                else if (i == min_t_i) result.alternatives[i].recommendation_tag = "Fewest Transfers";
                else result.alternatives[i].recommendation_tag = "Alternative";
            }
        }

        auto t1 = std::chrono::steady_clock::now();
        result.algorithm_time_us = std::chrono::duration<double, std::micro>(t1 - t0).count();
        return result;
    }

private:
    std::vector<StationVertex> vertices_;
    std::vector<GraphEdge> edges_;
    std::map<std::string, size_t> name_to_idx_;
    std::map<std::string, size_t> code_to_idx_;
};

} // namespace rc::structures
