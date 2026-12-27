CREATE TABLE locations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    accuracy INTEGER,
    altitude INTEGER,
    speed INTEGER,
    bearing REAL,
    battery INTEGER,
    battery_status INTEGER,
    timestamp INTEGER NOT NULL,
    endpoint TEXT,
    sent INTEGER NOT NULL DEFAULT 0,
    note TEXT,
    created_at INTEGER NOT NULL,
    time_zone TEXT
);
CREATE TABLE queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    location_id INTEGER NOT NULL,
    payload TEXT NOT NULL,
    retry_count INTEGER DEFAULT 0,
    last_error TEXT,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (location_id) REFERENCES locations(id) ON DELETE CASCADE
);
CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
CREATE TABLE geofences (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    radius REAL NOT NULL,
    enabled INTEGER DEFAULT 1,
    pause_tracking INTEGER DEFAULT 1,
    pause_on_wifi INTEGER DEFAULT 0,
    pause_on_motionless INTEGER DEFAULT 0,
    motionless_timeout_minutes INTEGER DEFAULT 10,
    heartbeat_enabled INTEGER DEFAULT 0,
    heartbeat_interval_minutes INTEGER DEFAULT 15,
    notify_enter INTEGER DEFAULT 0,
    notify_exit INTEGER DEFAULT 0,
    created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tracking_profiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    interval_ms INTEGER NOT NULL,
    min_update_distance REAL NOT NULL,
    sync_interval_seconds INTEGER NOT NULL,
    priority INTEGER NOT NULL DEFAULT 0,
    condition_type TEXT NOT NULL,
    speed_threshold REAL,
    wifi_ssid TEXT,
    bluetooth_address TEXT,
    bluetooth_name TEXT,
    deactivation_delay_seconds INTEGER NOT NULL DEFAULT 30,
    activation_delay_seconds INTEGER NOT NULL DEFAULT 0,
    accuracy_threshold REAL,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS trip_boundary_overrides (
    before_timestamp INTEGER NOT NULL,
    after_timestamp INTEGER NOT NULL,
    action INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (before_timestamp, after_timestamp)
);
CREATE TABLE IF NOT EXISTS transitions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS places (id INTEGER PRIMARY KEY CHECK (id = 1), list TEXT NOT NULL);
CREATE TABLE colota_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    account TEXT NOT NULL,
    device TEXT NOT NULL,
    key_check TEXT NOT NULL,
    registered INTEGER NOT NULL,
    takeover INTEGER NOT NULL,
    seen_id INTEGER NOT NULL,
    base_id INTEGER NOT NULL,
    uploaded_at INTEGER,
    failure TEXT,
    failure_status INTEGER,
    restore_id TEXT
);
CREATE TABLE colota_days (
    day INTEGER PRIMARY KEY,
    series TEXT NOT NULL,
    upload_base INTEGER NOT NULL,
    dirty INTEGER NOT NULL,
    over INTEGER NOT NULL,
    edits INTEGER NOT NULL,
    refused TEXT,
    refused_at INTEGER,
    not_before INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE colota_blocks (
    hash TEXT PRIMARY KEY,
    day INTEGER NOT NULL,
    series TEXT NOT NULL,
    first INTEGER NOT NULL,
    last INTEGER NOT NULL,
    count INTEGER NOT NULL,
    kind TEXT NOT NULL,
    replaces TEXT NOT NULL,
    bytes BLOB,
    state INTEGER NOT NULL
);
CREATE TABLE colota_history (id INTEGER PRIMARY KEY, edited INTEGER NOT NULL DEFAULT 0);
CREATE TABLE colota_trash (
    entry TEXT NOT NULL,
    id INTEGER PRIMARY KEY,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    accuracy INTEGER,
    altitude INTEGER,
    speed INTEGER,
    bearing REAL,
    battery INTEGER,
    battery_status INTEGER,
    timestamp INTEGER NOT NULL,
    endpoint TEXT,
    sent INTEGER NOT NULL,
    note TEXT,
    created_at INTEGER NOT NULL,
    time_zone TEXT
);
CREATE TABLE colota_purge (entry TEXT PRIMARY KEY, read INTEGER NOT NULL);
CREATE TABLE colota_purge_days (day INTEGER PRIMARY KEY, points BLOB NOT NULL);
CREATE TABLE colota_places (id INTEGER PRIMARY KEY CHECK (id = 1), version INTEGER NOT NULL, list TEXT, behind INTEGER NOT NULL);
CREATE INDEX idx_colota_blocks_day ON colota_blocks(day, series);
CREATE INDEX idx_colota_trash_entry ON colota_trash(entry);
CREATE INDEX idx_queue_created ON queue(created_at);
CREATE INDEX idx_queue_location ON queue(location_id);
CREATE INDEX idx_locations_timestamp ON locations(timestamp DESC);
CREATE INDEX idx_locations_created ON locations(created_at DESC);
CREATE INDEX idx_geofences_enabled ON geofences(enabled, pause_tracking);
CREATE INDEX IF NOT EXISTS idx_profiles_enabled ON tracking_profiles(enabled, priority DESC);
CREATE INDEX idx_queue_retry ON queue(retry_count);
