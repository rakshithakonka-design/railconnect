#pragma once

#include <algorithm>
#include <cctype>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <ctime>
#include <regex>
#include <set>
#include <string>
#include <vector>

#include "json.hpp"

namespace rc {

struct HttpError {
    int status;
    std::string message;
};

constexpr int BOOKING_WINDOW_DAYS = 60;
constexpr size_t MAX_PASSENGERS_PER_BOOKING = 6;

inline bool env_flag_true(const char* name) {
    const char* v = std::getenv(name);
    if (!v) return false;
    std::string s(v);
    std::transform(s.begin(), s.end(), s.begin(), [](unsigned char c) {
        return static_cast<char>(std::tolower(c));
    });
    return s == "1" || s == "true" || s == "yes" || s == "on";
}

inline std::string trim(const std::string& s) {
    size_t start = 0;
    while (start < s.size() && std::isspace(static_cast<unsigned char>(s[start]))) ++start;
    size_t end = s.size();
    while (end > start && std::isspace(static_cast<unsigned char>(s[end - 1]))) --end;
    return s.substr(start, end - start);
}

inline std::string to_lower(std::string s) {
    std::transform(s.begin(), s.end(), s.begin(), [](unsigned char c) {
        return static_cast<char>(std::tolower(c));
    });
    return s;
}

inline std::string to_upper(std::string s) {
    std::transform(s.begin(), s.end(), s.begin(), [](unsigned char c) {
        return static_cast<char>(std::toupper(c));
    });
    return s;
}

inline std::tm utc_tm_from_time(std::time_t t) {
    std::tm utc{};
#ifdef _WIN32
    gmtime_s(&utc, &t);
#else
    gmtime_r(&t, &utc);
#endif
    return utc;
}

inline std::string iso_now(int64_t offset_seconds = 0) {
    std::time_t t = std::time(nullptr) + offset_seconds;
    std::tm utc = utc_tm_from_time(t);
    char buf[96];
    std::snprintf(buf, sizeof(buf), "%04d-%02d-%02dT%02d:%02d:%02d+00:00",
                  utc.tm_year + 1900, utc.tm_mon + 1, utc.tm_mday,
                  utc.tm_hour, utc.tm_min, utc.tm_sec);
    return std::string(buf);
}

inline std::string date_offset_iso(int days) {
    std::time_t t = std::time(nullptr) + static_cast<int64_t>(days) * 86400;
    std::tm utc = utc_tm_from_time(t);
    char buf[64];
    std::snprintf(buf, sizeof(buf), "%04d-%02d-%02d",
                  utc.tm_year + 1900, utc.tm_mon + 1, utc.tm_mday);
    return std::string(buf);
}

inline bool is_valid_email(const std::string& email) {
    if (email.size() > 160) return false;
    static const std::regex re(R"(^[^@\s]+@[^@\s]+\.[^@\s]+$)");
    return std::regex_match(email, re);
}

inline bool is_valid_phone(const std::string& phone) {
    static const std::regex re(R"(^[0-9+\-\s]{7,15}$)");
    return std::regex_match(phone, re);
}

inline bool is_valid_hhmm(const std::string& t) {
    if (t == "--:--" || t == "-") return true;
    static const std::regex re(R"(^([01]\d|2[0-3]):[0-5]\d$)");
    return std::regex_match(t, re);
}

inline bool is_valid_date(const std::string& d) {
    static const std::regex re(R"(^\d{4}-\d{2}-\d{2}$)");
    if (!std::regex_match(d, re)) return false;
    int y = std::atoi(d.substr(0, 4).c_str());
    int m = std::atoi(d.substr(5, 2).c_str());
    int day = std::atoi(d.substr(8, 2).c_str());
    if (y < 1900 || m < 1 || m > 12 || day < 1 || day > 31) return false;
    int dim[] = {0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
    bool leap = (y % 4 == 0 && y % 100 != 0) || (y % 400 == 0);
    if (leap) dim[2] = 29;
    return day <= dim[m];
}

inline void validate_booking_date_window(const std::string& journey_date) {
    if (!is_valid_date(journey_date)) {
        throw HttpError{400, "Please enter a valid journey date (YYYY-MM-DD)."};
    }
    std::string min_date = date_offset_iso(0);
    std::string max_date = date_offset_iso(BOOKING_WINDOW_DAYS);
    if (journey_date < min_date) {
        throw HttpError{400, "Tickets cannot be booked for past dates. Please choose a date from " + min_date + " to " + max_date + "."};
    }
    if (journey_date > max_date) {
        throw HttpError{400, "Advance reservation is allowed only for the next " + std::to_string(BOOKING_WINDOW_DAYS) + " days (" + min_date + " to " + max_date + ")."};
    }
}

// Strict travel class normalization: returns empty string for unsupported class codes!
// Never silently falls back to "3A".
inline std::string validate_and_normalize_class(std::string c) {
    c = to_upper(trim(c));
    if (c == "SL" || c == "3A" || c == "2A" || c == "1A") return c;
    return "";
}

// Legacy-safe helper only used when reading persisted storage records where defaulting is appropriate
inline std::string normalize_class(std::string c) {
    std::string v = validate_and_normalize_class(c);
    return v.empty() ? "3A" : v;
}

inline std::string coach_prefix_for_class(const std::string& code) {
    if (code == "1A") return "H1";
    if (code == "2A") return "A1";
    if (code == "SL") return "S1";
    return "B1";
}

inline std::string format_seat_label(const std::string& travel_class, int64_t seat_number) {
    if (seat_number <= 0) return "";
    char buf[32];
    std::snprintf(buf, sizeof(buf), "%s-%02lld", coach_prefix_for_class(travel_class).c_str(),
                  static_cast<long long>(seat_number));
    return std::string(buf);
}

inline int parse_priority_level(const Json& body) {
    if (body.has("priority_level")) {
        std::string lvl = to_lower(trim(body.get("priority_level").as_string()));
        if (lvl.find("high") != std::string::npos) return 3;
        if (lvl.find("med") != std::string::npos) return 2;
        if (lvl.find("norm") != std::string::npos || lvl.find("std") != std::string::npos) return 1;
    }
    int64_t p = body.get("priority").as_int(0);
    if (p >= 1 && p <= 3) return static_cast<int>(p);
    return 0;
}

inline std::string make_wl_key(int64_t train_id, const std::string& date, const std::string& travel_class) {
    return std::to_string(train_id) + "|" + date + "|" + normalize_class(travel_class);
}

inline std::string class_label_for(const std::string& code) {
    if (code == "1A") return "AC First Class";
    if (code == "2A") return "AC 2-Tier";
    if (code == "3A") return "AC 3-Tier";
    return "Sleeper Class";
}

inline int64_t default_rac_capacity_for_class(const std::string& code, int64_t confirmed_cap) {
    if (code == "1A") return 0; // AC First Class typically has no RAC
    if (confirmed_cap <= 2) return 1;
    if (code == "2A") return std::min<int64_t>(2, std::max<int64_t>(1, confirmed_cap / 2));
    return std::min<int64_t>(4, std::max<int64_t>(2, confirmed_cap / 2));
}

inline std::string normalize_gender(const std::string& raw) {
    std::string g = to_lower(trim(raw));
    if (g == "female" || g == "f") return "Female";
    if (g == "other" || g == "o" || g == "non-binary") return "Other";
    if (g == "male" || g == "m") return "Male";
    return "";
}

inline std::string normalize_berth_preference(const std::string& raw) {
    std::string b = to_lower(trim(raw));
    if (b.empty() || b.find("no pref") != std::string::npos || b == "none") return "No Preference";
    if (b.find("side lower") != std::string::npos || b == "slb") return "Side Lower";
    if (b.find("side upper") != std::string::npos || b == "sub") return "Side Upper";
    if (b.find("lower") != std::string::npos || b == "lb") return "Lower";
    if (b.find("middle") != std::string::npos || b == "mb") return "Middle";
    if (b.find("upper") != std::string::npos || b == "ub") return "Upper";
    return "No Preference";
}

inline std::string berth_type_for_seat(int64_t seat_number, const std::string& travel_class) {
    if (seat_number <= 0) return "";
    if (travel_class == "1A") return (seat_number % 2 == 1) ? "Lower" : "Upper";
    if (travel_class == "2A") {
        static const char* k2A[] = {"Lower", "Upper", "Lower", "Upper", "Side Lower", "Side Upper"};
        return k2A[(seat_number - 1) % 6];
    }
    static const char* kBay[] = {"Lower", "Middle", "Upper", "Lower", "Middle", "Upper", "Side Lower", "Side Upper"};
    return kBay[(seat_number - 1) % 8];
}

inline std::string normalize_booking_preference(const std::string& raw) {
    std::string p = to_lower(trim(raw));
    if (p == "all_or_waitlist" || p == "group_waitlist" || p == "all_together") return "all_or_waitlist";
    return "partial";
}

// Half-open interval overlap check for segment-based seat reuse:
//   [a_start, a_end) overlaps [b_start, b_end) iff a_start < b_end && b_start < a_end.
// Example: Hyderabad(0)->Warangal(1) and Warangal(1)->Vijayawada(2) do NOT overlap (1 < 1 is false),
// so the same seat can be reused cleanly!
inline bool segments_overlap(int64_t a_start, int64_t a_end, int64_t b_start, int64_t b_end) {
    if (a_end <= a_start || b_end <= b_start) return true; // conservative for legacy/unknown indices
    return (a_start < b_end) && (b_start < a_end);
}

inline int64_t calculate_segment_fare(int64_t full_fare, int64_t seg_dist_km, int64_t total_dist_km) {
    if (total_dist_km <= 0 || seg_dist_km <= 0 || seg_dist_km >= total_dist_km) return full_fare;
    // Proportional distance fare with a 25% minimum base fare floor
    int64_t raw = (full_fare * seg_dist_km) / total_dist_km;
    int64_t floor_fare = (std::max)(int64_t{100}, full_fare / 4);
    int64_t rounded = (((std::max)(raw, floor_fare) + 5) / 10) * 10;
    return (std::min)(full_fare, rounded);
}

struct PassengerSpec {
    std::string name;
    int64_t age = 0;
    std::string gender = "Male";
    std::string berth_preference = "No Preference";
    int64_t preferred_seat_number = 0; // optional exact seat chosen on interactive coach map

    Json to_json() const {
        Json o = Json::object();
        o["name"] = name;
        o["age"] = age;
        o["gender"] = gender;
        o["berth_preference"] = berth_preference;
        if (preferred_seat_number > 0) o["preferred_seat_number"] = preferred_seat_number;
        else o["preferred_seat_number"] = nullptr;
        return o;
    }
};

inline std::vector<PassengerSpec> parse_passengers_from_body(const Json& body) {
    std::vector<PassengerSpec> out;
    if (body.has("passengers") && body.get("passengers").is_array()) {
        const auto& arr = body.get("passengers").as_array();
        if (arr.empty()) throw HttpError{400, "Please add at least 1 passenger."};
        if (arr.size() > MAX_PASSENGERS_PER_BOOKING) {
            throw HttpError{400, "You can book a maximum of 6 passengers per reservation."};
        }
        for (size_t i = 0; i < arr.size(); ++i) {
            const auto& item = arr[i];
            if (!item.is_object()) throw HttpError{400, "Invalid passenger record."};
            std::string name = trim(item.get("name").as_string_or(item.get("passenger_name").as_string()));
            int64_t age = item.has("age") ? item.get("age").as_int(0) : item.get("passenger_age").as_int(0);
            std::string gender = normalize_gender(item.get("gender").as_string());
            std::string berth = normalize_berth_preference(item.get("berth_preference").as_string());
            int64_t pref_seat = item.has("preferred_seat_number") ? item.get("preferred_seat_number").as_int(0)
                              : item.has("seat_number") ? item.get("seat_number").as_int(0) : 0;
            if (name.size() < 2 || name.size() > 100) {
                throw HttpError{400, "Passenger #" + std::to_string(i + 1) + " name must be between 2 and 100 characters."};
            }
            if (age < 1 || age > 120) {
                throw HttpError{400, "Passenger #" + std::to_string(i + 1) + " age must be between 1 and 120."};
            }
            if (gender.empty()) {
                throw HttpError{400, "Please select a valid gender for Passenger #" + std::to_string(i + 1) + "."};
            }
            if (pref_seat < 0) {
                throw HttpError{400, "Preferred seat number cannot be negative."};
            }
            out.push_back({name, age, gender, berth, pref_seat});
        }
    } else {
        std::string name = trim(body.get("passenger_name").as_string());
        int64_t age = body.get("passenger_age").as_int(0);
        std::string gender = normalize_gender(body.get("gender").as_string_or("Male"));
        std::string berth = normalize_berth_preference(body.get("berth_preference").as_string());
        int64_t pref_seat = body.has("preferred_seat_number") ? body.get("preferred_seat_number").as_int(0) : 0;
        if (name.size() < 2 || name.size() > 100) throw HttpError{400, "Passenger name must be between 2 and 100 characters."};
        if (age < 1 || age > 120) throw HttpError{400, "Passenger age must be between 1 and 120."};
        if (gender.empty()) gender = "Male";
        out.push_back({name, age, gender, berth, pref_seat > 0 ? pref_seat : 0});
    }

    // Prevent duplicate passenger entries inside the same group booking
    std::set<std::string> seen;
    std::set<int64_t> seen_seats;
    for (const auto& p : out) {
        std::string key = to_lower(p.name) + "|" + std::to_string(p.age);
        if (seen.count(key)) {
            throw HttpError{400, "Duplicate passenger entry detected for " + p.name + " (age " + std::to_string(p.age) + ")."};
        }
        seen.insert(key);
        if (p.preferred_seat_number > 0 && !seen_seats.insert(p.preferred_seat_number).second) {
            throw HttpError{400, "Seat #" + std::to_string(p.preferred_seat_number) + " was selected more than once in the same reservation."};
        }
    }
    return out;
}

} // namespace rc
