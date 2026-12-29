#pragma once

#include <cstdint>
#include <string>
#include <vector>

#include "json.hpp"
#include "structures/priority_queue.hpp"
#include "validation.hpp"

namespace rc {

struct StationMeta {
    std::string station_id;
    std::string code;
    std::string city;
    std::string state;
};

struct TravelClassSpec {
    std::string code;   // "SL", "3A", "2A", "1A"
    std::string label;  // "Sleeper Class", "AC 3-Tier", etc.
    int64_t capacity = 6;
    int64_t fare = 850;
    int64_t rac_capacity = -1; // -1 means auto-compute via default_rac_capacity_for_class()

    int64_t effective_rac_capacity() const {
        return rac_capacity >= 0 ? rac_capacity : default_rac_capacity_for_class(code, capacity);
    }

    Json to_json() const {
        Json o = Json::object();
        o["code"] = code;
        o["label"] = label;
        o["coach_prefix"] = coach_prefix_for_class(code);
        o["capacity"] = capacity;
        o["rac_capacity"] = effective_rac_capacity();
        o["fare"] = fare;
        return o;
    }
};

struct User {
    int64_t id = 0;
    std::string name;
    std::string email;
    std::string phone;
    std::string password_hash;
    std::string role = "passenger";
    std::string created_at;

    Json to_public_json() const {
        Json o = Json::object();
        o["id"] = id;
        o["name"] = name;
        o["email"] = email;
        o["phone"] = phone;
        o["role"] = role;
        o["created_at"] = created_at;
        return o;
    }

    Json to_storage_json() const {
        Json o = to_public_json();
        o["password_hash"] = password_hash;
        return o;
    }
};

struct Train {
    int64_t id = 0;
    std::string train_number;
    std::string train_name;
    std::string source;
    std::string destination;
    std::string departure_time;
    std::string arrival_time;
    std::string duration;
    int64_t total_seats = 8;
    int64_t fare = 850;
    bool featured = false;
    std::vector<TravelClassSpec> classes;

    // STRICT lookup: returns nullptr if the requested travel class is NOT offered on this train!
    const TravelClassSpec* find_class(const std::string& code) const {
        std::string target = to_upper(trim(code));
        for (const auto& c : classes) {
            if (to_upper(c.code) == target) return &c;
        }
        return nullptr;
    }

    int64_t total_capacity() const {
        if (classes.empty()) return total_seats;
        int64_t sum = 0;
        for (const auto& c : classes) sum += c.capacity;
        return sum;
    }

    int64_t total_rac_capacity() const {
        int64_t sum = 0;
        for (const auto& c : classes) sum += c.effective_rac_capacity();
        return sum;
    }

    Json to_storage_json() const {
        Json o = Json::object();
        o["id"] = id;
        o["train_number"] = train_number;
        o["train_name"] = train_name;
        o["source"] = source;
        o["destination"] = destination;
        o["departure_time"] = departure_time;
        o["arrival_time"] = arrival_time;
        o["duration"] = duration;
        o["total_seats"] = total_capacity();
        o["total_rac_capacity"] = total_rac_capacity();
        o["fare"] = fare;
        o["featured"] = featured;
        Json carr = Json::array();
        for (const auto& c : classes) carr.push_back(c.to_json());
        o["classes"] = std::move(carr);
        return o;
    }
};

struct Booking {
    int64_t id = 0;
    std::string pnr;
    std::string group_pnr;
    int64_t passenger_index = 1;
    int64_t user_id = 0;
    int64_t train_id = 0;
    std::string passenger_name;
    int64_t passenger_age = 0;
    std::string gender = "Not Specified";
    std::string berth_preference = "No Preference";
    std::string berth_type;
    std::string journey_date;
    std::string travel_class = "3A";
    // Segment-based reservation fields
    std::string boarding_station;
    std::string destination_station;
    int64_t boarding_index = 0;
    int64_t destination_index = 1;
    int64_t distance_km = 0;
    int64_t fare_paid = 0;
    int64_t seat_number = 0;      // 0 means unassigned (RAC/Waiting/Cancelled)
    int64_t rac_position = 0;     // > 0 when status == "RAC"
    int64_t waiting_position = 0; // > 0 when status == "Waiting"
    std::string status = "Confirmed"; // Confirmed, RAC, Waiting, Cancelled
    std::string payment_status = "Simulated";
    std::string payment_id;
    std::string order_id;
    std::string created_at;

    Json to_storage_json() const {
        Json o = Json::object();
        o["id"] = id;
        o["pnr"] = pnr;
        o["group_pnr"] = group_pnr.empty() ? pnr : group_pnr;
        o["passenger_index"] = passenger_index > 0 ? passenger_index : 1;
        o["user_id"] = user_id;
        o["train_id"] = train_id;
        o["passenger_name"] = passenger_name;
        o["passenger_age"] = passenger_age;
        o["gender"] = gender.empty() ? "Not Specified" : gender;
        o["berth_preference"] = berth_preference.empty() ? "No Preference" : berth_preference;
        if (!berth_type.empty()) o["berth_type"] = berth_type;
        else o["berth_type"] = nullptr;
        o["journey_date"] = journey_date;
        o["travel_class"] = travel_class;
        o["coach_prefix"] = coach_prefix_for_class(travel_class);
        if (seat_number > 0) o["seat_label"] = format_seat_label(travel_class, seat_number);
        else o["seat_label"] = nullptr;
        o["boarding_station"] = boarding_station;
        o["destination_station"] = destination_station;
        o["boarding_index"] = boarding_index;
        o["destination_index"] = destination_index;
        o["distance_km"] = distance_km;
        o["fare_paid"] = fare_paid;
        if (seat_number > 0) o["seat_number"] = seat_number;
        else o["seat_number"] = nullptr;
        if (rac_position > 0) {
            o["rac_position"] = rac_position;
            o["rac_label"] = "RAC" + std::to_string(rac_position);
        } else {
            o["rac_position"] = nullptr;
            o["rac_label"] = nullptr;
        }
        if (waiting_position > 0) {
            o["waiting_position"] = waiting_position;
            o["wl_label"] = "WL" + std::to_string(waiting_position);
        } else {
            o["waiting_position"] = nullptr;
            o["wl_label"] = nullptr;
        }
        o["status"] = status;
        o["payment_status"] = payment_status;
        if (!payment_id.empty()) o["payment_id"] = payment_id;
        else o["payment_id"] = nullptr;
        if (!order_id.empty()) o["order_id"] = order_id;
        else o["order_id"] = nullptr;
        o["created_at"] = created_at;
        return o;
    }
};

struct PaymentOrder {
    std::string order_id;
    int64_t user_id = 0;
    int64_t train_id = 0;
    std::string passenger_name;
    int64_t passenger_age = 0;
    std::vector<PassengerSpec> passengers;
    std::string booking_preference = "partial"; // "partial" or "all_or_waitlist"
    std::string journey_date;
    std::string travel_class = "3A";
    std::string boarding_station;
    std::string destination_station;
    int64_t boarding_index = 0;
    int64_t destination_index = 1;
    int64_t distance_km = 0;
    int64_t amount_inr = 0;
    int64_t amount_paise = 0;
    std::string currency = "INR";
    std::string provider = "simulated"; // academic simulated checkout
    std::string status = "created";     // "created" or "paid"
    std::string payment_id;
    std::string booking_pnr;
    std::string created_at;
    std::string paid_at;

    Json to_json() const {
        Json o = Json::object();
        o["order_id"] = order_id;
        o["user_id"] = user_id;
        o["train_id"] = train_id;
        o["passenger_name"] = passenger_name;
        o["passenger_age"] = passenger_age;
        Json parr = Json::array();
        for (const auto& p : passengers) parr.push_back(p.to_json());
        o["passengers"] = std::move(parr);
        o["passenger_count"] = static_cast<int64_t>(passengers.empty() ? 1 : passengers.size());
        o["booking_preference"] = booking_preference.empty() ? "partial" : booking_preference;
        o["journey_date"] = journey_date;
        o["travel_class"] = travel_class;
        o["boarding_station"] = boarding_station;
        o["destination_station"] = destination_station;
        o["boarding_index"] = boarding_index;
        o["destination_index"] = destination_index;
        o["distance_km"] = distance_km;
        o["amount_inr"] = amount_inr;
        o["amount_paise"] = amount_paise;
        o["currency"] = currency;
        o["provider"] = provider;
        o["status"] = status;
        if (!payment_id.empty()) o["payment_id"] = payment_id;
        else o["payment_id"] = nullptr;
        if (!booking_pnr.empty()) o["booking_pnr"] = booking_pnr;
        else o["booking_pnr"] = nullptr;
        o["created_at"] = created_at;
        if (!paid_at.empty()) o["paid_at"] = paid_at;
        else o["paid_at"] = nullptr;
        return o;
    }
};

struct CancellationRecord {
    int64_t id = 0;
    std::string pnr;
    int64_t train_id = 0;
    int64_t user_id = 0;
    std::string journey_date;
    std::string travel_class;
    int64_t freed_seat = 0;
    std::string promoted_pnr;           // promoted to Confirmed
    std::string promoted_wl_to_rac_pnr; // promoted from WL -> RAC
    std::string cancelled_at;

    Json to_json() const {
        Json o = Json::object();
        o["id"] = id;
        o["pnr"] = pnr;
        o["train_id"] = train_id;
        o["user_id"] = user_id;
        o["journey_date"] = journey_date;
        o["travel_class"] = travel_class;
        if (freed_seat > 0) o["freed_seat"] = freed_seat;
        else o["freed_seat"] = nullptr;
        if (!promoted_pnr.empty()) o["promoted_pnr"] = promoted_pnr;
        else o["promoted_pnr"] = nullptr;
        if (!promoted_wl_to_rac_pnr.empty()) o["promoted_wl_to_rac_pnr"] = promoted_wl_to_rac_pnr;
        else o["promoted_wl_to_rac_pnr"] = nullptr;
        o["cancelled_at"] = cancelled_at;
        return o;
    }
};

struct PriorityReq {
    int64_t id = 0;
    int64_t user_id = 0;
    int64_t train_id = 0;
    std::string journey_date;
    std::string passenger_name;
    // Max-Heap: 3 = High, 2 = Medium, 1 = Normal
    int priority = 1;
    std::string reason;
    std::string request_timestamp;
    std::string status = "Pending"; // Pending, Approved, Rejected, Processed
    std::string outcome_note;
    std::string pnr;
    std::string travel_class;
    std::string boarding_station;
    std::string destination_station;
    std::string booking_status_at_request; // RAC or Waiting
    bool admin_verified = false;

    Json to_storage_json() const {
        Json o = Json::object();
        o["id"] = id;
        o["request_id"] = "PRQ-" + std::to_string(id);
        o["user_id"] = user_id;
        if (train_id > 0) o["train_id"] = train_id;
        else o["train_id"] = nullptr;
        o["journey_date"] = journey_date;
        o["passenger_name"] = passenger_name;
        o["priority"] = priority;
        o["priority_level"] = structures::PriorityItem::label_for(priority);
        o["priority_label"] = structures::PriorityItem::label_for(priority);
        o["reason"] = reason;
        o["request_timestamp"] = request_timestamp;
        o["status"] = status;
        if (!outcome_note.empty()) o["outcome_note"] = outcome_note;
        else o["outcome_note"] = nullptr;
        if (!pnr.empty()) o["pnr"] = pnr;
        else o["pnr"] = nullptr;
        if (!travel_class.empty()) o["travel_class"] = travel_class;
        else o["travel_class"] = nullptr;
        if (!boarding_station.empty()) o["boarding_station"] = boarding_station;
        else o["boarding_station"] = nullptr;
        if (!destination_station.empty()) o["destination_station"] = destination_station;
        else o["destination_station"] = nullptr;
        if (!booking_status_at_request.empty()) o["booking_status_at_request"] = booking_status_at_request;
        else o["booking_status_at_request"] = nullptr;
        o["admin_verified"] = admin_verified;
        return o;
    }
};

struct Activity {
    int64_t id = 0;
    int64_t user_id = 0;
    std::string action_type;
    std::string structure_used;
    std::string description;
    std::string created_at;

    Json to_json() const {
        Json o = Json::object();
        o["id"] = id;
        o["user_id"] = user_id;
        o["action_type"] = action_type;
        o["structure_used"] = structure_used;
        o["description"] = description;
        o["created_at"] = created_at;
        return o;
    }
};

struct Notification {
    int64_t id = 0;
    int64_t user_id = 0;
    std::string type; // confirmed, rac, waiting, promoted, cancelled, priority, system
    std::string title;
    std::string message;
    std::string pnr;
    bool read = false;
    std::string created_at;

    Json to_json() const {
        Json o = Json::object();
        o["id"] = id;
        o["user_id"] = user_id;
        o["type"] = type;
        o["title"] = title;
        o["message"] = message;
        o["pnr"] = pnr.empty() ? Json(nullptr) : Json(pnr);
        o["read"] = read;
        o["created_at"] = created_at;
        return o;
    }
};

} // namespace rc
