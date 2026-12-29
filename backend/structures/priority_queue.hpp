#pragma once

#include <algorithm>
#include <cstdint>
#include <string>
#include <vector>

#include "../json.hpp"

namespace rc::structures {

struct HeapSwapStep {
    std::string phase; // "heapify_up" or "heapify_down"
    size_t from_index = 0;
    size_t to_index = 0;
    std::string note;

    Json to_json() const {
        Json o = Json::object();
        o["phase"] = phase;
        o["from_index"] = static_cast<int64_t>(from_index);
        o["to_index"] = static_cast<int64_t>(to_index);
        o["note"] = note;
        return o;
    }
};

struct PriorityItem {
    int64_t id = 0;
    int64_t seq = 0;
    int64_t user_id = 0;
    int64_t train_id = 0;
    std::string journey_date;
    std::string passenger_name;
    // Max-Heap Priority Categories:
    //   3 = High Priority
    //   2 = Medium Priority
    //   1 = Normal Priority
    int priority = 1;
    std::string reason;
    std::string request_timestamp;
    std::string status = "Pending";
    std::string pnr;
    std::string travel_class;
    std::string boarding_station;
    std::string destination_station;
    std::string booking_status_at_request;
    bool admin_verified = false;

    bool higher_than(const PriorityItem& other) const {
        if (priority != other.priority) return priority > other.priority;
        return seq < other.seq; // FIFO tie-breaker for equal priorities
    }

    static std::string label_for(int p) {
        if (p >= 3) return "High Priority";
        if (p == 2) return "Medium Priority";
        return "Normal Priority";
    }

    Json to_json() const {
        Json obj = Json::object();
        obj["id"] = id;
        obj["request_id"] = "PRQ-" + std::to_string(id);
        obj["seq"] = seq;
        obj["user_id"] = user_id;
        obj["passenger_id"] = user_id;
        if (train_id > 0) obj["train_id"] = train_id;
        else obj["train_id"] = nullptr;
        obj["journey_date"] = journey_date;
        obj["passenger_name"] = passenger_name;
        obj["priority"] = priority;
        obj["priority_level"] = label_for(priority);
        obj["priority_label"] = label_for(priority);
        obj["reason"] = reason;
        obj["request_timestamp"] = request_timestamp;
        obj["status"] = status;
        if (!pnr.empty()) obj["pnr"] = pnr;
        else obj["pnr"] = nullptr;
        if (!travel_class.empty()) obj["travel_class"] = travel_class;
        else obj["travel_class"] = nullptr;
        if (!boarding_station.empty()) obj["boarding_station"] = boarding_station;
        else obj["boarding_station"] = nullptr;
        if (!destination_station.empty()) obj["destination_station"] = destination_station;
        else obj["destination_station"] = nullptr;
        if (!booking_status_at_request.empty()) obj["booking_status_at_request"] = booking_status_at_request;
        else obj["booking_status_at_request"] = nullptr;
        obj["admin_verified"] = admin_verified;
        return obj;
    }
};

/**
 * Custom Binary MAX-HEAP Priority Queue for the Academic Priority Request Simulation.
 * Ordered strictly by (priority DESC, arrival seq ASC).
 *   3 = High Priority   (extracted first)
 *   2 = Medium Priority
 *   1 = Normal Priority (extracted last)
 *
 * Time Complexities:
 *   - Insert (heapify_up):        O(log n)
 *   - Extract Max (heapify_down): O(log n)
 *   - Peek Max Root:              O(1)
 *   - Remove by Request ID:       O(n) find + O(log n) re-heapify
 *   - Heapify Up / Down:          O(log n)
 */
class PriorityQueue {
public:
    PriorityQueue() = default;

    void clear() {
        heap_.clear();
        next_seq_ = 1;
    }

    size_t size() const { return heap_.size(); }
    bool empty() const { return heap_.empty(); }

    // O(log n) insert with explicit heapify_up trace
    PriorityItem insert(PriorityItem item, std::vector<HeapSwapStep>* trace = nullptr) {
        if (item.seq <= 0) {
            item.seq = next_seq_++;
        } else if (item.seq >= next_seq_) {
            next_seq_ = item.seq + 1;
        }
        heap_.push_back(item);
        heapify_up(heap_.size() - 1, trace);
        return item;
    }

    // O(1) peek max root
    const PriorityItem* peek_max() const {
        return heap_.empty() ? nullptr : &heap_[0];
    }

    const PriorityItem* peek() const { return peek_max(); }

    // O(log n) extract max root with explicit heapify_down trace
    bool extract_max(PriorityItem& out, std::vector<HeapSwapStep>* trace = nullptr) {
        if (heap_.empty()) return false;
        out = heap_[0];
        if (heap_.size() == 1) {
            heap_.pop_back();
            return true;
        }
        heap_[0] = heap_.back();
        heap_.pop_back();
        heapify_down(0, trace);
        return true;
    }

    bool pop(PriorityItem& out, std::vector<HeapSwapStep>* trace = nullptr) {
        return extract_max(out, trace);
    }

    // Remove a specific request ID (used when an admin approves/rejects a specific item)
    bool remove_by_id(int64_t id, PriorityItem* removed = nullptr, std::vector<HeapSwapStep>* trace = nullptr) {
        for (size_t i = 0; i < heap_.size(); ++i) {
            if (heap_[i].id == id) {
                if (removed) *removed = heap_[i];
                if (i == heap_.size() - 1) {
                    heap_.pop_back();
                    return true;
                }
                heap_[i] = heap_.back();
                heap_.pop_back();
                if (i > 0 && heap_[i].higher_than(heap_[(i - 1) / 2])) {
                    heapify_up(i, trace);
                } else {
                    heapify_down(i, trace);
                }
                return true;
            }
        }
        return false;
    }

    // Update an existing request's priority level (and verification flag) and restore Max-Heap order
    bool update_priority_by_id(int64_t id, int new_priority, bool verified,
                               PriorityItem* updated = nullptr, std::vector<HeapSwapStep>* trace = nullptr) {
        for (size_t i = 0; i < heap_.size(); ++i) {
            if (heap_[i].id == id) {
                int old_priority = heap_[i].priority;
                heap_[i].priority = new_priority;
                heap_[i].admin_verified = verified;
                if (new_priority > old_priority) {
                    heapify_up(i, trace);
                } else if (new_priority < old_priority) {
                    heapify_down(i, trace);
                }
                if (updated) {
                    for (const auto& it : heap_) {
                        if (it.id == id) { *updated = it; break; }
                    }
                }
                return true;
            }
        }
        return false;
    }

    const PriorityItem* find_by_id(int64_t id) const {
        for (const auto& item : heap_) {
            if (item.id == id) return &item;
        }
        return nullptr;
    }

    // O(n) invariant verifier for automated unit tests and diagnostics
    bool verify_heap_integrity() const {
        for (size_t i = 1; i < heap_.size(); ++i) {
            size_t parent = (i - 1) / 2;
            if (heap_[i].higher_than(heap_[parent])) {
                return false;
            }
        }
        return true;
    }

    Json display_sorted_json() const {
        std::vector<PriorityItem> copy = heap_;
        std::sort(copy.begin(), copy.end(), [](const PriorityItem& a, const PriorityItem& b) {
            return a.higher_than(b);
        });
        Json arr = Json::array();
        for (size_t i = 0; i < copy.size(); ++i) {
            Json obj = copy[i].to_json();
            obj["order_rank"] = static_cast<int64_t>(i + 1);
            arr.push_back(std::move(obj));
        }
        return arr;
    }

    Json heap_tree_json() const {
        Json arr = Json::array();
        for (size_t i = 0; i < heap_.size(); ++i) {
            Json obj = heap_[i].to_json();
            obj["heap_index"] = static_cast<int64_t>(i);
            if (i > 0) obj["parent_index"] = static_cast<int64_t>((i - 1) / 2);
            else obj["parent_index"] = nullptr;
            size_t left = 2 * i + 1;
            size_t right = 2 * i + 2;
            obj["left_index"] = (left < heap_.size()) ? Json(static_cast<int64_t>(left)) : Json(nullptr);
            obj["right_index"] = (right < heap_.size()) ? Json(static_cast<int64_t>(right)) : Json(nullptr);
            arr.push_back(std::move(obj));
        }
        return arr;
    }

private:
    std::vector<PriorityItem> heap_;
    int64_t next_seq_ = 1;

    void heapify_up(size_t idx, std::vector<HeapSwapStep>* trace) {
        while (idx > 0) {
            size_t parent = (idx - 1) / 2;
            if (heap_[idx].higher_than(heap_[parent])) {
                if (trace) {
                    trace->push_back({
                        "heapify_up",
                        idx,
                        parent,
                        "Swapped " + heap_[idx].passenger_name + " (P" + std::to_string(heap_[idx].priority) +
                            ", seq " + std::to_string(heap_[idx].seq) + ") above " +
                            heap_[parent].passenger_name + " (P" + std::to_string(heap_[parent].priority) +
                            ", seq " + std::to_string(heap_[parent].seq) + ")"
                    });
                }
                std::swap(heap_[idx], heap_[parent]);
                idx = parent;
            } else {
                break;
            }
        }
    }

    void heapify_down(size_t idx, std::vector<HeapSwapStep>* trace) {
        size_t n = heap_.size();
        while (true) {
            size_t largest = idx;
            size_t left = 2 * idx + 1;
            size_t right = 2 * idx + 2;
            if (left < n && heap_[left].higher_than(heap_[largest])) largest = left;
            if (right < n && heap_[right].higher_than(heap_[largest])) largest = right;
            if (largest != idx) {
                if (trace) {
                    trace->push_back({
                        "heapify_down",
                        idx,
                        largest,
                        "Swapped " + heap_[idx].passenger_name + " (P" + std::to_string(heap_[idx].priority) +
                            ", seq " + std::to_string(heap_[idx].seq) + ") down with " +
                            heap_[largest].passenger_name + " (P" + std::to_string(heap_[largest].priority) +
                            ", seq " + std::to_string(heap_[largest].seq) + ")"
                    });
                }
                std::swap(heap_[idx], heap_[largest]);
                idx = largest;
            } else {
                break;
            }
        }
    }
};

} // namespace rc::structures
