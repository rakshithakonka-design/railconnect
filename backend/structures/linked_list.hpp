#pragma once

#include <algorithm>
#include <cctype>
#include <cstdint>
#include <regex>
#include <set>
#include <string>
#include <vector>

#include "../json.hpp"

namespace rc::structures {

struct PassengerRecord {
    int64_t passenger_id = 0;
    std::string pnr;
    std::string passenger_name;
    int64_t passenger_age = 0;
    int64_t seat_number = 0;
    int64_t waiting_number = 0;
    int64_t train_id = 0;
    std::string journey_date;
    std::string travel_class = "3A";
    std::string boarding_station;
    std::string destination_station;
    int64_t boarding_index = 0;
    int64_t destination_index = 0;
    std::string berth_type;
    std::string status; // Confirmed, RAC, Waiting, Cancelled
    std::string created_at;

    Json to_json() const {
        Json obj = Json::object();
        obj["passenger_id"] = passenger_id;
        obj["pnr"] = pnr;
        obj["passenger_name"] = passenger_name;
        obj["passenger_age"] = passenger_age;
        if (seat_number > 0) obj["seat_number"] = seat_number;
        else obj["seat_number"] = nullptr;
        if (waiting_number > 0) obj["waiting_number"] = waiting_number;
        else obj["waiting_number"] = nullptr;
        obj["train_id"] = train_id;
        obj["journey_date"] = journey_date;
        obj["travel_class"] = travel_class;
        if (!boarding_station.empty()) obj["boarding_station"] = boarding_station;
        else obj["boarding_station"] = nullptr;
        if (!destination_station.empty()) obj["destination_station"] = destination_station;
        else obj["destination_station"] = nullptr;
        obj["boarding_index"] = boarding_index;
        obj["destination_index"] = destination_index;
        if (!berth_type.empty()) obj["berth_type"] = berth_type;
        else obj["berth_type"] = nullptr;
        obj["status"] = status;
        obj["created_at"] = created_at;
        return obj;
    }
};

struct StationStop {
    std::string station_id;
    std::string station_name;
    std::string station_code;
    std::string arrival_time;
    std::string departure_time;
    int64_t distance_km = 0;

    Json to_json() const {
        Json obj = Json::object();
        obj["station_id"] = station_id;
        obj["station_name"] = station_name;
        obj["station_code"] = station_code;
        obj["arrival_time"] = arrival_time;
        obj["departure_time"] = departure_time;
        obj["distance_km"] = distance_km;
        return obj;
    }
};

inline bool is_valid_hhmm_or_dash(const std::string& t) {
    if (t.empty() || t == "--:--" || t == "-") return true;
    static const std::regex re(R"(^([01]\d|2[0-3]):[0-5]\d$)");
    return std::regex_match(t, re);
}

/**
 * Custom Singly Linked List for Train Route Station Management.
 * Each node represents a station stop linked strictly via raw pointers (next).
 * Maintains explicit head_, tail_, and count_ invariants with zero memory leaks.
 *
 * Time Complexities:
 *   - Insert at head:     O(1)
 *   - Insert at tail:     O(1)
 *   - Insert at position: O(n)
 *   - Search station:     O(n)
 *   - Delete station:     O(n)
 *   - Update station:     O(n)
 *   - Validate / Dist:    O(n)
 */
class RouteLinkedList {
public:
    struct Node {
        StationStop data;
        Node* next = nullptr;
        explicit Node(StationStop s) : data(std::move(s)) {}
    };

    RouteLinkedList() = default;
    ~RouteLinkedList() { clear(); }

    RouteLinkedList(const RouteLinkedList&) = delete;
    RouteLinkedList& operator=(const RouteLinkedList&) = delete;

    void clear() {
        Node* cur = head_;
        while (cur) {
            Node* nxt = cur->next;
            delete cur;
            cur = nxt;
        }
        head_ = nullptr;
        tail_ = nullptr;
        count_ = 0;
    }

    // O(1) insertion at head
    void insert_head(StationStop stop) {
        Node* node = new Node(std::move(stop));
        node->next = head_;
        head_ = node;
        if (!tail_) tail_ = node;
        ++count_;
    }

    // O(1) insertion at tail
    void insert_tail(StationStop stop) {
        Node* node = new Node(std::move(stop));
        if (!tail_) {
            head_ = tail_ = node;
        } else {
            tail_->next = node;
            tail_ = node;
        }
        ++count_;
    }

    // O(n) insertion at 0-based position (clamped to [0, count_])
    size_t insert_at(StationStop stop, size_t position) {
        if (position == 0 || !head_) {
            insert_head(std::move(stop));
            return 0;
        }
        if (position >= count_) {
            size_t idx = count_;
            insert_tail(std::move(stop));
            return idx;
        }
        Node* prev = head_;
        for (size_t i = 0; i + 1 < position && prev->next; ++i) {
            prev = prev->next;
        }
        Node* node = new Node(std::move(stop));
        node->next = prev->next;
        prev->next = node;
        if (!node->next) tail_ = node;
        ++count_;
        return position;
    }

    // O(n) deletion by station_id, code, or name
    bool delete_by_id(const std::string& station_id, StationStop* removed = nullptr, int64_t* visited_steps = nullptr) {
        std::string target = lower_str(station_id);
        Node* prev = nullptr;
        Node* cur = head_;
        int64_t steps = 0;
        while (cur) {
            ++steps;
            if (lower_str(cur->data.station_id) == target ||
                lower_str(cur->data.station_code) == target ||
                lower_str(cur->data.station_name) == target) {
                if (removed) *removed = cur->data;
                if (visited_steps) *visited_steps = steps;
                if (prev) prev->next = cur->next;
                else head_ = cur->next;
                if (cur == tail_) tail_ = prev;
                delete cur;
                --count_;
                return true;
            }
            prev = cur;
            cur = cur->next;
        }
        if (visited_steps) *visited_steps = steps;
        return false;
    }

    // O(n) linear search by station ID, code, or name (tracks visited nodes for animation)
    const StationStop* search(const std::string& query, std::vector<int64_t>* visited_indices = nullptr, int64_t* found_index = nullptr) const {
        std::string q = lower_str(query);
        if (found_index) *found_index = -1;
        if (q.empty()) return nullptr;
        Node* cur = head_;
        int64_t idx = 0;
        while (cur) {
            if (visited_indices) visited_indices->push_back(idx);
            if (lower_str(cur->data.station_id) == q ||
                lower_str(cur->data.station_code) == q ||
                lower_str(cur->data.station_name) == q ||
                lower_str(cur->data.station_name).find(q) != std::string::npos) {
                if (found_index) *found_index = idx;
                return &cur->data;
            }
            cur = cur->next;
            ++idx;
        }
        return nullptr;
    }

    // O(n) exact-first lookup returning 0-based index (-1 if not found)
    int64_t find_station_index(const std::string& query, StationStop* out_stop = nullptr) const {
        std::string q = lower_str(query);
        if (q.empty()) return -1;
        // Pass 1: exact match on station_id, station_code, or station_name
        Node* cur = head_;
        int64_t idx = 0;
        while (cur) {
            if (lower_str(cur->data.station_id) == q ||
                lower_str(cur->data.station_code) == q ||
                lower_str(cur->data.station_name) == q) {
                if (out_stop) *out_stop = cur->data;
                return idx;
            }
            cur = cur->next;
            ++idx;
        }
        // Pass 2: substring match on station_name
        cur = head_;
        idx = 0;
        while (cur) {
            if (lower_str(cur->data.station_name).find(q) != std::string::npos) {
                if (out_stop) *out_stop = cur->data;
                return idx;
            }
            cur = cur->next;
            ++idx;
        }
        return -1;
    }

    // O(n) station pair validation for segment-based booking
    bool validate_segment(const std::string& boarding, const std::string& destination,
                          int64_t& out_start_idx, int64_t& out_end_idx,
                          StationStop& out_start_stop, StationStop& out_end_stop,
                          std::string& out_error) const {
        if (count_ < 2) {
            out_error = "Train route has fewer than 2 stations.";
            return false;
        }
        out_start_idx = find_station_index(boarding, &out_start_stop);
        if (out_start_idx < 0) {
            out_error = "Boarding station '" + boarding + "' does not exist on this train's route.";
            return false;
        }
        out_end_idx = find_station_index(destination, &out_end_stop);
        if (out_end_idx < 0) {
            out_error = "Destination station '" + destination + "' does not exist on this train's route.";
            return false;
        }
        if (out_start_idx >= out_end_idx) {
            out_error = "Boarding station (" + out_start_stop.station_name + ") must appear strictly before destination (" + out_end_stop.station_name + ") in the route.";
            return false;
        }
        return true;
    }

    // O(n) check duplicate station ID, code, or name
    bool has_duplicate(const std::string& station_id, const std::string& code,
                       const std::string& name, const std::string& exclude_id = "") const {
        std::string tid = lower_str(station_id);
        std::string tcode = lower_str(code);
        std::string tname = lower_str(name);
        std::string texcl = lower_str(exclude_id);
        Node* cur = head_;
        while (cur) {
            if (!texcl.empty() && lower_str(cur->data.station_id) == texcl) {
                cur = cur->next;
                continue;
            }
            if ((!tid.empty() && lower_str(cur->data.station_id) == tid) ||
                (!tcode.empty() && lower_str(cur->data.station_code) == tcode) ||
                (!tname.empty() && lower_str(cur->data.station_name) == tname)) {
                return true;
            }
            cur = cur->next;
        }
        return false;
    }

    // O(n) validate route ordering, uniqueness, time formats, and min length
    bool validate_route(std::string& out_error) const {
        if (count_ < 2) {
            out_error = "A valid train route requires at least 2 stations.";
            return false;
        }
        std::set<std::string> seen_ids;
        std::set<std::string> seen_codes;
        int64_t prev_dist = -1;
        Node* cur = head_;
        while (cur) {
            std::string lid = lower_str(cur->data.station_id);
            std::string lcode = lower_str(cur->data.station_code);
            if (!lid.empty() && !seen_ids.insert(lid).second) {
                out_error = "Duplicate station ID in route: " + cur->data.station_id;
                return false;
            }
            if (!lcode.empty() && !seen_codes.insert(lcode).second) {
                out_error = "Duplicate station code in route: " + cur->data.station_code;
                return false;
            }
            if (cur->data.distance_km < 0) {
                out_error = "Distance cannot be negative for station " + cur->data.station_name;
                return false;
            }
            if (prev_dist >= 0 && cur->data.distance_km < prev_dist) {
                out_error = "Route distances must be in non-decreasing order at " + cur->data.station_name;
                return false;
            }
            if (!is_valid_hhmm_or_dash(cur->data.arrival_time)) {
                out_error = "Invalid arrival time format (HH:MM) at " + cur->data.station_name;
                return false;
            }
            if (!is_valid_hhmm_or_dash(cur->data.departure_time)) {
                out_error = "Invalid departure time format (HH:MM) at " + cur->data.station_name;
                return false;
            }
            prev_dist = cur->data.distance_km;
            cur = cur->next;
        }
        return true;
    }

    // O(n) update station node in place
    bool update_station(const std::string& station_id, const StationStop& updated) {
        std::string target = lower_str(station_id);
        Node* cur = head_;
        while (cur) {
            if (lower_str(cur->data.station_id) == target) {
                if (!updated.station_name.empty()) cur->data.station_name = updated.station_name;
                if (!updated.station_code.empty()) cur->data.station_code = updated.station_code;
                if (!updated.arrival_time.empty()) cur->data.arrival_time = updated.arrival_time;
                if (!updated.departure_time.empty()) cur->data.departure_time = updated.departure_time;
                if (updated.distance_km >= 0) cur->data.distance_km = updated.distance_km;
                return true;
            }
            cur = cur->next;
        }
        return false;
    }

    // O(1) head & tail accessors
    const StationStop* head_station() const { return head_ ? &head_->data : nullptr; }
    const StationStop* tail_station() const { return tail_ ? &tail_->data : nullptr; }

    // O(n) calculate total route distance from starting station to terminus
    int64_t total_distance_km() const {
        if (!head_) return 0;
        int64_t max_dist = 0;
        Node* cur = head_;
        while (cur) {
            if (cur->data.distance_km > max_dist) max_dist = cur->data.distance_km;
            cur = cur->next;
        }
        return max_dist;
    }

    size_t size() const { return count_; }
    bool empty() const { return count_ == 0; }

    std::vector<StationStop> to_vector() const {
        std::vector<StationStop> out;
        Node* cur = head_;
        while (cur) {
            out.push_back(cur->data);
            cur = cur->next;
        }
        return out;
    }

    Json traverse_json() const {
        Json arr = Json::array();
        Node* cur = head_;
        int64_t idx = 0;
        while (cur) {
            Json o = cur->data.to_json();
            o["index"] = idx++;
            o["is_head"] = (cur == head_);
            o["is_tail"] = (cur == tail_);
            o["has_next"] = (cur->next != nullptr);
            o["next_station_id"] = cur->next ? Json(cur->next->data.station_id) : Json(nullptr);
            o["next_station_name"] = cur->next ? Json(cur->next->data.station_name) : Json(nullptr);
            arr.push_back(std::move(o));
            cur = cur->next;
        }
        return arr;
    }

    std::string display() const {
        if (!head_) return "HEAD -> NULL";
        std::string out;
        Node* cur = head_;
        while (cur) {
            if (!out.empty()) out += " \xe2\x86\x92 ";
            out += cur->data.station_name;
            if (!cur->data.station_code.empty()) {
                out += " (" + cur->data.station_code + ")";
            }
            cur = cur->next;
        }
        out += " \xe2\x86\x92 NULL";
        return out;
    }

private:
    Node* head_ = nullptr;
    Node* tail_ = nullptr;
    size_t count_ = 0;

    static std::string lower_str(std::string s) {
        std::transform(s.begin(), s.end(), s.begin(), [](unsigned char c) {
            return static_cast<char>(std::tolower(c));
        });
        return s;
    }
};

/**
 * Custom Singly Linked List for confirmed passenger records on a train.
 * Maintains head_, tail_, and count_ pointers; all nodes freed on clear/destruction.
 *
 * Time Complexities:
 *   - Insert at head/tail: O(1)
 *   - Delete by PNR:       O(n)
 *   - Search by PNR:       O(n)
 *   - Traverse:            O(n)
 */
class LinkedList {
public:
    struct Node {
        PassengerRecord data;
        Node* next = nullptr;
        explicit Node(PassengerRecord rec) : data(std::move(rec)) {}
    };

    LinkedList() = default;
    ~LinkedList() { clear(); }

    LinkedList(const LinkedList&) = delete;
    LinkedList& operator=(const LinkedList&) = delete;

    void clear() {
        Node* cur = head_;
        while (cur) {
            Node* nxt = cur->next;
            delete cur;
            cur = nxt;
        }
        head_ = nullptr;
        tail_ = nullptr;
        count_ = 0;
    }

    // O(1) insertion at head
    void insert_head(PassengerRecord rec) {
        Node* node = new Node(std::move(rec));
        node->next = head_;
        head_ = node;
        if (!tail_) tail_ = node;
        ++count_;
    }

    // O(1) insertion at tail
    void insert(PassengerRecord rec) {
        Node* node = new Node(std::move(rec));
        if (!tail_) {
            head_ = tail_ = node;
        } else {
            tail_->next = node;
            tail_ = node;
        }
        ++count_;
    }

    // O(n) deletion by PNR
    bool remove_by_pnr(const std::string& pnr, PassengerRecord* removed = nullptr, int64_t* visited_steps = nullptr) {
        Node* prev = nullptr;
        Node* cur = head_;
        int64_t steps = 0;
        while (cur) {
            ++steps;
            if (cur->data.pnr == pnr) {
                if (removed) *removed = cur->data;
                if (visited_steps) *visited_steps = steps;
                if (prev) prev->next = cur->next;
                else head_ = cur->next;
                if (cur == tail_) tail_ = prev;
                delete cur;
                --count_;
                return true;
            }
            prev = cur;
            cur = cur->next;
        }
        if (visited_steps) *visited_steps = steps;
        return false;
    }

    // O(n) linear search by PNR
    const PassengerRecord* search(const std::string& pnr, std::vector<int64_t>* visited_indices = nullptr, int64_t* found_index = nullptr) const {
        if (found_index) *found_index = -1;
        Node* cur = head_;
        int64_t idx = 0;
        while (cur) {
            if (visited_indices) visited_indices->push_back(idx);
            if (cur->data.pnr == pnr) {
                if (found_index) *found_index = idx;
                return &cur->data;
            }
            cur = cur->next;
            ++idx;
        }
        return nullptr;
    }

    std::string head_pnr() const { return head_ ? head_->data.pnr : ""; }
    std::string tail_pnr() const { return tail_ ? tail_->data.pnr : ""; }
    size_t size() const { return count_; }
    bool empty() const { return count_ == 0; }

    Json traverse_json() const {
        Json arr = Json::array();
        Node* cur = head_;
        int64_t idx = 0;
        while (cur) {
            Json node_obj = cur->data.to_json();
            node_obj["index"] = idx++;
            node_obj["is_head"] = (cur == head_);
            node_obj["is_tail"] = (cur == tail_);
            node_obj["has_next"] = (cur->next != nullptr);
            node_obj["next_pnr"] = cur->next ? Json(cur->next->data.pnr) : Json(nullptr);
            arr.push_back(std::move(node_obj));
            cur = cur->next;
        }
        return arr;
    }

    std::string display() const {
        if (!head_) return "HEAD -> NULL";
        std::string out = "HEAD";
        Node* cur = head_;
        while (cur) {
            out += " -> [" + cur->data.pnr + ": " + cur->data.passenger_name;
            if (cur->data.seat_number > 0) out += " (S" + std::to_string(cur->data.seat_number) + ")";
            out += "]";
            cur = cur->next;
        }
        out += " -> NULL";
        return out;
    }

private:
    Node* head_ = nullptr;
    Node* tail_ = nullptr;
    size_t count_ = 0;
};

} // namespace rc::structures
