-- Paper Trading Bot — SQLite Schema
-- All timestamps stored as ISO-8601 text (UTC): "YYYY-MM-DDTHH:MM:SS.mmmZ"
-- Schema version: 1

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA synchronous = NORMAL;

-- ---------------------------------------------------------------------------
-- schema_migrations: track applied migrations
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS schema_migrations (
  version     INTEGER PRIMARY KEY,
  applied_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- ---------------------------------------------------------------------------
-- candles: every 1m candle received (live) or recovered (REST) or warmup
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS candles (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  symbol      TEXT    NOT NULL,
  interval    TEXT    NOT NULL,
  candle_time TEXT    NOT NULL,  -- open time, ISO-8601
  open        REAL    NOT NULL,
  high        REAL    NOT NULL,
  low         REAL    NOT NULL,
  close       REAL    NOT NULL,
  volume      REAL    NOT NULL,
  source      TEXT    NOT NULL DEFAULT 'live',  -- 'live' | 'recovered' | 'warmup'
  received_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (symbol, interval, candle_time)
);
CREATE INDEX IF NOT EXISTS idx_candles_symbol_interval_time
  ON candles (symbol, interval, candle_time DESC);

-- ---------------------------------------------------------------------------
-- strategy_signals: one row per unique signal; idempotent on UNIQUE key
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS strategy_signals (
  signal_id        TEXT    PRIMARY KEY,  -- UUID v4
  symbol           TEXT    NOT NULL,
  strategy         TEXT    NOT NULL,
  timeframe        TEXT    NOT NULL,
  signal_time      TEXT    NOT NULL,  -- when the signal was generated (ISO-8601)
  candle_time      TEXT    NOT NULL,  -- the triggering candle's open time
  side             TEXT    NOT NULL,  -- 'long' | 'short'
  setup_type       TEXT    NOT NULL,  -- e.g. 'sweep' | 'microReject' | 'both'
  limit_price      REAL    NOT NULL,
  tp_price         REAL,
  sl_price         REAL,
  expiry_time      TEXT,              -- ISO-8601
  expiry_bar       INTEGER,
  -- HTF snapshot
  htf_ema          REAL,
  htf_adx          REAL,
  htf_dist_pct     REAL,
  -- MTF snapshot
  mtf_rsi          REAL,
  mtf_ema          REAL,
  -- LTF snapshot
  ltf_atr_pct      REAL,
  upper_wick_pct   REAL,
  near_recent_high_pct REAL,
  recent_high      REAL,
  prev_swing_high  REAL,
  -- raw meta
  meta_json        TEXT,  -- JSON string of signal.meta
  created_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (symbol, strategy, candle_time, setup_type)
);
CREATE INDEX IF NOT EXISTS idx_signals_symbol_strategy_time
  ON strategy_signals (symbol, strategy, signal_time DESC);

-- ---------------------------------------------------------------------------
-- paper_orders: one master order per signal
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS paper_orders (
  order_id               TEXT    PRIMARY KEY,  -- UUID v4
  signal_id              TEXT    NOT NULL REFERENCES strategy_signals (signal_id),
  symbol                 TEXT    NOT NULL,
  side                   TEXT    NOT NULL,  -- 'long' | 'short'
  type                   TEXT    NOT NULL DEFAULT 'limit',
  limit_price            REAL    NOT NULL,
  status                 TEXT    NOT NULL DEFAULT 'pending',
  -- status: pending | touched | filled | partially_filled
  --         expired | cancelled | rejected | invalidated | execution_uncertain
  created_at             TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at             TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at             TEXT,
  touched_at             TEXT,
  filled_at              TEXT,
  cancelled_at           TEXT,
  cancel_reason          TEXT,
  fill_model_used        TEXT    NOT NULL DEFAULT 'optimistic',  -- 'optimistic' | 'conservative'
  limit_fill_buffer_pct  REAL    NOT NULL DEFAULT 0,
  quantity               REAL    NOT NULL DEFAULT 1,
  filled_quantity        REAL    NOT NULL DEFAULT 0,
  average_fill_price     REAL,
  maker_fee_rate         REAL,
  taker_fee_rate         REAL,
  interrupted            INTEGER NOT NULL DEFAULT 0,  -- BOOLEAN: 1 = yes
  UNIQUE (signal_id)  -- one master order per signal
);
CREATE INDEX IF NOT EXISTS idx_orders_status
  ON paper_orders (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_signal
  ON paper_orders (signal_id);

-- ---------------------------------------------------------------------------
-- fill_model_results: parallel fill simulation for each buffer level
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fill_model_results (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id         TEXT    NOT NULL REFERENCES paper_orders (order_id),
  model_key        TEXT    NOT NULL,  -- 'buffer_0' | 'buffer_0005' | 'buffer_010' | 'buffer_015' | 'buffer_020'
  buffer_pct       REAL    NOT NULL,
  -- touch tracking
  touched          INTEGER NOT NULL DEFAULT 0,  -- BOOLEAN
  touch_time       TEXT,
  touch_price      REAL,
  bars_to_touch    INTEGER,
  -- fill tracking
  filled           INTEGER NOT NULL DEFAULT 0,  -- BOOLEAN
  fill_time        TEXT,
  fill_price       REAL,
  bars_to_fill     INTEGER,
  -- outcome (populated when order lifecycle ends for this model)
  exit_price       REAL,
  exit_time        TEXT,
  exit_reason      TEXT,  -- 'tp' | 'sl' | 'max-hold' | 'no-follow-through' | 'expired' | 'interrupted'
  gross_pnl        REAL,
  net_pnl          REAL,
  fees             REAL,
  mae_pct          REAL,  -- max adverse excursion % since fill
  mfe_pct          REAL,  -- max favorable excursion % since fill
  -- what-if analytics: if touched but NOT filled, what would have happened?
  post_touch_mfe_pct   REAL,
  post_touch_mae_pct   REAL,
  post_touch_exit_type TEXT,
  created_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (order_id, model_key)
);
CREATE INDEX IF NOT EXISTS idx_fill_model_order
  ON fill_model_results (order_id);

-- ---------------------------------------------------------------------------
-- paper_trades: one closed trade per signal (primary fill model only)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS paper_trades (
  trade_id         TEXT    PRIMARY KEY,  -- UUID v4
  signal_id        TEXT    NOT NULL REFERENCES strategy_signals (signal_id),
  entry_order_id   TEXT    NOT NULL REFERENCES paper_orders (order_id),
  symbol           TEXT    NOT NULL,
  side             TEXT    NOT NULL,
  model_key        TEXT    NOT NULL DEFAULT 'buffer_0',
  entry_time       TEXT    NOT NULL,
  exit_time        TEXT,
  entry_price      REAL    NOT NULL,
  exit_price       REAL,
  quantity         REAL    NOT NULL DEFAULT 1,
  gross_pnl        REAL,
  net_pnl          REAL,
  fees             REAL,
  slippage         REAL    NOT NULL DEFAULT 0,
  exit_reason      TEXT,  -- 'tp' | 'sl' | 'max-hold' | 'no-follow-through' | 'interrupted'
  bars_held        INTEGER,
  mae_pct          REAL,
  mfe_pct          REAL,
  max_adverse_excursion_pct   REAL,
  max_favorable_excursion_pct REAL,
  status           TEXT    NOT NULL DEFAULT 'open',
  -- status: 'open' | 'closed' | 'interrupted' | 'execution_uncertain'
  created_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_trades_status
  ON paper_trades (status, entry_time DESC);
CREATE INDEX IF NOT EXISTS idx_trades_signal
  ON paper_trades (signal_id);

-- ---------------------------------------------------------------------------
-- bot_state: single-row process state (upsert on id = 1)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS bot_state (
  id                  INTEGER PRIMARY KEY DEFAULT 1,
  status              TEXT    NOT NULL DEFAULT 'stopped',
  -- status: 'running' | 'paused' | 'killed' | 'recovering' | 'stopped'
  last_candle_at      TEXT,   -- ISO-8601, last processed candle time
  last_candle_symbol  TEXT,
  last_candle_interval TEXT,
  open_order_id       TEXT,   -- active pending/touched order if any
  open_trade_id       TEXT,   -- active open trade if any
  kill_reason         TEXT,
  config_json         TEXT,   -- JSON snapshot of startup config
  started_at          TEXT,
  updated_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (id = 1)  -- enforce single row
);
INSERT OR IGNORE INTO bot_state (id) VALUES (1);

-- ---------------------------------------------------------------------------
-- bot_events: structured event log
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS bot_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  event_type  TEXT    NOT NULL,
  -- start | stop | restart | ws_connect | ws_disconnect | ws_reconnect
  -- gap_detected | gap_recovered | gap_unrecoverable
  -- kill_switch_triggered | kill_switch_cleared
  -- order_created | order_touched | order_filled | order_expired | order_cancelled | order_uncertain
  -- trade_closed | trade_interrupted | trade_uncertain
  -- daily_report_sent | backup_completed | backup_failed
  -- alert_sent | alert_failed
  severity    TEXT    NOT NULL DEFAULT 'info',  -- 'debug' | 'info' | 'warn' | 'error' | 'critical'
  message     TEXT    NOT NULL,
  meta_json   TEXT,   -- arbitrary structured data
  occurred_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_events_type_time
  ON bot_events (event_type, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_events_severity_time
  ON bot_events (severity, occurred_at DESC);

-- ---------------------------------------------------------------------------
-- health_checks: heartbeat every ~60s
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS health_checks (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  status              TEXT    NOT NULL,  -- 'healthy' | 'degraded' | 'critical'
  ws_connected        INTEGER NOT NULL DEFAULT 0,  -- BOOLEAN
  db_responsive       INTEGER NOT NULL DEFAULT 0,  -- BOOLEAN
  last_candle_age_s   REAL,   -- seconds since last candle received
  pending_orders_count INTEGER NOT NULL DEFAULT 0,
  cpu_pct             REAL,
  mem_mb              REAL,
  disk_free_mb        REAL,
  notes               TEXT,
  checked_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_health_checks_time
  ON health_checks (checked_at DESC);

-- Prune old health checks (keep ~7 days at 1/min = ~10080 rows; enforced in app)

-- ---------------------------------------------------------------------------
-- data_gaps: every detected gap in market data
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS data_gaps (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  symbol                TEXT    NOT NULL,
  interval              TEXT    NOT NULL,
  gap_start             TEXT    NOT NULL,  -- ISO-8601, first missing candle time
  gap_end               TEXT    NOT NULL,  -- ISO-8601, last missing candle time
  missing_bars          INTEGER NOT NULL,
  gap_type              TEXT    NOT NULL,
  -- 'minor_gap' | 'recoverable_gap' | 'unrecoverable_gap' | 'execution_gap' | 'critical_gap'
  recovered             INTEGER NOT NULL DEFAULT 0,  -- BOOLEAN
  recovery_source       TEXT,   -- 'rest_api' | null
  recovered_bars        INTEGER NOT NULL DEFAULT 0,
  affected_orders_json  TEXT,   -- JSON array of order_ids active during gap
  affected_trades_json  TEXT,   -- JSON array of trade_ids active during gap
  notes                 TEXT,
  detected_at           TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  resolved_at           TEXT
);
CREATE INDEX IF NOT EXISTS idx_gaps_symbol_time
  ON data_gaps (symbol, gap_start DESC);

-- ---------------------------------------------------------------------------
-- daily_reports: one row per calendar day (UTC)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS daily_reports (
  id                        INTEGER PRIMARY KEY AUTOINCREMENT,
  report_date               TEXT    NOT NULL UNIQUE,  -- 'YYYY-MM-DD' UTC
  -- uptime / data quality
  uptime_pct                REAL,
  expected_candles          INTEGER,
  received_candles          INTEGER,
  candle_completeness_pct   REAL,
  gaps_detected             INTEGER NOT NULL DEFAULT 0,
  gaps_recovered            INTEGER NOT NULL DEFAULT 0,
  gaps_unrecoverable        INTEGER NOT NULL DEFAULT 0,
  -- signal / order summary
  signals_generated         INTEGER NOT NULL DEFAULT 0,
  orders_created            INTEGER NOT NULL DEFAULT 0,
  orders_touched            INTEGER NOT NULL DEFAULT 0,
  orders_filled             INTEGER NOT NULL DEFAULT 0,
  orders_expired            INTEGER NOT NULL DEFAULT 0,
  fill_rate_on_signals      REAL,   -- filled / signals
  fill_rate_on_touched      REAL,   -- filled / touched
  avg_time_to_touch_s       REAL,
  avg_time_to_fill_s        REAL,
  -- trade summary (primary model)
  trades_closed             INTEGER NOT NULL DEFAULT 0,
  trades_uncertain          INTEGER NOT NULL DEFAULT 0,
  net_pnl                   REAL,
  gross_pnl                 REAL,
  fees                      REAL,
  win_rate_pct              REAL,
  profit_factor             REAL,
  avg_trade_pct             REAL,
  tp_exits                  INTEGER NOT NULL DEFAULT 0,
  sl_exits                  INTEGER NOT NULL DEFAULT 0,
  max_hold_exits            INTEGER NOT NULL DEFAULT 0,
  no_follow_through_exits   INTEGER NOT NULL DEFAULT 0,
  -- fill model comparison JSON:
  -- { buffer_0: { filled, fillRate, netPnl }, buffer_0005: {...}, ... }
  fill_models_json          TEXT,
  -- validity
  is_valid_for_stats        INTEGER NOT NULL DEFAULT 1,  -- BOOLEAN
  invalid_reason            TEXT,
  generated_at              TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
