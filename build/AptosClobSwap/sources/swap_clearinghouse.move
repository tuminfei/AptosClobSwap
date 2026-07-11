module aptos_clob_swap::swap_clearinghouse {
    use std::option;
    use std::string;
    use aptos_framework::fungible_asset::Metadata;
    use aptos_framework::object::{Self, Object};
    use aptos_std::bcs;
    use aptos_std::table::{Self, Table};
    use aptos_trading::order_book_types::{Self, OrderId};
    use aptos_experimental::market_clearinghouse_order_info::{Self, MarketClearinghouseOrderInfo};
    use aptos_experimental::market_types::{
        Self,
        MarketClearinghouseCallbacks,
        PlaceMakerOrderResult,
        SettleTradeResult,
        ValidationResult,
    };
    use aptos_clob_swap::swap_market_registry;
    use aptos_clob_swap::swap_math;
    use aptos_clob_swap::swap_events;
    use aptos_clob_swap::swap_vault;

    #[test_only]
    use std::signer;

    const EINVALID_ORDER_STATE: u64 = 1;

    struct OrderMetadata has copy, drop, store {
        market_id: u64,
    }

    struct SettlementReceipt has copy, drop, store {
        market_id: u64,
        taker: address,
        maker: address,
        base_amount: u64,
        quote_amount: u64,
        fee_amount: u64,
    }

    struct MakerReserve has copy, drop, store {
        owner: address,
        market_id: u64,
        asset: Object<Metadata>,
        is_bid: bool,
        limit_price: u64,
        remaining_size: u64,
        reserved_amount: u64,
    }

    struct ClearinghouseState has key {
        maker_reserves: Table<OrderId, MakerReserve>,
    }

    fun init_module(publisher: &signer) {
        move_to(publisher, ClearinghouseState { maker_reserves: table::new() });
    }

    #[test_only]
    public(package) fun initialize_for_test(publisher: &signer) {
        init_module(publisher);
    }

    public(package) fun new_order_metadata(market_id: u64): OrderMetadata {
        OrderMetadata { market_id }
    }

    public(package) fun order_metadata_market_id(metadata: &OrderMetadata): u64 {
        metadata.market_id
    }

    public(package) fun receipt_market_id(receipt: &SettlementReceipt): u64 {
        receipt.market_id
    }

    public(package) fun receipt_base_amount(receipt: &SettlementReceipt): u64 {
        receipt.base_amount
    }

    public(package) fun receipt_quote_amount(receipt: &SettlementReceipt): u64 {
        receipt.quote_amount
    }

    public(package) fun receipt_fee_amount(receipt: &SettlementReceipt): u64 {
        receipt.fee_amount
    }

    fun get_order_metadata_bytes(metadata: &OrderMetadata): vector<u8> {
        bcs::to_bytes(metadata)
    }

    public(package) fun callbacks(): MarketClearinghouseCallbacks<OrderMetadata, SettlementReceipt> acquires ClearinghouseState {
        market_types::new_market_clearinghouse_callbacks(
            |_market, taker, maker, _fill_id, price, size| {
                settle_trade(taker, maker, price, size)
            },
            |order_info, size| { validate_order_placement(order_info, size) },
            |_account, _bid_prices, _bid_sizes, _ask_prices, _ask_sizes, _metadata| {
                invalid_validation_result(b"Bulk orders are not supported")
            },
            |order_info, size| { place_maker_order(order_info, size) },
            |order_info, cleanup_size, is_taker| {
                cleanup_order(order_info, cleanup_size, is_taker)
            },
            |_account, _order_id, _is_bid, _price, _size| {},
            |
                _account,
                _order_id,
                _bid_prices,
                _bid_sizes,
                _ask_prices,
                _ask_sizes,
                _cancelled_bid_prices,
                _cancelled_bid_sizes,
                _cancelled_ask_prices,
                _cancelled_ask_sizes,
                _metadata
            | {},
            |order_info, new_size| { decrease_order_size(order_info, new_size) },
            |metadata| { get_order_metadata_bytes(metadata) },
        )
    }

    fun validate_order_placement(
        order_info: MarketClearinghouseOrderInfo<OrderMetadata>,
        size: u64,
    ): ValidationResult {
        let (
            _,
            _,
            _,
            _,
            _,
            time_in_force,
            _,
            _,
            _,
        ) = market_clearinghouse_order_info::into_inner(order_info);
        let maker_only = time_in_force == order_book_types::post_only();
        let (account, _, is_bid, limit_price, metadata) = order_fields(order_info);
        if (!swap_market_registry::market_exists(metadata.market_id)) {
            return invalid_validation_result(b"Unknown market")
        };
        let config = swap_market_registry::market_config(metadata.market_id);
        if (!swap_math::is_tick_aligned(limit_price, swap_market_registry::config_tick_size(&config))
            || !swap_math::is_lot_aligned(size, swap_market_registry::config_lot_size(&config))) {
            return invalid_validation_result(b"Price or size is not aligned")
        };

        let asset;
        let required;
        if (is_bid) {
            asset = swap_market_registry::config_quote_asset(&config);
            let quote_amount = swap_math::quote_amount_ceil(
                limit_price,
                size,
                swap_market_registry::config_price_scale(&config),
            );
            required = if (maker_only) {
                quote_amount
            } else {
                swap_math::amount_with_fee(
                    quote_amount,
                    swap_market_registry::config_taker_fee_bps(&config),
                )
            };
        } else {
            asset = swap_market_registry::config_base_asset(&config);
            required = size;
        };
        if (swap_vault::available_balance(account, asset) < required) {
            invalid_validation_result(b"Insufficient available balance")
        } else {
            market_types::new_validation_result(option::none())
        }
    }

    fun place_maker_order(
        order_info: MarketClearinghouseOrderInfo<OrderMetadata>,
        size: u64,
    ): PlaceMakerOrderResult<SettlementReceipt> acquires ClearinghouseState {
        let (owner, order_id, is_bid, limit_price, metadata) = order_fields(order_info);
        if (size == 0 || !swap_market_registry::market_exists(metadata.market_id)) {
            return invalid_maker_result(b"Invalid maker order")
        };
        if (borrow_global<ClearinghouseState>(@aptos_clob_swap).maker_reserves.contains(order_id)) {
            return invalid_maker_result(b"Duplicate maker order")
        };

        let config = swap_market_registry::market_config(metadata.market_id);
        let asset = if (is_bid) {
            swap_market_registry::config_quote_asset(&config)
        } else {
            swap_market_registry::config_base_asset(&config)
        };
        let reserved_amount = maker_reserve_amount(&config, is_bid, limit_price, size);
        if (swap_vault::available_balance(owner, asset) < reserved_amount) {
            return invalid_maker_result(b"Insufficient maker balance")
        };

        swap_vault::reserve_for_order(owner, asset, reserved_amount);
        borrow_global_mut<ClearinghouseState>(@aptos_clob_swap).maker_reserves.add(
            order_id,
            MakerReserve {
                owner,
                market_id: metadata.market_id,
                asset,
                is_bid,
                limit_price,
                remaining_size: size,
                reserved_amount,
            },
        );
        market_types::new_place_maker_order_result(option::none(), option::none())
    }

    fun settle_trade(
        taker_info: MarketClearinghouseOrderInfo<OrderMetadata>,
        maker_info: MarketClearinghouseOrderInfo<OrderMetadata>,
        settled_price: u64,
        settled_size: u64,
    ): SettleTradeResult<SettlementReceipt> acquires ClearinghouseState {
        let (taker, _, taker_is_bid, _, taker_metadata) = order_fields(taker_info);
        let (maker, maker_order_id, maker_is_bid, _, maker_metadata) = order_fields(maker_info);
        if (settled_size == 0
            || taker == maker
            || taker_is_bid == maker_is_bid
            || taker_metadata.market_id != maker_metadata.market_id) {
            return failed_settlement(
                taker_metadata.market_id,
                taker,
                maker,
                false,
                swap_events::settlement_invalid_match(),
                b"Invalid matched orders",
            )
        };

        let state = borrow_global<ClearinghouseState>(@aptos_clob_swap);
        if (!state.maker_reserves.contains(maker_order_id)) {
            return failed_settlement(
                taker_metadata.market_id,
                taker,
                maker,
                true,
                swap_events::settlement_maker_reserve_not_found(),
                b"Maker reserve not found",
            )
        };
        let reserve = *state.maker_reserves.borrow(maker_order_id);
        if (reserve.owner != maker
            || reserve.market_id != maker_metadata.market_id
            || reserve.is_bid != maker_is_bid
            || settled_size > reserve.remaining_size
            || (maker_is_bid && settled_price > reserve.limit_price)
            || (!maker_is_bid && settled_price < reserve.limit_price)) {
            return failed_settlement(
                taker_metadata.market_id,
                taker,
                maker,
                true,
                swap_events::settlement_maker_reserve_mismatch(),
                b"Maker reserve mismatch",
            )
        };

        let config = swap_market_registry::market_config(reserve.market_id);
        let base_asset = swap_market_registry::config_base_asset(&config);
        let quote_asset = swap_market_registry::config_quote_asset(&config);
        let quote_amount = swap_math::quote_amount_floor(
            settled_price,
            settled_size,
            swap_market_registry::config_price_scale(&config),
        );
        let fee_amount = swap_math::fee_amount(
            quote_amount,
            swap_market_registry::config_taker_fee_bps(&config),
        );
        if (quote_amount == 0) {
            return failed_settlement(
                reserve.market_id,
                taker,
                maker,
                false,
                swap_events::settlement_zero_quote_amount(),
                b"Quote amount rounds to zero",
            )
        };

        if (taker_is_bid) {
            let taker_payment = swap_math::amount_with_fee(quote_amount, swap_market_registry::config_taker_fee_bps(&config));
            if (swap_vault::available_balance(taker, quote_asset) < taker_payment) {
                return failed_settlement(
                    reserve.market_id,
                    taker,
                    maker,
                    false,
                    swap_events::settlement_insufficient_taker_quote(),
                    b"Insufficient taker quote balance",
                )
            };
        } else if (swap_vault::available_balance(taker, base_asset) < settled_size) {
            return failed_settlement(
                reserve.market_id,
                taker,
                maker,
                false,
                swap_events::settlement_insufficient_taker_base(),
                b"Insufficient taker base balance",
            )
        };

        let new_remaining_size = reserve.remaining_size - settled_size;
        let new_reserved_amount = maker_reserve_amount(
            &config,
            reserve.is_bid,
            reserve.limit_price,
            new_remaining_size,
        );
        let maker_spend = if (reserve.is_bid) { quote_amount } else { settled_size };
        assert!(reserve.reserved_amount >= maker_spend + new_reserved_amount, EINVALID_ORDER_STATE);
        let release_amount = reserve.reserved_amount - maker_spend - new_reserved_amount;

        if (taker_is_bid) {
            swap_vault::settle_reserved_transfer(maker, taker, base_asset, settled_size);
            swap_vault::settle_available_transfer(taker, maker, quote_asset, quote_amount);
            if (fee_amount > 0) {
                swap_vault::settle_available_transfer(taker, @aptos_clob_swap, quote_asset, fee_amount);
            };
        } else {
            swap_vault::settle_available_transfer(taker, maker, base_asset, settled_size);
            let taker_proceeds = quote_amount - fee_amount;
            if (taker_proceeds > 0) {
                swap_vault::settle_reserved_transfer(maker, taker, quote_asset, taker_proceeds);
            };
            if (fee_amount > 0) {
                swap_vault::settle_reserved_transfer(maker, @aptos_clob_swap, quote_asset, fee_amount);
            };
        };
        if (release_amount > 0) {
            swap_vault::release_order_reserve(maker, reserve.asset, release_amount);
        };
        if (fee_amount > 0) {
            swap_events::emit_fee_collected(
                reserve.market_id,
                taker,
                maker,
                object::object_address(&quote_asset),
                fee_amount,
                settled_size,
                quote_amount,
            );
        };

        let reserve_mut = borrow_global_mut<ClearinghouseState>(@aptos_clob_swap)
            .maker_reserves.borrow_mut(maker_order_id);
        reserve_mut.remaining_size = new_remaining_size;
        reserve_mut.reserved_amount = new_reserved_amount;

        let receipt = SettlementReceipt {
            market_id: reserve.market_id,
            taker,
            maker,
            base_amount: settled_size,
            quote_amount,
            fee_amount,
        };
        market_types::new_settle_trade_result(
            settled_size,
            option::none(),
            option::none(),
            market_types::new_callback_result_continue_matching(receipt),
        )
    }

    fun cleanup_order(
        order_info: MarketClearinghouseOrderInfo<OrderMetadata>,
        _cleanup_size: u64,
        is_taker: bool,
    ) acquires ClearinghouseState {
        if (is_taker) return;
        let (_, order_id, _, _, _) = order_fields(order_info);
        let state = borrow_global_mut<ClearinghouseState>(@aptos_clob_swap);
        if (!state.maker_reserves.contains(order_id)) return;
        let reserve = state.maker_reserves.remove(order_id);
        if (reserve.reserved_amount > 0) {
            swap_vault::release_order_reserve(reserve.owner, reserve.asset, reserve.reserved_amount);
        };
    }

    fun decrease_order_size(
        order_info: MarketClearinghouseOrderInfo<OrderMetadata>,
        new_size: u64,
    ) acquires ClearinghouseState {
        let (_, order_id, _, _, _) = order_fields(order_info);
        let state = borrow_global<ClearinghouseState>(@aptos_clob_swap);
        if (!state.maker_reserves.contains(order_id)) return;
        let reserve = *state.maker_reserves.borrow(order_id);
        assert!(new_size <= reserve.remaining_size, EINVALID_ORDER_STATE);
        let config = swap_market_registry::market_config(reserve.market_id);
        let new_reserved_amount = maker_reserve_amount(
            &config,
            reserve.is_bid,
            reserve.limit_price,
            new_size,
        );
        let release_amount = reserve.reserved_amount - new_reserved_amount;
        if (release_amount > 0) {
            swap_vault::release_order_reserve(reserve.owner, reserve.asset, release_amount);
        };
        let reserve_mut = borrow_global_mut<ClearinghouseState>(@aptos_clob_swap)
            .maker_reserves.borrow_mut(order_id);
        reserve_mut.remaining_size = new_size;
        reserve_mut.reserved_amount = new_reserved_amount;
    }

    #[view]
    public fun maker_order_exists(order_id: u128): bool acquires ClearinghouseState {
        borrow_global<ClearinghouseState>(@aptos_clob_swap)
            .maker_reserves.contains(order_book_types::new_order_id_type(order_id))
    }

    fun maker_reserve_amount(
        config: &swap_market_registry::MarketConfig,
        is_bid: bool,
        limit_price: u64,
        size: u64,
    ): u64 {
        if (size == 0) {
            0
        } else if (is_bid) {
            swap_math::quote_amount_ceil(
                limit_price,
                size,
                swap_market_registry::config_price_scale(config),
            )
        } else {
            size
        }
    }

    fun order_fields(
        order_info: MarketClearinghouseOrderInfo<OrderMetadata>,
    ): (address, OrderId, bool, u64, OrderMetadata) {
        let (
            account,
            order_id,
            _client_order_id,
            is_bid,
            limit_price,
            _time_in_force,
            _order_type,
            _trigger_condition,
            metadata,
        ) = market_clearinghouse_order_info::into_inner(order_info);
        (account, order_id, is_bid, limit_price, metadata)
    }

    fun invalid_validation_result(reason: vector<u8>): ValidationResult {
        market_types::new_validation_result(option::some(string::utf8(reason)))
    }

    fun invalid_maker_result(reason: vector<u8>): PlaceMakerOrderResult<SettlementReceipt> {
        market_types::new_place_maker_order_result(
            option::some(string::utf8(reason)),
            option::none(),
        )
    }

    fun failed_settlement(
        market_id: u64,
        taker: address,
        maker: address,
        cancel_maker: bool,
        reason_code: u8,
        reason: vector<u8>,
    ): SettleTradeResult<SettlementReceipt> {
        swap_events::emit_settlement_failed(
            market_id,
            taker,
            maker,
            cancel_maker,
            reason_code,
        );
        let cancellation_reason = string::utf8(reason);
        let receipt = SettlementReceipt {
            market_id,
            taker,
            maker,
            base_amount: 0,
            quote_amount: 0,
            fee_amount: 0,
        };
        market_types::new_settle_trade_result(
            0,
            if (cancel_maker) { option::some(cancellation_reason) } else { option::none() },
            if (cancel_maker) { option::none() } else { option::some(cancellation_reason) },
            market_types::new_callback_result_stop_matching(receipt),
        )
    }

    #[test_only]
    fun create_test_asset_and_mint(
        creator: &signer,
        seed: vector<u8>,
        recipient: address,
        amount: u64,
    ): Object<Metadata> {
        use aptos_framework::fungible_asset;
        use aptos_framework::object;
        use aptos_framework::primary_fungible_store;

        let constructor_ref = &object::create_named_object(creator, copy seed);
        primary_fungible_store::create_primary_store_enabled_fungible_asset(
            constructor_ref,
            option::none(),
            string::utf8(copy seed),
            string::utf8(seed),
            8,
            string::utf8(b""),
            string::utf8(b""),
        );
        let asset = object::object_from_constructor_ref<Metadata>(constructor_ref);
        let mint_ref = fungible_asset::generate_mint_ref(constructor_ref);
        let store = primary_fungible_store::ensure_primary_store_exists(recipient, asset);
        fungible_asset::mint_to(&mint_ref, store, amount);
        asset
    }

    #[test_only]
    fun test_order_info(
        account: address,
        order_id: u128,
        is_bid: bool,
        limit_price: u64,
        metadata: OrderMetadata,
    ): MarketClearinghouseOrderInfo<OrderMetadata> {
        market_clearinghouse_order_info::new_clearinghouse_order_info(
            account,
            order_book_types::new_order_id_type(order_id),
            option::none(),
            is_bid,
            limit_price,
            order_book_types::good_till_cancelled(),
            order_book_types::single_order_type(),
            option::none(),
            metadata,
        )
    }

    #[test_only]
    fun initialize_test(publisher: &signer) {
        swap_market_registry::initialize_for_test(publisher);
        swap_vault::initialize_for_test(publisher);
        init_module(publisher);
    }

    #[test(
        publisher = @aptos_clob_swap,
        creator = @0xa11ce,
        maker = @0xb,
        taker = @0xc,
    )]
    fun test_full_fill_settlement(
        publisher: signer,
        creator: signer,
        maker: signer,
        taker: signer,
    ) acquires ClearinghouseState {
        initialize_test(&publisher);
        let maker_address = signer::address_of(&maker);
        let taker_address = signer::address_of(&taker);
        let base = create_test_asset_and_mint(&creator, b"BASE_FULL", maker_address, 100);
        let quote = create_test_asset_and_mint(&creator, b"QUOTE_FULL", taker_address, 220);
        swap_vault::deposit(&maker, base, 100);
        swap_vault::deposit(&taker, quote, 220);
        swap_market_registry::create_market(&publisher, base, quote, 100, 1, 1, 1, 1_000);

        let metadata = new_order_metadata(0);
        let maker_info = test_order_info(maker_address, 1, false, 200, metadata);
        let taker_info = test_order_info(taker_address, 2, true, 200, metadata);
        let validation = validate_order_placement(taker_info, 100);
        assert!(market_types::is_validation_result_valid(&validation), 100);
        let _callbacks = callbacks();
        let maker_result = place_maker_order(maker_info, 100);
        assert!(market_types::get_place_maker_order_cancellation_reason(&maker_result).is_none(), 101);

        let result = settle_trade(taker_info, maker_info, 200, 100);
        assert!(market_types::get_settled_size(&result) == 100, 102);
        assert!(swap_vault::reserved_balance(maker_address, base) == 0, 103);
        assert!(swap_vault::available_balance(taker_address, base) == 100, 104);
        assert!(swap_vault::available_balance(maker_address, quote) == 200, 105);
        assert!(swap_vault::available_balance(@aptos_clob_swap, quote) == 20, 106);
        assert!(swap_vault::available_balance(taker_address, quote) == 0, 107);
        let fee_events = aptos_framework::event::emitted_events<swap_events::FeeCollected>();
        assert!(fee_events.length() == 1, 108);
        assert!(swap_events::fee_collected_amount(&fee_events[0]) == 20, 109);

        cleanup_order(maker_info, 0, false);
        assert!(!maker_order_exists(1), 110);
    }

    #[test(
        publisher = @aptos_clob_swap,
        creator = @0xa11ce,
        maker = @0xb,
        taker = @0xc,
    )]
    fun test_partial_fill_price_improvement_and_cleanup(
        publisher: signer,
        creator: signer,
        maker: signer,
        taker: signer,
    ) acquires ClearinghouseState {
        initialize_test(&publisher);
        let maker_address = signer::address_of(&maker);
        let taker_address = signer::address_of(&taker);
        let base = create_test_asset_and_mint(&creator, b"BASE_PARTIAL", taker_address, 40);
        let quote = create_test_asset_and_mint(&creator, b"QUOTE_PARTIAL", maker_address, 200);
        swap_vault::deposit(&taker, base, 40);
        swap_vault::deposit(&maker, quote, 200);
        swap_market_registry::create_market(&publisher, base, quote, 100, 1, 1, 1, 1_000);

        let metadata = new_order_metadata(0);
        let maker_info = test_order_info(maker_address, 10, true, 200, metadata);
        let taker_info = test_order_info(taker_address, 11, false, 150, metadata);
        place_maker_order(maker_info, 100);
        let result = settle_trade(taker_info, maker_info, 150, 40);
        assert!(market_types::get_settled_size(&result) == 40, 100);
        assert!(swap_vault::reserved_balance(maker_address, quote) == 120, 101);
        assert!(swap_vault::available_balance(maker_address, quote) == 20, 102);
        assert!(swap_vault::available_balance(maker_address, base) == 40, 103);
        assert!(swap_vault::available_balance(taker_address, quote) == 54, 104);
        assert!(swap_vault::available_balance(@aptos_clob_swap, quote) == 6, 105);

        decrease_order_size(maker_info, 30);
        assert!(swap_vault::reserved_balance(maker_address, quote) == 60, 106);
        assert!(swap_vault::available_balance(maker_address, quote) == 80, 107);
        cleanup_order(maker_info, 30, false);
        assert!(swap_vault::reserved_balance(maker_address, quote) == 0, 108);
        assert!(swap_vault::available_balance(maker_address, quote) == 140, 109);
        cleanup_order(maker_info, 0, false);
        assert!(swap_vault::reserved_balance(maker_address, quote) == 0, 110);
        assert!(swap_vault::available_balance(maker_address, quote) == 140, 111);
    }

    #[test(
        publisher = @aptos_clob_swap,
        creator = @0xa11ce,
        maker = @0xb,
        taker = @0xc,
    )]
    fun test_missing_maker_reserve_stops_without_mutation(
        publisher: signer,
        creator: signer,
        maker: signer,
        taker: signer,
    ) acquires ClearinghouseState {
        initialize_test(&publisher);
        let maker_address = signer::address_of(&maker);
        let taker_address = signer::address_of(&taker);
        let base = create_test_asset_and_mint(&creator, b"BASE_FAIL", maker_address, 10);
        let quote = create_test_asset_and_mint(&creator, b"QUOTE_FAIL", taker_address, 20);
        swap_vault::deposit(&maker, base, 10);
        swap_vault::deposit(&taker, quote, 20);
        swap_market_registry::create_market(&publisher, base, quote, 100, 1, 1, 1, 0);

        let metadata = new_order_metadata(0);
        let maker_info = test_order_info(maker_address, 20, false, 100, metadata);
        let taker_info = test_order_info(taker_address, 21, true, 100, metadata);
        let invalid_validation = validate_order_placement(taker_info, 21);
        assert!(!market_types::is_validation_result_valid(&invalid_validation), 99);
        let result = settle_trade(taker_info, maker_info, 100, 10);
        assert!(market_types::get_settled_size(&result) == 0, 100);
        assert!(swap_vault::available_balance(maker_address, base) == 10, 101);
        assert!(swap_vault::available_balance(taker_address, quote) == 20, 102);
        let failures = aptos_framework::event::emitted_events<swap_events::SettlementFailed>();
        assert!(failures.length() == 1, 103);
        assert!(
            swap_events::settlement_failure_reason(&failures[0])
                == swap_events::settlement_maker_reserve_not_found(),
            104,
        );
        cleanup_order(maker_info, 10, false);
    }
}
