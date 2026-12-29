#pragma once

#include <string>

#include "linked_list.hpp"

namespace rc::structures {

/**
 * Custom Linked-Node FIFO Queue for Waiting List (WL) and RAC ticket management.
 * Provides strict FIFO ordering within a (train_id, journey_date, travel_class) partition.
 *
 * O(1) Dequeue Guarantee:
 *   Instead of calling O(n) renumber() on every dequeue(), each node stores a monotonic
 *   sequence number `queue_seq`. While enqueue/dequeue occur at rear/front only,
 *   every node's live position is computed lazily in O(1) as:
 *       dynamic_position = node->queue_seq - dequeue_seq_
 *   Only middle-node removal via remove_by_pnr() (which is already O(n)) compacts
 *   `queue_seq` across remaining nodes so the O(1) formula remains exact at all times.
 *
 * Time Complexities:
 *   - Enqueue (Rear):      O(1)
 *   - Dequeue (Front):     O(1)   [true O(1) — no traversal / no renumber]
 *   - Peek (Front):        O(1)
 *   - IsEmpty / Size:      O(1)
 *   - Remove by PNR:       O(n)
 *   - Traverse / Display:  O(n)
 */
class CustomQueue {
public:
    struct Node {
        PassengerRecord data;
        int64_t queue_seq = 0;
        Node* next = nullptr;
        Node(PassengerRecord rec, int64_t seq) : data(std::move(rec)), queue_seq(seq) {}
    };

    explicit CustomQueue(std::string label_prefix = "WL") : label_prefix_(std::move(label_prefix)) {}
    ~CustomQueue() { clear(); }

    CustomQueue(const CustomQueue&) = delete;
    CustomQueue& operator=(const CustomQueue&) = delete;

    void clear() {
        Node* cur = front_;
        while (cur) {
            Node* nxt = cur->next;
            delete cur;
            cur = nxt;
        }
        front_ = nullptr;
        rear_ = nullptr;
        count_ = 0;
        enqueue_seq_ = 0;
        dequeue_seq_ = 0;
    }

    // O(1) enqueue at rear
    int64_t enqueue(PassengerRecord rec) {
        int64_t seq = ++enqueue_seq_;
        int64_t pos = seq - dequeue_seq_;
        rec.waiting_number = pos;
        Node* node = new Node(std::move(rec), seq);
        if (!rear_) {
            front_ = rear_ = node;
        } else {
            rear_->next = node;
            rear_ = node;
        }
        ++count_;
        return pos;
    }

    // True O(1) dequeue from front — never traverses remaining nodes
    bool dequeue(PassengerRecord& out) {
        if (!front_) return false;
        Node* node = front_;
        out = node->data;
        out.waiting_number = node->queue_seq - dequeue_seq_;
        front_ = front_->next;
        if (!front_) {
            rear_ = nullptr;
            enqueue_seq_ = 0;
            dequeue_seq_ = 0;
        } else {
            ++dequeue_seq_;
        }
        delete node;
        --count_;
        return true;
    }

    // FIFO-preserving conditional dequeue (segment-aware promotion).
    // If the front node satisfies `pred`, delegates directly to true O(1) dequeue().
    // Otherwise scans in FIFO order, removes the first matching node, and compacts sequences.
    template <typename Pred>
    bool dequeue_first_matching(Pred&& pred, PassengerRecord& out) {
        if (!front_) return false;
        if (pred(front_->data)) {
            return dequeue(out);
        }
        Node* prev = front_;
        Node* cur = front_->next;
        while (cur) {
            if (pred(cur->data)) {
                out = cur->data;
                out.waiting_number = cur->queue_seq - dequeue_seq_;
                prev->next = cur->next;
                if (cur == rear_) rear_ = prev;
                delete cur;
                --count_;
                compact_sequences_();
                return true;
            }
            prev = cur;
            cur = cur->next;
        }
        return false;
    }

    // O(n) removal of a cancelled entry from anywhere in the queue
    // Compacts sequence numbers in the same single pass so subsequent O(1) positions stay exact.
    bool remove_by_pnr(const std::string& pnr, PassengerRecord* removed = nullptr, int64_t* visited_steps = nullptr) {
        Node* prev = nullptr;
        Node* cur = front_;
        int64_t steps = 0;
        bool found = false;
        while (cur) {
            ++steps;
            if (cur->data.pnr == pnr) {
                if (removed) {
                    *removed = cur->data;
                    removed->waiting_number = cur->queue_seq - dequeue_seq_;
                }
                if (prev) prev->next = cur->next;
                else front_ = cur->next;
                if (cur == rear_) rear_ = prev;
                delete cur;
                --count_;
                found = true;
                break;
            }
            prev = cur;
            cur = cur->next;
        }
        if (visited_steps) *visited_steps = steps;
        if (found) {
            compact_sequences_();
        }
        return found;
    }

    // O(1) peek at front
    const PassengerRecord* peek() const {
        if (!front_) return nullptr;
        front_->data.waiting_number = front_->queue_seq - dequeue_seq_;
        return &front_->data;
    }

    // O(n) dynamic position lookup (1-based) for any PNR in the queue, or 0 if not found
    int64_t position_of_pnr(const std::string& pnr) const {
        Node* cur = front_;
        while (cur) {
            if (cur->data.pnr == pnr) {
                return cur->queue_seq - dequeue_seq_;
            }
            cur = cur->next;
        }
        return 0;
    }

    // Explicit O(n) renumbering helper (exposed only for manual/visualization sync — never called by dequeue)
    void renumber() {
        compact_sequences_();
    }

    bool is_empty() const { return count_ == 0; }
    bool empty() const { return count_ == 0; }
    size_t size() const { return count_; }
    const std::string& label_prefix() const { return label_prefix_; }

    std::string front_pnr() const { return front_ ? front_->data.pnr : ""; }
    std::string rear_pnr() const { return rear_ ? rear_->data.pnr : ""; }

    Json traverse_json() const {
        Json arr = Json::array();
        Node* cur = front_;
        while (cur) {
            int64_t live_pos = cur->queue_seq - dequeue_seq_;
            Json obj = cur->data.to_json();
            obj["waiting_number"] = live_pos;
            obj["waiting_position"] = live_pos;
            obj["wl_label"] = label_prefix_ + std::to_string(live_pos);
            obj["queue_label"] = label_prefix_ + std::to_string(live_pos);
            obj["is_front"] = (cur == front_);
            obj["is_rear"] = (cur == rear_);
            obj["has_next"] = (cur->next != nullptr);
            obj["next_pnr"] = cur->next ? Json(cur->next->data.pnr) : Json(nullptr);
            arr.push_back(std::move(obj));
            cur = cur->next;
        }
        return arr;
    }

    std::string display() const {
        if (!front_) return "FRONT -> EMPTY <- REAR";
        std::string out = "FRONT";
        Node* cur = front_;
        while (cur) {
            int64_t live_pos = cur->queue_seq - dequeue_seq_;
            out += " -> [" + label_prefix_ + std::to_string(live_pos) + " " +
                   cur->data.pnr + ": " + cur->data.passenger_name + " (" + cur->data.travel_class + ")]";
            cur = cur->next;
        }
        out += " <- REAR";
        return out;
    }

private:
    std::string label_prefix_;
    Node* front_ = nullptr;
    Node* rear_ = nullptr;
    size_t count_ = 0;
    int64_t enqueue_seq_ = 0;
    int64_t dequeue_seq_ = 0;

    void compact_sequences_() {
        int64_t pos = 1;
        Node* cur = front_;
        while (cur) {
            cur->queue_seq = pos;
            cur->data.waiting_number = pos;
            ++pos;
            cur = cur->next;
        }
        enqueue_seq_ = pos - 1;
        dequeue_seq_ = 0;
    }
};

} // namespace rc::structures
