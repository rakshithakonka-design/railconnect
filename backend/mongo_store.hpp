#pragma once

#include <cstdlib>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

#include "json.hpp"

#ifndef RAILCONNECT_USE_MONGODB
#error "RailConnect strictly requires the official MongoDB C++ driver (mongocxx / bsoncxx). Build via CMake with RAILCONNECT_USE_MONGODB=1."
#endif

#include <bsoncxx/builder/basic/array.hpp>
#include <bsoncxx/builder/basic/document.hpp>
#include <bsoncxx/builder/basic/kvp.hpp>
#include <bsoncxx/json.hpp>
#include <bsoncxx/types.hpp>
#include <mongocxx/client.hpp>
#include <mongocxx/client_session.hpp>
#include <mongocxx/database.hpp>
#include <mongocxx/exception/exception.hpp>
#include <mongocxx/instance.hpp>
#include <mongocxx/options/index.hpp>
#include <mongocxx/options/replace.hpp>
#include <mongocxx/options/transaction.hpp>
#include <mongocxx/uri.hpp>

namespace rc {

struct MongoStatus {
    bool compiled = true;
    bool connected = false;
    bool transactions_supported = false;
    bool mongodb_required = true;
    std::string provider = "mongodb-disconnected";
    std::string driver = "mongocxx";
    std::string database_name;
    std::string error_message;
    std::string detail;
    std::vector<std::string> collections = {
        "users",
        "trains",
        "stations",
        "bookings",
        "waiting_lists",
        "priority_requests",
        "notifications",
        "cancellations",
        "payments",
        "admin_logs",
        "activity_log",
        "meta",
        "rac_entries",
        "seat_inventory",
    };

    Json to_json() const {
        Json o = Json::object();
        o["mongodb_driver_compiled"] = compiled;
        o["connected"] = connected;
        o["transactions_supported"] = transactions_supported;
        o["mongodb_required"] = mongodb_required;
        o["provider"] = provider;
        o["driver"] = driver;
        o["database"] = database_name;
        o["error"] = error_message.empty() ? Json(nullptr) : Json(error_message);
        o["message"] = detail;
        Json cols = Json::array();
        for (const auto& c : collections) cols.push_back(c);
        o["collections"] = std::move(cols);
        return o;
    }
};

// Strict MongoDB database layer backed exclusively by the official mongocxx / bsoncxx C++ driver.
// Manages all 14 RailConnectDB collections with unique/compound indexes, JSON schema validators,
// document-level updates, and automatic replica-set transactions. No fallback modes exist.
class MongoStore {
public:
    MongoStore() = default;

    bool connect_from_env() {
        status_.compiled = true;
        status_.driver = "mongocxx";
        status_.mongodb_required = true;

        const char* env_uri = std::getenv("MONGODB_URI");
        const char* env_db = std::getenv("MONGODB_DB");
        std::string uri_str = env_uri ? env_uri : "";
        std::string db_str = env_db ? env_db : "";

        if (uri_str.empty()) {
            status_.connected = false;
            status_.provider = "mongodb-unconfigured";
            status_.error_message = "MONGODB_URI environment variable is required and not set.";
            status_.detail = "Set MONGODB_URI (e.g. mongodb://127.0.0.1:27017) in environment configuration.";
            std::cerr << "[mongodb] ERROR: " << status_.error_message << std::endl;
            return false;
        }
        if (db_str.empty()) {
            status_.connected = false;
            status_.provider = "mongodb-unconfigured";
            status_.error_message = "MONGODB_DB environment variable is required and not set.";
            status_.detail = "Set MONGODB_DB (e.g. RailConnectDB) in environment configuration.";
            std::cerr << "[mongodb] ERROR: " << status_.error_message << std::endl;
            return false;
        }

        db_name_ = db_str;
        status_.database_name = db_name_;

        try {
            // Exactly one mongocxx::instance per process lifetime
            static mongocxx::instance instance{};
            mongocxx::uri uri{uri_str};

            client_ = mongocxx::client{uri};
            db_ = client_[db_name_];

            // Verify live server reachability with a ping command
            bsoncxx::builder::basic::document ping_cmd;
            ping_cmd.append(bsoncxx::builder::basic::kvp("ping", 1));
            db_.run_command(ping_cmd.view());

            // Detect replica set / Atlas support for multi-document transactions
            status_.transactions_supported = detect_transaction_support_();

            ensure_collections_and_validators_();
            ensure_indexes_();

            status_.connected = true;
            status_.provider = "mongodb";
            status_.error_message.clear();
            status_.detail = status_.transactions_supported
                ? "Connected to MongoDB via official mongocxx C++ driver (transactions & schema validation enabled)."
                : "Connected to MongoDB via official mongocxx C++ driver (standalone server mode; schema validation enabled).";
            std::cout << "[mongodb] SUCCESS: Connected to database '" << db_name_
                      << "' via official mongocxx C++ driver"
                      << (status_.transactions_supported ? " (transactions enabled)." : " (standalone mode).")
                      << std::endl;
            return true;
        } catch (const mongocxx::exception& ex) {
            status_.connected = false;
            status_.transactions_supported = false;
            status_.provider = "mongodb-disconnected";
            status_.error_message = ex.what();
            status_.detail = "Failed to connect to MongoDB. Verify mongod is running and MONGODB_URI is valid.";
            std::cerr << "[mongodb] ERROR: Connection failed: " << ex.what() << std::endl;
            return false;
        } catch (const std::exception& ex) {
            status_.connected = false;
            status_.transactions_supported = false;
            status_.provider = "mongodb-disconnected";
            status_.error_message = ex.what();
            status_.detail = "Unexpected MongoDB initialization error.";
            std::cerr << "[mongodb] ERROR: Initialization failed: " << ex.what() << std::endl;
            return false;
        }
    }

    // Performs a real live ping against MongoDB.
    MongoStatus check_live_status() {
        try {
            if (!client_) {
                status_.connected = false;
                status_.provider = "mongodb-disconnected";
                return status_;
            }
            bsoncxx::builder::basic::document ping_cmd;
            ping_cmd.append(bsoncxx::builder::basic::kvp("ping", 1));
            db_.run_command(ping_cmd.view());
            status_.connected = true;
            status_.provider = "mongodb";
            status_.error_message.clear();
        } catch (const std::exception& ex) {
            status_.connected = false;
            status_.transactions_supported = false;
            status_.provider = "mongodb-disconnected";
            status_.error_message = ex.what();
            status_.detail = "MongoDB ping failed. Database is unreachable.";
        }
        return status_;
    }

    bool is_connected() const { return status_.connected; }
    const MongoStatus& status() const { return status_; }
    const std::string& database_name() const { return db_name_; }

    // Document-level incremental upsert for targeted single-record updates.
    void upsert_document(const std::string& collection_name, const std::string& key_field, const Json& doc) {
        if (!status_.connected) {
            throw std::runtime_error("MongoDB is not connected: " + status_.error_message);
        }
        try {
            Json copy = doc;
            bsoncxx::builder::basic::document filter;
            if (!key_field.empty() && copy.has(key_field)) {
                const Json& kv = copy.get(key_field);
                if (kv.is_string()) {
                    copy["_id"] = kv.as_string();
                    filter.append(bsoncxx::builder::basic::kvp("_id", kv.as_string()));
                } else if (kv.is_int()) {
                    copy["_id"] = kv.as_int();
                    filter.append(bsoncxx::builder::basic::kvp("_id", kv.as_int()));
                }
            }
            mongocxx::options::replace upsert_opt;
            upsert_opt.upsert(true);
            if (copy.has("_id")) {
                db_[collection_name].replace_one(filter.view(), bsoncxx::from_json(copy.dump()), upsert_opt);
            } else {
                db_[collection_name].insert_one(bsoncxx::from_json(copy.dump()));
            }
        } catch (const mongocxx::exception& ex) {
            throw std::runtime_error(std::string("MongoDB document upsert failed: ") + ex.what());
        }
    }

    // Document-level incremental delete.
    void delete_document(const std::string& collection_name, const Json& id_val) {
        if (!status_.connected) {
            throw std::runtime_error("MongoDB is not connected: " + status_.error_message);
        }
        try {
            bsoncxx::builder::basic::document filter;
            if (id_val.is_string()) filter.append(bsoncxx::builder::basic::kvp("_id", id_val.as_string()));
            else if (id_val.is_int()) filter.append(bsoncxx::builder::basic::kvp("_id", id_val.as_int()));
            else return;
            db_[collection_name].delete_one(filter.view());
        } catch (const mongocxx::exception& ex) {
            throw std::runtime_error(std::string("MongoDB document delete failed: ") + ex.what());
        }
    }

    // Loads all 14 RailConnectDB collections into a unified Json snapshot matching store schema v3.
    // Returns false if the database is empty (no meta counters document yet).
    // Throws std::runtime_error on any MongoDB failure.
    bool load_all(Json& out_root) {
        if (!status_.connected) {
            throw std::runtime_error("MongoDB is not connected: " + status_.error_message);
        }
        try {
            out_root = Json::object();

            auto meta_doc = db_["meta"].find_one(
                bsoncxx::builder::basic::make_document(
                    bsoncxx::builder::basic::kvp("_id", "counters")));
            if (!meta_doc) {
                return false;
            }

            Json meta_json;
            std::string err;
            if (!Json::parse(bsoncxx::to_json(meta_doc->view()), meta_json, err)) {
                throw std::runtime_error("Failed to parse MongoDB meta document: " + err);
            }

            out_root["schema_version"] = meta_json.get("schema_version").as_int(3);
            out_root["next_user_id"] = meta_json.get("next_user_id").as_int(1);
            out_root["next_train_id"] = meta_json.get("next_train_id").as_int(1);
            out_root["next_booking_id"] = meta_json.get("next_booking_id").as_int(1);
            out_root["next_priority_id"] = meta_json.get("next_priority_id").as_int(1);
            out_root["next_cancellation_id"] = meta_json.get("next_cancellation_id").as_int(1);
            out_root["next_activity_id"] = meta_json.get("next_activity_id").as_int(1);
            out_root["next_notification_id"] = meta_json.get("next_notification_id").as_int(1);

            const std::vector<std::string> col_names = {
                "users",
                "stations",
                "trains",
                "bookings",
                "waiting_lists",
                "rac_entries",
                "seat_inventory",
                "priority_requests",
                "notifications",
                "admin_logs",
                "cancellations",
                "payments",
                "activity_log",
            };

            for (const auto& cname : col_names) {
                Json arr = Json::array();
                auto cursor = db_[cname].find({});
                for (auto&& doc : cursor) {
                    Json item;
                    std::string perr;
                    if (Json::parse(bsoncxx::to_json(doc), item, perr) && item.is_object()) {
                        arr.push_back(std::move(item));
                    }
                }
                out_root[cname] = std::move(arr);
            }
            return true;
        } catch (const mongocxx::exception& ex) {
            throw std::runtime_error(std::string("MongoDB read failed: ") + ex.what());
        }
    }

    // Persists the complete logical state across all 14 RailConnectDB collections.
    // Uses a MongoDB multi-document transaction automatically on replica sets / Atlas.
    // Throws std::runtime_error if MongoDB is disconnected or any write fails.
    void save_all(const Json& root) {
        if (!status_.connected) {
            throw std::runtime_error("MongoDB is not connected: " + status_.error_message);
        }
        try {
            if (status_.transactions_supported) {
                auto session = client_.start_session();
                session.start_transaction();
                try {
                    persist_snapshot_(root, &session);
                    session.commit_transaction();
                } catch (...) {
                    try {
                        session.abort_transaction();
                    } catch (...) {
                        // preserve original exception
                    }
                    throw;
                }
            } else {
                persist_snapshot_(root, nullptr);
            }
        } catch (const mongocxx::exception& ex) {
            throw std::runtime_error(std::string("MongoDB write failed: ") + ex.what());
        }
    }

private:
    std::string db_name_;
    MongoStatus status_;
    mongocxx::client client_{};
    mongocxx::database db_{};

    bool detect_transaction_support_() {
        try {
            bsoncxx::builder::basic::document hello_cmd;
            hello_cmd.append(bsoncxx::builder::basic::kvp("hello", 1));
            auto reply = db_.run_command(hello_cmd.view());
            auto v = reply.view();
            if (v["setName"]) return true;
            if (v["msg"] && std::string(v["msg"].get_string().value) == "isdbgrid") return true;
            return false;
        } catch (...) {
            return false;
        }
    }

    void apply_validator_(const char* col_name, const std::string& json_schema) {
        try {
            bsoncxx::builder::basic::document cmd;
            cmd.append(bsoncxx::builder::basic::kvp("collMod", col_name));
            cmd.append(bsoncxx::builder::basic::kvp("validator", bsoncxx::from_json(json_schema)));
            cmd.append(bsoncxx::builder::basic::kvp("validationLevel", "moderate"));
            db_.run_command(cmd.view());
        } catch (const mongocxx::exception&) {
            try {
                bsoncxx::builder::basic::document cmd;
                cmd.append(bsoncxx::builder::basic::kvp("create", col_name));
                cmd.append(bsoncxx::builder::basic::kvp("validator", bsoncxx::from_json(json_schema)));
                cmd.append(bsoncxx::builder::basic::kvp("validationLevel", "moderate"));
                db_.run_command(cmd.view());
            } catch (const mongocxx::exception&) {
                // Ignore duplicate-collection race
            }
        }
    }

    void ensure_collections_and_validators_() {
        apply_validator_("users", R"({
            "$jsonSchema": {
                "bsonType": "object",
                "required": ["id", "name", "email", "role"],
                "properties": {
                    "id": {"bsonType": ["int", "long"]},
                    "email": {"bsonType": "string", "minLength": 5},
                    "role": {"enum": ["passenger", "admin"]}
                }
            }
        })");
        apply_validator_("trains", R"({
            "$jsonSchema": {
                "bsonType": "object",
                "required": ["id", "train_number", "train_name", "source", "destination"],
                "properties": {
                    "id": {"bsonType": ["int", "long"]},
                    "train_number": {"bsonType": "string", "minLength": 1},
                    "total_seats": {"bsonType": ["int", "long"], "minimum": 1}
                }
            }
        })");
        apply_validator_("bookings", R"({
            "$jsonSchema": {
                "bsonType": "object",
                "required": ["pnr", "user_id", "train_id", "journey_date", "travel_class", "status"],
                "properties": {
                    "pnr": {"bsonType": "string", "minLength": 3},
                    "status": {"enum": ["Confirmed", "RAC", "Waiting", "Cancelled"]}
                }
            }
        })");
        apply_validator_("rac_entries", R"({
            "$jsonSchema": {
                "bsonType": "object",
                "required": ["pnr", "train_id", "journey_date", "travel_class", "rac_position"]
            }
        })");
        apply_validator_("waiting_lists", R"({
            "$jsonSchema": {
                "bsonType": "object",
                "required": ["pnr", "train_id", "journey_date", "travel_class", "waiting_position"]
            }
        })");
        apply_validator_("priority_requests", R"({
            "$jsonSchema": {
                "bsonType": "object",
                "required": ["id", "user_id", "priority", "status"],
                "properties": {
                    "priority": {"bsonType": ["int", "long"], "minimum": 1, "maximum": 3},
                    "status": {"enum": ["Pending", "Approved", "Rejected", "Processed"]}
                }
            }
        })");
        apply_validator_("seat_inventory", R"({
            "$jsonSchema": {
                "bsonType": "object",
                "required": ["key", "train_id", "journey_date", "travel_class", "seat_number", "pnr"]
            }
        })");
    }

    void persist_snapshot_(const Json& root, mongocxx::client_session* session) {
        Json meta = Json::object();
        meta["_id"] = "counters";
        meta["schema_version"] = root.get("schema_version").as_int(3);
        meta["next_user_id"] = root.get("next_user_id").as_int(1);
        meta["next_train_id"] = root.get("next_train_id").as_int(1);
        meta["next_booking_id"] = root.get("next_booking_id").as_int(1);
        meta["next_priority_id"] = root.get("next_priority_id").as_int(1);
        meta["next_cancellation_id"] = root.get("next_cancellation_id").as_int(1);
        meta["next_activity_id"] = root.get("next_activity_id").as_int(1);
        meta["next_notification_id"] = root.get("next_notification_id").as_int(1);

        mongocxx::options::replace upsert_opt;
        upsert_opt.upsert(true);
        auto meta_filter = bsoncxx::builder::basic::make_document(
            bsoncxx::builder::basic::kvp("_id", "counters"));
        if (session) {
            db_["meta"].replace_one(*session, meta_filter.view(), bsoncxx::from_json(meta.dump()), upsert_opt);
        } else {
            db_["meta"].replace_one(meta_filter.view(), bsoncxx::from_json(meta.dump()), upsert_opt);
        }

        sync_collection_("users", root.get("users"), "id", session);
        sync_collection_("stations", root.get("stations"), "station_id", session);
        sync_collection_("trains", root.get("trains"), "id", session);
        sync_collection_("bookings", root.get("bookings"), "pnr", session);
        sync_collection_("waiting_lists", root.get("waiting_lists"), "pnr", session);
        sync_collection_("rac_entries", root.get("rac_entries"), "pnr", session);
        sync_collection_("seat_inventory", root.get("seat_inventory"), "key", session);
        sync_collection_("priority_requests", root.get("priority_requests"), "id", session);
        sync_collection_("notifications", root.get("notifications"), "id", session);
        sync_collection_("admin_logs", root.get("admin_logs"), "id", session);
        sync_collection_("cancellations", root.get("cancellations"), "id", session);
        sync_collection_("payments", root.get("payments"), "order_id", session);
        sync_collection_("activity_log", root.get("activity_log"), "id", session);
    }

    void ensure_indexes_() {
        mongocxx::options::index uniq;
        uniq.unique(true);

        auto try_index = [&](const char* col, const char* field, bool is_unique) {
            try {
                bsoncxx::builder::basic::document keys;
                keys.append(bsoncxx::builder::basic::kvp(std::string(field), 1));
                if (is_unique) db_[col].create_index(keys.view(), uniq);
                else db_[col].create_index(keys.view());
            } catch (const mongocxx::exception&) {}
        };

        auto try_compound_index = [&](const char* col, const std::vector<const char*>& fields, bool is_unique = false) {
            try {
                bsoncxx::builder::basic::document keys;
                for (const char* f : fields) keys.append(bsoncxx::builder::basic::kvp(std::string(f), 1));
                if (is_unique) db_[col].create_index(keys.view(), uniq);
                else db_[col].create_index(keys.view());
            } catch (const mongocxx::exception&) {}
        };

        // 1. users
        try_index("users", "email", true);
        try_index("users", "id", true);
        try_index("users", "role", false);

        // 2. trains
        try_index("trains", "train_number", true);
        try_index("trains", "id", true);

        // 3. stations
        try_index("stations", "station_id", true);
        try_index("stations", "code", false);

        // 4. bookings
        try_index("bookings", "pnr", true);
        try_index("bookings", "group_pnr", false);
        try_index("bookings", "user_id", false);
        try_compound_index("bookings", {"train_id", "journey_date", "travel_class", "status"});

        // 5. waiting_lists
        try_index("waiting_lists", "pnr", true);
        try_compound_index("waiting_lists", {"train_id", "journey_date", "travel_class", "waiting_position"});

        // 6. rac_entries
        try_index("rac_entries", "pnr", true);
        try_compound_index("rac_entries", {"train_id", "journey_date", "travel_class", "rac_position"});

        // 7. seat_inventory (segment-aware unique seat allocations)
        try_index("seat_inventory", "key", true);
        try_compound_index("seat_inventory", {"train_id", "journey_date", "travel_class", "seat_number"});

        // 8. priority_requests
        try_index("priority_requests", "id", true);
        try_compound_index("priority_requests", {"user_id", "train_id", "journey_date", "status"});

        // 9. notifications
        try_index("notifications", "id", true);
        try_compound_index("notifications", {"user_id", "read"});

        // 10. admin_logs
        try_index("admin_logs", "id", true);
        try_index("admin_logs", "adminId", false);
        try_index("admin_logs", "action", false);

        // 11-13. supporting collections
        try_index("payments", "order_id", true);
        try_index("cancellations", "id", true);
        try_index("activity_log", "id", true);
        try_index("activity_log", "user_id", false);
    }

    void sync_collection_(const char* col_name, const Json& arr, const char* key_field,
                          mongocxx::client_session* session) {
        auto col = db_[col_name];
        bsoncxx::builder::basic::array active_ids;
        mongocxx::options::replace upsert_opt;
        upsert_opt.upsert(true);

        if (arr.is_array()) {
            for (const auto& item : arr.as_array()) {
                if (!item.is_object()) continue;
                Json copy = item;
                bsoncxx::builder::basic::document filter;
                if (key_field && copy.has(key_field)) {
                    const Json& kv = copy.get(key_field);
                    if (kv.is_string()) {
                        std::string s = kv.as_string();
                        copy["_id"] = s;
                        filter.append(bsoncxx::builder::basic::kvp("_id", s));
                        active_ids.append(s);
                    } else if (kv.is_int()) {
                        int64_t n = kv.as_int();
                        copy["_id"] = n;
                        filter.append(bsoncxx::builder::basic::kvp("_id", n));
                        active_ids.append(n);
                    }
                }
                if (copy.has("_id")) {
                    if (session) {
                        col.replace_one(*session, filter.view(), bsoncxx::from_json(copy.dump()), upsert_opt);
                    } else {
                        col.replace_one(filter.view(), bsoncxx::from_json(copy.dump()), upsert_opt);
                    }
                } else {
                    if (session) {
                        col.insert_one(*session, bsoncxx::from_json(copy.dump()));
                    } else {
                        col.insert_one(bsoncxx::from_json(copy.dump()));
                    }
                }
            }
        }

        bsoncxx::builder::basic::document nin_doc;
        nin_doc.append(bsoncxx::builder::basic::kvp("$nin", active_ids.view()));
        bsoncxx::builder::basic::document del_filter;
        del_filter.append(bsoncxx::builder::basic::kvp("_id", nin_doc.view()));
        if (session) {
            col.delete_many(*session, del_filter.view());
        } else {
            col.delete_many(del_filter.view());
        }
    }
};

} // namespace rc
