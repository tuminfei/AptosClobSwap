CREATE TABLE indexer_state (
    processor_name TEXT PRIMARY KEY,
    last_success_version NUMERIC(20, 0) NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE markets (
    market_id NUMERIC(20, 0) PRIMARY KEY,
    market_address TEXT NOT NULL UNIQUE,
    base_asset TEXT NOT NULL,
    quote_asset TEXT NOT NULL,
    price_scale NUMERIC(20, 0) NOT NULL,
    size_scale NUMERIC(20, 0) NOT NULL,
    tick_size NUMERIC(20, 0) NOT NULL,
    lot_size NUMERIC(20, 0) NOT NULL,
    taker_fee_bps INTEGER NOT NULL,
    creation_version NUMERIC(20, 0) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE orders (
    market_id NUMERIC(20, 0) NOT NULL REFERENCES markets(market_id),
    order_id NUMERIC(39, 0) NOT NULL,
    owner_address TEXT NOT NULL,
    client_order_id TEXT,
    is_bid BOOLEAN NOT NULL,
    price NUMERIC(20, 0) NOT NULL,
    original_size NUMERIC(20, 0) NOT NULL,
    remaining_size NUMERIC(20, 0) NOT NULL,
    time_in_force SMALLINT NOT NULL,
    status TEXT NOT NULL,
    placement_version NUMERIC(20, 0) NOT NULL,
    last_update_version NUMERIC(20, 0) NOT NULL,
    PRIMARY KEY (market_id, order_id)
);

CREATE INDEX orders_owner_open_idx ON orders (owner_address, market_id) WHERE status = 'open';
CREATE UNIQUE INDEX orders_client_id_idx
    ON orders (market_id, owner_address, client_order_id)
    WHERE client_order_id IS NOT NULL AND status = 'open';
CREATE INDEX orders_book_bids_idx ON orders (market_id, price DESC, order_id) WHERE status = 'open' AND is_bid;
CREATE INDEX orders_book_asks_idx ON orders (market_id, price ASC, order_id) WHERE status = 'open' AND NOT is_bid;

CREATE TABLE fills (
    transaction_version NUMERIC(20, 0) NOT NULL,
    event_index INTEGER NOT NULL,
    market_id NUMERIC(20, 0) NOT NULL REFERENCES markets(market_id),
    maker_order_id NUMERIC(39, 0),
    taker_order_id NUMERIC(39, 0),
    maker_address TEXT NOT NULL,
    taker_address TEXT NOT NULL,
    price NUMERIC(20, 0) NOT NULL,
    base_amount NUMERIC(20, 0) NOT NULL,
    quote_amount NUMERIC(20, 0) NOT NULL,
    fee_amount NUMERIC(20, 0) NOT NULL,
    block_time TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (transaction_version, event_index)
);

CREATE INDEX fills_market_time_idx ON fills (market_id, block_time DESC);

CREATE TABLE swaps (
    transaction_version NUMERIC(20, 0) NOT NULL,
    event_index INTEGER NOT NULL,
    market_id NUMERIC(20, 0) NOT NULL REFERENCES markets(market_id),
    order_id NUMERIC(39, 0) NOT NULL,
    user_address TEXT NOT NULL,
    is_buy BOOLEAN NOT NULL,
    is_exact_out BOOLEAN NOT NULL,
    amount_in_requested NUMERIC(20, 0) NOT NULL,
    amount_in_used NUMERIC(20, 0) NOT NULL,
    amount_out NUMERIC(20, 0) NOT NULL,
    fee_amount NUMERIC(20, 0) NOT NULL,
    fill_count INTEGER NOT NULL,
    block_time TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (transaction_version, event_index)
);

CREATE INDEX swaps_market_time_idx ON swaps (market_id, block_time DESC);
CREATE INDEX swaps_user_time_idx ON swaps (user_address, block_time DESC);

CREATE TABLE fees (
    transaction_version NUMERIC(20, 0) NOT NULL,
    event_index INTEGER NOT NULL,
    market_id NUMERIC(20, 0) NOT NULL REFERENCES markets(market_id),
    asset_address TEXT NOT NULL,
    amount NUMERIC(20, 0) NOT NULL,
    taker_address TEXT NOT NULL,
    maker_address TEXT NOT NULL,
    block_time TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (transaction_version, event_index)
);

CREATE TABLE candles_1m (
    market_id NUMERIC(20, 0) NOT NULL REFERENCES markets(market_id),
    bucket_start TIMESTAMPTZ NOT NULL,
    open_price NUMERIC(20, 0) NOT NULL,
    high_price NUMERIC(20, 0) NOT NULL,
    low_price NUMERIC(20, 0) NOT NULL,
    close_price NUMERIC(20, 0) NOT NULL,
    base_volume NUMERIC(39, 0) NOT NULL,
    quote_volume NUMERIC(39, 0) NOT NULL,
    trade_count INTEGER NOT NULL,
    PRIMARY KEY (market_id, bucket_start)
);

CREATE TABLE meme_launches (
    launch_id NUMERIC(20, 0) PRIMARY KEY,
    launch_address TEXT NOT NULL UNIQUE,
    metadata_address TEXT NOT NULL UNIQUE,
    creator_address TEXT NOT NULL,
    template_id NUMERIC(20, 0),
    name TEXT NOT NULL,
    symbol TEXT NOT NULL,
    decimals SMALLINT,
    fixed_supply NUMERIC(20, 0) NOT NULL,
    curve_token_reserve NUMERIC(20, 0) NOT NULL,
    real_apt_reserve NUMERIC(20, 0) NOT NULL,
    virtual_apt_reserve NUMERIC(20, 0) NOT NULL,
    graduation_apt_threshold NUMERIC(20, 0) NOT NULL,
    curve_fee_bps INTEGER,
    creator_fee_share_bps INTEGER,
    protocol_fee_balance NUMERIC(20, 0) NOT NULL DEFAULT 0,
    creator_fee_balance NUMERIC(20, 0) NOT NULL DEFAULT 0,
    status SMALLINT NOT NULL CHECK (status BETWEEN 0 AND 6),
    buy_pause_reason SMALLINT NOT NULL DEFAULT 0,
    clob_market_id NUMERIC(20, 0),
    creation_version NUMERIC(20, 0) NOT NULL,
    last_update_version NUMERIC(20, 0) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX meme_launches_status_created_idx
    ON meme_launches (status, created_at DESC);
CREATE UNIQUE INDEX meme_launches_clob_market_idx
    ON meme_launches (clob_market_id)
    WHERE clob_market_id IS NOT NULL;

CREATE TABLE meme_curve_trades (
    transaction_version NUMERIC(20, 0) NOT NULL,
    event_index INTEGER NOT NULL,
    launch_id NUMERIC(20, 0) NOT NULL REFERENCES meme_launches(launch_id),
    metadata_address TEXT NOT NULL,
    trader_address TEXT NOT NULL,
    is_buy BOOLEAN NOT NULL,
    amount_in NUMERIC(20, 0) NOT NULL,
    amount_out NUMERIC(20, 0) NOT NULL,
    fee_amount NUMERIC(20, 0) NOT NULL,
    token_reserve_after NUMERIC(20, 0) NOT NULL,
    real_apt_reserve_after NUMERIC(20, 0) NOT NULL,
    virtual_apt_reserve NUMERIC(20, 0) NOT NULL,
    block_time TIMESTAMPTZ NOT NULL,
    transaction_hash TEXT,
    PRIMARY KEY (transaction_version, event_index)
);

CREATE INDEX meme_curve_trades_launch_time_idx
    ON meme_curve_trades (launch_id, block_time DESC);
CREATE INDEX meme_curve_trades_trader_time_idx
    ON meme_curve_trades (trader_address, block_time DESC);

CREATE TABLE meme_status_history (
    transaction_version NUMERIC(20, 0) NOT NULL,
    event_index INTEGER NOT NULL,
    launch_id NUMERIC(20, 0) NOT NULL REFERENCES meme_launches(launch_id),
    former_status SMALLINT NOT NULL CHECK (former_status BETWEEN 0 AND 6),
    new_status SMALLINT NOT NULL CHECK (new_status BETWEEN 0 AND 6),
    actor_address TEXT NOT NULL,
    block_time TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (transaction_version, event_index)
);

CREATE INDEX meme_status_history_launch_time_idx
    ON meme_status_history (launch_id, block_time DESC);

CREATE TABLE meme_graduations (
    launch_id NUMERIC(20, 0) PRIMARY KEY REFERENCES meme_launches(launch_id),
    transaction_version NUMERIC(20, 0) NOT NULL,
    event_index INTEGER NOT NULL,
    clob_market_id NUMERIC(20, 0) NOT NULL UNIQUE,
    anchor_price NUMERIC(20, 0) NOT NULL,
    apt_liquidity NUMERIC(20, 0) NOT NULL,
    token_liquidity NUMERIC(20, 0) NOT NULL,
    bid_order_count INTEGER NOT NULL,
    ask_order_count INTEGER NOT NULL,
    graduated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE meme_fee_claims (
    transaction_version NUMERIC(20, 0) NOT NULL,
    event_index INTEGER NOT NULL,
    launch_id NUMERIC(20, 0) NOT NULL REFERENCES meme_launches(launch_id),
    fee_kind TEXT NOT NULL CHECK (fee_kind IN ('creator', 'protocol')),
    recipient_address TEXT NOT NULL,
    amount NUMERIC(20, 0) NOT NULL,
    actor_address TEXT,
    block_time TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (transaction_version, event_index)
);

CREATE INDEX meme_fee_claims_launch_time_idx
    ON meme_fee_claims (launch_id, block_time DESC);
