#pragma once

#include <algorithm>
#include <cctype>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <ctime>
#include <fstream>
#include <map>
#include <memory>
#include <mutex>
#include <regex>
#include <set>
#include <sstream>
#include <string>
#include <utility>
#ifdef _WIN32
#include <direct.h>
#else
#include <sys/stat.h>
#endif
#include <vector>

#include "crypto.hpp"
#include "json.hpp"
#include "models.hpp"
#include "mongo_store.hpp"
#include "structures/hash_map.hpp"
#include "structures/linked_list.hpp"
#include "structures/priority_queue.hpp"
#include "structures/queue.hpp"
#include "structures/rail_rescue_graph.hpp"
#include "validation.hpp"

namespace rc {

class RailConnectEngine {
public:
    // Secure local CLI-only operation (never exposed as an HTTP endpoint).
    // Updates the existing administrator account in MongoDB using ADMIN_EMAIL / ADMIN_PASSWORD
    // and the exact same PBKDF2-SHA256 hashing function, without duplicating admins or touching
    // any passenger accounts, bookings, trains, or other collections.
    static void reset_admin_credentials_from_env() {
        const char* env_email = std::getenv("ADMIN_EMAIL");
        const char* env_pass = std::getenv("ADMIN_PASSWORD");
        if (!env_email || !env_pass) {
            throw std::runtime_error("FATAL: ADMIN_EMAIL and ADMIN_PASSWORD must be configured in backend/.env.");
        }
        std::string email = to_lower(trim(env_email));
        std::string pass = trim(env_pass);
        if (!is_valid_email(email)) {
            throw std::runtime_error("FATAL: ADMIN_EMAIL is not a valid email address.");
        }
        if (pass.size() < 8) {
            throw std::runtime_error("FATAL: ADMIN_PASSWORD must be at least 8 characters long.");
        }
        const char* env_name = std::getenv("ADMIN_NAME");
        std::string name = (env_name && std::strlen(env_name) > 0)
            ? trim(env_name)
            : "RailConnect Operations Admin";

        MongoStore mongo;
        if (!mongo.connect_from_env()) {
            throw std::runtime_error("FATAL: MongoDB connection failed: " + mongo.status().error_message);
        }

        Json root;
        bool has_meta = mongo.load_all(root);
        Json users_arr = (has_meta && root.has("users") && root.get("users").is_array())
            ? root.get("users")
            : Json::array();

        int64_t existing_admin_id = -1;
        Json existing_admin_doc = Json::object();
        int64_t max_user_id = 0;

        for (const auto& j : users_arr.as_array()) {
            int64_t uid = j.get("id").as_int(0);
            if (uid > max_user_id) max_user_id = uid;
            std::string role = to_lower(trim(j.get("role").as_string_or("passenger")));
            std::string uemail = to_lower(trim(j.get("email").as_string()));
            if (role == "admin" && existing_admin_id < 0) {
                existing_admin_id = uid;
                existing_admin_doc = j;
            } else if (uemail == email && role != "admin") {
                throw std::runtime_error(
                    "FATAL: ADMIN_EMAIL (" + email + ") is already registered to a non-admin passenger account.");
            }
        }

        if (existing_admin_id > 0) {
            User admin;
            admin.id = existing_admin_id;
            admin.name = name;
            admin.email = email;
            admin.phone = existing_admin_doc.get("phone").as_string_or("9000000000");
            admin.password_hash = crypto::hash_password(pass);
            admin.role = "admin";
            admin.created_at = existing_admin_doc.get("created_at").as_string_or(iso_now());
            mongo.upsert_document("users", "id", admin.to_storage_json());
            std::cout << "[admin-reset] Updated existing administrator account (id="
                      << admin.id << ") email to '" << admin.email
                      << "' in MongoDB '" << mongo.database_name()
                      << "'. No duplicate admins created; all passenger and reservation records preserved."
                      << std::endl;
        } else {
            int64_t next_uid = std::max<int64_t>(max_user_id + 1,
                has_meta ? root.get("next_user_id").as_int(1) : 1);
            User admin;
            admin.id = next_uid;
            admin.name = name;
            admin.email = email;
            admin.phone = "9000000000";
            admin.password_hash = crypto::hash_password(pass);
            admin.role = "admin";
            admin.created_at = iso_now();
            mongo.upsert_document("users", "id", admin.to_storage_json());

            Json meta = Json::object();
            meta["id"] = "counters";
            meta["schema_version"] = has_meta ? root.get("schema_version").as_int(3) : 3;
            meta["next_user_id"] = next_uid + 1;
            meta["next_train_id"] = has_meta ? root.get("next_train_id").as_int(1) : 1;
            meta["next_booking_id"] = has_meta ? root.get("next_booking_id").as_int(1) : 1;
            meta["next_priority_id"] = has_meta ? root.get("next_priority_id").as_int(1) : 1;
            meta["next_cancellation_id"] = has_meta ? root.get("next_cancellation_id").as_int(1) : 1;
            meta["next_activity_id"] = has_meta ? root.get("next_activity_id").as_int(1) : 1;
            meta["next_notification_id"] = has_meta ? root.get("next_notification_id").as_int(1) : 1;
            mongo.upsert_document("meta", "id", meta);

            std::cout << "[admin-reset] Initialized new administrator account (id="
                      << admin.id << ") email '" << admin.email
                      << "' in MongoDB '" << mongo.database_name() << "'."
                      << std::endl;
        }
    }

    explicit RailConnectEngine(const std::string& base_dir)
        : base_dir_(base_dir),
          secret_(crypto::load_required_secret()),
          simulated_payment_secret_(crypto::random_hex(32)) {

        // Validate required administrator initialization credentials at startup
        const char* env_admin_email = std::getenv("ADMIN_EMAIL");
        const char* env_admin_pass = std::getenv("ADMIN_PASSWORD");
        if (!env_admin_email || !is_valid_email(to_lower(trim(env_admin_email)))) {
            throw std::runtime_error("FATAL: Valid ADMIN_EMAIL environment variable is required.");
        }
        if (!env_admin_pass || trim(env_admin_pass).size() < 8) {
            throw std::runtime_error("FATAL: ADMIN_PASSWORD environment variable is required (minimum 8 characters).");
        }

        // Strict MongoDB connection via official mongocxx C++ driver — fail immediately if unavailable
        if (!mongo_.connect_from_env()) {
            throw std::runtime_error("FATAL: MongoDB connection is required and unavailable: " + mongo_.status().error_message);
        }
        station_dir_ = {
            {"Mumbai Central", {"ST-MMCT", "MMCT", "Mumbai", "Maharashtra"}},
            {"New Delhi", {"ST-NDLS", "NDLS", "Delhi NCR", "Delhi"}},
            {"Bhopal", {"ST-BPL", "BPL", "Bhopal", "Madhya Pradesh"}},
            {"Bengaluru", {"ST-SBC", "SBC", "Bengaluru", "Karnataka"}},
            {"Kolkata", {"ST-HWH", "HWH", "Howrah / Kolkata", "West Bengal"}},
            {"Chennai Central", {"ST-MAS", "MAS", "Chennai", "Tamil Nadu"}},
            {"Ahmedabad", {"ST-ADI", "ADI", "Ahmedabad", "Gujarat"}},
            {"Pune", {"ST-PUNE", "PUNE", "Pune", "Maharashtra"}},
            {"Hyderabad", {"ST-HYB", "HYB", "Hyderabad", "Telangana"}},
            {"Jaipur", {"ST-JP", "JP", "Jaipur", "Rajasthan"}},
            {"Vijayawada", {"ST-BZA", "BZA", "Vijayawada", "Andhra Pradesh"}},
            {"Surat", {"ST-ST", "ST", "Surat", "Gujarat"}},
            {"Vadodara", {"ST-BRC", "BRC", "Vadodara", "Gujarat"}},
            {"Kota", {"ST-KOTA", "KOTA", "Kota", "Rajasthan"}},
            {"Agra Cantt", {"ST-AGC", "AGC", "Agra", "Uttar Pradesh"}},
            {"Jhansi", {"ST-VGLJ", "VGLJ", "Jhansi", "Uttar Pradesh"}},
            {"Nagpur", {"ST-NGP", "NGP", "Nagpur", "Maharashtra"}},
            {"Gaya", {"ST-GAYA", "GAYA", "Gaya", "Bihar"}},
            {"Kanpur Central", {"ST-CNB", "CNB", "Kanpur", "Uttar Pradesh"}},
            {"Visakhapatnam", {"ST-VSKP", "VSKP", "Visakhapatnam", "Andhra Pradesh"}},
            {"Lonavala", {"ST-LNL", "LNL", "Lonavala", "Maharashtra"}},
            {"Lucknow", {"ST-LKO", "LKO", "Lucknow", "Uttar Pradesh"}},
            {"Patna", {"ST-PNBE", "PNBE", "Patna", "Bihar"}},
            {"New Jalpaiguri", {"ST-NJP", "NJP", "Siliguri", "West Bengal"}},
            {"Guwahati", {"ST-GHY", "GHY", "Guwahati", "Assam"}},
            {"Dibrugarh", {"ST-DBRG", "DBRG", "Dibrugarh", "Assam"}},
            {"Puri", {"ST-PURI", "PURI", "Puri", "Odisha"}},
            {"Bhubaneswar", {"ST-BBS", "BBS", "Bhubaneswar", "Odisha"}},
            {"Tatanagar", {"ST-TATA", "TATA", "Jamshedpur", "Jharkhand"}},
            {"Raipur", {"ST-R", "R", "Raipur", "Chhattisgarh"}},
            {"Ambala Cantt", {"ST-UMB", "UMB", "Ambala", "Haryana"}},
            {"Chandigarh", {"ST-CDG", "CDG", "Chandigarh", "Chandigarh"}},
            {"Kalka", {"ST-KLK", "KLK", "Kalka", "Haryana"}},
            {"Ludhiana", {"ST-LDH", "LDH", "Ludhiana", "Punjab"}},
            {"Jammu Tawi", {"ST-JAT", "JAT", "Jammu", "Jammu & Kashmir"}},
            {"Katra", {"ST-SVDK", "SVDK", "Katra", "Jammu & Kashmir"}},
            {"Prayagraj", {"ST-PRYJ", "PRYJ", "Prayagraj", "Uttar Pradesh"}},
            {"Varanasi", {"ST-BSB", "BSB", "Varanasi", "Uttar Pradesh"}},
            {"Ratnagiri", {"ST-RN", "RN", "Ratnagiri", "Maharashtra"}},
            {"Madgaon (Goa)", {"ST-MAO", "MAO", "Madgaon", "Goa"}},
            {"Ajmer", {"ST-AII", "AII", "Ajmer", "Rajasthan"}},
            {"Jodhpur", {"ST-JU", "JU", "Jodhpur", "Rajasthan"}},
            {"Thiruvananthapuram", {"ST-TVC", "TVC", "Thiruvananthapuram", "Kerala"}},
            {"Ernakulam", {"ST-ERS", "ERS", "Kochi", "Kerala"}},
            {"Coimbatore", {"ST-CBE", "CBE", "Coimbatore", "Tamil Nadu"}},
            {"Katpadi", {"ST-KPD", "KPD", "Vellore", "Tamil Nadu"}},
            {"Mysuru", {"ST-MYS", "MYS", "Mysuru", "Karnataka"}},
            {"Warangal", {"ST-WL", "WL", "Warangal", "Telangana"}},
            {"Rajahmundry", {"ST-RJY", "RJY", "Rajahmundry", "Andhra Pradesh"}},
        };
        load_or_seed();
    }

    std::string station_code(const std::string& name) const {
        auto it = station_dir_.find(name);
        if (it != station_dir_.end()) return it->second.code;
        std::string out;
        for (unsigned char c : name) {
            if (std::isalpha(c)) {
                out.push_back(static_cast<char>(std::toupper(c)));
                if (out.size() == 4) break;
            }
        }
        return out.empty() ? "STN" : out;
    }

    Json get_database_status() const {
        return mongo_.check_live_status().to_json();
    }

    bool is_mongodb_healthy() const {
        return mongo_.check_live_status().connected;
    }

    // ---------------- NOTIFICATIONS (PERSISTENT, SCOPED BY USER) ----------------

    Json list_notifications(const User& viewer) {
        std::lock_guard<std::mutex> lock(mu_);
        Json items = Json::array();
        int64_t unread_count = 0;
        for (auto it = notifications_.rbegin(); it != notifications_.rend(); ++it) {
            if (viewer.role == "admin" || it->user_id == viewer.id) {
                if (!it->read) ++unread_count;
                items.push_back(it->to_json());
            }
        }
        Json res = Json::object();
        res["scope"] = (viewer.role == "admin") ? "all" : "mine";
        res["unread_count"] = unread_count;
        res["notifications"] = std::move(items);
        return res;
    }

    Json mark_notification_read(const User& viewer, int64_t notif_id) {
        std::lock_guard<std::mutex> lock(mu_);
        Notification* target = nullptr;
        for (auto& n : notifications_) {
            if (n.id == notif_id) { target = &n; break; }
        }
        if (!target) throw HttpError{404, "Notification not found."};
        if (viewer.role != "admin" && target->user_id != viewer.id) {
            throw HttpError{403, "You can only update your own notifications."};
        }
        target->read = true;
        save_locked();
        Json res = Json::object();
        res["notification"] = target->to_json();
        return res;
    }

    // ---------------- AUTH ----------------

    Json register_user(const Json& body) {
        std::string name = trim(body.get("name").as_string());
        std::string email = to_lower(trim(body.get("email").as_string()));
        std::string phone = trim(body.get("phone").as_string());
        std::string password = body.get("password").as_string();
        std::string confirm = body.has("confirm_password")
            ? body.get("confirm_password").as_string()
            : password;

        if (name.size() < 2) throw HttpError{400, "Full name must be at least 2 characters."};
        if (!is_valid_email(email)) throw HttpError{400, "Please enter a valid email address."};
        if (!is_valid_phone(phone)) throw HttpError{400, "Please enter a valid phone number (7-15 digits)."};
        if (password.size() < 6) throw HttpError{400, "Password must be at least 6 characters long."};
        if (password != confirm) throw HttpError{400, "Passwords do not match."};

        std::lock_guard<std::mutex> lock(mu_);
        for (const auto& u : users_) {
            if (u.email == email) throw HttpError{409, "An account with this email already exists."};
        }

        User u;
        u.id = next_user_id_++;
        u.name = name;
        u.email = email;
        u.phone = phone;
        u.password_hash = crypto::hash_password(password);
        u.role = "passenger";
        u.created_at = iso_now();
        users_.push_back(u);
        log_activity_locked(u.id, "REGISTER", "Account", "Registered passenger account for " + name);
        save_locked();

        std::string token = crypto::create_session_token(secret_, u.id, u.email, u.role);
        Json res = Json::object();
        res["user"] = u.to_public_json();
        res["token"] = token;
        res["message"] = "Registration successful.";
        return res;
    }

    Json login_user(const Json& body, const std::string& client_ip = "local") {
        std::string email = to_lower(trim(body.get("email").as_string()));
        std::string password = body.get("password").as_string();
        if (email.empty() || password.empty()) {
            throw HttpError{400, "Email and password are required."};
        }

        std::lock_guard<std::mutex> lock(mu_);
        // Basic per-IP + email sliding-window login rate limiter (max 10 failed attempts / 5 min)
        std::string rl_key = client_ip + "|" + email;
        int64_t now_ts = static_cast<int64_t>(std::time(nullptr));
        auto& attempts = login_failures_[rl_key];
        attempts.erase(std::remove_if(attempts.begin(), attempts.end(),
                                      [&](int64_t ts) { return now_ts - ts > 300; }),
                       attempts.end());
        if (attempts.size() >= 10) {
            throw HttpError{429, "Too many failed login attempts. Please wait 5 minutes and try again."};
        }

        for (const auto& u : users_) {
            if (u.email == email && crypto::verify_password(password, u.password_hash)) {
                attempts.clear();
                std::string token = crypto::create_session_token(secret_, u.id, u.email, u.role);
                Json res = Json::object();
                res["user"] = u.to_public_json();
                res["token"] = token;
                res["message"] = "Signed in successfully.";
                return res;
            }
        }
        attempts.push_back(now_ts);
        throw HttpError{401, "Invalid email or password."};
    }

    User require_user(const std::string& token) {
        if (token.empty()) throw HttpError{401, "Authentication required. Please sign in."};
        Json payload;
        if (!crypto::verify_session_token(secret_, token, payload)) {
            throw HttpError{401, "Authentication required. Please sign in."};
        }
        int64_t uid = payload.get("uid").as_int(-1);
        std::lock_guard<std::mutex> lock(mu_);
        for (const auto& u : users_) {
            if (u.id == uid) return u;
        }
        throw HttpError{401, "Authentication required. Please sign in."};
    }

    User require_admin(const std::string& token) {
        User u = require_user(token);
        if (u.role != "admin") {
            throw HttpError{403, "Administrator access is required for this action."};
        }
        return u;
    }

    Json update_profile(const User& user, const Json& body) {
        std::string name = trim(body.get("name").as_string());
        std::string phone = trim(body.get("phone").as_string());
        if (name.size() < 2) throw HttpError{400, "Name must be at least 2 characters."};
        if (!is_valid_phone(phone)) throw HttpError{400, "Phone number must be 7-15 digits."};

        std::lock_guard<std::mutex> lock(mu_);
        for (auto& u : users_) {
            if (u.id == user.id) {
                u.name = name;
                u.phone = phone;
                save_locked();
                Json res = Json::object();
                res["user"] = u.to_public_json();
                res["message"] = "Profile updated successfully.";
                return res;
            }
        }
        throw HttpError{404, "User account not found."};
    }

    // ---------------- PUBLIC OVERVIEW ----------------

    Json get_public_overview() {
        std::lock_guard<std::mutex> lock(mu_);
        Json res = Json::object();
        res["stats"] = compute_public_stats_locked();

        Json featured = Json::array();
        for (const auto& t : trains_) {
            if (t.featured && featured.as_array().size() < 6) {
                featured.push_back(enrich_train_locked(t, date_offset_iso(1)));
            }
        }
        if (featured.as_array().empty()) {
            for (size_t i = 0; i < trains_.size() && i < 6; ++i) {
                featured.push_back(enrich_train_locked(trains_[i], date_offset_iso(1)));
            }
        }
        res["featured_trains"] = std::move(featured);

        Json popular_routes = Json::array();
        std::set<std::string> seen_corridors;
        auto push_route_from_train = [&](const Train& t) {
            if (popular_routes.as_array().size() >= 6) return;
            std::string sc = station_code(t.source);
            std::string dc = station_code(t.destination);
            std::string pair = sc + " \xe2\x86\x92 " + dc;
            if (!seen_corridors.insert(pair).second) return;
            int64_t min_fare = t.fare;
            for (const auto& c : t.classes) {
                if (c.fare > 0 && (min_fare <= 0 || c.fare < min_fare)) min_fare = c.fare;
            }
            Json o = Json::object();
            o["source"] = t.source;
            o["destination"] = t.destination;
            o["corridor"] = pair;
            o["duration"] = t.duration;
            o["starting_fare"] = min_fare;
            popular_routes.push_back(std::move(o));
        };
        for (const auto& t : trains_) {
            if (t.featured) push_route_from_train(t);
        }
        for (const auto& t : trains_) {
            push_route_from_train(t);
        }
        res["popular_routes"] = std::move(popular_routes);

        Json stations = Json::array();
        for (const auto& kv : station_dir_) {
            Json s = Json::object();
            s["station_id"] = kv.second.station_id;
            s["name"] = kv.first;
            s["code"] = kv.second.code;
            s["city"] = kv.second.city;
            s["state"] = kv.second.state;
            stations.push_back(std::move(s));
        }
        res["stations"] = std::move(stations);
        return res;
    }

    Json get_public_stats() {
        std::lock_guard<std::mutex> lock(mu_);
        return compute_public_stats_locked();
    }

    // ---------------- TRAINS, STATIONS & ROUTES ----------------

    Json list_stations(const std::string& query) {
        std::string q = to_lower(trim(query));
        std::lock_guard<std::mutex> lock(mu_);
        std::map<std::string, int64_t> counts;
        std::vector<std::string> all_names;
        std::set<std::string> seen;

        for (const auto& t : trains_) {
            counts[t.source]++;
            counts[t.destination]++;
            if (seen.insert(t.source).second) all_names.push_back(t.source);
            if (seen.insert(t.destination).second) all_names.push_back(t.destination);
            auto stops = get_route_locked(t.id).to_vector();
            for (const auto& st : stops) {
                counts[st.station_name]++;
                if (seen.insert(st.station_name).second) all_names.push_back(st.station_name);
            }
        }
        for (const auto& kv : station_dir_) {
            if (seen.insert(kv.first).second) all_names.push_back(kv.first);
        }

        struct Ranked { int rank; int64_t routes; std::string name; Json obj; };
        std::vector<Ranked> list;
        for (const auto& name : all_names) {
            StationMeta meta{"ST-" + station_code(name), station_code(name), name, ""};
            auto it = station_dir_.find(name);
            if (it != station_dir_.end()) meta = it->second;

            std::string hn = to_lower(name);
            std::string hc = to_lower(meta.code);
            std::string hcity = to_lower(meta.city);
            std::string hs = to_lower(meta.state);

            int rank = 0;
            if (!q.empty()) {
                if (hn.find(q) == std::string::npos && hc.find(q) == std::string::npos &&
                    hcity.find(q) == std::string::npos && hs.find(q) == std::string::npos) {
                    continue;
                }
                rank = (hn.rfind(q, 0) == 0 || hc.rfind(q, 0) == 0 || hcity.rfind(q, 0) == 0) ? 0 : 1;
            }

            Json obj = Json::object();
            obj["station_id"] = meta.station_id;
            obj["name"] = name;
            obj["code"] = meta.code;
            obj["city"] = meta.city;
            obj["state"] = meta.state;
            obj["active_routes"] = counts[name];
            list.push_back({rank, counts[name], name, std::move(obj)});
        }

        std::sort(list.begin(), list.end(), [](const Ranked& a, const Ranked& b) {
            if (a.rank != b.rank) return a.rank < b.rank;
            if (a.routes != b.routes) return a.routes > b.routes;
            return a.name < b.name;
        });

        Json arr = Json::array();
        for (auto& r : list) arr.push_back(std::move(r.obj));
        Json res = Json::object();
        res["stations"] = std::move(arr);
        return res;
    }

    Json list_trains(const std::string& date = "") {
        std::lock_guard<std::mutex> lock(mu_);
        std::string jdate = is_valid_date(date) ? date : date_offset_iso(1);
        return wrap_trains_locked("", "", jdate);
    }

    Json search_trains(const std::string& source, const std::string& destination, const std::string& date = "") {
        std::lock_guard<std::mutex> lock(mu_);
        std::string jdate = is_valid_date(date) ? date : date_offset_iso(1);
        return wrap_trains_locked(to_lower(trim(source)), to_lower(trim(destination)), jdate);
    }

    Json get_train_by_id(int64_t tid, const std::string& date = "") {
        std::lock_guard<std::mutex> lock(mu_);
        const Train* t = find_train_locked(tid);
        if (!t) throw HttpError{404, "Train not found."};
        std::string jdate = is_valid_date(date) ? date : date_offset_iso(1);
        Json obj = enrich_train_locked(*t, jdate);
        obj["confirmed_passengers"] = get_ll_locked(tid).traverse_json();
        obj["waiting_passengers"] = waiting_entries_for_train_locked(tid, jdate);
        Json res = Json::object();
        res["train"] = std::move(obj);
        return res;
    }

    // Route Linked List API
    Json get_train_route(int64_t tid) {
        std::lock_guard<std::mutex> lock(mu_);
        const Train* t = find_train_locked(tid);
        if (!t) throw HttpError{404, "Train not found."};
        auto& route = get_route_locked(tid);
        Json res = Json::object();
        res["train_id"] = t->id;
        res["train_number"] = t->train_number;
        res["train_name"] = t->train_name;
        res["size"] = static_cast<int64_t>(route.size());
        res["total_distance_km"] = route.total_distance_km();
        res["display"] = route.display();
        res["stations"] = route.traverse_json();
        return res;
    }

    // Live per-seat coach allocation map (segment-aware, backed strictly by real active reservations)
    Json get_train_seats(int64_t tid, const std::string& date, const std::string& raw_class,
                         const std::string& boarding = "", const std::string& destination = "") {
        std::string cls_code = validate_and_normalize_class(raw_class);
        if (cls_code.empty()) {
            throw HttpError{400, "Unsupported travel class '" + raw_class + "'. Supported classes: SL, 3A, 2A, 1A."};
        }
        std::string jdate = date.empty() ? date_offset_iso(1) : date;
        if (!is_valid_date(jdate)) {
            throw HttpError{400, "Invalid journey date (YYYY-MM-DD)."};
        }

        std::lock_guard<std::mutex> lock(mu_);
        const Train* t = find_train_locked(tid);
        if (!t) throw HttpError{404, "Train not found."};
        const TravelClassSpec* cls = t->find_class(cls_code);
        if (!cls) {
            throw HttpError{400, "Travel class '" + cls_code + "' is not offered on Train " + t->train_number + "."};
        }

        auto& route = get_route_locked(tid);
        int64_t seg_start = 0;
        int64_t seg_end = std::max<int64_t>(1, static_cast<int64_t>(route.size()) - 1);
        std::string seg_boarding = t->source;
        std::string seg_dest = t->destination;
        int64_t seg_dist = route.total_distance_km();

        if (!boarding.empty() || !destination.empty()) {
            std::string bq = boarding.empty() ? t->source : boarding;
            std::string dq = destination.empty() ? t->destination : destination;
            structures::StationStop ss, es;
            std::string err;
            if (!route.validate_segment(bq, dq, seg_start, seg_end, ss, es, err)) {
                throw HttpError{400, err};
            }
            seg_boarding = ss.station_name;
            seg_dest = es.station_name;
            seg_dist = std::max<int64_t>(0, es.distance_km - ss.distance_km);
        }

        int64_t seg_fare = calculate_segment_fare(cls->fare, seg_dist, route.total_distance_km());
        std::string prefix = coach_prefix_for_class(cls->code);
        Json seats_arr = Json::array();
        int64_t avail_count = 0;

        for (int64_t s = 1; s <= cls->capacity; ++s) {
            bool occupied = false;
            Json occupied_segments = Json::array();
            for (const auto& b : bookings_) {
                if (b.train_id == tid && b.journey_date == jdate &&
                    b.travel_class == cls->code && b.status == "Confirmed" && b.seat_number == s) {
                    if (segments_overlap(seg_start, seg_end, b.boarding_index, b.destination_index)) {
                        occupied = true;
                    }
                    Json seg = Json::object();
                    seg["pnr"] = b.pnr;
                    seg["boarding_station"] = b.boarding_station.empty() ? t->source : b.boarding_station;
                    seg["destination_station"] = b.destination_station.empty() ? t->destination : b.destination_station;
                    seg["boarding_index"] = b.boarding_index;
                    seg["destination_index"] = b.destination_index;
                    occupied_segments.push_back(std::move(seg));
                }
            }
            if (!occupied) ++avail_count;
            Json so = Json::object();
            so["seat_number"] = s;
            so["coach"] = prefix;
            so["seat_label"] = format_seat_label(cls->code, s);
            so["berth_type"] = berth_type_for_seat(s, cls->code);
            so["available"] = !occupied;
            so["status"] = occupied ? "Reserved" : "Available";
            so["segment_allocations"] = std::move(occupied_segments);
            seats_arr.push_back(std::move(so));
        }

        int64_t rac_used = 0, wl_used = 0;
        for (const auto& b : bookings_) {
            if (b.train_id == tid && b.journey_date == jdate && b.travel_class == cls->code) {
                if (b.status == "RAC") ++rac_used;
                else if (b.status == "Waiting") ++wl_used;
            }
        }

        Json res = Json::object();
        res["train_id"] = t->id;
        res["train_number"] = t->train_number;
        res["train_name"] = t->train_name;
        res["journey_date"] = jdate;
        res["travel_class"] = cls->code;
        res["class_label"] = cls->label;
        res["coach_prefix"] = prefix;
        res["boarding_station"] = seg_boarding;
        res["destination_station"] = seg_dest;
        res["boarding_index"] = seg_start;
        res["destination_index"] = seg_end;
        res["segment_distance_km"] = seg_dist;
        res["segment_fare"] = seg_fare;
        res["full_fare"] = cls->fare;
        res["total_capacity"] = cls->capacity;
        res["available_seats"] = avail_count;
        res["reserved_seats"] = cls->capacity - avail_count;
        res["rac_capacity"] = cls->effective_rac_capacity();
        res["rac_used"] = rac_used;
        res["rac_available"] = std::max<int64_t>(0, cls->effective_rac_capacity() - rac_used);
        res["waiting_count"] = wl_used;
        res["seats"] = std::move(seats_arr);
        return res;
    }

    Json add_route_station(const User& admin, int64_t tid, const Json& body) {
        std::string sname = trim(body.get("station_name").as_string());
        std::string scode = to_upper(trim(body.get("station_code").as_string()));
        std::string sid = to_upper(trim(body.get("station_id").as_string()));
        std::string arr = trim(body.get("arrival_time").as_string_or("--:--"));
        std::string dep = trim(body.get("departure_time").as_string_or("--:--"));
        int64_t dist = body.get("distance_km").as_int(0);
        std::string pos_mode = to_lower(trim(body.get("position_mode").as_string_or("tail")));
        int64_t pos_idx = body.get("position").as_int(0);

        if (sname.size() < 2) throw HttpError{400, "Station name must be at least 2 characters."};
        if (dist < 0) throw HttpError{400, "Distance cannot be negative."};
        if (!is_valid_hhmm(arr)) throw HttpError{400, "Arrival time must be HH:MM (24-hour) or --:--."};
        if (!is_valid_hhmm(dep)) throw HttpError{400, "Departure time must be HH:MM (24-hour) or --:--."};
        if (scode.empty()) scode = station_code(sname);
        if (sid.empty()) sid = "ST-" + scode;

        std::lock_guard<std::mutex> lock(mu_);
        Train* t = find_train_mut_locked(tid);
        if (!t) throw HttpError{404, "Train not found."};
        auto& route = get_route_locked(tid);
        if (route.has_duplicate(sid, scode, sname)) {
            throw HttpError{409, "Station '" + sname + "' (" + scode + ") already exists in Train " + t->train_number + "'s route."};
        }

        // Validate distance ordering relative to insertion position
        auto existing = route.to_vector();
        size_t target_pos = existing.size();
        if (pos_mode == "head") target_pos = 0;
        else if (pos_mode == "position" || pos_mode == "index") {
            target_pos = std::min(existing.size(), static_cast<size_t>(std::max<int64_t>(0, pos_idx)));
        }
        if (target_pos > 0 && dist < existing[target_pos - 1].distance_km) {
            throw HttpError{400, "Distance (" + std::to_string(dist) + " km) must be >= previous station '" + existing[target_pos - 1].station_name + "' (" + std::to_string(existing[target_pos - 1].distance_km) + " km)."};
        }
        if (target_pos < existing.size() && dist > existing[target_pos].distance_km) {
            throw HttpError{400, "Distance (" + std::to_string(dist) + " km) must be <= next station '" + existing[target_pos].station_name + "' (" + std::to_string(existing[target_pos].distance_km) + " km)."};
        }

        structures::StationStop stop{sid, sname, scode, arr, dep, dist};
        std::string complexity = "O(1)";
        if (pos_mode == "head") {
            route.insert_head(stop);
            complexity = "O(1)";
        } else if (pos_mode == "position" || pos_mode == "index") {
            route.insert_at(stop, target_pos);
            complexity = "O(n)";
        } else {
            route.insert_tail(stop);
            complexity = "O(1)";
        }

        // Keep train summary source/destination synchronized with linked list head/tail
        if (const auto* hs = route.head_station()) t->source = hs->station_name;
        if (const auto* ts = route.tail_station()) t->destination = ts->station_name;

        log_activity_locked(admin.id, "ROUTE_INSERT", "Route Linked List",
            "Inserted station " + sname + " into Train " + t->train_number + " (" + complexity + ")");
        save_locked();

        Json res = Json::object();
        res["message"] = "Station " + sname + " added to route.";
        res["complexity"] = complexity;
        res["size"] = static_cast<int64_t>(route.size());
        res["total_distance_km"] = route.total_distance_km();
        res["display"] = route.display();
        res["stations"] = route.traverse_json();
        return res;
    }

    Json update_route_station(const User& admin, int64_t tid, const std::string& station_id, const Json& body) {
        std::lock_guard<std::mutex> lock(mu_);
        Train* t = find_train_mut_locked(tid);
        if (!t) throw HttpError{404, "Train not found."};
        auto& route = get_route_locked(tid);
        structures::StationStop upd;
        upd.station_name = trim(body.get("station_name").as_string());
        upd.station_code = to_upper(trim(body.get("station_code").as_string()));
        upd.arrival_time = trim(body.get("arrival_time").as_string());
        upd.departure_time = trim(body.get("departure_time").as_string());
        upd.distance_km = body.has("distance_km") ? body.get("distance_km").as_int(-1) : -1;

        if (!upd.arrival_time.empty() && !is_valid_hhmm(upd.arrival_time)) {
            throw HttpError{400, "Arrival time must be HH:MM (24-hour) or --:--."};
        }
        if (!upd.departure_time.empty() && !is_valid_hhmm(upd.departure_time)) {
            throw HttpError{400, "Departure time must be HH:MM (24-hour) or --:--."};
        }
        if ((!upd.station_name.empty() || !upd.station_code.empty()) &&
            route.has_duplicate("", upd.station_code, upd.station_name, station_id)) {
            throw HttpError{409, "Another station in this route already uses that name or code."};
        }

        if (!route.update_station(station_id, upd)) {
            throw HttpError{404, "Station not found in this train route."};
        }
        std::string verr;
        if (!route.validate_route(verr)) {
            throw HttpError{400, verr};
        }
        if (const auto* hs = route.head_station()) t->source = hs->station_name;
        if (const auto* ts = route.tail_station()) t->destination = ts->station_name;

        log_activity_locked(admin.id, "ROUTE_UPDATE", "Route Linked List",
            "Updated station " + station_id + " on Train " + t->train_number);
        save_locked();

        Json res = Json::object();
        res["message"] = "Station details updated.";
        res["total_distance_km"] = route.total_distance_km();
        res["display"] = route.display();
        res["stations"] = route.traverse_json();
        return res;
    }

    Json delete_route_station(const User& admin, int64_t tid, const std::string& station_id) {
        std::lock_guard<std::mutex> lock(mu_);
        Train* t = find_train_mut_locked(tid);
        if (!t) throw HttpError{404, "Train not found."};
        auto& route = get_route_locked(tid);
        if (route.size() <= 2) {
            throw HttpError{400, "Cannot delete station: a valid train route must contain at least 2 stations (origin and destination)."};
        }
        structures::StationStop removed;
        int64_t steps = 0;
        if (!route.delete_by_id(station_id, &removed, &steps)) {
            throw HttpError{404, "Station not found in this train route."};
        }
        if (const auto* hs = route.head_station()) t->source = hs->station_name;
        if (const auto* ts = route.tail_station()) t->destination = ts->station_name;
        log_activity_locked(admin.id, "ROUTE_DELETE", "Route Linked List",
            "Removed station " + removed.station_name + " from Train " + t->train_number);
        save_locked();

        Json res = Json::object();
        res["message"] = "Removed station " + removed.station_name + " from route.";
        res["visited_steps"] = steps;
        res["complexity"] = "O(n)";
        res["size"] = static_cast<int64_t>(route.size());
        res["total_distance_km"] = route.total_distance_km();
        res["display"] = route.display();
        res["stations"] = route.traverse_json();
        return res;
    }

    // ---------------- ADMIN TRAIN CRUD ----------------

    Json admin_create_train(const User& admin, const Json& body) {
        std::string tnum = trim(body.get("train_number").as_string());
        std::string tname = trim(body.get("train_name").as_string());
        std::string src = trim(body.get("source").as_string());
        std::string dst = trim(body.get("destination").as_string());
        std::string dep = trim(body.get("departure_time").as_string_or("08:00"));
        std::string arr = trim(body.get("arrival_time").as_string_or("18:00"));
        std::string dur = trim(body.get("duration").as_string_or("10h 00m"));
        int64_t cap = std::max<int64_t>(1, body.get("total_seats").as_int(12));
        int64_t fare = std::max<int64_t>(100, body.get("fare").as_int(1200));

        if (tnum.empty() || tname.size() < 2 || src.size() < 2 || dst.size() < 2) {
            throw HttpError{400, "Train number, name, source, and destination are required."};
        }

        std::lock_guard<std::mutex> lock(mu_);
        for (const auto& existing : trains_) {
            if (existing.train_number == tnum) {
                throw HttpError{409, "Train number " + tnum + " already exists."};
            }
        }

        Train t;
        t.id = next_train_id_++;
        t.train_number = tnum;
        t.train_name = tname;
        t.source = src;
        t.destination = dst;
        t.departure_time = dep;
        t.arrival_time = arr;
        t.duration = dur;
        t.fare = fare;
        t.featured = body.get("featured").as_bool(false);
        t.classes = parse_classes_or_default(body, cap, fare);
        t.total_seats = t.total_capacity();
        trains_.push_back(t);

        auto& route = get_route_locked(t.id);
        route.insert_tail({"ST-" + station_code(src), src, station_code(src), "--:--", dep, 0});
        route.insert_tail({"ST-" + station_code(dst), dst, station_code(dst), arr, "--:--", std::max<int64_t>(120, fare / 3)});

        log_activity_locked(admin.id, "TRAIN_CREATE", "Fleet Management", "Added train " + tnum + " " + tname);
        save_locked();

        Json res = Json::object();
        res["train"] = enrich_train_locked(t, date_offset_iso(1));
        res["message"] = "Train created successfully.";
        return res;
    }

    Json admin_update_train(const User& admin, int64_t tid, const Json& body) {
        std::lock_guard<std::mutex> lock(mu_);
        Train* t = find_train_mut_locked(tid);
        if (!t) throw HttpError{404, "Train not found."};

        // Compute max allocated confirmed seats per class across all active dates
        std::map<std::string, std::map<std::string, int64_t>> conf_per_class_date;
        for (const auto& b : bookings_) {
            if (b.train_id == tid && b.status == "Confirmed") {
                conf_per_class_date[b.travel_class][b.journey_date]++;
            }
        }
        auto max_allocated_for_class = [&](const std::string& code) -> int64_t {
            int64_t best = 0;
            auto it = conf_per_class_date.find(code);
            if (it != conf_per_class_date.end()) {
                for (const auto& kv : it->second) best = std::max(best, kv.second);
            }
            return best;
        };

        std::string new_source = body.has("source") ? trim(body.get("source").as_string()) : t->source;
        std::string new_dest = body.has("destination") ? trim(body.get("destination").as_string()) : t->destination;
        if (new_source.size() < 2 || new_dest.size() < 2) {
            throw HttpError{400, "Source and destination must be at least 2 characters."};
        }
        if (to_lower(new_source) == to_lower(new_dest)) {
            throw HttpError{400, "Source and destination stations cannot be identical."};
        }

        if (body.has("classes") && body.get("classes").is_array()) {
            const auto& raw_classes = body.get("classes").as_array();
            if (raw_classes.empty()) {
                throw HttpError{400, "At least one travel class must be configured."};
            }
            std::set<std::string> next_codes;
            for (const auto& rc_obj : raw_classes) {
                std::string code = validate_and_normalize_class(rc_obj.get("code").as_string());
                if (code.empty()) {
                    throw HttpError{400, "Unsupported travel class code in update payload."};
                }
                if (rc_obj.has("capacity") && rc_obj.get("capacity").as_int(0) < 1) {
                    throw HttpError{400, "Class " + code + " capacity must be at least 1."};
                }
                if (rc_obj.has("rac_capacity") && rc_obj.get("rac_capacity").as_int(0) < 0) {
                    throw HttpError{400, "Class " + code + " RAC capacity cannot be negative."};
                }
                next_codes.insert(code);
            }
            for (const auto& existing_cls : t->classes) {
                int64_t alloc = max_allocated_for_class(existing_cls.code);
                if (alloc > 0 && !next_codes.count(existing_cls.code)) {
                    throw HttpError{409, "Cannot remove class " + existing_cls.code +
                                         " because " + std::to_string(alloc) + " seat(s) are already confirmed on an active date."};
                }
            }
            auto candidate = parse_classes_or_default(body, t->total_seats, t->fare);
            for (const auto& c : candidate) {
                int64_t alloc = max_allocated_for_class(c.code);
                if (c.capacity < alloc) {
                    throw HttpError{409, "Cannot reduce " + c.code + " capacity to " + std::to_string(c.capacity) +
                                         " because " + std::to_string(alloc) + " seat(s) are already confirmed on an active date."};
                }
            }
            t->classes = std::move(candidate);
            t->total_seats = t->total_capacity();
        } else if (body.has("total_seats")) {
            int64_t new_cap = std::max<int64_t>(1, body.get("total_seats").as_int(t->total_seats));
            if (!t->classes.empty()) {
                int64_t per = std::max<int64_t>(1, new_cap / static_cast<int64_t>(t->classes.size()));
                for (const auto& c : t->classes) {
                    int64_t alloc = max_allocated_for_class(c.code);
                    if (per < alloc) {
                        throw HttpError{409, "Cannot reduce total capacity to " + std::to_string(new_cap) +
                                             ": class " + c.code + " has " + std::to_string(alloc) + " active confirmed seat(s)."};
                    }
                }
                for (auto& c : t->classes) c.capacity = per;
            }
            t->total_seats = t->total_capacity();
        }

        if (body.has("train_name")) {
            std::string nm = trim(body.get("train_name").as_string());
            if (nm.size() < 2) throw HttpError{400, "Train name must be at least 2 characters."};
            t->train_name = nm;
        }
        if (body.has("departure_time")) {
            std::string dep = trim(body.get("departure_time").as_string());
            if (!is_valid_hhmm(dep)) throw HttpError{400, "Departure time must be HH:MM."};
            t->departure_time = dep;
        }
        if (body.has("arrival_time")) {
            std::string arr = trim(body.get("arrival_time").as_string());
            if (!is_valid_hhmm(arr)) throw HttpError{400, "Arrival time must be HH:MM."};
            t->arrival_time = arr;
        }
        if (body.has("duration")) t->duration = trim(body.get("duration").as_string());
        if (body.has("fare")) t->fare = std::max<int64_t>(100, body.get("fare").as_int(t->fare));
        if (body.has("featured")) t->featured = body.get("featured").as_bool(t->featured);

        // Synchronize train route linked list head/tail whenever source or destination changes
        bool src_changed = (new_source != t->source);
        bool dst_changed = (new_dest != t->destination);
        t->source = new_source;
        t->destination = new_dest;
        auto& route = get_route_locked(tid);
        if (route.empty()) {
            route.insert_tail({"ST-" + station_code(t->source), t->source, station_code(t->source), "--:--", t->departure_time, 0});
            route.insert_tail({"ST-" + station_code(t->destination), t->destination, station_code(t->destination), t->arrival_time, "--:--", std::max<int64_t>(120, t->fare / 3)});
        } else {
            if (src_changed && route.head_station()) {
                std::string hid = route.head_station()->station_id;
                structures::StationStop upd;
                upd.station_name = t->source;
                upd.station_code = station_code(t->source);
                upd.departure_time = t->departure_time;
                upd.distance_km = 0;
                route.update_station(hid, upd);
            }
            if (dst_changed && route.tail_station()) {
                std::string tid_st = route.tail_station()->station_id;
                structures::StationStop upd;
                upd.station_name = t->destination;
                upd.station_code = station_code(t->destination);
                upd.arrival_time = t->arrival_time;
                upd.distance_km = -1;
                route.update_station(tid_st, upd);
            }
        }

        log_activity_locked(admin.id, "TRAIN_UPDATE", "Fleet Management", "Updated train " + t->train_number);
        save_locked();

        Json res = Json::object();
        res["train"] = enrich_train_locked(*t, date_offset_iso(1));
        res["message"] = "Train updated and route linked list synchronized.";
        return res;
    }

    Json admin_delete_train(const User& admin, int64_t tid) {
        std::lock_guard<std::mutex> lock(mu_);
        auto it = std::find_if(trains_.begin(), trains_.end(), [&](const Train& t) { return t.id == tid; });
        if (it == trains_.end()) throw HttpError{404, "Train not found."};

        // Referential integrity: block deletion if active Confirmed, RAC, or Waiting reservations exist
        int64_t active_count = 0;
        for (const auto& b : bookings_) {
            if (b.train_id == tid && (b.status == "Confirmed" || b.status == "RAC" || b.status == "Waiting")) {
                ++active_count;
            }
        }
        if (active_count > 0) {
            throw HttpError{409, "Cannot delete Train " + it->train_number + " because " +
                                 std::to_string(active_count) + " active reservation(s) exist (Confirmed/RAC/Waiting). "
                                 "Use 'Cancel Service' to cancel and notify affected passengers first."};
        }

        std::string tnum = it->train_number;
        trains_.erase(it);
        train_routes_.erase(tid);
        train_lists_.erase(tid);
        for (auto qit = wl_queues_.begin(); qit != wl_queues_.end(); ) {
            if (qit->first.rfind(std::to_string(tid) + "|", 0) == 0) qit = wl_queues_.erase(qit);
            else ++qit;
        }
        for (auto qit = rac_queues_.begin(); qit != rac_queues_.end(); ) {
            if (qit->first.rfind(std::to_string(tid) + "|", 0) == 0) qit = rac_queues_.erase(qit);
            else ++qit;
        }
        log_activity_locked(admin.id, "TRAIN_DELETE", "Fleet Management", "Deleted train " + tnum);
        save_locked();

        Json res = Json::object();
        res["message"] = "Train " + tnum + " removed.";
        return res;
    }

    // Controlled train cancellation workflow: cancels all active reservations and notifies every passenger
    Json admin_cancel_train_service(const User& admin, int64_t tid, const std::string& reason = "Operational service cancellation") {
        std::lock_guard<std::mutex> lock(mu_);
        const Train* t = find_train_locked(tid);
        if (!t) throw HttpError{404, "Train not found."};
        std::string tnum = t->train_number;
        auto& ll = get_ll_locked(tid);
        int64_t cancelled_count = 0;
        for (auto& b : bookings_) {
            if (b.train_id == tid && (b.status == "Confirmed" || b.status == "RAC" || b.status == "Waiting")) {
                int64_t freed = b.seat_number;
                b.status = "Cancelled";
                b.seat_number = 0;
                b.berth_type = "";
                b.rac_position = 0;
                b.waiting_position = 0;
                ll.remove_by_pnr(b.pnr);
                update_pnr_hash_entry_locked(b);
                cancellations_.push_back({next_cancellation_id_++, b.pnr, tid, b.user_id, b.journey_date, b.travel_class, freed, "", "", iso_now()});
                add_notification_locked(b.user_id, "cancelled",
                    "Service Cancelled · Train " + tnum,
                    "Booking " + b.pnr + " (" + b.passenger_name + ", " + b.journey_date + ") was cancelled due to: " + reason + ".",
                    b.pnr);
                ++cancelled_count;
            }
        }
        for (auto qit = wl_queues_.begin(); qit != wl_queues_.end(); ) {
            if (qit->first.rfind(std::to_string(tid) + "|", 0) == 0) qit = wl_queues_.erase(qit);
            else ++qit;
        }
        for (auto qit = rac_queues_.begin(); qit != rac_queues_.end(); ) {
            if (qit->first.rfind(std::to_string(tid) + "|", 0) == 0) qit = rac_queues_.erase(qit);
            else ++qit;
        }
        log_activity_locked(admin.id, "TRAIN_SERVICE_CANCEL", "Fleet Management",
            "Cancelled service for Train " + tnum + " and notified " + std::to_string(cancelled_count) + " active reservation(s).");
        save_locked();

        Json res = Json::object();
        res["train_number"] = tnum;
        res["cancelled_reservations"] = cancelled_count;
        res["message"] = "Cancelled " + std::to_string(cancelled_count) + " active reservation(s) on Train " + tnum + " and notified affected passengers.";
        return res;
    }

    // ---------------- BOOKINGS & CANCELLATION ----------------

    Json create_booking(const User& user, const Json& body) {
        int64_t train_id = body.get("train_id").as_int(0);
        std::string journey_date = trim(body.get("journey_date").as_string());
        std::string raw_class = body.has("travel_class") ? body.get("travel_class").as_string() : "3A";
        std::string travel_class = validate_and_normalize_class(raw_class);
        if (travel_class.empty()) {
            throw HttpError{400, "Unsupported travel class '" + raw_class + "'. Supported classes: SL, 3A, 2A, 1A."};
        }
        std::string booking_pref = normalize_booking_preference(body.get("booking_preference").as_string());
        std::string boarding = trim(body.get("boarding_station").as_string());
        std::string destination = trim(body.get("destination_station").as_string());
        auto passengers = parse_passengers_from_body(body);

        if (train_id <= 0) throw HttpError{400, "Valid train selection is required."};
        validate_booking_date_window(journey_date);

        std::lock_guard<std::mutex> lock(mu_);
        return create_group_booking_locked(
            user, train_id, passengers, journey_date, travel_class, booking_pref,
            boarding, destination, "Simulated", "", "");
    }

    // ---------------- SIMULATED RESERVATION CHECKOUT ----------------

    Json get_payment_config() const {
        Json res = Json::object();
        res["booking_window_days"] = BOOKING_WINDOW_DAYS;
        res["max_passengers_per_booking"] = static_cast<int64_t>(MAX_PASSENGERS_PER_BOOKING);
        res["min_date"] = date_offset_iso(0);
        res["max_date"] = date_offset_iso(BOOKING_WINDOW_DAYS);
        res["currency"] = "INR";
        res["enabled"] = true;
        res["provider"] = "simulated";
        res["mode"] = "simulated";
        res["message"] = "Simulated reservation checkout active (no real charges).";
        return res;
    }

    Json create_payment_order(const User& user, const Json& body) {
        int64_t train_id = body.get("train_id").as_int(0);
        std::string journey_date = trim(body.get("journey_date").as_string());
        std::string raw_class = body.has("travel_class") ? body.get("travel_class").as_string() : "3A";
        std::string travel_class = validate_and_normalize_class(raw_class);
        if (travel_class.empty()) {
            throw HttpError{400, "Unsupported travel class '" + raw_class + "'. Supported classes: SL, 3A, 2A, 1A."};
        }
        std::string booking_pref = normalize_booking_preference(body.get("booking_preference").as_string());
        std::string boarding = trim(body.get("boarding_station").as_string());
        std::string destination = trim(body.get("destination_station").as_string());
        auto passengers = parse_passengers_from_body(body);

        if (train_id <= 0) throw HttpError{400, "Valid train selection is required."};
        validate_booking_date_window(journey_date);

        std::lock_guard<std::mutex> lock(mu_);
        const Train* t = find_train_locked(train_id);
        if (!t) throw HttpError{404, "Selected train was not found."};

        const TravelClassSpec* cls = t->find_class(travel_class);
        if (!cls) {
            throw HttpError{400, "Travel class '" + travel_class + "' is not offered on Train " + t->train_number + "."};
        }
        std::string resolved_class = cls->code;
        int64_t class_cap = cls->capacity;
        int64_t rac_cap = cls->effective_rac_capacity();

        // Validate segment against Train Route Linked List
        auto& route = get_route_locked(train_id);
        int64_t seg_start = 0, seg_end = std::max<int64_t>(1, static_cast<int64_t>(route.size()) - 1);
        std::string seg_boarding = t->source, seg_dest = t->destination;
        int64_t seg_dist = route.total_distance_km();
        if (!boarding.empty() || !destination.empty()) {
            structures::StationStop ss, es;
            std::string serr;
            if (!route.validate_segment(boarding.empty() ? t->source : boarding,
                                        destination.empty() ? t->destination : destination,
                                        seg_start, seg_end, ss, es, serr)) {
                throw HttpError{400, serr};
            }
            seg_boarding = ss.station_name;
            seg_dest = es.station_name;
            seg_dist = std::max<int64_t>(0, es.distance_km - ss.distance_km);
        }
        int64_t class_fare = calculate_segment_fare(cls->fare, seg_dist, route.total_distance_km());

        // Prevent duplicate bookings before charging
        for (const auto& p : passengers) {
            std::string pname_low = to_lower(p.name);
            for (const auto& b : bookings_) {
                if (b.user_id == user.id && b.train_id == train_id &&
                    to_lower(b.passenger_name) == pname_low &&
                    b.journey_date == journey_date &&
                    b.travel_class == resolved_class &&
                    (b.status == "Confirmed" || b.status == "RAC" || b.status == "Waiting")) {
                    throw HttpError{409, "Duplicate booking detected for " + p.name + " on this train, date, and class (PNR: " + b.pnr + ")."};
                }
            }
        }

        // Segment-aware seat availability count
        std::set<int64_t> blocked_seats;
        int64_t rac_count = 0, wait_count = 0;
        for (const auto& b : bookings_) {
            if (b.train_id == train_id && b.journey_date == journey_date && b.travel_class == resolved_class) {
                if (b.status == "Confirmed" && b.seat_number > 0 &&
                    segments_overlap(seg_start, seg_end, b.boarding_index, b.destination_index)) {
                    blocked_seats.insert(b.seat_number);
                } else if (b.status == "RAC") ++rac_count;
                else if (b.status == "Waiting") ++wait_count;
            }
        }
        for (const auto& p : passengers) {
            if (p.preferred_seat_number > 0) {
                if (p.preferred_seat_number > class_cap) {
                    throw HttpError{400, "Selected seat #" + std::to_string(p.preferred_seat_number) + " exceeds " + resolved_class + " capacity (" + std::to_string(class_cap) + ")."};
                }
                if (blocked_seats.count(p.preferred_seat_number)) {
                    throw HttpError{409, "Seat " + format_seat_label(resolved_class, p.preferred_seat_number) + " is already reserved for an overlapping journey segment."};
                }
            }
        }

        int64_t open_count = 0;
        for (int64_t s = 1; s <= class_cap; ++s) {
            if (!blocked_seats.count(s)) ++open_count;
        }
        int64_t open_rac = std::max<int64_t>(0, rac_cap - rac_count);
        int64_t pcount = static_cast<int64_t>(passengers.size());
        int64_t expected_conf = 0, expected_rac = 0, expected_wait = 0;
        if (booking_pref == "all_or_waitlist" && open_count < pcount) {
            expected_rac = std::min<int64_t>(open_rac, pcount);
            expected_wait = pcount - expected_rac;
        } else {
            expected_conf = std::min<int64_t>(open_count, pcount);
            int64_t rem = pcount - expected_conf;
            expected_rac = std::min<int64_t>(open_rac, rem);
            expected_wait = rem - expected_rac;
        }
        int64_t total_fare = class_fare * pcount;

        PaymentOrder ord;
        ord.order_id = "order_" + crypto::random_hex(10);
        ord.user_id = user.id;
        ord.train_id = train_id;
        ord.passenger_name = passengers[0].name;
        ord.passenger_age = passengers[0].age;
        ord.passengers = passengers;
        ord.booking_preference = booking_pref;
        ord.journey_date = journey_date;
        ord.travel_class = resolved_class;
        ord.boarding_station = seg_boarding;
        ord.destination_station = seg_dest;
        ord.boarding_index = seg_start;
        ord.destination_index = seg_end;
        ord.distance_km = seg_dist;
        ord.amount_inr = total_fare;
        ord.amount_paise = total_fare * 100;
        ord.currency = "INR";
        ord.provider = "simulated";
        ord.status = "created";
        ord.created_at = iso_now();
        payments_.push_back(ord);
        save_locked();

        std::string sim_pid = "sim_" + crypto::random_hex(8);
        std::string sim_sig = crypto::hmac_sha256_hex(simulated_payment_secret_, ord.order_id + "|" + sim_pid);

        Json res = Json::object();
        res["order"] = ord.to_json();
        res["mode"] = "simulated";
        res["provider"] = "simulated";
        res["simulated_payment_id"] = sim_pid;
        res["simulated_signature"] = sim_sig;
        res["train_number"] = t->train_number;
        res["train_name"] = t->train_name;
        res["route"] = seg_boarding + " \xe2\x86\x92 " + seg_dest;
        res["boarding_station"] = seg_boarding;
        res["destination_station"] = seg_dest;
        res["segment_distance_km"] = seg_dist;
        res["unit_fare"] = class_fare;
        res["passenger_count"] = pcount;
        res["booking_preference"] = booking_pref;
        res["expected_confirmed_count"] = expected_conf;
        res["expected_rac_count"] = expected_rac;
        res["expected_waitlisted_count"] = expected_wait;
        res["expected_status"] = (expected_wait == 0 && expected_rac == 0) ? "Confirmed"
                               : (expected_conf > 0 ? "Partial"
                               : (expected_rac > 0 ? "RAC" : "Waiting"));
        res["expected_wl"] = expected_wait > 0 ? (wait_count + 1) : 0;
        res["expected_wl_end"] = expected_wait > 0 ? (wait_count + expected_wait) : 0;
        return res;
    }

    Json verify_payment_and_book(const User& user, const Json& body) {
        std::string order_id = trim(body.get("order_id").as_string());
        std::string payment_id = trim(body.get("payment_id").as_string());
        std::string signature = trim(body.get("signature").as_string());

        if (order_id.empty() || payment_id.empty() || signature.empty()) {
            throw HttpError{400, "Order ID, confirmation reference, and signature are required."};
        }

        std::lock_guard<std::mutex> lock(mu_);
        PaymentOrder* ord = nullptr;
        for (auto& po : payments_) {
            if (po.order_id == order_id) {
                ord = &po;
                break;
            }
        }
        if (!ord) throw HttpError{404, "Reservation order was not found."};
        if (ord->user_id != user.id && user.role != "admin") {
            throw HttpError{403, "You do not have permission to complete this reservation order."};
        }
        if (ord->status == "paid") {
            throw HttpError{409, "This reservation order has already been completed (PNR: " + ord->booking_pnr + ")."};
        }
        validate_booking_date_window(ord->journey_date);

        std::string expected_sig = crypto::hmac_sha256_hex(simulated_payment_secret_, ord->order_id + "|" + payment_id);
        if (!crypto::constant_time_equal(to_lower(expected_sig), to_lower(signature))) {
            throw HttpError{400, "Simulated checkout verification failed."};
        }

        std::vector<PassengerSpec> plist = ord->passengers;
        if (plist.empty()) {
            plist.push_back({ord->passenger_name, ord->passenger_age, "Not Specified", "No Preference"});
        }

        std::string pay_label = "Simulated";
        Json booking_res = create_group_booking_locked(
            user,
            ord->train_id,
            plist,
            ord->journey_date,
            ord->travel_class,
            ord->booking_preference,
            ord->boarding_station,
            ord->destination_station,
            pay_label,
            payment_id,
            ord->order_id);

        ord->status = "paid";
        ord->payment_id = payment_id;
        ord->booking_pnr = booking_res.get("group_pnr").as_string();
        ord->paid_at = iso_now();
        save_locked();

        booking_res["payment"] = ord->to_json();
        return booking_res;
    }

    int64_t allocate_seat_for_preference_locked(const std::set<int64_t>& used_seats,
                                                int64_t class_cap,
                                                const std::string& travel_class,
                                                const std::string& berth_preference) const {
        if (berth_preference != "No Preference" && !berth_preference.empty()) {
            for (int64_t s = 1; s <= class_cap; ++s) {
                if (used_seats.find(s) == used_seats.end() &&
                    berth_type_for_seat(s, travel_class) == berth_preference) {
                    return s;
                }
            }
        }
        for (int64_t s = 1; s <= class_cap; ++s) {
            if (used_seats.find(s) == used_seats.end()) {
                return s;
            }
        }
        return 0;
    }

    Json create_group_booking_locked(const User& user, int64_t train_id,
                                     const std::vector<PassengerSpec>& passengers,
                                     const std::string& journey_date,
                                     const std::string& travel_class,
                                     const std::string& booking_preference,
                                     const std::string& boarding_station,
                                     const std::string& destination_station,
                                     const std::string& payment_status,
                                     const std::string& payment_id,
                                     const std::string& order_id) {
        const Train* t = find_train_locked(train_id);
        if (!t) throw HttpError{404, "Selected train was not found."};

        const TravelClassSpec* cls = t->find_class(travel_class);
        if (!cls) {
            throw HttpError{400, "Travel class '" + travel_class + "' is not offered on Train " + t->train_number + "."};
        }
        std::string resolved_class = cls->code;
        int64_t class_cap = cls->capacity;
        int64_t rac_cap = cls->effective_rac_capacity();

        // Segment validation via RouteLinkedList
        auto& route = get_route_locked(train_id);
        int64_t seg_start = 0;
        int64_t seg_end = std::max<int64_t>(1, static_cast<int64_t>(route.size()) - 1);
        std::string seg_boarding = t->source;
        std::string seg_dest = t->destination;
        int64_t seg_dist = route.total_distance_km();
        if (!boarding_station.empty() || !destination_station.empty()) {
            structures::StationStop ss, es;
            std::string serr;
            if (!route.validate_segment(boarding_station.empty() ? t->source : boarding_station,
                                        destination_station.empty() ? t->destination : destination_station,
                                        seg_start, seg_end, ss, es, serr)) {
                throw HttpError{400, serr};
            }
            seg_boarding = ss.station_name;
            seg_dest = es.station_name;
            seg_dist = std::max<int64_t>(0, es.distance_km - ss.distance_km);
        }
        int64_t class_fare = calculate_segment_fare(cls->fare, seg_dist, route.total_distance_km());

        for (const auto& p : passengers) {
            std::string pname_low = to_lower(p.name);
            for (const auto& b : bookings_) {
                if (b.user_id == user.id && b.train_id == train_id &&
                    to_lower(b.passenger_name) == pname_low &&
                    b.journey_date == journey_date &&
                    b.travel_class == resolved_class &&
                    (b.status == "Confirmed" || b.status == "RAC" || b.status == "Waiting")) {
                    throw HttpError{409, "Duplicate booking detected for " + p.name + " on this train, date, and class (PNR: " + b.pnr + ")."};
                }
            }
        }

        // Strict atomic segment-aware seat check within (train_id, journey_date, travel_class)
        std::set<int64_t> used_seats;
        for (const auto& b : bookings_) {
            if (b.train_id == train_id && b.journey_date == journey_date &&
                b.travel_class == resolved_class && b.status == "Confirmed" && b.seat_number > 0 &&
                segments_overlap(seg_start, seg_end, b.boarding_index, b.destination_index)) {
                used_seats.insert(b.seat_number);
            }
        }

        // Reject explicit seat selection conflicts atomically
        for (const auto& p : passengers) {
            if (p.preferred_seat_number > 0) {
                if (p.preferred_seat_number > class_cap) {
                    throw HttpError{400, "Selected seat #" + std::to_string(p.preferred_seat_number) + " exceeds " + resolved_class + " capacity (" + std::to_string(class_cap) + ")."};
                }
                if (used_seats.count(p.preferred_seat_number)) {
                    throw HttpError{409, "Seat " + format_seat_label(resolved_class, p.preferred_seat_number) + " is already reserved for an overlapping segment."};
                }
            }
        }

        int64_t open_count = 0;
        for (int64_t s = 1; s <= class_cap; ++s) {
            if (used_seats.find(s) == used_seats.end()) ++open_count;
        }
        bool force_group_waitlist = (booking_preference == "all_or_waitlist" &&
                                     open_count < static_cast<int64_t>(passengers.size()));

        std::string group_pnr = generate_unique_pnr_locked(t->train_number);
        auto& ll = get_ll_locked(train_id);
        auto& rac_q = get_rac_queue_locked(train_id, journey_date, resolved_class);
        auto& q = get_wl_queue_locked(train_id, journey_date, resolved_class);
        std::string created_ts = iso_now();

        Json created_arr = Json::array();
        std::vector<Booking> created_vec;
        int64_t confirmed_in_group = 0;
        int64_t rac_in_group = 0;
        int64_t waiting_in_group = 0;
        bool is_group = passengers.size() > 1;

        for (size_t i = 0; i < passengers.size(); ++i) {
            const auto& p = passengers[i];
            int64_t open_seat = 0;
            if (!force_group_waitlist) {
                if (p.preferred_seat_number > 0 && !used_seats.count(p.preferred_seat_number)) {
                    open_seat = p.preferred_seat_number;
                } else {
                    open_seat = allocate_seat_for_preference_locked(used_seats, class_cap, resolved_class, p.berth_preference);
                }
            }

            Booking b;
            b.id = next_booking_id_++;
            b.group_pnr = group_pnr;
            b.passenger_index = static_cast<int64_t>(i + 1);
            b.pnr = is_group ? (group_pnr + "-" + std::to_string(i + 1)) : group_pnr;
            b.user_id = user.id;
            b.train_id = train_id;
            b.passenger_name = p.name;
            b.passenger_age = p.age;
            b.gender = p.gender;
            b.berth_preference = p.berth_preference;
            b.journey_date = journey_date;
            b.travel_class = resolved_class;
            b.boarding_station = seg_boarding;
            b.destination_station = seg_dest;
            b.boarding_index = seg_start;
            b.destination_index = seg_end;
            b.distance_km = seg_dist;
            b.fare_paid = class_fare;
            b.payment_status = payment_status;
            b.payment_id = payment_id;
            b.order_id = order_id;
            b.created_at = created_ts;

            structures::PassengerRecord rec;
            rec.passenger_id = b.id;
            rec.pnr = b.pnr;
            rec.passenger_name = b.passenger_name;
            rec.passenger_age = b.passenger_age;
            rec.train_id = b.train_id;
            rec.journey_date = b.journey_date;
            rec.travel_class = resolved_class;
            rec.boarding_station = seg_boarding;
            rec.destination_station = seg_dest;
            rec.boarding_index = seg_start;
            rec.destination_index = seg_end;
            rec.created_at = b.created_at;

            if (open_seat > 0) {
                used_seats.insert(open_seat);
                b.status = "Confirmed";
                b.seat_number = open_seat;
                b.berth_type = berth_type_for_seat(open_seat, resolved_class);
                b.rac_position = 0;
                b.waiting_position = 0;
                rec.seat_number = open_seat;
                rec.berth_type = b.berth_type;
                rec.status = "Confirmed";
                ll.insert(rec);
                ++confirmed_in_group;
                log_activity_locked(user.id, "BOOK_CONFIRMED", "Reservation",
                    "Confirmed " + b.pnr + " (" + b.passenger_name + ", " + format_seat_label(resolved_class, open_seat) + " " + b.berth_type + ", " + seg_boarding + "→" + seg_dest + ") on Train " + t->train_number);
                add_notification_locked(user.id, "confirmed",
                    "Ticket Confirmed · " + b.pnr,
                    b.passenger_name + " confirmed on Train " + t->train_number + " (" + format_seat_label(resolved_class, open_seat) + " " + b.berth_type + ", " + seg_boarding + " → " + seg_dest + ") for " + b.journey_date + ".",
                    b.pnr);
            } else if (static_cast<int64_t>(rac_q.size()) < rac_cap) {
                b.status = "RAC";
                b.seat_number = 0;
                b.berth_type = "";
                b.waiting_position = 0;
                rec.status = "RAC";
                int64_t rac_pos = rac_q.enqueue(rec);
                b.rac_position = rac_pos;
                ++rac_in_group;
                log_activity_locked(user.id, "BOOK_RAC", "RAC FIFO Queue",
                    "Enqueued " + b.pnr + " (" + b.passenger_name + ", " + resolved_class + ") at RAC" + std::to_string(rac_pos) + " on Train " + t->train_number);
                add_notification_locked(user.id, "rac",
                    "Added to RAC · RAC" + std::to_string(rac_pos),
                    b.passenger_name + " (" + b.pnr + ") placed at RAC" + std::to_string(rac_pos) + " on Train " + t->train_number + " (" + resolved_class + ", " + b.journey_date + ").",
                    b.pnr);
            } else {
                b.status = "Waiting";
                b.seat_number = 0;
                b.berth_type = "";
                b.rac_position = 0;
                rec.status = "Waiting";
                int64_t wl = q.enqueue(rec);
                b.waiting_position = wl;
                ++waiting_in_group;
                log_activity_locked(user.id, "BOOK_WAITLIST", "Waiting List Queue",
                    "Enqueued " + b.pnr + " (" + b.passenger_name + ", " + resolved_class + ") at WL" + std::to_string(wl) + " on Train " + t->train_number);
                add_notification_locked(user.id, "waiting",
                    "Added to Waiting List · WL" + std::to_string(wl),
                    b.passenger_name + " (" + b.pnr + ") is queued at WL" + std::to_string(wl) + " on Train " + t->train_number + " (" + resolved_class + ", " + b.journey_date + ").",
                    b.pnr);
            }

            bookings_.push_back(b);
            update_pnr_hash_entry_locked(b);
            created_vec.push_back(b);
        }

        save_locked();

        for (const auto& b : created_vec) {
            created_arr.push_back(booking_to_dict_locked(b));
        }

        Json primary = booking_to_dict_locked(created_vec[0]);
        primary["group_passengers"] = created_arr;

        std::string group_status = (waiting_in_group == 0 && rac_in_group == 0)
            ? "Confirmed"
            : (confirmed_in_group > 0 ? "Partially Confirmed"
            : (rac_in_group > 0 && waiting_in_group == 0 ? "RAC"
            : (rac_in_group > 0 ? "RAC / Waiting" : "Waiting")));

        Json summary = Json::object();
        summary["group_pnr"] = group_pnr;
        summary["passenger_count"] = static_cast<int64_t>(created_vec.size());
        summary["confirmed_count"] = confirmed_in_group;
        summary["rac_count"] = rac_in_group;
        summary["waiting_count"] = waiting_in_group;
        summary["group_status"] = group_status;
        summary["booking_preference"] = booking_preference;
        summary["boarding_station"] = seg_boarding;
        summary["destination_station"] = seg_dest;
        summary["distance_km"] = seg_dist;
        summary["total_fare"] = class_fare * static_cast<int64_t>(created_vec.size());

        std::string message;
        if (!is_group) {
            if (created_vec[0].status == "Confirmed") {
                message = "Ticket confirmed! Seat " + format_seat_label(resolved_class, created_vec[0].seat_number) +
                          " (" + created_vec[0].berth_type + ") assigned for " + seg_boarding + " → " + seg_dest + " (" + group_pnr + ").";
            } else if (created_vec[0].status == "RAC") {
                message = "No confirmed seats open in " + resolved_class + ". Placed on RAC FIFO Queue at RAC" +
                          std::to_string(created_vec[0].rac_position) + " (" + group_pnr + ").";
            } else {
                message = "Confirmed & RAC quotas full in " + resolved_class + ". Added to FIFO waiting list at WL" +
                          std::to_string(created_vec[0].waiting_position) + " (" + group_pnr + ").";
            }
        } else {
            message = "Group PNR " + group_pnr + ": " + std::to_string(confirmed_in_group) + " Confirmed, " +
                      std::to_string(rac_in_group) + " RAC, " + std::to_string(waiting_in_group) + " Waiting.";
        }

        Json res = Json::object();
        res["booking"] = std::move(primary);
        res["group_pnr"] = group_pnr;
        res["passengers"] = std::move(created_arr);
        res["summary"] = std::move(summary);
        res["message"] = message;
        return res;
    }

    Json list_bookings(const User& user, const std::string& status_filter, const std::string& scope,
                       const std::string& pnr_filter = "", int64_t train_filter = 0, const std::string& date_filter = "") {
        std::lock_guard<std::mutex> lock(mu_);
        std::vector<Booking> sorted = bookings_;
        std::sort(sorted.begin(), sorted.end(), [](const Booking& a, const Booking& b) {
            if (a.created_at != b.created_at) return a.created_at > b.created_at;
            if (a.group_pnr != b.group_pnr) return a.id > b.id;
            return a.passenger_index < b.passenger_index;
        });

        std::string pnr_q = to_upper(trim(pnr_filter));
        Json arr = Json::array();
        for (const auto& b : sorted) {
            if (user.role != "admin" || scope != "all") {
                if (b.user_id != user.id) continue;
            }
            if ((status_filter == "Confirmed" || status_filter == "RAC" || status_filter == "Waiting" || status_filter == "Cancelled") &&
                b.status != status_filter) {
                continue;
            }
            std::string gpnr = b.group_pnr.empty() ? b.pnr : b.group_pnr;
            if (!pnr_q.empty() && to_upper(b.pnr).find(pnr_q) == std::string::npos &&
                to_upper(gpnr).find(pnr_q) == std::string::npos) {
                continue;
            }
            if (train_filter > 0 && b.train_id != train_filter) continue;
            if (!date_filter.empty() && b.journey_date != date_filter) continue;
            arr.push_back(booking_to_dict_locked(b));
        }
        Json res = Json::object();
        res["bookings"] = std::move(arr);
        return res;
    }

    Json get_booking_by_pnr(const User& user, const std::string& raw_pnr) {
        std::string pnr = to_upper(trim(raw_pnr));
        if (pnr.empty()) throw HttpError{400, "PNR number is required."};
        std::lock_guard<std::mutex> lock(mu_);

        // Primary O(1) average lookup via custom separate-chaining PnrHashMap
        auto t0 = std::chrono::steady_clock::now();
        structures::HashLookupTrace htrace;
        const auto* h_entry = pnr_hash_map_.find(pnr, &htrace);
        auto t1 = std::chrono::steady_clock::now();
        int64_t lookup_ns = std::chrono::duration_cast<std::chrono::nanoseconds>(t1 - t0).count();

        const Booking* exact = nullptr;
        std::string matched_group;
        if (h_entry) {
            for (const auto& b : bookings_) {
                if (b.id == h_entry->booking_id || to_upper(b.pnr) == pnr) {
                    exact = &b;
                    matched_group = b.group_pnr.empty() ? b.pnr : b.group_pnr;
                    break;
                }
            }
        }
        // Fallback: lookup by group PNR
        if (!exact) {
            for (const auto& b : bookings_) {
                std::string gpnr = b.group_pnr.empty() ? b.pnr : b.group_pnr;
                if (to_upper(gpnr) == pnr) {
                    exact = &b;
                    matched_group = gpnr;
                    break;
                }
            }
        }
        if (!exact) throw HttpError{404, "No booking found with that PNR."};
        if (user.role != "admin" && exact->user_id != user.id) {
            throw HttpError{403, "You do not have permission to view this booking."};
        }

        std::vector<Booking> group_members;
        for (const auto& b : bookings_) {
            std::string gpnr = b.group_pnr.empty() ? b.pnr : b.group_pnr;
            if (to_upper(gpnr) == to_upper(matched_group)) {
                group_members.push_back(b);
            }
        }
        std::sort(group_members.begin(), group_members.end(), [](const Booking& a, const Booking& b) {
            if (a.passenger_index != b.passenger_index) return a.passenger_index < b.passenger_index;
            return a.id < b.id;
        });

        Json garr = Json::array();
        for (const auto& gm : group_members) garr.push_back(booking_to_dict_locked(gm));

        Json primary = booking_to_dict_locked(*exact);
        primary["group_passengers"] = garr;

        Json res = Json::object();
        res["booking"] = std::move(primary);
        res["group_pnr"] = matched_group;
        res["group_passengers"] = std::move(garr);
        Json lookup_meta = htrace.to_json();
        lookup_meta["algorithm_time_ns"] = lookup_ns;
        lookup_meta["algorithm_time_us"] = static_cast<double>(lookup_ns) / 1000.0;
        lookup_meta["complexity"] = "O(1) avg, O(n) worst";
        res["hash_map_lookup"] = std::move(lookup_meta);
        return res;
    }

    Json cancel_single_booking_locked(const User& user, Booking* target,
                                      Json& promoted_out, std::string& promoted_pnr_out,
                                      Json* promoted_rac_out = nullptr, std::string* promoted_wl_to_rac_pnr_out = nullptr) {
        const Train* t = find_train_locked(target->train_id);
        std::string tnum = t ? t->train_number : std::to_string(target->train_id);
        auto& ll = get_ll_locked(target->train_id);
        auto& rac_q = get_rac_queue_locked(target->train_id, target->journey_date, target->travel_class);
        auto& q = get_wl_queue_locked(target->train_id, target->journey_date, target->travel_class);

        promoted_out = nullptr;
        promoted_pnr_out.clear();
        if (promoted_rac_out) *promoted_rac_out = nullptr;
        if (promoted_wl_to_rac_pnr_out) promoted_wl_to_rac_pnr_out->clear();

        std::string prev_status = target->status;
        int64_t freed_seat = target->seat_number;
        std::string wl_to_rac_pnr;

        if (prev_status == "Confirmed") {
            ll.remove_by_pnr(target->pnr);
            target->status = "Cancelled";
            target->seat_number = 0;
            target->berth_type = "";
            target->rac_position = 0;
            target->waiting_position = 0;
            update_pnr_hash_entry_locked(*target);

            log_activity_locked(user.id, "CANCEL", "Reservation",
                "Cancelled " + target->pnr + " (" + target->passenger_name + ", " + target->travel_class + ") on Train " + tnum);
            add_notification_locked(target->user_id, "cancelled",
                "Booking Cancelled · " + target->pnr,
                target->passenger_name + "'s reservation on Train " + tnum + " (" + target->travel_class + ", " + target->journey_date + ") was cancelled.",
                target->pnr);

            int64_t seat_to_assign = freed_seat;
            std::string promoted_berth = berth_type_for_seat(seat_to_assign, target->travel_class);
            const TravelClassSpec* target_class = t ? t->find_class(target->travel_class) : nullptr;

            // Segment-aware eligibility check: prevents duplicate seat allocation on overlapping segments
            auto can_use_freed_seat = [&](const structures::PassengerRecord& rec) -> bool {
                if (freed_seat <= 0 || !target_class || seat_to_assign > target_class->capacity ||
                    is_booking_cutoff_passed_locked(rec)) {
                    return false;
                }
                for (const auto& b : bookings_) {
                    if (&b == target) continue;
                    if (b.train_id == target->train_id &&
                        b.journey_date == target->journey_date &&
                        b.travel_class == target->travel_class &&
                        b.status == "Confirmed" &&
                        b.seat_number == seat_to_assign) {
                        if (segments_overlap(rec.boarding_index, rec.destination_index, b.boarding_index, b.destination_index)) {
                            return false;
                        }
                    }
                }
                return true;
            };

            // Step 1: Promote first segment-eligible passenger from RAC -> Confirmed (O(1) when front matches)
            structures::PassengerRecord promoted_rec;
            bool promoted_from_rac = rac_q.dequeue_first_matching(can_use_freed_seat, promoted_rec);
            if (!promoted_from_rac) {
                // If RAC queue is empty or no RAC passenger can take the released segment, check WL -> Confirmed
                if (q.dequeue_first_matching(can_use_freed_seat, promoted_rec)) {
                    promoted_rec.seat_number = seat_to_assign;
                    promoted_rec.berth_type = promoted_berth;
                    promoted_rec.waiting_number = 0;
                    promoted_rec.status = "Confirmed";
                    ll.insert(promoted_rec);
                    promoted_pnr_out = promoted_rec.pnr;
                    int64_t promoted_uid = 0;
                    for (auto& b : bookings_) {
                        if (b.pnr == promoted_rec.pnr) {
                            b.status = "Confirmed";
                            b.seat_number = seat_to_assign;
                            b.berth_type = promoted_berth;
                            b.rac_position = 0;
                            b.waiting_position = 0;
                            promoted_uid = b.user_id;
                            update_pnr_hash_entry_locked(b);
                            promoted_out = booking_to_dict_locked(b);
                            break;
                        }
                    }
                    sync_queue_positions_locked(target->train_id, target->journey_date, target->travel_class);
                    log_activity_locked(user.id, "PROMOTE", "FIFO Waitlist Promotion",
                        "Promoted eligible waiting passenger " + promoted_rec.pnr + " (" + promoted_rec.passenger_name + ") to Confirmed " + format_seat_label(target->travel_class, seat_to_assign) + " on Train " + tnum);
                    if (promoted_uid > 0) {
                        add_notification_locked(promoted_uid, "promoted",
                            "Waitlist Promoted to Confirmed · " + promoted_rec.pnr,
                            promoted_rec.passenger_name + " promoted to Confirmed " + format_seat_label(target->travel_class, seat_to_assign) + " (" + promoted_berth + ") on Train " + tnum + ".",
                            promoted_rec.pnr);
                    }
                }
            } else {
                // Promoted from RAC -> Confirmed
                promoted_rec.seat_number = seat_to_assign;
                promoted_rec.berth_type = promoted_berth;
                promoted_rec.waiting_number = 0;
                promoted_rec.status = "Confirmed";
                ll.insert(promoted_rec);
                promoted_pnr_out = promoted_rec.pnr;
                int64_t promoted_uid = 0;
                for (auto& b : bookings_) {
                    if (b.pnr == promoted_rec.pnr) {
                        b.status = "Confirmed";
                        b.seat_number = seat_to_assign;
                        b.berth_type = promoted_berth;
                        b.rac_position = 0;
                        b.waiting_position = 0;
                        promoted_uid = b.user_id;
                        update_pnr_hash_entry_locked(b);
                        promoted_out = booking_to_dict_locked(b);
                        break;
                    }
                }
                log_activity_locked(user.id, "PROMOTE_RAC_CONFIRMED", "RAC FIFO Queue",
                    "Promoted " + promoted_rec.pnr + " (" + promoted_rec.passenger_name + ") from RAC → Confirmed " + format_seat_label(target->travel_class, seat_to_assign) + " on Train " + tnum);
                if (promoted_uid > 0) {
                    add_notification_locked(promoted_uid, "promoted",
                        "RAC Promoted to Confirmed · " + promoted_rec.pnr,
                        promoted_rec.passenger_name + " promoted from RAC to Confirmed " + format_seat_label(target->travel_class, seat_to_assign) + " (" + promoted_berth + ") on Train " + tnum + ".",
                        promoted_rec.pnr);
                }

                // Step 2: Promote first passenger from Waiting List -> RAC (true O(1) dequeue!)
                structures::PassengerRecord wl_rec;
                if (q.dequeue_first_matching(
                        [&](const structures::PassengerRecord& rec) {
                            return !is_booking_cutoff_passed_locked(rec);
                        },
                        wl_rec)) {
                    wl_rec.status = "RAC";
                    wl_rec.seat_number = 0;
                    int64_t new_rac_pos = rac_q.enqueue(wl_rec);
                    wl_to_rac_pnr = wl_rec.pnr;
                    if (promoted_wl_to_rac_pnr_out) *promoted_wl_to_rac_pnr_out = wl_to_rac_pnr;
                    int64_t wl_uid = 0;
                    for (auto& b : bookings_) {
                        if (b.pnr == wl_rec.pnr) {
                            b.status = "RAC";
                            b.seat_number = 0;
                            b.rac_position = new_rac_pos;
                            b.waiting_position = 0;
                            wl_uid = b.user_id;
                            update_pnr_hash_entry_locked(b);
                            if (promoted_rac_out) *promoted_rac_out = booking_to_dict_locked(b);
                            break;
                        }
                    }
                    log_activity_locked(user.id, "PROMOTE_WL_RAC", "Waiting List → RAC",
                        "Promoted " + wl_rec.pnr + " (" + wl_rec.passenger_name + ") from WL → RAC" + std::to_string(new_rac_pos) + " on Train " + tnum);
                    if (wl_uid > 0) {
                        add_notification_locked(wl_uid, "promoted",
                            "Waitlist Promoted to RAC" + std::to_string(new_rac_pos) + " · " + wl_rec.pnr,
                            wl_rec.passenger_name + " moved from Waiting List to RAC" + std::to_string(new_rac_pos) + " on Train " + tnum + ".",
                            wl_rec.pnr);
                    }
                }
                sync_queue_positions_locked(target->train_id, target->journey_date, target->travel_class);
            }
        } else if (prev_status == "RAC") {
            rac_q.remove_by_pnr(target->pnr);
            target->status = "Cancelled";
            target->rac_position = 0;
            target->waiting_position = 0;
            update_pnr_hash_entry_locked(*target);
            log_activity_locked(user.id, "CANCEL_RAC", "RAC FIFO Queue",
                "Removed RAC passenger " + target->pnr + " (" + target->passenger_name + ") from Train " + tnum);
            add_notification_locked(target->user_id, "cancelled",
                "RAC Entry Cancelled · " + target->pnr,
                target->passenger_name + " was removed from the RAC queue for Train " + tnum + " (" + target->journey_date + ").",
                target->pnr);

            // Promote first eligible Waiting List passenger -> RAC
            structures::PassengerRecord wl_rec;
            if (q.dequeue_first_matching(
                    [&](const structures::PassengerRecord& rec) {
                        return !is_booking_cutoff_passed_locked(rec);
                    },
                    wl_rec)) {
                wl_rec.status = "RAC";
                int64_t new_rac_pos = rac_q.enqueue(wl_rec);
                wl_to_rac_pnr = wl_rec.pnr;
                if (promoted_wl_to_rac_pnr_out) *promoted_wl_to_rac_pnr_out = wl_to_rac_pnr;
                int64_t wl_uid = 0;
                for (auto& b : bookings_) {
                    if (b.pnr == wl_rec.pnr) {
                        b.status = "RAC";
                        b.rac_position = new_rac_pos;
                        b.waiting_position = 0;
                        wl_uid = b.user_id;
                        update_pnr_hash_entry_locked(b);
                        if (promoted_rac_out) *promoted_rac_out = booking_to_dict_locked(b);
                        break;
                    }
                }
                log_activity_locked(user.id, "PROMOTE_WL_RAC", "Waiting List → RAC",
                    "Promoted " + wl_rec.pnr + " (" + wl_rec.passenger_name + ") from WL → RAC" + std::to_string(new_rac_pos) + " on Train " + tnum);
                if (wl_uid > 0) {
                    add_notification_locked(wl_uid, "promoted",
                        "Waitlist Promoted to RAC" + std::to_string(new_rac_pos) + " · " + wl_rec.pnr,
                        wl_rec.passenger_name + " moved from Waiting List to RAC" + std::to_string(new_rac_pos) + " on Train " + tnum + ".",
                        wl_rec.pnr);
                }
            }
            sync_queue_positions_locked(target->train_id, target->journey_date, target->travel_class);
        } else if (prev_status == "Waiting") {
            q.remove_by_pnr(target->pnr);
            target->status = "Cancelled";
            target->waiting_position = 0;
            update_pnr_hash_entry_locked(*target);
            sync_queue_positions_locked(target->train_id, target->journey_date, target->travel_class);
            log_activity_locked(user.id, "CANCEL_WAITLIST", "Waiting List Queue",
                "Removed waitlisted " + target->pnr + " (" + target->passenger_name + ") from Train " + tnum);
            add_notification_locked(target->user_id, "cancelled",
                "Waitlist Entry Cancelled · " + target->pnr,
                target->passenger_name + " was removed from the waiting list for Train " + tnum + " (" + target->journey_date + ").",
                target->pnr);
        }

        cancellations_.push_back({
            next_cancellation_id_++,
            target->pnr,
            target->train_id,
            target->user_id,
            target->journey_date,
            target->travel_class,
            freed_seat,
            promoted_pnr_out,
            wl_to_rac_pnr,
            iso_now()
        });

        return booking_to_dict_locked(*target);
    }

    Json cancel_booking(const User& user, const std::string& raw_pnr) {
        std::string pnr = to_upper(trim(raw_pnr));
        if (pnr.empty()) throw HttpError{400, "PNR number is required."};

        std::lock_guard<std::mutex> lock(mu_);
        Booking* target = nullptr;
        for (auto& b : bookings_) {
            if (to_upper(b.pnr) == pnr) { target = &b; break; }
        }
        if (!target) throw HttpError{404, "No booking found with that PNR."};
        if (user.role != "admin" && target->user_id != user.id) {
            throw HttpError{403, "You can only cancel your own reservations."};
        }
        if (target->status == "Cancelled") {
            throw HttpError{400, "This ticket is already cancelled."};
        }

        Json promoted_json = nullptr;
        Json promoted_rac_json = nullptr;
        std::string promoted_pnr;
        std::string promoted_wl_to_rac;
        Json cancelled_json = cancel_single_booking_locked(
            user, target, promoted_json, promoted_pnr, &promoted_rac_json, &promoted_wl_to_rac);
        save_locked();

        std::string msg = "Ticket " + target->pnr + " cancelled successfully.";
        if (!promoted_pnr.empty() && !promoted_wl_to_rac.empty()) {
            msg = "Ticket " + target->pnr + " cancelled. " + promoted_pnr + " promoted to Confirmed, and " + promoted_wl_to_rac + " promoted from WL to RAC!";
        } else if (!promoted_pnr.empty()) {
            msg = "Ticket " + target->pnr + " cancelled. " + promoted_pnr + " was automatically promoted to Confirmed!";
        } else if (!promoted_wl_to_rac.empty()) {
            msg = "Ticket " + target->pnr + " cancelled. Waiting passenger " + promoted_wl_to_rac + " was promoted to RAC!";
        }

        Json res = Json::object();
        res["cancelled_booking"] = std::move(cancelled_json);
        res["promoted_booking"] = std::move(promoted_json);
        res["promoted_rac_booking"] = std::move(promoted_rac_json);
        res["message"] = msg;
        return res;
    }

    Json cancel_group_booking(const User& user, const std::string& raw_group_pnr) {
        std::string gpnr = to_upper(trim(raw_group_pnr));
        if (gpnr.empty()) throw HttpError{400, "Group PNR is required."};

        std::lock_guard<std::mutex> lock(mu_);
        std::vector<size_t> group_indices;
        bool has_any = false;
        for (size_t i = 0; i < bookings_.size(); ++i) {
            std::string bg = bookings_[i].group_pnr.empty() ? bookings_[i].pnr : bookings_[i].group_pnr;
            if (to_upper(bg) == gpnr) {
                has_any = true;
                if (user.role != "admin" && bookings_[i].user_id != user.id) {
                    throw HttpError{403, "You can only cancel your own reservations."};
                }
                if (bookings_[i].status != "Cancelled") {
                    group_indices.push_back(i);
                }
            }
        }
        if (!has_any) throw HttpError{404, "No booking found with that Group PNR."};
        if (group_indices.empty()) throw HttpError{400, "All passengers on this Group PNR are already cancelled."};

        // Cancel in reverse queue order: Waiting first, then RAC, then Confirmed
        // so we never accidentally promote a group member who is also being cancelled!
        std::vector<size_t> waiting_idx, rac_idx, confirmed_idx;
        for (size_t idx : group_indices) {
            if (bookings_[idx].status == "Waiting") waiting_idx.push_back(idx);
            else if (bookings_[idx].status == "RAC") rac_idx.push_back(idx);
            else confirmed_idx.push_back(idx);
        }

        Json cancelled_arr = Json::array();
        Json promoted_arr = Json::array();

        for (size_t idx : waiting_idx) {
            Json pj = nullptr; std::string pp;
            cancelled_arr.push_back(cancel_single_booking_locked(user, &bookings_[idx], pj, pp));
        }
        for (size_t idx : rac_idx) {
            Json pj = nullptr; Json pr = nullptr; std::string pp, pwr;
            cancelled_arr.push_back(cancel_single_booking_locked(user, &bookings_[idx], pj, pp, &pr, &pwr));
            if (!pwr.empty()) promoted_arr.push_back(std::move(pr));
        }
        for (size_t idx : confirmed_idx) {
            Json pj = nullptr; Json pr = nullptr; std::string pp, pwr;
            cancelled_arr.push_back(cancel_single_booking_locked(user, &bookings_[idx], pj, pp, &pr, &pwr));
            if (!pp.empty()) promoted_arr.push_back(std::move(pj));
            if (!pwr.empty()) promoted_arr.push_back(std::move(pr));
        }

        save_locked();

        int64_t ccount = static_cast<int64_t>(cancelled_arr.as_array().size());
        int64_t pcount = static_cast<int64_t>(promoted_arr.as_array().size());

        Json res = Json::object();
        res["group_pnr"] = gpnr;
        res["cancelled_count"] = ccount;
        res["promoted_count"] = pcount;
        res["cancelled_bookings"] = std::move(cancelled_arr);
        res["promoted_bookings"] = std::move(promoted_arr);
        res["message"] = pcount > 0
            ? ("Cancelled all " + std::to_string(ccount) + " active ticket(s) under " + gpnr + " and triggered " + std::to_string(pcount) + " FIFO promotion(s) (WL→RAC→Confirmed).")
            : ("Cancelled all " + std::to_string(ccount) + " active ticket(s) under Group PNR " + gpnr + ".");
        return res;
    }

    // ---------------- WAITING LIST ----------------

    // Helper: check if local departure cutoff (journey_date + HH:MM) has passed without auto-confirming anything
    static bool is_departure_cutoff_passed(const std::string& jdate, const std::string& hhmm) {
        if (!is_valid_date(jdate) || hhmm.size() < 5 || hhmm[2] != ':') return false;
        int y = std::atoi(jdate.substr(0, 4).c_str());
        int m = std::atoi(jdate.substr(5, 2).c_str());
        int d = std::atoi(jdate.substr(8, 2).c_str());
        int hh = std::atoi(hhmm.substr(0, 2).c_str());
        int mm = std::atoi(hhmm.substr(3, 2).c_str());
        if (y < 2000 || m < 1 || m > 12 || d < 1 || d > 31 || hh < 0 || hh > 23 || mm < 0 || mm > 59) return false;
        std::tm dep_tm{};
        dep_tm.tm_year = y - 1900;
        dep_tm.tm_mon = m - 1;
        dep_tm.tm_mday = d;
        dep_tm.tm_hour = hh;
        dep_tm.tm_min = mm;
        dep_tm.tm_sec = 0;
        dep_tm.tm_isdst = -1;
        std::time_t dep_t = std::mktime(&dep_tm);
        std::time_t now_t = std::time(nullptr);
        return (dep_t != static_cast<std::time_t>(-1)) && (now_t >= dep_t);
    }

    static std::string date_after_days(const std::string& date, int days) {
        if (!is_valid_date(date) || days == 0) return date;
        std::tm value{};
        value.tm_year = std::atoi(date.substr(0, 4).c_str()) - 1900;
        value.tm_mon = std::atoi(date.substr(5, 2).c_str()) - 1;
        value.tm_mday = std::atoi(date.substr(8, 2).c_str()) + days;
        value.tm_isdst = -1;
        const std::time_t timestamp = std::mktime(&value);
        if (timestamp == static_cast<std::time_t>(-1)) return date;
        std::tm normalized{};
#ifdef _WIN32
        localtime_s(&normalized, &timestamp);
#else
        localtime_r(&timestamp, &normalized);
#endif
        char buffer[16];
        std::snprintf(buffer, sizeof(buffer), "%04d-%02d-%02d",
                      normalized.tm_year + 1900, normalized.tm_mon + 1, normalized.tm_mday);
        return buffer;
    }

    std::pair<std::string, std::string> departure_for_segment_locked(
        int64_t train_id, const std::string& journey_date, int64_t boarding_index) const {
        const Train* train = find_train_locked(train_id);
        if (!train) return {journey_date, ""};
        auto route_it = train_routes_.find(train_id);
        if (route_it == train_routes_.end() || !route_it->second) {
            return {journey_date, train->departure_time};
        }
        const auto stops = route_it->second->to_vector();
        if (stops.empty() || boarding_index < 0 ||
            static_cast<size_t>(boarding_index) >= stops.size()) {
            return {journey_date, train->departure_time};
        }

        int day_offset = 0;
        int previous_minutes = -1;
        std::string departure_time;
        for (size_t i = 0; i <= static_cast<size_t>(boarding_index); ++i) {
            const auto record_time = [&](const std::string& value, int& offset, int& previous) {
                if (value.size() != 5 || value[2] != ':') return;
                const int minutes = std::atoi(value.substr(0, 2).c_str()) * 60 +
                                    std::atoi(value.substr(3, 2).c_str());
                if (previous >= 0 && minutes < previous) ++offset;
                previous = minutes;
            };
            record_time(stops[i].arrival_time, day_offset, previous_minutes);
            record_time(stops[i].departure_time, day_offset, previous_minutes);
            if (i == static_cast<size_t>(boarding_index)) {
                departure_time = stops[i].departure_time.size() == 5 &&
                                 stops[i].departure_time != "--:--"
                    ? stops[i].departure_time
                    : stops[i].arrival_time;
            }
        }
        if (departure_time.size() != 5 || departure_time == "--:--") {
            departure_time = train->departure_time;
        }
        return {date_after_days(journey_date, day_offset), departure_time};
    }

    bool is_booking_cutoff_passed_locked(const structures::PassengerRecord& passenger) const {
        const auto departure = departure_for_segment_locked(
            passenger.train_id, passenger.journey_date, passenger.boarding_index);
        return is_departure_cutoff_passed(departure.first, departure.second);
    }

    Json get_waiting_list(const User& viewer, int64_t filter_train_id = 0,
                          const std::string& filter_date = "",
                          const std::string& filter_class = "",
                          const std::string& filter_boarding = "",
                          const std::string& filter_destination = "") {
        std::lock_guard<std::mutex> lock(mu_);
        const bool is_admin = (viewer.role == "admin");
        const std::string norm_date = trim(filter_date);
        const std::string norm_class = trim(filter_class).empty() || to_lower(trim(filter_class)) == "all"
            ? ""
            : to_upper(trim(filter_class));
        const std::string norm_boarding = trim(filter_boarding);
        const std::string norm_dest = trim(filter_destination);

        auto find_booking_by_pnr = [&](const std::string& pnr) -> const Booking* {
            for (const auto& b : bookings_) {
                if (b.pnr == pnr) return &b;
            }
            return nullptr;
        };

        auto resolve_departure_meta = [&](const Train& t, const std::string& bq, const std::string& dq,
                                          int64_t& out_start, int64_t& out_end,
                                          std::string& out_bname, std::string& out_bcode, std::string& out_bdep,
                                          std::string& out_dname, std::string& out_dcode,
                                          bool& out_seg_active) {
            out_bname = t.source;
            out_bcode = station_code(t.source);
            out_bdep = t.departure_time;
            out_dname = t.destination;
            out_dcode = station_code(t.destination);
            out_start = 0;
            out_end = 1;
            out_seg_active = false;

            auto rit = train_routes_.find(t.id);
            if (rit != train_routes_.end() && rit->second) {
                auto stops = rit->second->to_vector();
                if (stops.size() >= 2) {
                    out_end = static_cast<int64_t>(stops.size()) - 1;
                    out_bname = stops[0].station_name;
                    out_bcode = stops[0].station_code;
                    out_bdep = (stops[0].departure_time != "--:--" && !stops[0].departure_time.empty())
                        ? stops[0].departure_time : t.departure_time;
                    out_dname = stops.back().station_name;
                    out_dcode = stops.back().station_code;

                    if (!bq.empty() || !dq.empty()) {
                        std::string b_low = to_lower(bq.empty() ? out_bname : bq);
                        std::string d_low = to_lower(dq.empty() ? out_dname : dq);
                        int bi = -1, di = -1;
                        for (size_t i = 0; i < stops.size(); ++i) {
                            std::string sn = to_lower(stops[i].station_name);
                            std::string sc = to_lower(stops[i].station_code);
                            if (bi == -1 && (sn == b_low || sc == b_low || sn.find(b_low) != std::string::npos)) bi = static_cast<int>(i);
                            if (sn == d_low || sc == d_low || sn.find(d_low) != std::string::npos) di = static_cast<int>(i);
                        }
                        if (bi >= 0 && di > bi) {
                            out_start = bi;
                            out_end = di;
                            out_bname = stops[bi].station_name;
                            out_bcode = stops[bi].station_code;
                            out_bdep = (stops[bi].departure_time != "--:--" && !stops[bi].departure_time.empty())
                                ? stops[bi].departure_time
                                : (stops[bi].arrival_time != "--:--" ? stops[bi].arrival_time : t.departure_time);
                            out_dname = stops[di].station_name;
                            out_dcode = stops[di].station_code;
                            out_seg_active = true;
                        }
                    }
                }
            }
        };

        auto class_inventory = [&](const Train& t, const std::string& pdate, const std::string& pclass,
                                   int64_t seg_start, int64_t seg_end,
                                   int64_t& conf_avail, int64_t& rac_cap, int64_t& rac_used, int64_t& rac_avail,
                                   int64_t& wl_total) {
            const TravelClassSpec* cls = t.find_class(pclass);
            int64_t cap = cls ? cls->capacity : 0;
            rac_cap = cls ? cls->effective_rac_capacity() : 0;
            std::set<int64_t> blocked;
            rac_used = 0;
            wl_total = 0;
            for (const auto& b : bookings_) {
                if (b.train_id == t.id && b.journey_date == pdate && b.travel_class == pclass) {
                    if (b.status == "Confirmed" && b.seat_number > 0 &&
                        segments_overlap(seg_start, seg_end, b.boarding_index, b.destination_index)) {
                        blocked.insert(b.seat_number);
                    } else if (b.status == "RAC") {
                        ++rac_used;
                    } else if (b.status == "Waiting") {
                        ++wl_total;
                    }
                }
            }
            conf_avail = std::max<int64_t>(0, cap - static_cast<int64_t>(blocked.size()));
            rac_avail = std::max<int64_t>(0, rac_cap - rac_used);
        };

        Json entries = Json::array();
        Json queues_by_train = Json::array();
        Json queue_partitions = Json::array();
        Json rac_entries = Json::array();
        Json rac_partitions = Json::array();

        for (const auto& t : trains_) {
            if (filter_train_id > 0 && t.id != filter_train_id) continue;
            int64_t seg_start = 0, seg_end = 1;
            std::string bname, bcode, bdep, dname, dcode;
            bool seg_active = false;
            resolve_departure_meta(t, norm_boarding, norm_dest, seg_start, seg_end, bname, bcode, bdep, dname, dcode, seg_active);

            Json train_items = Json::array();
            std::string display = "FRONT -> EMPTY <- REAR";
            std::string prefix = std::to_string(t.id) + "|";

            for (const auto& kv : wl_queues_) {
                if (kv.first.rfind(prefix, 0) != 0 || kv.second->empty()) continue;
                std::string pdate, pclass;
                size_t sep1 = kv.first.find('|');
                size_t sep2 = kv.first.find('|', sep1 + 1);
                if (sep1 != std::string::npos && sep2 != std::string::npos) {
                    pdate = kv.first.substr(sep1 + 1, sep2 - sep1 - 1);
                    pclass = kv.first.substr(sep2 + 1);
                }
                if (!norm_date.empty() && pdate != norm_date) continue;
                if (!norm_class.empty() && to_upper(pclass) != norm_class) continue;

                int64_t conf_avail = 0, rac_cap = 0, rac_used = 0, rac_avail = 0, wl_total = 0;
                class_inventory(t, pdate, pclass, seg_start, seg_end, conf_avail, rac_cap, rac_used, rac_avail, wl_total);
                const auto selected_departure = departure_for_segment_locked(t.id, pdate, seg_start);
                bool cutoff_passed = is_departure_cutoff_passed(
                    selected_departure.first, selected_departure.second);

                Json items = kv.second->traverse_json();
                Json part_items = Json::array();
                int64_t anon_idx = 0;
                int64_t my_pos = 0;
                int64_t my_ahead = 0;
                std::string my_pnr;
                std::string my_wl_label;

                for (const auto& elem : items.as_array()) {
                    const std::string pnr = elem.get("pnr").as_string();
                    const Booking* match_booking = find_booking_by_pnr(pnr);
                    const auto passenger_departure = match_booking
                        ? departure_for_segment_locked(match_booking->train_id,
                                                       match_booking->journey_date,
                                                       match_booking->boarding_index)
                        : selected_departure;
                    const bool passenger_cutoff_passed = is_departure_cutoff_passed(
                        passenger_departure.first, passenger_departure.second);
                    if (seg_active && match_booking &&
                        !segments_overlap(seg_start, seg_end, match_booking->boarding_index, match_booking->destination_index)) {
                        continue;
                    }
                    ++anon_idx;
                    const bool is_me = (match_booking && match_booking->user_id == viewer.id);
                    const int64_t pos = elem.get("waiting_position").as_int(anon_idx);
                    const std::string wl_lbl = "WL" + std::to_string(pos);
                    const std::string anon_label = "Passenger " + std::to_string(anon_idx);

                    Json row = Json::object();
                    row["train_id"] = t.id;
                    row["train_number"] = t.train_number;
                    row["train_name"] = t.train_name;
                    row["route"] = t.source + " \xe2\x86\x92 " + t.destination;
                    row["journey_date"] = pdate;
                    row["travel_class"] = pclass;
                    row["waiting_number"] = pos;
                    row["waiting_position"] = pos;
                    row["wl_label"] = wl_lbl;
                    row["queue_label"] = wl_lbl;
                    row["passengers_ahead"] = std::max<int64_t>(0, anon_idx - 1);
                    row["rac_ahead"] = rac_used;
                    row["is_front"] = (anon_idx == 1);
                    row["is_me"] = is_me;
                    row["anonymous_label"] = anon_label;
                    row["status"] = passenger_cutoff_passed ? "Unconfirmed" : "Waiting";
                    row["cutoff_passed"] = passenger_cutoff_passed;
                    row["boarding_station"] = bname;
                    row["boarding_departure_time"] = selected_departure.second;
                    row["departure_local"] = selected_departure.first + "T" +
                                              selected_departure.second + ":00";

                    if (is_admin) {
                        row["passenger_name"] = elem.get("passenger_name").as_string();
                        row["pnr"] = pnr;
                        row["group_pnr"] = match_booking ? (match_booking->group_pnr.empty() ? pnr : match_booking->group_pnr) : pnr;
                        row["gender"] = match_booking ? match_booking->gender : "";
                        row["user_id"] = match_booking ? match_booking->user_id : 0;
                        row["boarding_station"] = (match_booking && !match_booking->boarding_station.empty()) ? match_booking->boarding_station : bname;
                        row["destination_station"] = (match_booking && !match_booking->destination_station.empty()) ? match_booking->destination_station : dname;
                        row["boarding_departure_time"] = passenger_departure.second;
                        row["departure_local"] = passenger_departure.first + "T" +
                                                  passenger_departure.second + ":00";
                    } else if (is_me) {
                        row["passenger_name"] = match_booking->passenger_name;
                        row["pnr"] = pnr;
                        row["group_pnr"] = match_booking->group_pnr.empty() ? pnr : match_booking->group_pnr;
                        row["user_id"] = viewer.id;
                        row["boarding_station"] = !match_booking->boarding_station.empty() ? match_booking->boarding_station : bname;
                        row["destination_station"] = !match_booking->destination_station.empty() ? match_booking->destination_station : dname;
                        row["boarding_departure_time"] = passenger_departure.second;
                        row["departure_local"] = passenger_departure.first + "T" +
                                                  passenger_departure.second + ":00";
                        if (my_pos == 0) {
                            my_pos = pos;
                            my_ahead = std::max<int64_t>(0, anon_idx - 1);
                            my_pnr = pnr;
                            my_wl_label = wl_lbl;
                        }
                    } else {
                        // Strict privacy protection: never expose other passengers' names, PNRs, or IDs
                        row["passenger_name"] = anon_label;
                        row["pnr"] = nullptr;
                        row["group_pnr"] = nullptr;
                    }

                    entries.push_back(row);
                    train_items.push_back(row);
                    part_items.push_back(std::move(row));
                }

                if (part_items.as_array().empty()) continue;
                display = is_admin ? kv.second->display() : "";

                Json qp = Json::object();
                qp["key"] = kv.first;
                qp["train_id"] = t.id;
                qp["train_number"] = t.train_number;
                qp["train_name"] = t.train_name;
                qp["route"] = t.source + " \xe2\x86\x92 " + t.destination;
                qp["journey_date"] = pdate;
                qp["travel_class"] = pclass;
                qp["size"] = static_cast<int64_t>(part_items.as_array().size());
                qp["total_waiting"] = wl_total;
                qp["total_rac"] = rac_used;
                qp["rac_capacity"] = rac_cap;
                qp["rac_available"] = rac_avail;
                qp["confirmed_available"] = conf_avail;
                qp["boarding_station"] = bname;
                qp["boarding_code"] = bcode;
                qp["boarding_departure_time"] = selected_departure.second;
                qp["destination_station"] = dname;
                qp["destination_code"] = dcode;
                qp["departure_local"] = selected_departure.first + "T" +
                                        selected_departure.second + ":00";
                qp["cutoff_passed"] = cutoff_passed;
                qp["status_note"] = cutoff_passed
                    ? "Unconfirmed — departure cutoff passed; no eligible seat became available."
                    : "Active FIFO queue — positions update automatically after cancellations.";
                qp["is_empty"] = false;
                qp["front_pnr"] = is_admin ? Json(kv.second->front_pnr()) : Json(nullptr);
                qp["rear_pnr"] = is_admin ? Json(kv.second->rear_pnr()) : Json(nullptr);
                if (my_pos > 0) {
                    qp["my_position"] = my_pos;
                    qp["my_wl_label"] = my_wl_label;
                    qp["my_passengers_ahead"] = my_ahead;
                    qp["my_pnr"] = my_pnr;
                } else {
                    qp["my_position"] = nullptr;
                }
                if (is_admin) qp["display"] = display;
                qp["items"] = std::move(part_items);
                queue_partitions.push_back(std::move(qp));
            }

            if (is_admin || !train_items.as_array().empty()) {
                Json qt = Json::object();
                qt["train_id"] = t.id;
                qt["train_number"] = t.train_number;
                qt["train_name"] = t.train_name;
                qt["queue_size"] = static_cast<int64_t>(train_items.as_array().size());
                if (is_admin) qt["display"] = display;
                qt["items"] = std::move(train_items);
                queues_by_train.push_back(std::move(qt));
            }

            // RAC FIFO Queues (same privacy & segment rules)
            for (const auto& kv : rac_queues_) {
                if (kv.first.rfind(prefix, 0) != 0 || kv.second->empty()) continue;
                std::string pdate, pclass;
                size_t sep1 = kv.first.find('|');
                size_t sep2 = kv.first.find('|', sep1 + 1);
                if (sep1 != std::string::npos && sep2 != std::string::npos) {
                    pdate = kv.first.substr(sep1 + 1, sep2 - sep1 - 1);
                    pclass = kv.first.substr(sep2 + 1);
                }
                if (!norm_date.empty() && pdate != norm_date) continue;
                if (!norm_class.empty() && to_upper(pclass) != norm_class) continue;

                int64_t conf_avail = 0, rac_cap = 0, rac_used = 0, rac_avail = 0, wl_total = 0;
                class_inventory(t, pdate, pclass, seg_start, seg_end, conf_avail, rac_cap, rac_used, rac_avail, wl_total);
                const auto selected_departure = departure_for_segment_locked(t.id, pdate, seg_start);
                bool cutoff_passed = is_departure_cutoff_passed(
                    selected_departure.first, selected_departure.second);

                Json items = kv.second->traverse_json();
                Json part_items = Json::array();
                int64_t anon_idx = 0;
                for (const auto& elem : items.as_array()) {
                    const std::string pnr = elem.get("pnr").as_string();
                    const Booking* match = find_booking_by_pnr(pnr);
                    const auto passenger_departure = match
                        ? departure_for_segment_locked(match->train_id, match->journey_date,
                                                       match->boarding_index)
                        : selected_departure;
                    const bool passenger_cutoff_passed = is_departure_cutoff_passed(
                        passenger_departure.first, passenger_departure.second);
                    if (seg_active && match &&
                        !segments_overlap(seg_start, seg_end, match->boarding_index, match->destination_index)) {
                        continue;
                    }
                    ++anon_idx;
                    const bool is_me = (match && match->user_id == viewer.id);
                    const int64_t pos = elem.get("waiting_position").as_int(anon_idx);
                    const std::string rac_lbl = "RAC" + std::to_string(pos);
                    const std::string anon_label = "Passenger " + std::to_string(anon_idx);

                    Json row = Json::object();
                    row["train_id"] = t.id;
                    row["train_number"] = t.train_number;
                    row["train_name"] = t.train_name;
                    row["route"] = t.source + " \xe2\x86\x92 " + t.destination;
                    row["journey_date"] = pdate;
                    row["travel_class"] = pclass;
                    row["rac_position"] = pos;
                    row["rac_label"] = rac_lbl;
                    row["passengers_ahead"] = std::max<int64_t>(0, anon_idx - 1);
                    row["is_me"] = is_me;
                    row["anonymous_label"] = anon_label;
                    row["status"] = passenger_cutoff_passed ? "Unconfirmed" : "RAC";
                    row["cutoff_passed"] = passenger_cutoff_passed;
                    row["boarding_station"] = bname;
                    row["boarding_departure_time"] = selected_departure.second;
                    row["departure_local"] = selected_departure.first + "T" +
                                              selected_departure.second + ":00";

                    if (is_admin) {
                        row["passenger_name"] = elem.get("passenger_name").as_string();
                        row["pnr"] = pnr;
                        row["user_id"] = match ? match->user_id : 0;
                        row["boarding_station"] = (match && !match->boarding_station.empty()) ? match->boarding_station : bname;
                        row["destination_station"] = (match && !match->destination_station.empty()) ? match->destination_station : dname;
                        row["boarding_departure_time"] = passenger_departure.second;
                        row["departure_local"] = passenger_departure.first + "T" +
                                                  passenger_departure.second + ":00";
                    } else if (is_me) {
                        row["passenger_name"] = match->passenger_name;
                        row["pnr"] = pnr;
                        row["user_id"] = viewer.id;
                        row["boarding_station"] = !match->boarding_station.empty() ? match->boarding_station : bname;
                        row["destination_station"] = !match->destination_station.empty() ? match->destination_station : dname;
                        row["boarding_departure_time"] = passenger_departure.second;
                        row["departure_local"] = passenger_departure.first + "T" +
                                                  passenger_departure.second + ":00";
                    } else {
                        row["passenger_name"] = anon_label;
                        row["pnr"] = nullptr;
                    }

                    rac_entries.push_back(row);
                    part_items.push_back(std::move(row));
                }
                if (part_items.as_array().empty()) continue;
                Json rp = Json::object();
                rp["key"] = kv.first;
                rp["train_id"] = t.id;
                rp["train_number"] = t.train_number;
                rp["train_name"] = t.train_name;
                rp["journey_date"] = pdate;
                rp["travel_class"] = pclass;
                rp["size"] = static_cast<int64_t>(part_items.as_array().size());
                rp["total_rac"] = rac_used;
                rp["rac_capacity"] = rac_cap;
                rp["rac_available"] = rac_avail;
                rp["confirmed_available"] = conf_avail;
                rp["boarding_station"] = bname;
                rp["boarding_departure_time"] = selected_departure.second;
                rp["departure_local"] = selected_departure.first + "T" +
                                        selected_departure.second + ":00";
                rp["cutoff_passed"] = cutoff_passed;
                rp["front_pnr"] = is_admin ? Json(kv.second->front_pnr()) : Json(nullptr);
                rp["rear_pnr"] = is_admin ? Json(kv.second->rear_pnr()) : Json(nullptr);
                if (is_admin) rp["display"] = kv.second->display();
                rp["items"] = std::move(part_items);
                rac_partitions.push_back(std::move(rp));
            }
        }

        // Build selected query summary even when the selected queue is currently empty
        Json selected_summary = nullptr;
        if (filter_train_id > 0) {
            const Train* sel_t = find_train_locked(filter_train_id);
            if (sel_t) {
                int64_t seg_start = 0, seg_end = 1;
                std::string bname, bcode, bdep, dname, dcode;
                bool seg_active = false;
                resolve_departure_meta(*sel_t, norm_boarding, norm_dest, seg_start, seg_end, bname, bcode, bdep, dname, dcode, seg_active);
                std::string qdate = is_valid_date(norm_date) ? norm_date : date_offset_iso(1);
                std::string qclass = !norm_class.empty() ? norm_class : (sel_t->classes.empty() ? "3A" : sel_t->classes[0].code);
                int64_t conf_avail = 0, rac_cap = 0, rac_used = 0, rac_avail = 0, wl_total = 0;
                class_inventory(*sel_t, qdate, qclass, seg_start, seg_end, conf_avail, rac_cap, rac_used, rac_avail, wl_total);
                const auto selected_departure = departure_for_segment_locked(
                    sel_t->id, qdate, seg_start);
                bool cutoff_passed = is_departure_cutoff_passed(
                    selected_departure.first, selected_departure.second);

                selected_summary = Json::object();
                selected_summary["train_id"] = sel_t->id;
                selected_summary["train_number"] = sel_t->train_number;
                selected_summary["train_name"] = sel_t->train_name;
                selected_summary["journey_date"] = qdate;
                selected_summary["travel_class"] = qclass;
                selected_summary["boarding_station"] = bname;
                selected_summary["boarding_code"] = bcode;
                selected_summary["boarding_departure_time"] = selected_departure.second;
                selected_summary["destination_station"] = dname;
                selected_summary["destination_code"] = dcode;
                selected_summary["departure_local"] = selected_departure.first + "T" +
                                                       selected_departure.second + ":00";
                selected_summary["cutoff_passed"] = cutoff_passed;
                selected_summary["confirmed_available"] = conf_avail;
                selected_summary["rac_capacity"] = rac_cap;
                selected_summary["total_rac"] = rac_used;
                selected_summary["rac_available"] = rac_avail;
                selected_summary["total_waiting"] = wl_total;
            }
        }

        Json res = Json::object();
        res["scope"] = is_admin ? "all" : "queue_anonymized";
        res["updated_at"] = iso_now();
        res["refresh_interval_seconds"] = 10;
        res["selected_summary"] = std::move(selected_summary);
        res["entries"] = std::move(entries);
        res["queues_by_train"] = std::move(queues_by_train);
        res["queue_partitions"] = std::move(queue_partitions);
        res["rac_entries"] = std::move(rac_entries);
        res["rac_partitions"] = std::move(rac_partitions);
        return res;
    }

    // ---------------- PRIORITY QUEUE (BINARY MAX-HEAP) ----------------

    Json list_priority_requests(const User& viewer) {
        std::lock_guard<std::mutex> lock(mu_);
        bool is_admin = (viewer.role == "admin");

        auto find_req_by_id = [&](int64_t id) -> const PriorityReq* {
            for (const auto& r : priority_reqs_) {
                if (r.id == id) return &r;
            }
            return nullptr;
        };

        Json processed = Json::array();
        int count = 0;
        for (auto it = priority_reqs_.rbegin(); it != priority_reqs_.rend() && count < 15; ++it) {
            if (it->status != "Pending" && (is_admin || it->user_id == viewer.id)) {
                Json o = it->to_storage_json();
                const Train* t = find_train_locked(it->train_id);
                if (t) {
                    o["train_number"] = t->train_number;
                    o["train_name"] = t->train_name;
                } else {
                    o["train_number"] = nullptr;
                    o["train_name"] = nullptr;
                }
                o["is_me"] = (it->user_id == viewer.id);
                processed.push_back(std::move(o));
                ++count;
            }
        }

        // Build anonymized active priority order for passengers; full details for admins
        Json raw_sorted = priority_q_.display_sorted_json();
        Json active_sorted = Json::array();
        Json next_req = nullptr;
        int64_t rank = 0;
        for (const auto& item : raw_sorted.as_array()) {
            ++rank;
            const int64_t req_uid = item.get("user_id").as_int(0);
            const int64_t req_id = item.get("id").as_int(0);
            const bool is_me = (req_uid == viewer.id);
            const PriorityReq* full_r = find_req_by_id(req_id);
            const Train* t = find_train_locked(item.get("train_id").as_int(0));

            Json row = Json::object();
            row["id"] = req_id;
            row["request_id"] = "PRQ-" + std::to_string(req_id);
            row["seq"] = item.get("seq").as_int(rank);
            row["order_rank"] = rank;
            row["priority"] = item.get("priority").as_int(1);
            row["priority_level"] = item.get("priority_level").as_string();
            row["priority_label"] = item.get("priority_label").as_string();
            row["request_timestamp"] = item.get("request_timestamp").as_string();
            row["status"] = item.get("status").as_string();
            row["admin_verified"] = full_r ? full_r->admin_verified : false;
            row["is_me"] = is_me;
            row["anonymous_label"] = "Request " + std::to_string(rank);

            if (is_admin || is_me) {
                row["user_id"] = req_uid;
                row["passenger_name"] = item.get("passenger_name").as_string();
                row["pnr"] = full_r && !full_r->pnr.empty() ? Json(full_r->pnr) : Json(nullptr);
                row["train_id"] = item.get("train_id");
                row["train_number"] = t ? Json(t->train_number) : Json(nullptr);
                row["train_name"] = t ? Json(t->train_name) : Json(nullptr);
                row["journey_date"] = item.get("journey_date").as_string();
                row["travel_class"] = full_r && !full_r->travel_class.empty() ? Json(full_r->travel_class) : Json(nullptr);
                row["boarding_station"] = full_r && !full_r->boarding_station.empty() ? Json(full_r->boarding_station) : Json(nullptr);
                row["destination_station"] = full_r && !full_r->destination_station.empty() ? Json(full_r->destination_station) : Json(nullptr);
                row["booking_status_at_request"] = full_r && !full_r->booking_status_at_request.empty() ? Json(full_r->booking_status_at_request) : Json(nullptr);
                row["reason"] = item.get("reason").as_string();
            } else {
                // Strictly anonymized for other passengers
                row["user_id"] = nullptr;
                row["passenger_name"] = "Passenger " + std::to_string(rank);
                row["pnr"] = nullptr;
                row["train_number"] = t ? Json(t->train_number) : Json(nullptr);
                row["train_name"] = t ? Json(t->train_name) : Json(nullptr);
                row["journey_date"] = item.get("journey_date").as_string();
                row["travel_class"] = full_r && !full_r->travel_class.empty() ? Json(full_r->travel_class) : Json(nullptr);
                row["reason"] = "Priority Request";
            }

            if (rank == 1 && (is_admin || is_me)) {
                next_req = row;
            } else if (!next_req.is_object() && is_me) {
                next_req = row;
            }
            active_sorted.push_back(std::move(row));
        }

        // Anonymize heap_tree nodes for passenger accounts while preserving exact Max-Heap indices
        Json raw_tree = priority_q_.heap_tree_json();
        Json heap_tree = Json::array();
        for (const auto& node : raw_tree.as_array()) {
            const bool is_me = (node.get("user_id").as_int(0) == viewer.id);
            const int64_t hidx = node.get("heap_index").as_int(0);
            Json ncopy = node;
            ncopy["is_me"] = is_me;
            if (!is_admin && !is_me) {
                ncopy["user_id"] = nullptr;
                ncopy["passenger_name"] = "Passenger #" + std::to_string(hidx + 1);
                ncopy["pnr"] = nullptr;
                ncopy["reason"] = "Priority Request";
            }
            heap_tree.push_back(std::move(ncopy));
        }

        // Build eligible RAC/Waiting reservations belonging strictly to the authenticated user
        Json eligible_bookings = Json::array();
        if (!is_admin) {
            for (const auto& b : bookings_) {
                if (b.user_id != viewer.id) continue;
                if (b.status != "RAC" && b.status != "Waiting") continue;
                bool has_pending = false;
                for (const auto& r : priority_reqs_) {
                    if (r.status == "Pending" &&
                        ((!r.pnr.empty() && to_upper(r.pnr) == to_upper(b.pnr)) ||
                         (r.user_id == viewer.id && r.train_id == b.train_id && r.journey_date == b.journey_date))) {
                        has_pending = true;
                        break;
                    }
                }
                const Train* t = find_train_locked(b.train_id);
                Json eb = Json::object();
                eb["pnr"] = b.pnr;
                eb["train_id"] = b.train_id;
                eb["train_number"] = t ? t->train_number : "";
                eb["train_name"] = t ? t->train_name : "";
                eb["journey_date"] = b.journey_date;
                eb["travel_class"] = b.travel_class;
                eb["boarding_station"] = b.boarding_station.empty() ? (t ? t->source : "") : b.boarding_station;
                eb["destination_station"] = b.destination_station.empty() ? (t ? t->destination : "") : b.destination_station;
                eb["status"] = b.status;
                eb["rac_position"] = b.rac_position;
                eb["waiting_position"] = b.waiting_position;
                eb["position_label"] = b.status == "RAC"
                    ? ("RAC" + std::to_string(b.rac_position))
                    : ("WL" + std::to_string(b.waiting_position));
                eb["passenger_name"] = b.passenger_name;
                eb["has_pending_priority"] = has_pending;
                eligible_bookings.push_back(std::move(eb));
            }
        }

        Json res = Json::object();
        res["scope"] = is_admin ? "all" : "queue_anonymized";
        res["heap_type"] = "max_heap";
        res["updated_at"] = iso_now();
        res["active_queue"] = std::move(active_sorted);
        res["heap_tree"] = std::move(heap_tree);
        res["next_request"] = std::move(next_req);
        res["queue_size"] = static_cast<int64_t>(priority_q_.size());
        res["processed_history"] = std::move(processed);
        res["eligible_bookings"] = std::move(eligible_bookings);
        return res;
    }

    Json create_priority_request(const User& user, const Json& body) {
        if (user.role != "passenger") {
            throw HttpError{403, "Only registered passenger accounts can submit priority requests."};
        }
        std::string pnr = to_upper(trim(body.get("pnr").as_string_or("")));
        if (pnr.empty()) {
            throw HttpError{400, "Please select one of your eligible RAC or Waiting List reservations (PNR is required)."};
        }
        std::string reason = trim(body.get("reason").as_string_or(""));
        int priority = body.has("priority") && !body.get("priority").is_null()
            ? parse_priority_level(body)
            : 1; // Default to Normal (1); admin verifies & adjusts priority in Max-Heap

        if (priority < 1 || priority > 3) throw HttpError{400, "Priority must be High (3), Medium (2), or Normal (1)."};
        if (reason.size() < 3 || reason.size() > 300) throw HttpError{400, "Please provide a brief reason (3-300 characters)."};

        std::lock_guard<std::mutex> lock(mu_);
        const Booking* target_booking = nullptr;
        for (const auto& b : bookings_) {
            if (to_upper(b.pnr) == pnr) { target_booking = &b; break; }
        }
        if (!target_booking) {
            throw HttpError{404, "Reservation " + pnr + " was not found."};
        }
        if (target_booking->user_id != user.id) {
            throw HttpError{403, "You can only submit a priority request for your own reservation."};
        }
        if (target_booking->status != "RAC" && target_booking->status != "Waiting") {
            throw HttpError{400, "Only active RAC or Waiting List reservations are eligible for priority requests (current status: " + target_booking->status + ")."};
        }

        const Train* t = find_train_locked(target_booking->train_id);
        if (!t) throw HttpError{404, "Associated train was not found."};

        // Prevent duplicate active Pending request for the same PNR or (user, train, date)
        for (const auto& existing : priority_reqs_) {
            if (existing.status == "Pending" &&
                ((!existing.pnr.empty() && to_upper(existing.pnr) == pnr) ||
                 (existing.user_id == user.id && existing.train_id == target_booking->train_id &&
                  existing.journey_date == target_booking->journey_date))) {
                throw HttpError{409, "You already have a pending priority request (PRQ-" + std::to_string(existing.id) + ") for this reservation or journey."};
            }
        }

        PriorityReq req;
        req.id = next_priority_id_++;
        req.user_id = user.id;
        req.train_id = target_booking->train_id;
        req.journey_date = target_booking->journey_date;
        req.passenger_name = target_booking->passenger_name;
        req.priority = priority;
        req.reason = reason;
        req.request_timestamp = iso_now();
        req.status = "Pending";
        req.pnr = target_booking->pnr;
        req.travel_class = target_booking->travel_class;
        req.boarding_station = target_booking->boarding_station.empty() ? t->source : target_booking->boarding_station;
        req.destination_station = target_booking->destination_station.empty() ? t->destination : target_booking->destination_station;
        req.booking_status_at_request = target_booking->status;
        req.admin_verified = false;
        priority_reqs_.push_back(req);

        structures::PriorityItem item;
        item.id = req.id;
        item.user_id = req.user_id;
        item.train_id = req.train_id;
        item.journey_date = req.journey_date;
        item.passenger_name = req.passenger_name;
        item.priority = req.priority;
        item.reason = req.reason;
        item.request_timestamp = req.request_timestamp;
        item.status = req.status;
        item.pnr = req.pnr;
        item.travel_class = req.travel_class;
        item.boarding_station = req.boarding_station;
        item.destination_station = req.destination_station;
        item.booking_status_at_request = req.booking_status_at_request;
        item.admin_verified = false;

        std::vector<structures::HeapSwapStep> trace;
        auto inserted = priority_q_.insert(item, &trace);

        log_activity_locked(user.id, "PRIORITY_INSERT", "Max-Heap Priority Queue",
            "Inserted " + structures::PriorityItem::label_for(priority) + " request PRQ-" + std::to_string(req.id) + " for " + req.pnr);
        add_notification_locked(user.id, "priority",
            "Priority Request Submitted · PRQ-" + std::to_string(req.id),
            structures::PriorityItem::label_for(priority) + " request for PNR " + req.pnr + " queued for admin verification.",
            req.pnr);
        save_locked();

        Json trace_arr = Json::array();
        for (const auto& s : trace) trace_arr.push_back(s.to_json());

        Json res = Json::object();
        res["request"] = inserted.to_json();
        res["heap_trace"] = std::move(trace_arr);
        res["policy_note"] = "Priority requests are reviewed by administrators and do not bypass normal FIFO waiting list order or exceed coach capacity.";
        res["message"] = "Priority request PRQ-" + std::to_string(req.id) + " submitted for PNR " + req.pnr + ".";
        return res;
    }

    Json admin_update_priority(const User& admin, int64_t req_id, const Json& body) {
        if (admin.role != "admin") {
            throw HttpError{403, "Only administrator accounts can verify requests or assign priority levels."};
        }
        int new_priority = parse_priority_level(body);
        if (new_priority < 1 || new_priority > 3) {
            throw HttpError{400, "Priority must be High (3), Medium (2), or Normal (1)."};
        }
        bool verified = body.has("verified") ? body.get("verified").as_bool(true) : true;

        std::lock_guard<std::mutex> lock(mu_);
        PriorityReq* target = nullptr;
        for (auto& r : priority_reqs_) {
            if (r.id == req_id) { target = &r; break; }
        }
        if (!target) throw HttpError{404, "Priority request not found."};
        if (target->status != "Pending") {
            throw HttpError{409, "Request PRQ-" + std::to_string(req_id) + " is already finalized with status '" + target->status + "'."};
        }

        int old_priority = target->priority;
        target->priority = new_priority;
        target->admin_verified = verified;

        std::vector<structures::HeapSwapStep> trace;
        structures::PriorityItem updated_item;
        priority_q_.update_priority_by_id(req_id, new_priority, verified, &updated_item, &trace);

        log_activity_locked(admin.id, "PRIORITY_REASSIGN", "Max-Heap Priority Queue",
            "Updated PRQ-" + std::to_string(req_id) + " from P" + std::to_string(old_priority) +
            " to P" + std::to_string(new_priority) + (verified ? " (verified)" : ""));
        add_notification_locked(target->user_id, "priority",
            "Priority Updated · PRQ-" + std::to_string(req_id),
            "An administrator verified PRQ-" + std::to_string(req_id) + " and set its priority to " +
            structures::PriorityItem::label_for(new_priority) + ".",
            target->pnr);
        save_locked();

        Json trace_arr = Json::array();
        for (const auto& s : trace) trace_arr.push_back(s.to_json());

        Json res = Json::object();
        res["request"] = target->to_storage_json();
        res["heap_trace"] = std::move(trace_arr);
        res["heap_tree"] = priority_q_.heap_tree_json();
        res["message"] = "PRQ-" + std::to_string(req_id) + " updated to " +
                         structures::PriorityItem::label_for(new_priority) +
                         (verified ? " and marked verified." : ".");
        return res;
    }

    Json process_next_priority_request(const User& admin) {
        if (admin.role != "admin") {
            throw HttpError{403, "Only admin accounts can process the global priority queue."};
        }
        std::lock_guard<std::mutex> lock(mu_);
        structures::PriorityItem popped;
        std::vector<structures::HeapSwapStep> trace;
        if (!priority_q_.extract_max(popped, &trace)) {
            throw HttpError{400, "Priority queue is currently empty."};
        }
        std::string note = "Extracted via Max-Heap root dequeue under Priority Review policy (no overbooking; FIFO waiting list preserved).";
        for (auto& r : priority_reqs_) {
            if (r.id == popped.id) {
                r.status = "Processed";
                r.outcome_note = note;
                break;
            }
        }
        popped.status = "Processed";
        log_activity_locked(admin.id, "PRIORITY_EXTRACT", "Max-Heap Priority Queue",
            "Extracted " + structures::PriorityItem::label_for(popped.priority) + " request for " + popped.passenger_name);
        add_notification_locked(popped.user_id, "priority",
            "Priority Request Processed · PRQ-" + std::to_string(popped.id),
            "Your " + structures::PriorityItem::label_for(popped.priority) + " priority request for " + popped.passenger_name + " has been extracted and flagged for review.",
            "");
        save_locked();

        Json trace_arr = Json::array();
        for (const auto& s : trace) trace_arr.push_back(s.to_json());

        Json res = Json::object();
        res["processed"] = popped.to_json();
        res["outcome_note"] = note;
        res["heap_trace"] = std::move(trace_arr);
        res["heap_tree"] = priority_q_.heap_tree_json();
        res["message"] = "Extracted highest-priority request for " + popped.passenger_name + ".";
        return res;
    }

    Json admin_decide_priority(const User& admin, int64_t req_id, const std::string& decision) {
        std::string d = to_lower(trim(decision));
        if (d != "approve" && d != "approved" && d != "reject" && d != "rejected") {
            throw HttpError{400, "Decision must be approve or reject."};
        }
        std::string new_status = (d.rfind("app", 0) == 0) ? "Approved" : "Rejected";

        std::lock_guard<std::mutex> lock(mu_);
        PriorityReq* target = nullptr;
        for (auto& r : priority_reqs_) {
            if (r.id == req_id) { target = &r; break; }
        }
        if (!target) throw HttpError{404, "Priority request not found."};
        // Prevent invalid status transitions / repeated processing of completed requests
        if (target->status != "Pending") {
            throw HttpError{409, "Request PRQ-" + std::to_string(req_id) + " is already finalized with status '" + target->status + "' and cannot be modified."};
        }

        target->status = new_status;
        if (new_status == "Approved") target->admin_verified = true;
        target->outcome_note = (new_status == "Approved")
            ? "Verified and approved by administrator. Normal FIFO waiting list order and coach seat limits remain strictly enforced."
            : "Rejected by operations administrator during priority review.";
        priority_q_.remove_by_id(req_id);

        log_activity_locked(admin.id, "PRIORITY_" + to_upper(new_status), "Priority Admin",
            new_status + " priority request PRQ-" + std::to_string(req_id) + " (" + target->passenger_name + ")");
        add_notification_locked(target->user_id, "priority",
            "Priority Request " + new_status + " · PRQ-" + std::to_string(req_id),
            "Your priority request for " + target->passenger_name + " was marked " + new_status + ". " + target->outcome_note,
            target->pnr);
        save_locked();

        Json res = Json::object();
        res["request"] = target->to_storage_json();
        res["message"] = "Request PRQ-" + std::to_string(req_id) + " marked as " + new_status + ".";
        return res;
    }

    // ---------------- ADMIN ANALYTICS & USERS ----------------

    Json admin_analytics() {
        std::lock_guard<std::mutex> lock(mu_);
        Json pub = compute_public_stats_locked();

        Json occupancy = Json::array();
        std::string tomorrow = date_offset_iso(1);
        for (const auto& t : trains_) {
            Json et = enrich_train_locked(t, tomorrow);
            int64_t cap = t.total_capacity();
            int64_t conf = et.get("confirmed_count").as_int();
            int64_t pct = cap > 0 ? std::min<int64_t>(100, (conf * 100) / cap) : 0;
            Json o = Json::object();
            o["train_id"] = t.id;
            o["train_number"] = t.train_number;
            o["train_name"] = t.train_name;
            o["confirmed"] = conf;
            o["rac"] = et.get("rac_count").as_int();
            o["waiting"] = et.get("waiting_count").as_int();
            o["capacity"] = cap;
            o["occupancy_pct"] = pct;
            occupancy.push_back(std::move(o));
        }

        // Monthly booking stats computed from actual booking timestamps
        std::map<std::string, int64_t> month_counts;
        for (const auto& b : bookings_) {
            std::string m = b.created_at.size() >= 7 ? b.created_at.substr(0, 7) : "2026-12";
            month_counts[m]++;
        }
        Json monthly = Json::array();
        for (const auto& kv : month_counts) {
            Json o = Json::object();
            o["month"] = kv.first;
            o["bookings"] = kv.second;
            monthly.push_back(std::move(o));
        }

        Json canc_arr = Json::array();
        for (auto it = cancellations_.rbegin(); it != cancellations_.rend() && canc_arr.as_array().size() < 20; ++it) {
            canc_arr.push_back(it->to_json());
        }

        Json dist = Json::array();
        auto make_bar = [](const std::string& n, int64_t v, const std::string& c) {
            Json o = Json::object();
            o["name"] = n;
            o["value"] = v;
            o["color"] = c;
            return o;
        };
        dist.push_back(make_bar("Confirmed", pub.get("confirmed_bookings").as_int(), "#1E3A8A"));
        dist.push_back(make_bar("RAC", pub.get("rac_passengers").as_int(), "#0EA5E9"));
        dist.push_back(make_bar("Waiting List", pub.get("waiting_passengers").as_int(), "#EA580C"));
        dist.push_back(make_bar("Cancelled", pub.get("cancelled_bookings").as_int(), "#64748B"));

        Json res = Json::object();
        res["stats"] = std::move(pub);
        res["status_distribution"] = std::move(dist);
        res["train_occupancy"] = std::move(occupancy);
        res["monthly_bookings"] = std::move(monthly);
        res["recent_cancellations"] = std::move(canc_arr);
        return res;
    }

    Json admin_users() {
        std::lock_guard<std::mutex> lock(mu_);
        Json arr = Json::array();
        for (const auto& u : users_) {
            arr.push_back(u.to_public_json());
        }
        Json res = Json::object();
        res["users"] = std::move(arr);
        return res;
    }

    Json admin_activity(int64_t limit = 80) {
        std::lock_guard<std::mutex> lock(mu_);
        std::map<int64_t, const User*> umap;
        for (const auto& u : users_) umap[u.id] = &u;
        Json arr = Json::array();
        int64_t count = 0;
        for (auto it = activities_.rbegin(); it != activities_.rend() && count < limit; ++it, ++count) {
            Json o = it->to_json();
            auto u_it = umap.find(it->user_id);
            if (u_it != umap.end()) {
                o["user_name"] = u_it->second->name;
                o["user_email"] = u_it->second->email;
                o["user_role"] = u_it->second->role;
            } else {
                o["user_name"] = "System";
                o["user_email"] = "";
                o["user_role"] = "system";
            }
            arr.push_back(std::move(o));
        }
        Json res = Json::object();
        res["activities"] = std::move(arr);
        res["total_count"] = static_cast<int64_t>(activities_.size());
        return res;
    }

    // ---------------- RAILRESCUE (WEIGHTED GRAPH + DIJKSTRA + CUSTOM MIN-HEAP) ----------------

    structures::StationGraph build_station_graph_locked(const std::string& journey_date, const std::string& raw_class) const {
        structures::StationGraph g;
        std::string filter_cls = raw_class.empty() || to_lower(raw_class) == "all"
            ? "" : validate_and_normalize_class(raw_class);

        for (const auto& t : trains_) {
            auto rit = train_routes_.find(t.id);
            if (rit == train_routes_.end() || !rit->second) continue;
            auto stops = rit->second->to_vector();
            if (stops.size() < 2) continue;

            // Choose the requested class if offered, otherwise skip (when filtering strictly) or pick lowest available class
            std::vector<const TravelClassSpec*> active_classes;
            if (!filter_cls.empty()) {
                const TravelClassSpec* c = t.find_class(filter_cls);
                if (!c) continue;
                active_classes.push_back(c);
            } else {
                // Use 3A as default representative class if present, else first class offered
                const TravelClassSpec* c = t.find_class("3A");
                if (!c && !t.classes.empty()) c = &t.classes[0];
                if (c) active_classes.push_back(c);
            }

            int64_t total_dist = rit->second->total_distance_km();
            std::vector<size_t> v_indices;
            v_indices.reserve(stops.size());
            for (const auto& st : stops) {
                v_indices.push_back(g.ensure_vertex(st.station_name, st.station_code));
            }

            // Build directed segment edges (i -> j, i < j) along this train's RouteLinkedList
            // so Dijkstra finds true multi-train connections without spurious same-train transfers
            for (const TravelClassSpec* cls : active_classes) {
                for (size_t i = 0; i < stops.size(); ++i) {
                    int64_t dep_min = structures::parse_hhmm_to_minutes(
                        stops[i].departure_time == "--:--" ? stops[i].arrival_time : stops[i].departure_time,
                        structures::parse_hhmm_to_minutes(t.departure_time, 360));
                    for (size_t j = i + 1; j < stops.size(); ++j) {
                        int64_t arr_min = structures::parse_hhmm_to_minutes(
                            stops[j].arrival_time == "--:--" ? stops[j].departure_time : stops[j].arrival_time,
                            structures::parse_hhmm_to_minutes(t.arrival_time, 900));
                        int64_t dur = arr_min - dep_min;
                        if (dur <= 0) dur += 1440;
                        int64_t seg_dist = std::max<int64_t>(0, stops[j].distance_km - stops[i].distance_km);
                        int64_t seg_fare = calculate_segment_fare(cls->fare, seg_dist, total_dist);

                        // Compute live segment availability directly from active bookings
                        std::set<int64_t> blocked;
                        int64_t rac_used = 0, wl_used = 0;
                        for (const auto& b : bookings_) {
                            if (b.train_id == t.id && b.journey_date == journey_date && b.travel_class == cls->code) {
                                if (b.status == "Confirmed" && b.seat_number > 0 &&
                                    segments_overlap(static_cast<int64_t>(i), static_cast<int64_t>(j), b.boarding_index, b.destination_index)) {
                                    blocked.insert(b.seat_number);
                                } else if (b.status == "RAC") ++rac_used;
                                else if (b.status == "Waiting") ++wl_used;
                            }
                        }
                        int64_t open_seats = std::max<int64_t>(0, cls->capacity - static_cast<int64_t>(blocked.size()));
                        int64_t open_rac = std::max<int64_t>(0, cls->effective_rac_capacity() - rac_used);

                        structures::GraphEdge edge;
                        edge.from_idx = v_indices[i];
                        edge.to_idx = v_indices[j];
                        edge.from_station = stops[i].station_name;
                        edge.to_station = stops[j].station_name;
                        edge.from_code = stops[i].station_code;
                        edge.to_code = stops[j].station_code;
                        edge.train_id = t.id;
                        edge.train_number = t.train_number;
                        edge.train_name = t.train_name;
                        edge.travel_class = cls->code;
                        edge.boarding_index = static_cast<int64_t>(i);
                        edge.destination_index = static_cast<int64_t>(j);
                        edge.departure_time = stops[i].departure_time == "--:--" ? stops[i].arrival_time : stops[i].departure_time;
                        edge.arrival_time = stops[j].arrival_time == "--:--" ? stops[j].departure_time : stops[j].arrival_time;
                        edge.dep_minutes = dep_min;
                        edge.arr_minutes = dep_min + dur;
                        edge.duration_minutes = dur;
                        edge.distance_km = seg_dist;
                        edge.fare = seg_fare;
                        edge.available_seats = open_seats;
                        edge.rac_available = open_rac;
                        edge.waiting_count = wl_used;
                        g.add_edge(std::move(edge));
                    }
                }
            }
        }
        return g;
    }

    Json search_rail_rescue(const std::string& source, const std::string& destination,
                            const std::string& date, const std::string& travel_class,
                            int64_t passengers = 1, int64_t min_transfer_min = 30,
                            const std::string& weight_mode = "balanced") {
        std::string src = trim(source);
        std::string dst = trim(destination);
        if (src.empty() || dst.empty()) {
            throw HttpError{400, "Source and destination stations are required for RailRescue."};
        }
        if (to_lower(src) == to_lower(dst)) {
            throw HttpError{400, "Source and destination stations must be different."};
        }
        std::string jdate = date.empty() ? date_offset_iso(1) : trim(date);
        validate_booking_date_window(jdate);

        if (!travel_class.empty() && to_lower(travel_class) != "all" && validate_and_normalize_class(travel_class).empty()) {
            throw HttpError{400, "Unsupported travel class '" + travel_class + "'. Supported classes: SL, 3A, 2A, 1A, all."};
        }
        int64_t pax = std::clamp(passengers, int64_t{1}, static_cast<int64_t>(MAX_PASSENGERS_PER_BOOKING));
        int64_t min_tr = std::clamp(min_transfer_min, int64_t{15}, int64_t{360});
        std::string mode = to_lower(trim(weight_mode));
        if (mode != "fastest" && mode != "cheapest" && mode != "min_transfers") mode = "balanced";

        std::lock_guard<std::mutex> lock(mu_);
        auto g = build_station_graph_locked(jdate, travel_class);
        if (g.find_vertex_index(src) < 0) {
            throw HttpError{404, "Origin station '" + src + "' was not found in the active railway network."};
        }
        if (g.find_vertex_index(dst) < 0) {
            throw HttpError{404, "Destination station '" + dst + "' was not found in the active railway network."};
        }

        // Check direct train availability status
        bool direct_exists = false;
        bool direct_available = false;
        int64_t si = g.find_vertex_index(src);
        int64_t di = g.find_vertex_index(dst);
        for (const auto& e : g.edges()) {
            if (static_cast<int64_t>(e.from_idx) == si && static_cast<int64_t>(e.to_idx) == di) {
                direct_exists = true;
                if (e.available_seats >= pax) direct_available = true;
            }
        }

        auto rr = g.find_alternatives(src, dst, jdate, pax, min_tr, 720, 2, mode, 6, false);
        Json res = rr.to_json();
        res["source"] = src;
        res["destination"] = dst;
        res["journey_date"] = jdate;
        res["travel_class"] = travel_class.empty() ? "all" : travel_class;
        res["passengers"] = pax;
        res["min_transfer_minutes"] = min_tr;
        res["direct_train_exists"] = direct_exists;
        res["direct_train_available"] = direct_available;
        res["message"] = rr.alternatives.empty()
            ? ("No feasible alternative journeys with " + std::to_string(pax) + " available seat(s) were found between " + src + " and " + dst + " on " + jdate + ".")
            : ("Found " + std::to_string(rr.alternatives.size()) + " feasible alternative journey(s) using Dijkstra + CustomMinHeap.");
        return res;
    }

    Json book_rail_rescue(const User& user, const Json& body) {
        if (user.role == "admin") {
            throw HttpError{403, "Admin accounts manage operations and cannot book passenger tickets."};
        }
        if (!body.has("legs") || !body.get("legs").is_array() || body.get("legs").as_array().empty()) {
            throw HttpError{400, "At least one journey leg is required to reserve a RailRescue route."};
        }
        const auto& legs_arr = body.get("legs").as_array();
        if (legs_arr.size() > 3) {
            throw HttpError{400, "A RailRescue journey supports at most 3 connecting legs."};
        }
        auto passengers = parse_passengers_from_body(body);

        std::lock_guard<std::mutex> lock(mu_);
        // PHASE 1: STRICT ATOMIC RE-VERIFICATION OF EVERY LEG BEFORE BOOKING ANY LEG
        struct VerifiedLeg {
            int64_t train_id;
            std::string journey_date;
            std::string travel_class;
            std::string boarding;
            std::string destination;
            int64_t seg_start;
            int64_t seg_end;
        };
        std::vector<VerifiedLeg> verified;
        verified.reserve(legs_arr.size());

        for (size_t i = 0; i < legs_arr.size(); ++i) {
            const auto& lj = legs_arr[i];
            int64_t tid = lj.get("train_id").as_int(0);
            std::string jdate = trim(lj.get("journey_date").as_string());
            std::string raw_cls = lj.has("travel_class") ? lj.get("travel_class").as_string() : "3A";
            std::string cls_code = validate_and_normalize_class(raw_cls);
            std::string brd = trim(lj.get("boarding_station").as_string_or(lj.get("from_station").as_string()));
            std::string dst = trim(lj.get("destination_station").as_string_or(lj.get("to_station").as_string()));

            if (tid <= 0) throw HttpError{400, "Leg #" + std::to_string(i + 1) + " has an invalid train ID."};
            if (cls_code.empty()) throw HttpError{400, "Leg #" + std::to_string(i + 1) + " has an unsupported travel class '" + raw_cls + "'."};
            validate_booking_date_window(jdate);

            const Train* t = find_train_locked(tid);
            if (!t) throw HttpError{404, "Leg #" + std::to_string(i + 1) + " train not found."};
            const TravelClassSpec* cls = t->find_class(cls_code);
            if (!cls) throw HttpError{400, "Class " + cls_code + " is not offered on Train " + t->train_number + "."};

            auto& route = get_route_locked(tid);
            int64_t seg_start = 0, seg_end = 0;
            structures::StationStop ss, es;
            std::string serr;
            if (!route.validate_segment(brd, dst, seg_start, seg_end, ss, es, serr)) {
                throw HttpError{400, "Leg #" + std::to_string(i + 1) + ": " + serr};
            }

            std::set<int64_t> blocked;
            for (const auto& b : bookings_) {
                if (b.train_id == tid && b.journey_date == jdate && b.travel_class == cls_code &&
                    b.status == "Confirmed" && b.seat_number > 0 &&
                    segments_overlap(seg_start, seg_end, b.boarding_index, b.destination_index)) {
                    blocked.insert(b.seat_number);
                }
            }
            int64_t open_seats = std::max<int64_t>(0, cls->capacity - static_cast<int64_t>(blocked.size()));
            if (open_seats < static_cast<int64_t>(passengers.size())) {
                throw HttpError{409, "Availability changed on Leg #" + std::to_string(i + 1) +
                                     " (Train " + t->train_number + " " + ss.station_name + "→" + es.station_name +
                                     "): only " + std::to_string(open_seats) + " confirmed seat(s) left. No legs were booked."};
            }
            verified.push_back({tid, jdate, cls_code, ss.station_name, es.station_name, seg_start, seg_end});
        }

        // PHASE 2: ALL LEGS VERIFIED — RESERVE ALL LEGS CLEANLY
        std::string bundle_id = "RR-" + crypto::random_hex(4);
        Json booked_legs = Json::array();
        int64_t total_fare = 0;
        for (size_t i = 0; i < verified.size(); ++i) {
            const auto& vl = verified[i];
            Json leg_res = create_group_booking_locked(
                user, vl.train_id, passengers, vl.journey_date, vl.travel_class,
                "partial", vl.boarding, vl.destination,
                "Simulated", "", bundle_id);
            total_fare += leg_res.get("summary").get("total_fare").as_int(0);
            booked_legs.push_back(std::move(leg_res));
        }

        log_activity_locked(user.id, "RAILRESCUE_BOOK", "RailRescue Graph+Dijkstra",
            "Booked " + std::to_string(verified.size()) + "-leg RailRescue journey bundle " + bundle_id + " (INR " + std::to_string(total_fare) + ")");
        save_locked();

        Json out = Json::object();
        out["rescue_bundle_id"] = bundle_id;
        out["leg_count"] = static_cast<int64_t>(verified.size());
        out["total_fare"] = total_fare;
        out["legs"] = std::move(booked_legs);
        out["message"] = "RailRescue journey reserved! All " + std::to_string(verified.size()) + " connecting leg(s) confirmed under bundle " + bundle_id + ".";
        return out;
    }

    Json get_visualizer_rail_rescue_graph(const std::string& source, const std::string& destination,
                                          const std::string& date, const std::string& travel_class,
                                          const std::string& weight_mode = "balanced") {
        std::string jdate = date.empty() ? date_offset_iso(1) : trim(date);
        std::lock_guard<std::mutex> lock(mu_);
        auto g = build_station_graph_locked(jdate, travel_class.empty() ? "3A" : travel_class);
        Json res = g.to_visualizer_json();
        res["journey_date"] = jdate;
        res["travel_class"] = travel_class.empty() ? "3A" : travel_class;
        res["weight_mode"] = weight_mode;
        if (!source.empty() && !destination.empty() && to_lower(source) != to_lower(destination)) {
            auto rr = g.find_alternatives(source, destination, jdate, 1, 30, 720, 2, weight_mode, 4, true);
            res["dijkstra"] = rr.to_json();
        } else {
            res["dijkstra"] = nullptr;
        }
        return res;
    }

    // ---------------- PASSENGER DASHBOARD ----------------

    Json get_dashboard_stats(const User& user) {
        std::lock_guard<std::mutex> lock(mu_);
        Json pub = compute_public_stats_locked();
        int64_t my_total = 0, my_conf = 0, my_rac = 0, my_wait = 0, my_canc = 0;
        for (const auto& b : bookings_) {
            if (b.user_id == user.id) {
                ++my_total;
                if (b.status == "Confirmed") ++my_conf;
                else if (b.status == "RAC") ++my_rac;
                else if (b.status == "Waiting") ++my_wait;
                else if (b.status == "Cancelled") ++my_canc;
            }
        }

        Json overview = Json::object();
        overview["total_bookings"] = (user.role == "admin") ? pub.get("total_bookings").as_int() : my_total;
        overview["active_bookings"] = (user.role == "admin") ? pub.get("total_reservations").as_int() : (my_conf + my_rac + my_wait);
        overview["confirmed_tickets"] = (user.role == "admin") ? pub.get("confirmed_bookings").as_int() : my_conf;
        overview["rac_tickets"] = (user.role == "admin") ? pub.get("rac_passengers").as_int() : my_rac;
        overview["waiting_list"] = (user.role == "admin") ? pub.get("waiting_passengers").as_int() : my_wait;
        overview["cancelled_tickets"] = (user.role == "admin") ? pub.get("cancelled_bookings").as_int() : my_canc;
        overview["available_seats"] = pub.get("available_seats").as_int();

        Json dist = Json::array();
        auto make_bar = [](const std::string& n, int64_t v, const std::string& c) {
            Json o = Json::object();
            o["name"] = n;
            o["value"] = v;
            o["color"] = c;
            return o;
        };
        dist.push_back(make_bar("Confirmed", (user.role == "admin") ? pub.get("confirmed_bookings").as_int() : my_conf, "#1E3A8A"));
        dist.push_back(make_bar("RAC", (user.role == "admin") ? pub.get("rac_passengers").as_int() : my_rac, "#0EA5E9"));
        dist.push_back(make_bar("Waiting", (user.role == "admin") ? pub.get("waiting_passengers").as_int() : my_wait, "#EA580C"));
        dist.push_back(make_bar("Cancelled", (user.role == "admin") ? pub.get("cancelled_bookings").as_int() : my_canc, "#64748B"));

        Json acts = Json::array();
        int limit = 0;
        for (auto it = activities_.rbegin(); it != activities_.rend() && limit < 8; ++it) {
            if (user.role == "admin" || it->user_id == user.id) {
                acts.push_back(it->to_json());
                ++limit;
            }
        }

        Json trains_arr = Json::array();
        for (const auto& t : trains_) trains_arr.push_back(enrich_train_locked(t, date_offset_iso(1)));

        Json res = Json::object();
        res["overview"] = std::move(overview);
        res["system"] = std::move(pub);
        res["status_distribution"] = std::move(dist);
        res["recent_activity"] = std::move(acts);
        res["trains"] = std::move(trains_arr);
        return res;
    }

    Json get_recent_bookings(const User& user) {
        std::lock_guard<std::mutex> lock(mu_);
        std::vector<Booking> sorted = bookings_;
        std::sort(sorted.begin(), sorted.end(), [](const Booking& a, const Booking& b) {
            if (a.created_at != b.created_at) return a.created_at > b.created_at;
            return a.id > b.id;
        });
        Json arr = Json::array();
        int count = 0;
        for (const auto& b : sorted) {
            if (user.role != "admin" && b.user_id != user.id) continue;
            arr.push_back(booking_to_dict_locked(b));
            if (++count >= 8) break;
        }
        Json res = Json::object();
        res["bookings"] = std::move(arr);
        return res;
    }

    // ---------------- DSA VISUALIZER ----------------

    Json get_visualizer_route_list(int64_t train_id = 0) {
        std::lock_guard<std::mutex> lock(mu_);
        Json trains_arr = Json::array();
        for (const auto& t : trains_) {
            Json o = Json::object();
            o["id"] = t.id;
            o["train_number"] = t.train_number;
            o["train_name"] = t.train_name;
            o["source"] = t.source;
            o["destination"] = t.destination;
            trains_arr.push_back(std::move(o));
        }

        if (train_id <= 0 && !trains_.empty()) train_id = trains_[0].id;
        auto& rlist = get_route_locked(train_id);
        const Train* t = find_train_locked(train_id);
        Json info = Json::object();
        info["id"] = t ? t->id : train_id;
        info["train_number"] = t ? t->train_number : "-";
        info["train_name"] = t ? t->train_name : "Unknown";

        Json res = Json::object();
        res["mode"] = "live";
        res["train"] = std::move(info);
        res["trains"] = std::move(trains_arr);
        res["size"] = static_cast<int64_t>(rlist.size());
        res["total_distance_km"] = rlist.total_distance_km();
        res["display"] = rlist.display();
        res["stations"] = rlist.traverse_json();
        return res;
    }

    Json get_visualizer_linked_list(int64_t train_id = 0) {
        return get_visualizer_route_list(train_id);
    }

    Json get_visualizer_queue(int64_t train_id = 0) {
        std::lock_guard<std::mutex> lock(mu_);
        Json trains_arr = Json::array();
        for (const auto& t : trains_) {
            int64_t wc = 0;
            std::string prefix = std::to_string(t.id) + "|";
            for (const auto& kv : wl_queues_) {
                if (kv.first.rfind(prefix, 0) == 0 && !kv.second->empty()) {
                    wc += static_cast<int64_t>(kv.second->size());
                }
            }
            Json o = Json::object();
            o["id"] = t.id;
            o["train_number"] = t.train_number;
            o["train_name"] = t.train_name;
            o["waiting_count"] = wc;
            trains_arr.push_back(std::move(o));
        }

        if (train_id <= 0 && !trains_.empty()) {
            train_id = trains_[0].id;
            for (const auto& kv : wl_queues_) {
                if (!kv.second->empty()) {
                    size_t sep = kv.first.find('|');
                    if (sep != std::string::npos) {
                        train_id = std::stoll(kv.first.substr(0, sep));
                        break;
                    }
                }
            }
        }
        const Train* t = find_train_locked(train_id);
        Json info = Json::object();
        info["id"] = t ? t->id : train_id;
        info["train_number"] = t ? t->train_number : "-";
        info["train_name"] = t ? t->train_name : "Unknown";

        Json nodes = Json::array();
        Json partitions = Json::array();
        std::string display = "FRONT -> EMPTY <- REAR";
        int64_t qsize = 0;
        Json front_pnr = nullptr;
        Json rear_pnr = nullptr;

        std::string prefix = std::to_string(train_id) + "|";
        for (const auto& kv : wl_queues_) {
            if (kv.first.rfind(prefix, 0) != 0 || kv.second->empty()) continue;
            auto items = kv.second->traverse_json();
            for (const auto& it : items.as_array()) nodes.push_back(it);
            qsize += static_cast<int64_t>(kv.second->size());
            display = kv.second->display();
            if (front_pnr.is_null() && !kv.second->front_pnr().empty()) front_pnr = kv.second->front_pnr();
            if (!kv.second->rear_pnr().empty()) rear_pnr = kv.second->rear_pnr();

            std::string pdate, pclass;
            size_t sep1 = kv.first.find('|');
            size_t sep2 = kv.first.find('|', sep1 + 1);
            if (sep1 != std::string::npos && sep2 != std::string::npos) {
                pdate = kv.first.substr(sep1 + 1, sep2 - sep1 - 1);
                pclass = kv.first.substr(sep2 + 1);
            }
            Json part = Json::object();
            part["key"] = kv.first;
            part["journey_date"] = pdate;
            part["travel_class"] = pclass;
            part["size"] = static_cast<int64_t>(kv.second->size());
            part["is_empty"] = kv.second->is_empty();
            part["front_pnr"] = kv.second->front_pnr().empty() ? Json(nullptr) : Json(kv.second->front_pnr());
            part["rear_pnr"] = kv.second->rear_pnr().empty() ? Json(nullptr) : Json(kv.second->rear_pnr());
            part["display"] = kv.second->display();
            part["nodes"] = std::move(items);
            partitions.push_back(std::move(part));
        }

        Json res = Json::object();
        res["mode"] = "live";
        res["train"] = std::move(info);
        res["trains"] = std::move(trains_arr);
        res["size"] = qsize;
        res["is_empty"] = (qsize == 0);
        res["display"] = display;
        res["nodes"] = std::move(nodes);
        res["partitions"] = std::move(partitions);
        res["front_pnr"] = front_pnr;
        res["rear_pnr"] = rear_pnr;
        return res;
    }

    Json get_visualizer_priority_queue() {
        std::lock_guard<std::mutex> lock(mu_);
        const auto* top = priority_q_.peek_max();

        Json res = Json::object();
        res["mode"] = "live";
        res["heap_type"] = "max_heap";
        res["size"] = static_cast<int64_t>(priority_q_.size());
        res["heap_valid"] = priority_q_.verify_heap_integrity();
        res["next_request"] = top ? top->to_json() : Json(nullptr);
        res["ordered"] = priority_q_.display_sorted_json();
        res["heap_tree"] = priority_q_.heap_tree_json();
        return res;
    }

    Json get_visualizer_confirmed_list(int64_t train_id = 0) {
        std::lock_guard<std::mutex> lock(mu_);
        Json trains_arr = Json::array();
        for (const auto& t : trains_) {
            Json o = Json::object();
            o["id"] = t.id;
            o["train_number"] = t.train_number;
            o["train_name"] = t.train_name;
            auto it = train_lists_.find(t.id);
            o["confirmed_count"] = (it != train_lists_.end() && it->second) ? static_cast<int64_t>(it->second->size()) : 0;
            trains_arr.push_back(std::move(o));
        }

        if (train_id <= 0 && !trains_.empty()) train_id = trains_[0].id;
        auto& ll = get_ll_locked(train_id);
        const Train* t = find_train_locked(train_id);
        Json info = Json::object();
        info["id"] = t ? t->id : train_id;
        info["train_number"] = t ? t->train_number : "-";
        info["train_name"] = t ? t->train_name : "Unknown";

        Json res = Json::object();
        res["mode"] = "live";
        res["train"] = std::move(info);
        res["trains"] = std::move(trains_arr);
        res["size"] = static_cast<int64_t>(ll.size());
        res["head_pnr"] = ll.head_pnr().empty() ? Json(nullptr) : Json(ll.head_pnr());
        res["tail_pnr"] = ll.tail_pnr().empty() ? Json(nullptr) : Json(ll.tail_pnr());
        res["display"] = ll.display();
        res["nodes"] = ll.traverse_json();
        return res;
    }

    Json get_visualizer_rac_queue(int64_t train_id = 0) {
        std::lock_guard<std::mutex> lock(mu_);
        Json trains_arr = Json::array();
        for (const auto& t : trains_) {
            int64_t rc = 0;
            std::string prefix = std::to_string(t.id) + "|";
            for (const auto& kv : rac_queues_) {
                if (kv.first.rfind(prefix, 0) == 0 && !kv.second->empty()) rc += static_cast<int64_t>(kv.second->size());
            }
            Json o = Json::object();
            o["id"] = t.id;
            o["train_number"] = t.train_number;
            o["train_name"] = t.train_name;
            o["rac_count"] = rc;
            trains_arr.push_back(std::move(o));
        }

        if (train_id <= 0 && !trains_.empty()) train_id = trains_[0].id;
        const Train* t = find_train_locked(train_id);
        Json info = Json::object();
        info["id"] = t ? t->id : train_id;
        info["train_number"] = t ? t->train_number : "-";
        info["train_name"] = t ? t->train_name : "Unknown";

        Json nodes = Json::array();
        Json partitions = Json::array();
        std::string display = "FRONT -> EMPTY <- REAR";
        int64_t rsize = 0;
        Json front_pnr = nullptr, rear_pnr = nullptr;

        std::string prefix = std::to_string(train_id) + "|";
        for (const auto& kv : rac_queues_) {
            if (kv.first.rfind(prefix, 0) != 0 || kv.second->empty()) continue;
            auto items = kv.second->traverse_json();
            for (const auto& it : items.as_array()) nodes.push_back(it);
            rsize += static_cast<int64_t>(kv.second->size());
            display = kv.second->display();
            if (front_pnr.is_null() && !kv.second->front_pnr().empty()) front_pnr = kv.second->front_pnr();
            if (!kv.second->rear_pnr().empty()) rear_pnr = kv.second->rear_pnr();
            std::string pdate, pclass;
            size_t s1 = kv.first.find('|'), s2 = kv.first.find('|', s1 + 1);
            if (s1 != std::string::npos && s2 != std::string::npos) {
                pdate = kv.first.substr(s1 + 1, s2 - s1 - 1);
                pclass = kv.first.substr(s2 + 1);
            }
            Json part = Json::object();
            part["key"] = kv.first;
            part["journey_date"] = pdate;
            part["travel_class"] = pclass;
            part["size"] = static_cast<int64_t>(kv.second->size());
            part["front_pnr"] = kv.second->front_pnr().empty() ? Json(nullptr) : Json(kv.second->front_pnr());
            part["rear_pnr"] = kv.second->rear_pnr().empty() ? Json(nullptr) : Json(kv.second->rear_pnr());
            part["display"] = kv.second->display();
            part["nodes"] = std::move(items);
            partitions.push_back(std::move(part));
        }

        Json res = Json::object();
        res["mode"] = "live";
        res["train"] = std::move(info);
        res["trains"] = std::move(trains_arr);
        res["size"] = rsize;
        res["is_empty"] = (rsize == 0);
        res["display"] = display;
        res["nodes"] = std::move(nodes);
        res["partitions"] = std::move(partitions);
        res["front_pnr"] = front_pnr;
        res["rear_pnr"] = rear_pnr;
        return res;
    }

    Json get_visualizer_hash_map() {
        std::lock_guard<std::mutex> lock(mu_);
        Json res = pnr_hash_map_.to_visualizer_json();
        res["mode"] = "live";
        res["average_complexity"] = "O(1)";
        res["worst_case_complexity"] = "O(n)";
        return res;
    }

private:
    std::string base_dir_;
    std::string secret_;
    std::string simulated_payment_secret_;
    mutable MongoStore mongo_;

    std::mutex mu_;
    std::map<std::string, StationMeta> station_dir_;

    std::vector<User> users_;
    std::vector<Train> trains_;
    std::vector<Booking> bookings_;
    std::vector<PaymentOrder> payments_;
    std::vector<PriorityReq> priority_reqs_;
    std::vector<CancellationRecord> cancellations_;
    std::vector<Activity> activities_;
    std::vector<Notification> notifications_;

    int64_t next_user_id_ = 1;
    int64_t next_train_id_ = 1;
    int64_t next_booking_id_ = 1;
    int64_t next_priority_id_ = 1;
    int64_t next_cancellation_id_ = 1;
    int64_t next_activity_id_ = 1;
    int64_t next_notification_id_ = 1;

    std::map<int64_t, std::unique_ptr<structures::RouteLinkedList>> train_routes_;
    std::map<int64_t, std::unique_ptr<structures::LinkedList>> train_lists_;
    std::map<std::string, std::unique_ptr<structures::CustomQueue>> rac_queues_;
    std::map<std::string, std::unique_ptr<structures::CustomQueue>> wl_queues_;
    structures::PriorityQueue priority_q_;
    structures::PnrHashMap pnr_hash_map_{37};

    std::map<std::string, std::vector<int64_t>> login_failures_;

    structures::RouteLinkedList& get_route_locked(int64_t tid) {
        auto& ptr = train_routes_[tid];
        if (!ptr) ptr = std::make_unique<structures::RouteLinkedList>();
        return *ptr;
    }

    structures::LinkedList& get_ll_locked(int64_t tid) {
        auto& ptr = train_lists_[tid];
        if (!ptr) ptr = std::make_unique<structures::LinkedList>();
        return *ptr;
    }

    structures::CustomQueue& get_rac_queue_locked(int64_t tid, const std::string& date, const std::string& tcls) {
        std::string key = make_wl_key(tid, date, tcls);
        auto& ptr = rac_queues_[key];
        if (!ptr) ptr = std::make_unique<structures::CustomQueue>("RAC");
        return *ptr;
    }

    structures::CustomQueue& get_wl_queue_locked(int64_t tid, const std::string& date, const std::string& tcls) {
        std::string key = make_wl_key(tid, date, tcls);
        auto& ptr = wl_queues_[key];
        if (!ptr) ptr = std::make_unique<structures::CustomQueue>("WL");
        return *ptr;
    }

    void update_pnr_hash_entry_locked(const Booking& b) {
        structures::PnrHashEntry e;
        e.pnr = b.pnr;
        e.group_pnr = b.group_pnr.empty() ? b.pnr : b.group_pnr;
        e.booking_id = b.id;
        e.user_id = b.user_id;
        e.train_id = b.train_id;
        e.passenger_name = b.passenger_name;
        e.status = b.status;
        e.travel_class = b.travel_class;
        e.journey_date = b.journey_date;
        e.seat_number = b.seat_number;
        e.waiting_position = (b.status == "RAC") ? b.rac_position : b.waiting_position;
        e.boarding_station = b.boarding_station;
        e.destination_station = b.destination_station;
        pnr_hash_map_.insert_or_update(e);
    }

    const Train* find_train_locked(int64_t tid) const {
        for (const auto& t : trains_) {
            if (t.id == tid) return &t;
        }
        return nullptr;
    }

    Train* find_train_mut_locked(int64_t tid) {
        for (auto& t : trains_) {
            if (t.id == tid) return &t;
        }
        return nullptr;
    }

    std::vector<TravelClassSpec> default_classes(int64_t cap_3a, int64_t base_fare) const {
        int64_t sl_cap = std::max<int64_t>(4, cap_3a);
        int64_t a3_cap = std::max<int64_t>(2, cap_3a);
        int64_t a2_cap = std::max<int64_t>(2, cap_3a / 2);
        return {
            {"SL", "Sleeper Class", sl_cap, std::max<int64_t>(280, base_fare * 45 / 100), default_rac_capacity_for_class("SL", sl_cap)},
            {"3A", "AC 3-Tier", a3_cap, base_fare, default_rac_capacity_for_class("3A", a3_cap)},
            {"2A", "AC 2-Tier", a2_cap, base_fare * 140 / 100, default_rac_capacity_for_class("2A", a2_cap)},
            {"1A", "AC First Class", 2, base_fare * 210 / 100, 0},
        };
    }

    std::vector<TravelClassSpec> parse_classes_or_default(const Json& body, int64_t total_cap, int64_t base_fare) const {
        if (body.has("classes") && body.get("classes").is_array() && !body.get("classes").as_array().empty()) {
            std::vector<TravelClassSpec> out;
            for (const auto& c : body.get("classes").as_array()) {
                std::string code = normalize_class(c.get("code").as_string_or("3A"));
                int64_t cap = std::max<int64_t>(1, c.get("capacity").as_int(4));
                int64_t rac = c.has("rac_capacity")
                    ? std::max<int64_t>(0, c.get("rac_capacity").as_int(0))
                    : default_rac_capacity_for_class(code, cap);
                out.push_back({
                    code,
                    c.get("label").as_string_or(class_label_for(code)),
                    cap,
                    std::max<int64_t>(100, c.get("fare").as_int(base_fare)),
                    rac
                });
            }
            return out;
        }
        return default_classes(std::max<int64_t>(4, total_cap / 2), base_fare);
    }

    void log_activity_locked(int64_t uid, const std::string& action, const std::string& area, const std::string& desc) {
        Activity a;
        a.id = next_activity_id_++;
        a.user_id = uid;
        a.action_type = action;
        a.structure_used = area;
        a.description = desc;
        a.created_at = iso_now();
        activities_.push_back(std::move(a));
    }

    void add_notification_locked(int64_t uid, const std::string& type, const std::string& title, const std::string& message, const std::string& pnr) {
        if (uid <= 0) return;
        Notification n;
        n.id = next_notification_id_++;
        n.user_id = uid;
        n.type = type;
        n.title = title;
        n.message = message;
        n.pnr = pnr;
        n.read = false;
        n.created_at = iso_now();
        notifications_.push_back(std::move(n));
    }

    std::string generate_unique_pnr_locked(const std::string& train_num) const {
        for (int attempt = 0; attempt < 100; ++attempt) {
            std::string suffix = crypto::random_hex(2);
            int val = static_cast<int>(std::strtol(suffix.c_str(), nullptr, 16)) % 900 + 100;
            std::string candidate = "PNR" + train_num + std::to_string(val);
            bool exists = false;
            for (const auto& b : bookings_) {
                if (b.pnr == candidate) { exists = true; break; }
            }
            if (!exists) return candidate;
        }
        return "PNR" + train_num + std::to_string(next_booking_id_ + 1000);
    }

    void sync_queue_positions_locked(int64_t tid, const std::string& date, const std::string& tcls) {
        auto& q = get_wl_queue_locked(tid, date, tcls);
        auto& rq = get_rac_queue_locked(tid, date, tcls);
        Json wl_nodes = q.traverse_json();
        Json rac_nodes = rq.traverse_json();
        std::map<std::string, int64_t> wl_pos_map;
        std::map<std::string, int64_t> rac_pos_map;
        for (const auto& n : wl_nodes.as_array()) {
            wl_pos_map[n.get("pnr").as_string()] = n.get("waiting_position").as_int();
        }
        for (const auto& n : rac_nodes.as_array()) {
            rac_pos_map[n.get("pnr").as_string()] = n.get("waiting_position").as_int();
        }
        for (auto& b : bookings_) {
            if (b.train_id == tid && b.journey_date == date && b.travel_class == tcls) {
                if (b.status == "Waiting") {
                    auto it = wl_pos_map.find(b.pnr);
                    if (it != wl_pos_map.end()) {
                        b.waiting_position = it->second;
                        update_pnr_hash_entry_locked(b);
                    }
                } else if (b.status == "RAC") {
                    auto it = rac_pos_map.find(b.pnr);
                    if (it != rac_pos_map.end()) {
                        b.rac_position = it->second;
                        update_pnr_hash_entry_locked(b);
                    }
                }
            }
        }
    }

    Json waiting_entries_for_train_locked(int64_t tid, const std::string& date) const {
        Json out = Json::array();
        std::string prefix = std::to_string(tid) + "|";
        for (const auto& kv : wl_queues_) {
            if (kv.first.rfind(prefix, 0) != 0) continue;
            if (!date.empty() && kv.first.find("|" + date + "|") == std::string::npos) continue;
            Json arr = kv.second->traverse_json();
            for (const auto& it : arr.as_array()) out.push_back(it);
        }
        return out;
    }

    Json enrich_train_locked(const Train& t, const std::string& jdate,
                             int64_t seg_start = -1, int64_t seg_end = -1) const {
        std::vector<structures::StationStop> route_stops;
        int64_t total_dist = 0;
        std::string route_display = t.source + " \xe2\x86\x92 " + t.destination;
        auto rit = train_routes_.find(t.id);
        if (rit != train_routes_.end() && rit->second) {
            route_stops = rit->second->to_vector();
            total_dist = rit->second->total_distance_km();
            route_display = rit->second->display();
        }

        const int64_t full_end = route_stops.size() >= 2 ? static_cast<int64_t>(route_stops.size()) - 1 : 1;
        const bool explicit_segment = (seg_start >= 0 && seg_end > seg_start &&
                                       (route_stops.size() < 2 || seg_end < static_cast<int64_t>(route_stops.size())));
        const int64_t eff_start = explicit_segment ? seg_start : 0;
        const int64_t eff_end = explicit_segment ? seg_end : full_end;
        const bool is_sub_segment = explicit_segment && route_stops.size() >= 2 &&
                                    (eff_start > 0 || eff_end < full_end);

        std::string seg_boarding = t.source;
        std::string seg_dest = t.destination;
        int64_t seg_dist = total_dist;
        if (is_sub_segment) {
            seg_boarding = route_stops[static_cast<size_t>(eff_start)].station_name;
            seg_dest = route_stops[static_cast<size_t>(eff_end)].station_name;
            seg_dist = std::max<int64_t>(
                0,
                route_stops[static_cast<size_t>(eff_end)].distance_km -
                route_stops[static_cast<size_t>(eff_start)].distance_km
            );
        }

        std::map<std::string, std::set<int64_t>> blocked_by_class;
        std::map<std::string, int64_t> legacy_conf_by_class;
        std::map<std::string, int64_t> rac_by_class;
        std::map<std::string, int64_t> wait_by_class;
        for (const auto& b : bookings_) {
            if (b.train_id == t.id && (jdate.empty() || b.journey_date == jdate)) {
                if (b.status == "Confirmed") {
                    if (segments_overlap(eff_start, eff_end, b.boarding_index, b.destination_index)) {
                        if (b.seat_number > 0) blocked_by_class[b.travel_class].insert(b.seat_number);
                        else legacy_conf_by_class[b.travel_class]++;
                    }
                } else if (b.status == "RAC") {
                    rac_by_class[b.travel_class]++;
                } else if (b.status == "Waiting") {
                    wait_by_class[b.travel_class]++;
                }
            }
        }

        Json classes_arr = Json::array();
        int64_t total_conf = 0, total_rac = 0, total_wait = 0;
        int64_t total_cap = 0, total_rac_cap = 0, total_rac_avail = 0;
        int64_t avail_class_count = 0, rac_class_count = 0, wait_class_count = 0;
        bool has_available_class = false, has_rac = false, has_waitlist = false;

        for (const auto& c : t.classes) {
            total_cap += c.capacity;
            int64_t rcap = c.effective_rac_capacity();
            total_rac_cap += rcap;
            int64_t cc = static_cast<int64_t>(blocked_by_class[c.code].size()) + legacy_conf_by_class[c.code];
            if (cc > c.capacity) cc = c.capacity;
            int64_t avail = std::max<int64_t>(0, c.capacity - cc);
            int64_t rc = rac_by_class[c.code];
            int64_t rac_avail = std::max<int64_t>(0, rcap - rc);
            int64_t wc = wait_by_class[c.code];
            int64_t seg_fare = (is_sub_segment && total_dist > 0)
                ? calculate_segment_fare(c.fare, seg_dist, total_dist)
                : c.fare;

            total_conf += cc;
            total_rac += rc;
            total_wait += wc;
            total_rac_avail += rac_avail;

            std::string status = "Unavailable";
            std::string next_alloc = "Unavailable";
            if (c.capacity > 0) {
                if (avail >= 5) {
                    status = "Available";
                    next_alloc = "Confirmed";
                    has_available_class = true;
                    ++avail_class_count;
                } else if (avail > 0) {
                    status = "Limited";
                    next_alloc = "Confirmed";
                    has_available_class = true;
                    ++avail_class_count;
                } else if (rac_avail > 0) {
                    status = "RAC";
                    next_alloc = "RAC" + std::to_string(rc + 1);
                    has_rac = true;
                    ++rac_class_count;
                } else {
                    status = "Waiting";
                    next_alloc = "WL" + std::to_string(wc + 1);
                    has_waitlist = true;
                    ++wait_class_count;
                }
                if (rc > 0) has_rac = true;
                if (wc > 0) has_waitlist = true;
            }

            Json co = c.to_json();
            co["full_fare"] = c.fare;
            co["fare"] = seg_fare;
            co["confirmed"] = cc;
            co["rac"] = rc;
            co["rac_available"] = rac_avail;
            co["waiting"] = wc;
            co["available"] = avail;
            co["availability_status"] = status;
            co["next_allocation_label"] = next_alloc;
            classes_arr.push_back(std::move(co));
        }

        const int64_t effective_total = total_cap > 0 ? total_cap : t.total_seats;
        const int64_t effective_avail = std::max<int64_t>(0, effective_total - total_conf);
        if (t.classes.empty() && effective_avail > 0) has_available_class = true;
        if (total_rac > 0) has_rac = true;
        if (total_wait > 0) has_waitlist = true;

        Json o = t.to_storage_json();
        o["classes"] = std::move(classes_arr);
        o["source_code"] = station_code(t.source);
        o["destination_code"] = station_code(t.destination);
        o["confirmed_count"] = total_conf;
        o["rac_count"] = total_rac;
        o["rac_capacity"] = total_rac_cap;
        o["rac_available"] = total_rac_avail;
        o["waiting_count"] = total_wait;
        o["total_seats"] = effective_total;
        o["available_seats"] = effective_avail;
        o["has_available_class"] = has_available_class;
        o["has_rac"] = has_rac;
        o["has_waitlist"] = has_waitlist;
        o["available_class_count"] = avail_class_count;
        o["rac_class_count"] = rac_class_count;
        o["waitlist_class_count"] = wait_class_count;
        o["journey_date"] = jdate;
        o["is_segment_query"] = is_sub_segment;
        o["boarding_station"] = seg_boarding;
        o["destination_station"] = seg_dest;
        o["boarding_index"] = eff_start;
        o["destination_index"] = eff_end;
        o["segment_distance_km"] = seg_dist;

        if (rit != train_routes_.end() && rit->second) {
            o["stops"] = rit->second->traverse_json();
            o["stop_count"] = static_cast<int64_t>(rit->second->size());
            o["total_distance_km"] = total_dist;
            o["route_display"] = route_display;
        } else {
            o["stops"] = Json::array();
            o["stop_count"] = 0;
            o["total_distance_km"] = 0;
            o["route_display"] = route_display;
        }
        return o;
    }

    Json booking_to_dict_locked(const Booking& b) const {
        Json o = b.to_storage_json();
        const Train* t = find_train_locked(b.train_id);
        if (t) {
            o["train_number"] = t->train_number;
            o["train_name"] = t->train_name;
            o["source"] = t->source;
            o["source_code"] = station_code(t->source);
            o["destination"] = t->destination;
            o["destination_code"] = station_code(t->destination);
            o["departure_time"] = t->departure_time;
            o["arrival_time"] = t->arrival_time;
            o["duration"] = t->duration;
            o["fare"] = b.fare_paid > 0 ? b.fare_paid : t->fare;
        }
        if (b.waiting_position > 0) o["wl_label"] = "WL" + std::to_string(b.waiting_position);
        else o["wl_label"] = nullptr;
        return o;
    }

    Json wrap_trains_locked(const std::string& src, const std::string& dst, const std::string& jdate) const {
        std::vector<Train> sorted = trains_;
        std::sort(sorted.begin(), sorted.end(), [](const Train& a, const Train& b) {
            return a.train_number < b.train_number;
        });
        Json arr = Json::array();
        for (const auto& t : sorted) {
            bool src_match = src.empty();
            bool dst_match = dst.empty();
            int src_idx = -1, dst_idx = -1;
            int64_t stop_count = 0;

            auto rit = train_routes_.find(t.id);
            if (rit != train_routes_.end() && rit->second) {
                auto stops = rit->second->to_vector();
                stop_count = static_cast<int64_t>(stops.size());
                for (size_t i = 0; i < stops.size(); ++i) {
                    std::string sn = to_lower(stops[i].station_name);
                    std::string sc = to_lower(stops[i].station_code);
                    if (!src.empty() && src_idx == -1 && (sn.find(src) != std::string::npos || src == sc)) {
                        src_idx = static_cast<int>(i);
                    }
                    if (!dst.empty() && (sn.find(dst) != std::string::npos || dst == sc)) {
                        dst_idx = static_cast<int>(i);
                    }
                }
            }
            if (!src.empty()) {
                std::string sn = to_lower(t.source);
                std::string sc = to_lower(station_code(t.source));
                src_match = (sn.find(src) != std::string::npos || src == sc || src_idx >= 0);
            }
            if (!dst.empty()) {
                std::string dn = to_lower(t.destination);
                std::string dc = to_lower(station_code(t.destination));
                dst_match = (dn.find(dst) != std::string::npos || dst == dc || dst_idx >= 0);
            }
            if (!src.empty() && !dst.empty() && src_idx >= 0 && dst_idx >= 0 && src_idx >= dst_idx) {
                continue;
            }
            if (!src_match || !dst_match) continue;

            int64_t eff_start = -1, eff_end = -1;
            if (stop_count >= 2 && (src_idx >= 0 || dst_idx >= 0)) {
                int64_t cand_start = src_idx >= 0 ? static_cast<int64_t>(src_idx) : 0;
                int64_t cand_end = dst_idx >= 0 ? static_cast<int64_t>(dst_idx) : (stop_count - 1);
                if (cand_start < cand_end) {
                    eff_start = cand_start;
                    eff_end = cand_end;
                }
            }
            arr.push_back(enrich_train_locked(t, jdate, eff_start, eff_end));
        }
        Json res = Json::object();
        res["trains"] = std::move(arr);
        res["journey_date"] = jdate;
        return res;
    }

    Json compute_public_stats_locked() const {
        std::string tomorrow = date_offset_iso(1);
        int64_t available_tomorrow = 0;
        std::map<std::string, int64_t> conf_tomorrow;
        int64_t conf = 0, rac = 0, wait = 0, canc = 0;
        for (const auto& b : bookings_) {
            if (b.status == "Confirmed") {
                ++conf;
                if (b.journey_date == tomorrow) {
                    conf_tomorrow[make_wl_key(b.train_id, tomorrow, b.travel_class)]++;
                }
            } else if (b.status == "RAC") {
                ++rac;
            } else if (b.status == "Waiting") {
                ++wait;
            } else if (b.status == "Cancelled") {
                ++canc;
            }
        }
        for (const auto& t : trains_) {
            for (const auto& c : t.classes) {
                int64_t used = conf_tomorrow[make_wl_key(t.id, tomorrow, c.code)];
                available_tomorrow += std::max<int64_t>(0, c.capacity - used);
            }
        }
        int64_t passenger_count = 0;
        for (const auto& u : users_) {
            if (u.role == "passenger") ++passenger_count;
        }
        Json o = Json::object();
        o["total_trains"] = static_cast<int64_t>(trains_.size());
        o["total_passengers"] = passenger_count;
        o["total_reservations"] = conf + rac + wait;
        o["total_bookings"] = static_cast<int64_t>(bookings_.size());
        o["confirmed_bookings"] = conf;
        o["rac_passengers"] = rac;
        o["waiting_passengers"] = wait;
        o["cancelled_bookings"] = canc;
        o["available_seats"] = available_tomorrow;
        o["available_seats_date"] = tomorrow;
        o["priority_pending"] = static_cast<int64_t>(priority_q_.size());
        o["pnr_hash_map_size"] = static_cast<int64_t>(pnr_hash_map_.size());
        o["pnr_hash_map_buckets"] = static_cast<int64_t>(pnr_hash_map_.bucket_count());
        return o;
    }

    void rebuild_structures_locked() {
        train_lists_.clear();
        rac_queues_.clear();
        wl_queues_.clear();
        priority_q_.clear();
        pnr_hash_map_.clear();

        for (const auto& t : trains_) {
            get_ll_locked(t.id);
            get_route_locked(t.id);
        }

        // Deterministic chronological order preserves FIFO waitlist and RAC order on restart
        std::vector<size_t> order;
        order.reserve(bookings_.size());
        for (size_t i = 0; i < bookings_.size(); ++i) order.push_back(i);
        std::sort(order.begin(), order.end(), [&](size_t ia, size_t ib) {
            const auto& a = bookings_[ia];
            const auto& b = bookings_[ib];
            if (a.created_at != b.created_at) return a.created_at < b.created_at;
            return a.id < b.id;
        });

        // Track confirmed seat uniqueness per (train_id, journey_date, travel_class) considering segments
        std::map<std::string, std::vector<std::tuple<int64_t, int64_t, int64_t>>> alloc_by_key;
        for (size_t idx : order) {
            auto& b = bookings_[idx];
            if (b.group_pnr.empty()) b.group_pnr = b.pnr;
            if (b.passenger_index <= 0) b.passenger_index = 1;
            if (b.gender.empty()) b.gender = "Not Specified";
            if (b.berth_preference.empty()) b.berth_preference = "No Preference";

            const Train* t = find_train_locked(b.train_id);
            auto rit = train_routes_.find(b.train_id);
            int64_t route_last_idx = (rit != train_routes_.end() && rit->second && rit->second->size() >= 2)
                ? static_cast<int64_t>(rit->second->size() - 1) : 1;
            if (b.boarding_station.empty() && t) b.boarding_station = t->source;
            if (b.destination_station.empty() && t) b.destination_station = t->destination;
            if (b.destination_index <= b.boarding_index) {
                b.boarding_index = 0;
                b.destination_index = route_last_idx;
            }

            if (b.status == "Confirmed") {
                std::string key = make_wl_key(b.train_id, b.journey_date, b.travel_class);
                const TravelClassSpec* cls = t ? t->find_class(b.travel_class) : nullptr;
                int64_t cap = cls ? cls->capacity : (t ? t->total_seats : 12);
                auto& allocs = alloc_by_key[key];
                std::set<int64_t> blocked;
                for (const auto& al : allocs) {
                    if (segments_overlap(b.boarding_index, b.destination_index, std::get<1>(al), std::get<2>(al))) {
                        blocked.insert(std::get<0>(al));
                    }
                }
                if (b.seat_number <= 0 || blocked.count(b.seat_number)) {
                    int64_t fixed = allocate_seat_for_preference_locked(blocked, cap, b.travel_class, b.berth_preference);
                    if (fixed > 0) {
                        b.seat_number = fixed;
                    } else {
                        b.status = "Waiting";
                        b.seat_number = 0;
                        b.berth_type = "";
                    }
                }
                if (b.status == "Confirmed") {
                    allocs.emplace_back(b.seat_number, b.boarding_index, b.destination_index);
                    if (b.berth_type.empty()) b.berth_type = berth_type_for_seat(b.seat_number, b.travel_class);
                }
            }

            structures::PassengerRecord r;
            r.passenger_id = b.id;
            r.pnr = b.pnr;
            r.passenger_name = b.passenger_name;
            r.passenger_age = b.passenger_age;
            r.seat_number = b.seat_number;
            r.waiting_number = (b.status == "RAC") ? b.rac_position : b.waiting_position;
            r.train_id = b.train_id;
            r.journey_date = b.journey_date;
            r.travel_class = b.travel_class;
            r.boarding_station = b.boarding_station;
            r.destination_station = b.destination_station;
            r.boarding_index = b.boarding_index;
            r.destination_index = b.destination_index;
            r.berth_type = b.berth_type;
            r.status = b.status;
            r.created_at = b.created_at;

            if (b.status == "Confirmed") {
                get_ll_locked(b.train_id).insert(r);
            } else if (b.status == "RAC") {
                int64_t rpos = get_rac_queue_locked(b.train_id, b.journey_date, b.travel_class).enqueue(r);
                b.rac_position = rpos;
                b.waiting_position = 0;
            } else if (b.status == "Waiting") {
                int64_t pos = get_wl_queue_locked(b.train_id, b.journey_date, b.travel_class).enqueue(r);
                b.waiting_position = pos;
                b.rac_position = 0;
            }
            update_pnr_hash_entry_locked(b);
        }

        // Deterministic FIFO tie-break reconstruction for Binary Max-Heap Priority Queue
        std::vector<PriorityReq> pending_pq;
        for (const auto& p : priority_reqs_) {
            if (p.status == "Pending") pending_pq.push_back(p);
        }
        std::sort(pending_pq.begin(), pending_pq.end(), [](const PriorityReq& a, const PriorityReq& b) {
            if (a.request_timestamp != b.request_timestamp) return a.request_timestamp < b.request_timestamp;
            return a.id < b.id;
        });
        for (const auto& p : pending_pq) {
            structures::PriorityItem it;
            it.id = p.id;
            it.user_id = p.user_id;
            it.train_id = p.train_id;
            it.journey_date = p.journey_date;
            it.passenger_name = p.passenger_name;
            it.priority = p.priority;
            it.reason = p.reason;
            it.request_timestamp = p.request_timestamp;
            it.status = p.status;
            it.pnr = p.pnr;
            it.travel_class = p.travel_class;
            it.boarding_station = p.boarding_station;
            it.destination_station = p.destination_station;
            it.booking_status_at_request = p.booking_status_at_request;
            it.admin_verified = p.admin_verified;
            priority_q_.insert(it);
        }
    }

    void seed_routes_locked() {
        train_routes_.clear();
        auto add_stop = [&](int64_t tid, const char* id, const char* name, const char* code, const char* arr, const char* dep, int64_t dist) {
            get_route_locked(tid).insert_tail({id, name, code, arr, dep, dist});
        };

        // 1: Mumbai Rajdhani
        add_stop(1, "ST-MMCT", "Mumbai Central", "MMCT", "--:--", "17:00", 0);
        add_stop(1, "ST-ST", "Surat", "ST", "19:45", "19:50", 263);
        add_stop(1, "ST-BRC", "Vadodara", "BRC", "21:20", "21:30", 393);
        add_stop(1, "ST-KOTA", "Kota", "KOTA", "03:15", "03:25", 920);
        add_stop(1, "ST-NDLS", "New Delhi", "NDLS", "08:32", "--:--", 1384);

        // 2: Bhopal Shatabdi
        add_stop(2, "ST-NDLS", "New Delhi", "NDLS", "--:--", "06:00", 0);
        add_stop(2, "ST-AGC", "Agra Cantt", "AGC", "07:50", "07:55", 195);
        add_stop(2, "ST-VGLJ", "Jhansi", "VGLJ", "10:40", "10:48", 411);
        add_stop(2, "ST-BPL", "Bhopal", "BPL", "14:25", "--:--", 701);

        // 3: Karnataka Express
        add_stop(3, "ST-SBC", "Bengaluru", "SBC", "--:--", "19:20", 0);
        add_stop(3, "ST-NGP", "Nagpur", "NGP", "17:30", "17:40", 1310);
        add_stop(3, "ST-BPL", "Bhopal", "BPL", "23:45", "23:55", 1700);
        add_stop(3, "ST-NDLS", "New Delhi", "NDLS", "09:00", "--:--", 2406);

        // 4: Bengaluru Rajdhani
        add_stop(4, "ST-SBC", "Bengaluru", "SBC", "--:--", "20:00", 0);
        add_stop(4, "ST-HYB", "Hyderabad", "HYB", "06:30", "06:45", 620);
        add_stop(4, "ST-NGP", "Nagpur", "NGP", "15:10", "15:20", 1120);
        add_stop(4, "ST-NDLS", "New Delhi", "NDLS", "05:30", "--:--", 2365);

        // 5: Howrah Rajdhani
        add_stop(5, "ST-HWH", "Kolkata", "HWH", "--:--", "16:50", 0);
        add_stop(5, "ST-GAYA", "Gaya", "GAYA", "22:30", "22:35", 458);
        add_stop(5, "ST-CNB", "Kanpur Central", "CNB", "04:40", "04:50", 1010);
        add_stop(5, "ST-NDLS", "New Delhi", "NDLS", "10:05", "--:--", 1451);

        // 6: Coromandel Express
        add_stop(6, "ST-MAS", "Chennai Central", "MAS", "--:--", "07:00", 0);
        add_stop(6, "ST-BZA", "Vijayawada", "BZA", "13:15", "13:30", 430);
        add_stop(6, "ST-VSKP", "Visakhapatnam", "VSKP", "19:45", "20:05", 780);
        add_stop(6, "ST-HWH", "Kolkata", "HWH", "10:40", "--:--", 1662);

        // 7: New Delhi - Mumbai Rajdhani
        add_stop(7, "ST-NDLS", "New Delhi", "NDLS", "--:--", "16:55", 0);
        add_stop(7, "ST-KOTA", "Kota", "KOTA", "21:30", "21:40", 464);
        add_stop(7, "ST-BRC", "Vadodara", "BRC", "03:45", "03:55", 991);
        add_stop(7, "ST-MMCT", "Mumbai Central", "MMCT", "08:35", "--:--", 1384);

        // 8: Bhopal - New Delhi Shatabdi
        add_stop(8, "ST-BPL", "Bhopal", "BPL", "--:--", "15:15", 0);
        add_stop(8, "ST-VGLJ", "Jhansi", "VGLJ", "18:35", "18:45", 290);
        add_stop(8, "ST-AGC", "Agra Cantt", "AGC", "21:15", "21:20", 506);
        add_stop(8, "ST-NDLS", "New Delhi", "NDLS", "23:40", "--:--", 701);

        // 9: Mumbai - Ahmedabad Shatabdi
        add_stop(9, "ST-MMCT", "Mumbai Central", "MMCT", "--:--", "06:20", 0);
        add_stop(9, "ST-ST", "Surat", "ST", "09:10", "09:15", 263);
        add_stop(9, "ST-BRC", "Vadodara", "BRC", "10:45", "10:50", 393);
        add_stop(9, "ST-ADI", "Ahmedabad", "ADI", "12:45", "--:--", 491);

        // 10: Deccan Queen
        add_stop(10, "ST-MMCT", "Mumbai Central", "MMCT", "--:--", "17:10", 0);
        add_stop(10, "ST-LNL", "Lonavala", "LNL", "19:05", "19:08", 128);
        add_stop(10, "ST-PUNE", "Pune", "PUNE", "20:25", "--:--", 192);

        // 11: South Corridor Express (EXACT example route from spec: Hyderabad → Vijayawada → Chennai → Bengaluru)
        add_stop(11, "ST-HYB", "Hyderabad", "HYB", "--:--", "07:00", 0);
        add_stop(11, "ST-BZA", "Vijayawada", "BZA", "12:10", "12:25", 320);
        add_stop(11, "ST-MAS", "Chennai Central", "MAS", "19:00", "19:20", 755);
        add_stop(11, "ST-SBC", "Bengaluru", "SBC", "01:15", "--:--", 1110);

        // 12: Jaipur Superfast Express
        add_stop(12, "ST-MMCT", "Mumbai Central", "MMCT", "--:--", "19:05", 0);
        add_stop(12, "ST-ST", "Surat", "ST", "22:30", "22:35", 263);
        add_stop(12, "ST-KOTA", "Kota", "KOTA", "07:10", "07:20", 920);
        add_stop(12, "ST-JP", "Jaipur", "JP", "11:45", "--:--", 1158);

        seed_extended_routes_locked();
    }

    void seed_extended_route_for_train_locked(int64_t tid, const std::string& train_number) {
        auto add_stop = [&](const char* id, const char* name, const char* code, const char* arr, const char* dep, int64_t dist) {
            get_route_locked(tid).insert_tail({id, name, code, arr, dep, dist});
        };
        if (train_number == "12423") {
            add_stop("ST-NDLS", "New Delhi", "NDLS", "--:--", "16:20", 0);
            add_stop("ST-LKO", "Lucknow", "LKO", "22:45", "22:55", 512);
            add_stop("ST-PNBE", "Patna", "PNBE", "06:35", "06:45", 1042);
            add_stop("ST-NJP", "New Jalpaiguri", "NJP", "14:55", "15:10", 1510);
            add_stop("ST-GHY", "Guwahati", "GHY", "22:35", "22:55", 1922);
            add_stop("ST-DBRG", "Dibrugarh", "DBRG", "07:00", "--:--", 2436);
        } else if (train_number == "12801") {
            add_stop("ST-PURI", "Puri", "PURI", "--:--", "21:55", 0);
            add_stop("ST-BBS", "Bhubaneswar", "BBS", "23:00", "23:10", 63);
            add_stop("ST-TATA", "Tatanagar", "TATA", "06:25", "06:35", 464);
            add_stop("ST-GAYA", "Gaya", "GAYA", "13:35", "13:40", 856);
            add_stop("ST-PRYJ", "Prayagraj", "PRYJ", "19:20", "19:25", 1221);
            add_stop("ST-NDLS", "New Delhi", "NDLS", "04:00", "--:--", 1854);
        } else if (train_number == "12859") {
            add_stop("ST-MMCT", "Mumbai Central", "MMCT", "--:--", "06:00", 0);
            add_stop("ST-PUNE", "Pune", "PUNE", "09:20", "09:25", 192);
            add_stop("ST-NGP", "Nagpur", "NGP", "21:15", "21:25", 837);
            add_stop("ST-R", "Raipur", "R", "02:30", "02:40", 1138);
            add_stop("ST-HWH", "Kolkata", "HWH", "12:30", "--:--", 1968);
        } else if (train_number == "12011") {
            add_stop("ST-NDLS", "New Delhi", "NDLS", "--:--", "07:40", 0);
            add_stop("ST-UMB", "Ambala Cantt", "UMB", "10:15", "10:20", 198);
            add_stop("ST-CDG", "Chandigarh", "CDG", "11:05", "11:10", 243);
            add_stop("ST-KLK", "Kalka", "KLK", "11:45", "--:--", 268);
        } else if (train_number == "22439") {
            add_stop("ST-NDLS", "New Delhi", "NDLS", "--:--", "06:00", 0);
            add_stop("ST-UMB", "Ambala Cantt", "UMB", "08:10", "08:12", 198);
            add_stop("ST-LDH", "Ludhiana", "LDH", "09:19", "09:21", 312);
            add_stop("ST-JAT", "Jammu Tawi", "JAT", "12:38", "12:40", 577);
            add_stop("ST-SVDK", "Katra", "SVDK", "14:00", "--:--", 655);
        } else if (train_number == "12429") {
            add_stop("ST-NDLS", "New Delhi", "NDLS", "--:--", "20:50", 0);
            add_stop("ST-CNB", "Kanpur Central", "CNB", "02:15", "02:20", 440);
            add_stop("ST-LKO", "Lucknow", "LKO", "03:45", "--:--", 512);
        } else if (train_number == "22436") {
            add_stop("ST-NDLS", "New Delhi", "NDLS", "--:--", "06:00", 0);
            add_stop("ST-CNB", "Kanpur Central", "CNB", "10:08", "10:10", 440);
            add_stop("ST-PRYJ", "Prayagraj", "PRYJ", "12:08", "12:10", 635);
            add_stop("ST-BSB", "Varanasi", "BSB", "14:00", "--:--", 759);
        } else if (train_number == "12051") {
            add_stop("ST-MMCT", "Mumbai Central", "MMCT", "--:--", "05:10", 0);
            add_stop("ST-RN", "Ratnagiri", "RN", "10:15", "10:20", 361);
            add_stop("ST-MAO", "Madgaon (Goa)", "MAO", "14:10", "--:--", 581);
        } else if (train_number == "12461") {
            add_stop("ST-NDLS", "New Delhi", "NDLS", "--:--", "21:20", 0);
            add_stop("ST-JP", "Jaipur", "JP", "02:15", "02:25", 308);
            add_stop("ST-AII", "Ajmer", "AII", "04:40", "04:45", 443);
            add_stop("ST-JU", "Jodhpur", "JU", "08:05", "--:--", 622);
        } else if (train_number == "12625") {
            add_stop("ST-TVC", "Thiruvananthapuram", "TVC", "--:--", "12:30", 0);
            add_stop("ST-ERS", "Ernakulam", "ERS", "16:40", "16:45", 220);
            add_stop("ST-CBE", "Coimbatore", "CBE", "20:25", "20:30", 412);
            add_stop("ST-BZA", "Vijayawada", "BZA", "10:40", "10:50", 1280);
            add_stop("ST-NGP", "Nagpur", "NGP", "21:00", "21:10", 1938);
            add_stop("ST-NDLS", "New Delhi", "NDLS", "13:15", "--:--", 3032);
        } else if (train_number == "12007") {
            add_stop("ST-MAS", "Chennai Central", "MAS", "--:--", "06:00", 0);
            add_stop("ST-KPD", "Katpadi", "KPD", "07:40", "07:42", 130);
            add_stop("ST-SBC", "Bengaluru", "SBC", "10:45", "10:50", 362);
            add_stop("ST-MYS", "Mysuru", "MYS", "13:00", "--:--", 500);
        } else if (train_number == "20833") {
            add_stop("ST-HYB", "Hyderabad", "HYB", "--:--", "05:05", 0);
            add_stop("ST-WL", "Warangal", "WL", "06:50", "06:52", 142);
            add_stop("ST-BZA", "Vijayawada", "BZA", "09:20", "09:25", 348);
            add_stop("ST-RJY", "Rajahmundry", "RJY", "11:25", "11:27", 498);
            add_stop("ST-VSKP", "Visakhapatnam", "VSKP", "13:35", "--:--", 699);
        }
    }

    std::vector<Train> extended_default_trains() const {
        return {
            {13, "12423", "Dibrugarh Rajdhani Express", "New Delhi", "Dibrugarh", "16:20", "07:00", "38h 40m", 16, 2890, true,
                {{"SL", "Sleeper Class", 6, 1140}, {"3A", "AC 3-Tier", 6, 2890}, {"2A", "AC 2-Tier", 2, 3980}, {"1A", "AC First Class", 2, 5890}}},
            {14, "12801", "Purushottam Express", "Puri", "New Delhi", "21:55", "04:00", "30h 05m", 14, 1840, false,
                {{"SL", "Sleeper Class", 6, 760}, {"3A", "AC 3-Tier", 4, 1840}, {"2A", "AC 2-Tier", 2, 2610}, {"1A", "AC First Class", 2, 3950}}},
            {15, "12859", "Gitanjali Express", "Mumbai Central", "Kolkata", "06:00", "12:30", "30h 30m", 16, 1980, true,
                {{"SL", "Sleeper Class", 6, 820}, {"3A", "AC 3-Tier", 6, 1980}, {"2A", "AC 2-Tier", 2, 2790}, {"1A", "AC First Class", 2, 4280}}},
            {16, "12011", "Kalka Shatabdi Express", "New Delhi", "Kalka", "07:40", "11:45", "4h 05m", 14, 890, false,
                {{"SL", "Sleeper Class", 6, 380}, {"3A", "AC 3-Tier", 4, 890}, {"2A", "AC 2-Tier", 2, 1290}, {"1A", "AC First Class", 2, 1890}}},
            {17, "22439", "Katra Vande Bharat Express", "New Delhi", "Katra", "06:00", "14:00", "8h 00m", 16, 1650, true,
                {{"SL", "Sleeper Class", 6, 720}, {"3A", "AC 3-Tier", 6, 1650}, {"2A", "AC 2-Tier", 2, 2320}, {"1A", "AC First Class", 2, 3190}}},
            {18, "12429", "Lucknow AC Superfast", "New Delhi", "Lucknow", "20:50", "03:45", "6h 55m", 14, 1180, false,
                {{"SL", "Sleeper Class", 6, 480}, {"3A", "AC 3-Tier", 4, 1180}, {"2A", "AC 2-Tier", 2, 1690}, {"1A", "AC First Class", 2, 2540}}},
            {19, "22436", "Varanasi Vande Bharat Express", "New Delhi", "Varanasi", "06:00", "14:00", "8h 00m", 16, 1780, true,
                {{"SL", "Sleeper Class", 6, 790}, {"3A", "AC 3-Tier", 6, 1780}, {"2A", "AC 2-Tier", 2, 2490}, {"1A", "AC First Class", 2, 3390}}},
            {20, "12051", "Konkan Jan Shatabdi Express", "Mumbai Central", "Madgaon (Goa)", "05:10", "14:10", "9h 00m", 16, 1240, true,
                {{"SL", "Sleeper Class", 6, 510}, {"3A", "AC 3-Tier", 6, 1240}, {"2A", "AC 2-Tier", 2, 1760}, {"1A", "AC First Class", 2, 2650}}},
            {21, "12461", "Mandore Express", "New Delhi", "Jodhpur", "21:20", "08:05", "10h 45m", 14, 1320, false,
                {{"SL", "Sleeper Class", 6, 540}, {"3A", "AC 3-Tier", 4, 1320}, {"2A", "AC 2-Tier", 2, 1890}, {"1A", "AC First Class", 2, 2890}}},
            {22, "12625", "Kerala Express", "Thiruvananthapuram", "New Delhi", "12:30", "13:15", "48h 45m", 16, 2580, true,
                {{"SL", "Sleeper Class", 6, 1080}, {"3A", "AC 3-Tier", 6, 2580}, {"2A", "AC 2-Tier", 2, 3620}, {"1A", "AC First Class", 2, 5480}}},
            {23, "12007", "Mysuru Shatabdi Express", "Chennai Central", "Mysuru", "06:00", "13:00", "7h 00m", 14, 1140, false,
                {{"SL", "Sleeper Class", 6, 460}, {"3A", "AC 3-Tier", 4, 1140}, {"2A", "AC 2-Tier", 2, 1620}, {"1A", "AC First Class", 2, 2410}}},
            {24, "20833", "Visakhapatnam Vande Bharat", "Hyderabad", "Visakhapatnam", "05:05", "13:35", "8h 30m", 16, 1690, true,
                {{"SL", "Sleeper Class", 6, 740}, {"3A", "AC 3-Tier", 6, 1690}, {"2A", "AC 2-Tier", 2, 2380}, {"1A", "AC First Class", 2, 3290}}},
        };
    }

    void seed_extended_routes_locked() {
        for (const auto& t : extended_default_trains()) {
            seed_extended_route_for_train_locked(t.id, t.train_number);
        }
    }

    bool merge_missing_pan_india_trains_locked() {
        bool changed = false;
        for (auto t : extended_default_trains()) {
            bool exists = false;
            for (const auto& existing : trains_) {
                if (existing.train_number == t.train_number) { exists = true; break; }
            }
            if (!exists) {
                t.id = next_train_id_++;
                trains_.push_back(t);
                seed_extended_route_for_train_locked(t.id, t.train_number);
                changed = true;
            }
        }
        return changed;
    }

    void seed_defaults_locked() {
        trains_ = {
            {1, "12951", "Mumbai Rajdhani Express", "Mumbai Central", "New Delhi", "17:00", "08:32", "15h 32m", 16, 2450, true,
                {{"SL", "Sleeper Class", 6, 920}, {"3A", "AC 3-Tier", 6, 2450}, {"2A", "AC 2-Tier", 2, 3380}, {"1A", "AC First Class", 2, 4890}}},
            {2, "12002", "Bhopal Shatabdi Express", "New Delhi", "Bhopal", "06:00", "14:25", "8h 25m", 12, 1480, true,
                {{"SL", "Sleeper Class", 4, 640}, {"3A", "AC 3-Tier", 4, 1480}, {"2A", "AC 2-Tier", 2, 2120}, {"1A", "AC First Class", 2, 3150}}},
            {3, "12627", "Karnataka Express", "Bengaluru", "New Delhi", "19:20", "09:00", "37h 40m", 16, 2150, true,
                {{"SL", "Sleeper Class", 6, 860}, {"3A", "AC 3-Tier", 6, 2150}, {"2A", "AC 2-Tier", 2, 2980}, {"1A", "AC First Class", 2, 4650}}},
            {4, "22691", "Bengaluru Rajdhani", "Bengaluru", "New Delhi", "20:00", "05:30", "33h 30m", 16, 2680, false,
                {{"SL", "Sleeper Class", 6, 1020}, {"3A", "AC 3-Tier", 6, 2680}, {"2A", "AC 2-Tier", 2, 3650}, {"1A", "AC First Class", 2, 5420}}},
            {5, "12301", "Howrah Rajdhani Express", "Kolkata", "New Delhi", "16:50", "10:05", "17h 15m", 16, 2390, true,
                {{"SL", "Sleeper Class", 6, 890}, {"3A", "AC 3-Tier", 6, 2390}, {"2A", "AC 2-Tier", 2, 3290}, {"1A", "AC First Class", 2, 4790}}},
            {6, "12840", "Coromandel Express", "Chennai Central", "Kolkata", "07:00", "10:40", "27h 40m", 14, 1690, false,
                {{"SL", "Sleeper Class", 6, 780}, {"3A", "AC 3-Tier", 4, 1690}, {"2A", "AC 2-Tier", 2, 2410}, {"1A", "AC First Class", 2, 3690}}},
            {7, "12952", "New Delhi - Mumbai Rajdhani", "New Delhi", "Mumbai Central", "16:55", "08:35", "15h 40m", 16, 2450, false,
                {{"SL", "Sleeper Class", 6, 920}, {"3A", "AC 3-Tier", 6, 2450}, {"2A", "AC 2-Tier", 2, 3380}, {"1A", "AC First Class", 2, 4890}}},
            {8, "12001", "New Delhi Shatabdi Express", "Bhopal", "New Delhi", "15:15", "23:40", "8h 25m", 12, 1480, false,
                {{"SL", "Sleeper Class", 4, 640}, {"3A", "AC 3-Tier", 4, 1480}, {"2A", "AC 2-Tier", 2, 2120}, {"1A", "AC First Class", 2, 3150}}},
            {9, "12009", "Mumbai - Ahmedabad Shatabdi", "Mumbai Central", "Ahmedabad", "06:20", "12:45", "6h 25m", 14, 1290, false,
                {{"SL", "Sleeper Class", 6, 520}, {"3A", "AC 3-Tier", 4, 1290}, {"2A", "AC 2-Tier", 2, 1840}, {"1A", "AC First Class", 2, 2750}}},
            {10, "12123", "Deccan Queen Express", "Mumbai Central", "Pune", "17:10", "20:25", "3h 15m", 16, 680, true,
                {{"SL", "Sleeper Class", 6, 280}, {"3A", "AC 3-Tier", 6, 680}, {"2A", "AC 2-Tier", 2, 960}, {"1A", "AC First Class", 2, 1480}}},
            {11, "12759", "Southern Corridor Express", "Hyderabad", "Bengaluru", "07:00", "01:15", "18h 15m", 16, 1580, true,
                {{"SL", "Sleeper Class", 6, 680}, {"3A", "AC 3-Tier", 6, 1580}, {"2A", "AC 2-Tier", 2, 2240}, {"1A", "AC First Class", 2, 3380}}},
            {12, "12955", "Jaipur Superfast Express", "Mumbai Central", "Jaipur", "19:05", "11:45", "16h 40m", 14, 1520, false,
                {{"SL", "Sleeper Class", 6, 620}, {"3A", "AC 3-Tier", 4, 1520}, {"2A", "AC 2-Tier", 2, 2180}, {"1A", "AC First Class", 2, 3290}}},
        };
        for (const auto& t : extended_default_trains()) {
            trains_.push_back(t);
        }
        next_train_id_ = 25;
        seed_routes_locked();

        users_.clear();
        bookings_.clear();
        priority_reqs_.clear();
        cancellations_.clear();
        activities_.clear();
        notifications_.clear();
        payments_.clear();
        next_user_id_ = 1;
        next_booking_id_ = 1;
        next_priority_id_ = 1;
        next_cancellation_id_ = 1;
        next_activity_id_ = 1;
        next_notification_id_ = 1;

        ensure_admin_from_env_locked();
        save_locked();
    }

    void save_locked() const {
        Json root = Json::object();
        root["schema_version"] = 3;
        root["next_user_id"] = next_user_id_;
        root["next_train_id"] = next_train_id_;
        root["next_booking_id"] = next_booking_id_;
        root["next_priority_id"] = next_priority_id_;
        root["next_cancellation_id"] = next_cancellation_id_;
        root["next_activity_id"] = next_activity_id_;
        root["next_notification_id"] = next_notification_id_;

        // Persistent collections (mirrored directly into MongoDB when mongocxx is enabled)
        Json uarr = Json::array();
        for (const auto& u : users_) uarr.push_back(u.to_storage_json());
        root["users"] = std::move(uarr);

        Json sarr = Json::array();
        for (const auto& kv : station_dir_) {
            Json s = Json::object();
            s["station_id"] = kv.second.station_id;
            s["name"] = kv.first;
            s["code"] = kv.second.code;
            s["city"] = kv.second.city;
            s["state"] = kv.second.state;
            sarr.push_back(std::move(s));
        }
        root["stations"] = std::move(sarr);

        Json tarr = Json::array();
        for (const auto& t : trains_) {
            Json tj = t.to_storage_json();
            auto rit = train_routes_.find(t.id);
            tj["route"] = (rit != train_routes_.end() && rit->second) ? rit->second->traverse_json() : Json::array();
            tarr.push_back(std::move(tj));
        }
        root["trains"] = std::move(tarr);

        Json barr = Json::array();
        Json seat_inv_arr = Json::array();
        Json rac_arr = Json::array();
        Json wl_arr = Json::array();
        for (const auto& b : bookings_) {
            barr.push_back(b.to_storage_json());
            if (b.status == "Confirmed" && b.seat_number > 0) {
                Json seat = Json::object();
                seat["key"] = std::to_string(b.train_id) + "|" + b.journey_date + "|" + b.travel_class + "|" +
                              std::to_string(b.seat_number) + "|" + std::to_string(b.boarding_index) + "-" +
                              std::to_string(b.destination_index);
                seat["train_id"] = b.train_id;
                seat["journey_date"] = b.journey_date;
                seat["travel_class"] = b.travel_class;
                seat["seat_number"] = b.seat_number;
                seat["seat_label"] = format_seat_label(b.travel_class, b.seat_number);
                seat["boarding_station"] = b.boarding_station;
                seat["destination_station"] = b.destination_station;
                seat["boarding_index"] = b.boarding_index;
                seat["destination_index"] = b.destination_index;
                seat["pnr"] = b.pnr;
                seat_inv_arr.push_back(std::move(seat));
            } else if (b.status == "RAC") {
                Json rac = Json::object();
                rac["user_id"] = b.user_id;
                rac["train_id"] = b.train_id;
                rac["journey_date"] = b.journey_date;
                rac["travel_class"] = b.travel_class;
                rac["rac_position"] = b.rac_position;
                rac["rac_label"] = "RAC" + std::to_string(b.rac_position);
                rac["pnr"] = b.pnr;
                rac["passenger_name"] = b.passenger_name;
                rac["created_at"] = b.created_at;
                rac_arr.push_back(std::move(rac));
            } else if (b.status == "Waiting") {
                Json wl = Json::object();
                wl["user_id"] = b.user_id;
                wl["train_id"] = b.train_id;
                wl["journey_date"] = b.journey_date;
                wl["travel_class"] = b.travel_class;
                wl["waiting_position"] = b.waiting_position;
                wl["wl_label"] = "WL" + std::to_string(b.waiting_position);
                wl["pnr"] = b.pnr;
                wl["passenger_name"] = b.passenger_name;
                wl["created_at"] = b.created_at;
                wl_arr.push_back(std::move(wl));
            }
        }
        root["bookings"] = std::move(barr);
        root["seat_inventory"] = std::move(seat_inv_arr);
        root["rac_entries"] = std::move(rac_arr);
        root["waiting_lists"] = std::move(wl_arr);

        Json parr = Json::array();
        for (const auto& p : priority_reqs_) parr.push_back(p.to_storage_json());
        root["priority_requests"] = std::move(parr);

        Json narr = Json::array();
        for (const auto& n : notifications_) narr.push_back(n.to_json());
        root["notifications"] = std::move(narr);

        Json carr = Json::array();
        for (const auto& c : cancellations_) carr.push_back(c.to_json());
        root["cancellations"] = std::move(carr);

        Json payarr = Json::array();
        for (const auto& po : payments_) payarr.push_back(po.to_json());
        root["payments"] = std::move(payarr);

        std::set<int64_t> admin_ids;
        for (const auto& u : users_) {
            if (u.role == "admin") admin_ids.insert(u.id);
        }
        Json aarr = Json::array();
        Json admin_logs_arr = Json::array();
        for (const auto& a : activities_) {
            aarr.push_back(a.to_json());
            if (admin_ids.count(a.user_id) || a.action_type.rfind("ADMIN_", 0) == 0 ||
                a.action_type.rfind("TRAIN_", 0) == 0 || a.action_type.rfind("ROUTE_", 0) == 0 ||
                a.action_type.rfind("PRIORITY_APPROVED", 0) == 0 ||
                a.action_type.rfind("PRIORITY_REJECTED", 0) == 0 ||
                a.action_type == "PRIORITY_EXTRACT") {
                Json al = Json::object();
                al["id"] = a.id;
                al["adminId"] = a.user_id;
                al["action"] = a.action_type;
                al["description"] = a.description;
                al["createdAt"] = a.created_at;
                admin_logs_arr.push_back(std::move(al));
            }
        }
        root["activity_log"] = std::move(aarr);
        root["admin_logs"] = std::move(admin_logs_arr);

        if (!mongo_.is_connected()) {
            throw HttpError{503, "Database unavailable: MongoDB is not connected (" + mongo_.status().error_message + ")."};
        }
        try {
            mongo_.save_all(root);
        } catch (const std::exception& ex) {
            throw HttpError{503, std::string("Database write failed: ") + ex.what()};
        }
    }

    void load_or_seed() {
        std::lock_guard<std::mutex> lock(mu_);
        if (!mongo_.is_connected()) {
            throw std::runtime_error("FATAL: MongoDB connection is required and unavailable: " + mongo_.status().error_message);
        }

        Json root;
        if (!mongo_.load_all(root)) {
            seed_defaults_locked();
            rebuild_structures_locked();
            return;
        }

        next_user_id_ = root.get("next_user_id").as_int(1);
        next_train_id_ = root.get("next_train_id").as_int(1);
        next_booking_id_ = root.get("next_booking_id").as_int(1);
        next_priority_id_ = root.get("next_priority_id").as_int(1);
        next_cancellation_id_ = root.get("next_cancellation_id").as_int(1);
        next_activity_id_ = root.get("next_activity_id").as_int(1);
        next_notification_id_ = root.get("next_notification_id").as_int(1);

        users_.clear();
        for (const auto& j : root.get("users").as_array()) {
            std::string phash = trim(j.get("password_hash").as_string());
            if (phash.empty() || phash == "!") continue; // Ignore any invalid placeholder records
            users_.push_back({
                j.get("id").as_int(),
                trim(j.get("name").as_string()),
                to_lower(trim(j.get("email").as_string())),
                trim(j.get("phone").as_string()),
                phash,
                to_lower(trim(j.get("role").as_string_or("passenger"))),
                trim(j.get("created_at").as_string())
            });
        }

        trains_.clear();
        train_routes_.clear();
        for (const auto& j : root.get("trains").as_array()) {
            Train t;
            t.id = j.get("id").as_int();
            t.train_number = j.get("train_number").as_string();
            t.train_name = j.get("train_name").as_string();
            t.source = j.get("source").as_string();
            t.destination = j.get("destination").as_string();
            t.departure_time = j.get("departure_time").as_string();
            t.arrival_time = j.get("arrival_time").as_string();
            t.duration = j.get("duration").as_string_or("10h 00m");
            t.total_seats = j.get("total_seats").as_int(12);
            t.fare = j.get("fare").as_int(1200);
            t.featured = j.get("featured").as_bool(false);
            t.classes = parse_classes_or_default(j, t.total_seats, t.fare);
            trains_.push_back(t);

            auto& route = get_route_locked(t.id);
            for (const auto& st : j.get("route").as_array()) {
                route.insert_tail({
                    st.get("station_id").as_string(),
                    st.get("station_name").as_string(),
                    st.get("station_code").as_string(),
                    st.get("arrival_time").as_string(),
                    st.get("departure_time").as_string(),
                    st.get("distance_km").as_int(0)
                });
            }
        }

        bookings_.clear();
        for (const auto& j : root.get("bookings").as_array()) {
            Booking b;
            b.id = j.get("id").as_int();
            b.pnr = j.get("pnr").as_string();
            b.group_pnr = j.has("group_pnr") && !j.get("group_pnr").is_null()
                ? j.get("group_pnr").as_string()
                : b.pnr;
            b.passenger_index = j.has("passenger_index") ? j.get("passenger_index").as_int(1) : 1;
            b.user_id = j.get("user_id").as_int();
            b.train_id = j.get("train_id").as_int();
            b.passenger_name = j.get("passenger_name").as_string();
            b.passenger_age = j.get("passenger_age").as_int();
            b.gender = j.has("gender") ? j.get("gender").as_string_or("Not Specified") : "Not Specified";
            b.berth_preference = j.has("berth_preference") ? j.get("berth_preference").as_string_or("No Preference") : "No Preference";
            b.berth_type = (j.has("berth_type") && !j.get("berth_type").is_null()) ? j.get("berth_type").as_string() : "";
            b.journey_date = j.get("journey_date").as_string();
            b.travel_class = j.get("travel_class").as_string_or("3A");
            b.boarding_station = j.has("boarding_station") ? j.get("boarding_station").as_string() : "";
            b.destination_station = j.has("destination_station") ? j.get("destination_station").as_string() : "";
            b.boarding_index = j.has("boarding_index") ? j.get("boarding_index").as_int(0) : 0;
            b.destination_index = j.has("destination_index") ? j.get("destination_index").as_int(0) : 0;
            b.distance_km = j.has("distance_km") ? j.get("distance_km").as_int(0) : 0;
            b.fare_paid = j.get("fare_paid").as_int(0);
            b.seat_number = j.get("seat_number").is_null() ? 0 : j.get("seat_number").as_int();
            b.rac_position = (!j.has("rac_position") || j.get("rac_position").is_null()) ? 0 : j.get("rac_position").as_int();
            b.waiting_position = j.get("waiting_position").is_null() ? 0 : j.get("waiting_position").as_int();
            b.status = j.get("status").as_string_or("Confirmed");
            b.payment_status = j.get("payment_status").as_string_or("Simulated");
            b.payment_id = j.get("payment_id").is_null() ? "" : j.get("payment_id").as_string();
            b.order_id = j.get("order_id").is_null() ? "" : j.get("order_id").as_string();
            b.created_at = j.get("created_at").as_string();
            bookings_.push_back(std::move(b));
        }

        payments_.clear();
        if (root.has("payments")) {
            for (const auto& j : root.get("payments").as_array()) {
                PaymentOrder po;
                po.order_id = j.get("order_id").as_string();
                po.user_id = j.get("user_id").as_int();
                po.train_id = j.get("train_id").as_int();
                po.passenger_name = j.get("passenger_name").as_string();
                po.passenger_age = j.get("passenger_age").as_int();
                po.booking_preference = j.has("booking_preference") ? j.get("booking_preference").as_string_or("partial") : "partial";
                if (j.has("passengers") && j.get("passengers").is_array()) {
                    for (const auto& pj : j.get("passengers").as_array()) {
                        po.passengers.push_back({
                            pj.get("name").as_string(),
                            pj.get("age").as_int(),
                            pj.get("gender").as_string_or("Not Specified"),
                            pj.get("berth_preference").as_string_or("No Preference")
                        });
                    }
                }
                if (po.passengers.empty() && !po.passenger_name.empty()) {
                    po.passengers.push_back({po.passenger_name, po.passenger_age, "Not Specified", "No Preference"});
                }
                po.journey_date = j.get("journey_date").as_string();
                po.travel_class = j.get("travel_class").as_string_or("3A");
                po.amount_inr = j.get("amount_inr").as_int(0);
                po.amount_paise = j.get("amount_paise").as_int(0);
                po.currency = j.get("currency").as_string_or("INR");
                po.provider = j.get("provider").as_string_or("simulated");
                po.status = j.get("status").as_string_or("created");
                po.payment_id = j.get("payment_id").is_null() ? "" : j.get("payment_id").as_string();
                po.booking_pnr = j.get("booking_pnr").is_null() ? "" : j.get("booking_pnr").as_string();
                po.created_at = j.get("created_at").as_string();
                po.paid_at = j.get("paid_at").is_null() ? "" : j.get("paid_at").as_string();
                payments_.push_back(std::move(po));
            }
        }

        priority_reqs_.clear();
        for (const auto& j : root.get("priority_requests").as_array()) {
            PriorityReq pr;
            pr.id = j.get("id").as_int();
            pr.user_id = j.get("user_id").as_int();
            pr.train_id = j.get("train_id").is_null() ? 0 : j.get("train_id").as_int();
            pr.journey_date = j.get("journey_date").as_string_or(date_offset_iso(1));
            pr.passenger_name = j.get("passenger_name").as_string();
            pr.priority = static_cast<int>(j.get("priority").as_int(1));
            pr.reason = j.get("reason").as_string();
            pr.request_timestamp = j.get("request_timestamp").as_string();
            pr.status = j.get("status").as_string_or("Pending");
            pr.outcome_note = (j.has("outcome_note") && !j.get("outcome_note").is_null()) ? j.get("outcome_note").as_string() : "";
            pr.pnr = (j.has("pnr") && !j.get("pnr").is_null()) ? j.get("pnr").as_string() : "";
            pr.travel_class = (j.has("travel_class") && !j.get("travel_class").is_null()) ? j.get("travel_class").as_string() : "";
            pr.boarding_station = (j.has("boarding_station") && !j.get("boarding_station").is_null()) ? j.get("boarding_station").as_string() : "";
            pr.destination_station = (j.has("destination_station") && !j.get("destination_station").is_null()) ? j.get("destination_station").as_string() : "";
            pr.booking_status_at_request = (j.has("booking_status_at_request") && !j.get("booking_status_at_request").is_null()) ? j.get("booking_status_at_request").as_string() : "";
            pr.admin_verified = j.has("admin_verified") ? j.get("admin_verified").as_bool(false) : false;
            priority_reqs_.push_back(std::move(pr));
        }

        cancellations_.clear();
        for (const auto& j : root.get("cancellations").as_array()) {
            cancellations_.push_back({
                j.get("id").as_int(),
                j.get("pnr").as_string(),
                j.get("train_id").as_int(),
                j.get("user_id").as_int(),
                j.get("journey_date").as_string(),
                j.get("travel_class").as_string_or("3A"),
                j.get("freed_seat").is_null() ? 0 : j.get("freed_seat").as_int(),
                j.get("promoted_pnr").is_null() ? "" : j.get("promoted_pnr").as_string(),
                (!j.has("promoted_wl_to_rac_pnr") || j.get("promoted_wl_to_rac_pnr").is_null()) ? "" : j.get("promoted_wl_to_rac_pnr").as_string(),
                j.get("cancelled_at").as_string()
            });
        }

        activities_.clear();
        for (const auto& j : root.get("activity_log").as_array()) {
            activities_.push_back({
                j.get("id").as_int(),
                j.get("user_id").as_int(),
                j.get("action_type").as_string(),
                j.get("structure_used").as_string(),
                j.get("description").as_string(),
                j.get("created_at").as_string()
            });
        }

        notifications_.clear();
        if (root.has("notifications")) {
            for (const auto& j : root.get("notifications").as_array()) {
                notifications_.push_back({
                    j.get("id").as_int(),
                    j.get("user_id").as_int(),
                    j.get("type").as_string_or("system"),
                    j.get("title").as_string(),
                    j.get("message").as_string(),
                    j.get("pnr").is_null() ? "" : j.get("pnr").as_string(),
                    j.get("read").as_bool(false),
                    j.get("created_at").as_string()
                });
            }
        }

        bool dirty = false;
        if (trains_.empty()) {
            seed_defaults_locked();
        } else {
            if (merge_missing_pan_india_trains_locked()) dirty = true;
            if (ensure_admin_from_env_locked()) dirty = true;
            if (dirty) save_locked();
        }
        rebuild_structures_locked();
    }

    bool ensure_admin_from_env_locked() {
        for (const auto& u : users_) {
            if (u.role == "admin") return false;
        }

        const char* env_email = std::getenv("ADMIN_EMAIL");
        const char* env_admin_pass = std::getenv("ADMIN_PASSWORD");
        if (!env_email || !env_admin_pass) {
            throw std::runtime_error("FATAL: No administrator exists in MongoDB and ADMIN_EMAIL / ADMIN_PASSWORD are not set.");
        }
        std::string email = to_lower(trim(env_email));
        std::string pass = trim(env_admin_pass);
        if (!is_valid_email(email)) {
            throw std::runtime_error("FATAL: ADMIN_EMAIL is not a valid email address.");
        }
        if (pass.size() < 8) {
            throw std::runtime_error("FATAL: ADMIN_PASSWORD must be at least 8 characters long.");
        }
        for (const auto& u : users_) {
            if (u.email == email) {
                throw std::runtime_error("FATAL: ADMIN_EMAIL (" + email + ") is already registered as a non-admin account.");
            }
        }

        const char* env_name = std::getenv("ADMIN_NAME");
        std::string name = (env_name && std::strlen(env_name) > 0)
            ? trim(env_name)
            : "RailConnect Operations Admin";

        User admin;
        admin.id = next_user_id_++;
        admin.name = name;
        admin.email = email;
        admin.phone = "9000000000";
        admin.password_hash = crypto::hash_password(pass);
        admin.role = "admin";
        admin.created_at = iso_now();
        users_.push_back(std::move(admin));
        log_activity_locked(next_user_id_ - 1, "ADMIN_INIT", "Account",
                            "Initialized administrator account from server environment (" + email + ")");
        std::cout << "[auth] Initialized genuine administrator account in MongoDB: " << email << std::endl;
        return true;
    }
};

} // namespace rc