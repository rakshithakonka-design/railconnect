#pragma once

#include <algorithm>
#include <cctype>
#include <cstdint>
#include <string>
#include <vector>

#include "../json.hpp"

namespace rc::structures {

struct PnrHashEntry {
    std::string pnr;
    std::string group_pnr;
    int64_t booking_id = 0;
    int64_t user_id = 0;
    int64_t train_id = 0;
    std::string passenger_name;
    std::string status; // Confirmed, RAC, Waiting, Cancelled
    std::string travel_class;
    std::string journey_date;
    int64_t seat_number = 0;
    int64_t waiting_position = 0;
    std::string boarding_station;
    std::string destination_station;

    Json to_json() const {
        Json o = Json::object();
        o["pnr"] = pnr;
        o["group_pnr"] = group_pnr.empty() ? pnr : group_pnr;
        o["booking_id"] = booking_id;
        o["user_id"] = user_id;
        o["train_id"] = train_id;
        o["passenger_name"] = passenger_name;
        o["status"] = status;
        o["travel_class"] = travel_class;
        o["journey_date"] = journey_date;
        o["seat_number"] = seat_number > 0 ? Json(seat_number) : Json(nullptr);
        o["waiting_position"] = waiting_position > 0 ? Json(waiting_position) : Json(nullptr);
        o["boarding_station"] = boarding_station;
        o["destination_station"] = destination_station;
        return o;
    }
};

struct HashLookupTrace {
    bool found = false;
    std::string key;
    uint64_t hash_value = 0;
    size_t bucket_index = 0;
    size_t chain_length = 0;
    size_t probes = 0;
    PnrHashEntry entry;

    Json to_json() const {
        Json o = Json::object();
        o["found"] = found;
        o["key"] = key;
        o["hash_value"] = std::to_string(hash_value);
        o["bucket_index"] = static_cast<int64_t>(bucket_index);
        o["chain_length"] = static_cast<int64_t>(chain_length);
        o["probes"] = static_cast<int64_t>(probes);
        o["entry"] = found ? entry.to_json() : Json(nullptr);
        return o;
    }
};

/**
 * Custom Separate-Chaining Hash Map for O(1) average-case PNR Lookup.
 * Implemented manually using raw linked-node bucket chains and FNV-1a 64-bit hashing
 * (no std::unordered_map / std::map used).
 *
 * Time Complexities:
 *   - Insert / Update:  O(1) average, O(n) worst case (all keys collide into 1 bucket)
 *   - Search by PNR:    O(1) average, O(n) worst case
 *   - Delete by PNR:    O(1) average, O(n) worst case
 *   - Rehash / Resize:  O(n) amortized
 * Space Complexity:     O(n + m), where m = bucket_count_
 */
class PnrHashMap {
public:
    struct BucketNode {
        std::string key;
        PnrHashEntry value;
        uint64_t hash = 0;
        BucketNode* next = nullptr;
        BucketNode(std::string k, PnrHashEntry v, uint64_t h)
            : key(std::move(k)), value(std::move(v)), hash(h) {}
    };

    explicit PnrHashMap(size_t initial_buckets = 17) {
        size_t cap = pick_prime_capacity_(initial_buckets);
        buckets_.assign(cap, nullptr);
    }

    ~PnrHashMap() { clear(false); }

    PnrHashMap(const PnrHashMap&) = delete;
    PnrHashMap& operator=(const PnrHashMap&) = delete;

    void clear(bool keep_capacity = true) {
        for (BucketNode*& head : buckets_) {
            BucketNode* cur = head;
            while (cur) {
                BucketNode* nxt = cur->next;
                delete cur;
                cur = nxt;
            }
            head = nullptr;
        }
        size_ = 0;
        rehash_count_ = 0;
        if (!keep_capacity) {
            buckets_.clear();
        }
    }

    static std::string normalize_key(const std::string& raw) {
        std::string out;
        out.reserve(raw.size());
        for (unsigned char c : raw) {
            if (!std::isspace(c)) out.push_back(static_cast<char>(std::toupper(c)));
        }
        return out;
    }

    static uint64_t fnv1a_hash(const std::string& key) {
        uint64_t h = 14695981039346656037ULL;
        for (unsigned char c : key) {
            h ^= static_cast<uint64_t>(c);
            h *= 1099511628211ULL;
        }
        return h;
    }

    // Average O(1) insert or update; triggers automatic rehash when load factor > 0.75
    bool insert_or_update(const PnrHashEntry& entry, HashLookupTrace* trace = nullptr) {
        std::string key = normalize_key(entry.pnr);
        if (key.empty()) return false;
        if (buckets_.empty()) buckets_.assign(17, nullptr);

        uint64_t h = fnv1a_hash(key);
        size_t idx = static_cast<size_t>(h % buckets_.size());
        BucketNode* cur = buckets_[idx];
        size_t probes = 0;
        while (cur) {
            ++probes;
            if (cur->key == key) {
                cur->value = entry;
                if (trace) {
                    trace->found = true;
                    trace->key = key;
                    trace->hash_value = h;
                    trace->bucket_index = idx;
                    trace->probes = probes;
                    trace->chain_length = chain_length_at_(idx);
                    trace->entry = entry;
                }
                return false; // updated existing
            }
            cur = cur->next;
        }

        // Prepend at head of bucket chain (O(1))
        BucketNode* node = new BucketNode(key, entry, h);
        node->next = buckets_[idx];
        buckets_[idx] = node;
        ++size_;

        bool rehashed = false;
        if (load_factor() > 0.75) {
            rehash(buckets_.size() * 2 + 1);
            rehashed = true;
        }

        if (trace) {
            size_t final_idx = static_cast<size_t>(h % buckets_.size());
            trace->found = true;
            trace->key = key;
            trace->hash_value = h;
            trace->bucket_index = final_idx;
            trace->probes = rehashed ? 1 : (probes + 1);
            trace->chain_length = chain_length_at_(final_idx);
            trace->entry = entry;
        }
        return true; // newly inserted
    }

    // Average O(1) lookup with optional step-by-step collision chain trace
    const PnrHashEntry* find(const std::string& raw_pnr, HashLookupTrace* trace = nullptr) const {
        std::string key = normalize_key(raw_pnr);
        if (trace) {
            trace->found = false;
            trace->key = key;
            trace->hash_value = 0;
            trace->bucket_index = 0;
            trace->chain_length = 0;
            trace->probes = 0;
        }
        if (key.empty() || buckets_.empty()) return nullptr;

        uint64_t h = fnv1a_hash(key);
        size_t idx = static_cast<size_t>(h % buckets_.size());
        size_t clen = chain_length_at_(idx);
        BucketNode* cur = buckets_[idx];
        size_t probes = 0;
        while (cur) {
            ++probes;
            if (cur->key == key) {
                if (trace) {
                    trace->found = true;
                    trace->hash_value = h;
                    trace->bucket_index = idx;
                    trace->chain_length = clen;
                    trace->probes = probes;
                    trace->entry = cur->value;
                }
                return &cur->value;
            }
            cur = cur->next;
        }
        if (trace) {
            trace->hash_value = h;
            trace->bucket_index = idx;
            trace->chain_length = clen;
            trace->probes = probes;
        }
        return nullptr;
    }

    bool contains(const std::string& raw_pnr) const {
        return find(raw_pnr, nullptr) != nullptr;
    }

    // Average O(1) deletion from separate-chaining bucket
    bool remove(const std::string& raw_pnr, HashLookupTrace* trace = nullptr) {
        std::string key = normalize_key(raw_pnr);
        if (trace) {
            trace->found = false;
            trace->key = key;
        }
        if (key.empty() || buckets_.empty()) return false;

        uint64_t h = fnv1a_hash(key);
        size_t idx = static_cast<size_t>(h % buckets_.size());
        size_t clen = chain_length_at_(idx);
        BucketNode* prev = nullptr;
        BucketNode* cur = buckets_[idx];
        size_t probes = 0;
        while (cur) {
            ++probes;
            if (cur->key == key) {
                if (trace) {
                    trace->found = true;
                    trace->hash_value = h;
                    trace->bucket_index = idx;
                    trace->chain_length = clen;
                    trace->probes = probes;
                    trace->entry = cur->value;
                }
                if (prev) prev->next = cur->next;
                else buckets_[idx] = cur->next;
                delete cur;
                --size_;
                return true;
            }
            prev = cur;
            cur = cur->next;
        }
        if (trace) {
            trace->hash_value = h;
            trace->bucket_index = idx;
            trace->chain_length = clen;
            trace->probes = probes;
        }
        return false;
    }

    // O(n) rehash into a new prime-sized bucket array
    void rehash(size_t min_buckets) {
        size_t new_cap = pick_prime_capacity_(min_buckets);
        std::vector<BucketNode*> new_buckets(new_cap, nullptr);
        for (BucketNode* head : buckets_) {
            BucketNode* cur = head;
            while (cur) {
                BucketNode* nxt = cur->next;
                size_t new_idx = static_cast<size_t>(cur->hash % new_cap);
                cur->next = new_buckets[new_idx];
                new_buckets[new_idx] = cur;
                cur = nxt;
            }
        }
        buckets_.swap(new_buckets);
        ++rehash_count_;
    }

    size_t size() const { return size_; }
    bool empty() const { return size_ == 0; }
    size_t bucket_count() const { return buckets_.size(); }
    size_t rehash_count() const { return rehash_count_; }

    double load_factor() const {
        return buckets_.empty() ? 0.0 : static_cast<double>(size_) / static_cast<double>(buckets_.size());
    }

    size_t collision_count() const {
        size_t collisions = 0;
        for (BucketNode* head : buckets_) {
            size_t len = 0;
            for (BucketNode* cur = head; cur; cur = cur->next) ++len;
            if (len > 1) collisions += (len - 1);
        }
        return collisions;
    }

    size_t occupied_buckets() const {
        size_t occ = 0;
        for (BucketNode* head : buckets_) {
            if (head) ++occ;
        }
        return occ;
    }

    size_t max_chain_length() const {
        size_t best = 0;
        for (BucketNode* head : buckets_) {
            size_t len = 0;
            for (BucketNode* cur = head; cur; cur = cur->next) ++len;
            if (len > best) best = len;
        }
        return best;
    }

    Json to_visualizer_json() const {
        Json o = Json::object();
        o["size"] = static_cast<int64_t>(size_);
        o["bucket_count"] = static_cast<int64_t>(buckets_.size());
        o["occupied_buckets"] = static_cast<int64_t>(occupied_buckets());
        o["collision_count"] = static_cast<int64_t>(collision_count());
        o["max_chain_length"] = static_cast<int64_t>(max_chain_length());
        o["load_factor"] = load_factor();
        o["rehash_count"] = static_cast<int64_t>(rehash_count_);
        o["hash_algorithm"] = "FNV-1a 64-bit mod bucket_count";
        o["collision_strategy"] = "Separate Chaining (Singly Linked List per Bucket)";

        Json barr = Json::array();
        for (size_t i = 0; i < buckets_.size(); ++i) {
            Json chain = Json::array();
            BucketNode* cur = buckets_[i];
            while (cur) {
                Json node = cur->value.to_json();
                node["key"] = cur->key;
                node["hash_hex"] = to_hex_short_(cur->hash);
                node["has_next"] = (cur->next != nullptr);
                chain.push_back(std::move(node));
                cur = cur->next;
            }
            Json b = Json::object();
            b["index"] = static_cast<int64_t>(i);
            b["chain_length"] = static_cast<int64_t>(chain.as_array().size());
            b["has_collision"] = (chain.as_array().size() > 1);
            b["chain"] = std::move(chain);
            barr.push_back(std::move(b));
        }
        o["buckets"] = std::move(barr);
        return o;
    }

private:
    std::vector<BucketNode*> buckets_;
    size_t size_ = 0;
    size_t rehash_count_ = 0;

    size_t chain_length_at_(size_t idx) const {
        size_t len = 0;
        for (BucketNode* cur = buckets_[idx]; cur; cur = cur->next) ++len;
        return len;
    }

    static std::string to_hex_short_(uint64_t v) {
        static const char hex[] = "0123456789abcdef";
        std::string s = "0x";
        for (int shift = 60; shift >= 0; shift -= 4) {
            s.push_back(hex[(v >> shift) & 0xF]);
        }
        return s.substr(0, 10) + "..";
    }

    static bool is_prime_(size_t n) {
        if (n < 2) return false;
        if (n % 2 == 0) return n == 2;
        for (size_t i = 3; i * i <= n; i += 2) {
            if (n % i == 0) return false;
        }
        return true;
    }

    static size_t pick_prime_capacity_(size_t target) {
        static const size_t kPrimes[] = {
            7, 11, 17, 37, 79, 163, 331, 673, 1361, 2729, 5471, 10949
        };
        for (size_t p : kPrimes) {
            if (p >= target) return p;
        }
        size_t n = (target % 2 == 0) ? target + 1 : target;
        while (!is_prime_(n)) n += 2;
        return n;
    }
};

} // namespace rc::structures
