module aptos_clob_swap::swap_router {
    use std::option::{Self, Option};
    use std::signer;
    use std::string::{Self, String};
    use std::vector;
    use aptos_framework::object;
    use aptos_std::bcs;
    use aptos_std::table::{Self, Table};
    use aptos_trading::order_book_types;
    use aptos_experimental::market_types::{Self, Market};
    use aptos_experimental::order_operations;
    use aptos_experimental::order_placement;
    use aptos_clob_swap::swap_clearinghouse::{Self, OrderMetadata, SettlementReceipt};
    use aptos_clob_swap::swap_events;
    use aptos_clob_swap::swap_market_registry;
    use aptos_clob_swap::swap_math;

    const ENOT_ADMIN: u64 = 1;
    const EMARKET_NOT_FOUND: u64 = 2;
    const EMARKET_ALREADY_INITIALIZED: u64 = 3;
    const EINVALID_SWAP: u64 = 4;
    const ENO_FILL: u64 = 5;
    const ESLIPPAGE: u64 = 6;
    const EORDER_NOT_FOUND: u64 = 7;
    const EEXACT_OUT_SELL_UNSUPPORTED: u64 = 8;
    const EEXACT_OUT_NOT_FILLED: u64 = 9;
    const EMAX_AMOUNT_IN: u64 = 10;
    const EMARKET_DISABLED: u64 = 11;
    const EINVALID_BATCH: u64 = 12;

    const MARKET_SEED_PREFIX: vector<u8> = b"aptos-clob-market";
    const MAX_BATCH_ORDERS: u64 = 100;

    struct RouterState has key {
        admin: address,
        markets: Table<u64, Market<OrderMetadata>>,
        market_addresses: Table<u64, address>,
    }

    struct SwapOutcome has copy, drop, store {
        order_id: u128,
        amount_in_used: u64,
        amount_out: u64,
        fee_amount: u64,
        fill_count: u64,
    }

    fun init_module(publisher: &signer) {
        move_to(publisher, RouterState {
            admin: signer::address_of(publisher),
            markets: table::new(),
            market_addresses: table::new(),
        });
    }

    public entry fun initialize_market(admin: &signer, market_id: u64) acquires RouterState {
        let admin_address = signer::address_of(admin);
        let state = borrow_global<RouterState>(@aptos_clob_swap);
        assert!(admin_address == state.admin, ENOT_ADMIN);
        initialize_market_internal(admin, market_id);
    }

    public(package) fun initialize_published_market(
        creator: &signer,
        market_id: u64,
    ) acquires RouterState {
        initialize_market_internal(creator, market_id);
    }

    fun initialize_market_internal(creator: &signer, market_id: u64) acquires RouterState {
        let state = borrow_global<RouterState>(@aptos_clob_swap);
        assert!(swap_market_registry::market_exists(market_id), EMARKET_NOT_FOUND);
        assert!(!state.markets.contains(market_id), EMARKET_ALREADY_INITIALIZED);

        let seed = copy MARKET_SEED_PREFIX;
        vector::append(&mut seed, bcs::to_bytes(&market_id));
        let constructor_ref = &object::create_named_object(creator, seed);
        let market_address = object::address_from_constructor_ref(constructor_ref);
        let market_signer = object::generate_signer(constructor_ref);
        object::set_untransferable(constructor_ref);
        let market = market_types::new_market(
            creator,
            &market_signer,
            market_types::new_market_config(false, true, 0, false, 0),
        );

        let state = borrow_global_mut<RouterState>(@aptos_clob_swap);
        state.markets.add(market_id, market);
        state.market_addresses.add(market_id, market_address);
        swap_events::emit_market_engine_created(market_id, market_address);
    }

    public entry fun place_limit_order(
        owner: &signer,
        market_id: u64,
        price: u64,
        size: u64,
        is_bid: bool,
        post_only: bool,
        max_match_limit: u32,
    ) acquires RouterState {
        place_limit_order_internal(
            owner,
            market_id,
            price,
            size,
            is_bid,
            post_only,
            max_match_limit,
        );
    }

    public entry fun place_limit_order_with_client_id(
        owner: &signer,
        market_id: u64,
        price: u64,
        size: u64,
        is_bid: bool,
        post_only: bool,
        client_order_id: String,
        max_match_limit: u32,
    ) acquires RouterState {
        place_limit_order_with_optional_client_id(
            owner,
            market_id,
            price,
            size,
            is_bid,
            post_only,
            option::some(client_order_id),
            max_match_limit,
        );
    }

    public entry fun place_limit_orders_batch(
        owner: &signer,
        market_id: u64,
        prices: vector<u64>,
        sizes: vector<u64>,
        is_bids: vector<bool>,
        client_order_ids: vector<String>,
        max_match_limit: u32,
    ) acquires RouterState {
        let count = prices.length();
        assert!(
            count > 0
                && count <= MAX_BATCH_ORDERS
                && sizes.length() == count
                && is_bids.length() == count
                && client_order_ids.length() == count,
            EINVALID_BATCH,
        );
        let index = 0;
        while (index < count) {
            place_limit_order_with_optional_client_id(
                owner,
                market_id,
                *prices.borrow(index),
                *sizes.borrow(index),
                *is_bids.borrow(index),
                true,
                option::some(*client_order_ids.borrow(index)),
                max_match_limit,
            );
            index = index + 1;
        };
    }

    fun place_limit_order_internal(
        owner: &signer,
        market_id: u64,
        price: u64,
        size: u64,
        is_bid: bool,
        post_only: bool,
        max_match_limit: u32,
    ): u128 acquires RouterState {
        place_limit_order_with_optional_client_id(
            owner,
            market_id,
            price,
            size,
            is_bid,
            post_only,
            option::none(),
            max_match_limit,
        )
    }

    fun place_limit_order_with_optional_client_id(
        owner: &signer,
        market_id: u64,
        price: u64,
        size: u64,
        is_bid: bool,
        post_only: bool,
        client_order_id: Option<String>,
        max_match_limit: u32,
    ): u128 acquires RouterState {
        assert!(max_match_limit > 0, EINVALID_SWAP);
        assert!(swap_market_registry::market_enabled(market_id), EMARKET_DISABLED);
        let callbacks = swap_clearinghouse::callbacks();
        let state = borrow_global_mut<RouterState>(@aptos_clob_swap);
        assert!(state.markets.contains(market_id), EMARKET_NOT_FOUND);
        let result = order_placement::place_limit_order(
            state.markets.borrow_mut(market_id),
            owner,
            price,
            size,
            is_bid,
            if (post_only) {
                order_book_types::post_only()
            } else {
                order_book_types::good_till_cancelled()
            },
            option::none(),
            swap_clearinghouse::new_order_metadata(market_id),
            copy client_order_id,
            max_match_limit,
            true,
            &callbacks,
        );
        let (
            order_id,
            remaining_size,
            cancel_reason,
            _callback_results,
            _fill_sizes,
            _match_count,
        ) = order_placement::destroy_order_match_result(result);
        let order_id_value = order_book_types::get_order_id_value(&order_id);
        swap_events::emit_order_placed(
            market_id,
            order_id_value,
            signer::address_of(owner),
            is_bid,
            price,
            size,
            remaining_size,
            if (post_only) { 1 } else { 0 },
            client_order_id,
            cancel_reason.is_some(),
        );
        order_id_value
    }

    public entry fun swap_exact_in(
        user: &signer,
        market_id: u64,
        is_buy: bool,
        amount_in: u64,
        min_amount_out: u64,
        limit_price: u64,
        max_match_limit: u32,
    ) acquires RouterState {
        swap_exact_in_internal(
            user,
            market_id,
            is_buy,
            amount_in,
            min_amount_out,
            limit_price,
            max_match_limit,
        );
    }

    fun swap_exact_in_internal(
        user: &signer,
        market_id: u64,
        is_buy: bool,
        amount_in: u64,
        min_amount_out: u64,
        limit_price: u64,
        max_match_limit: u32,
    ): SwapOutcome acquires RouterState {
        assert!(amount_in > 0 && limit_price > 0 && max_match_limit > 0, EINVALID_SWAP);
        assert!(swap_market_registry::market_exists(market_id), EMARKET_NOT_FOUND);
        let config = swap_market_registry::market_config(market_id);
        assert!(swap_market_registry::config_enabled(&config), EMARKET_DISABLED);
        assert!(
            swap_math::is_tick_aligned(limit_price, swap_market_registry::config_tick_size(&config)),
            EINVALID_SWAP,
        );
        let order_size = if (is_buy) {
            let size = swap_math::base_amount_for_quote_budget(
                amount_in,
                limit_price,
                swap_market_registry::config_price_scale(&config),
                swap_market_registry::config_taker_fee_bps(&config),
            );
            swap_math::align_down(size, swap_market_registry::config_lot_size(&config))
        } else {
            assert!(
                swap_math::is_lot_aligned(amount_in, swap_market_registry::config_lot_size(&config)),
                EINVALID_SWAP,
            );
            amount_in
        };
        assert!(order_size > 0, EINVALID_SWAP);

        let callbacks = swap_clearinghouse::callbacks();
        let state = borrow_global_mut<RouterState>(@aptos_clob_swap);
        assert!(state.markets.contains(market_id), EMARKET_NOT_FOUND);
        let result = order_placement::place_limit_order(
            state.markets.borrow_mut(market_id),
            user,
            limit_price,
            order_size,
            is_buy,
            order_book_types::immediate_or_cancel(),
            option::none(),
            swap_clearinghouse::new_order_metadata(market_id),
            option::none(),
            max_match_limit,
            true,
            &callbacks,
        );
        let (
            order_id,
            _remaining_size,
            _cancel_reason,
            receipts,
            _fill_sizes,
            _match_count,
        ) = order_placement::destroy_order_match_result(result);
        let (amount_in_used, amount_out, fee_amount) = aggregate_receipts(&receipts, is_buy);
        let fill_count = receipts.length();
        assert!(fill_count > 0 && amount_out > 0, ENO_FILL);
        assert!(amount_out >= min_amount_out, ESLIPPAGE);
        assert!(amount_in_used <= amount_in, EINVALID_SWAP);

        let order_id_value = order_book_types::get_order_id_value(&order_id);
        swap_events::emit_swap_executed(
            market_id,
            order_id_value,
            signer::address_of(user),
            is_buy,
            false,
            amount_in,
            amount_in_used,
            amount_out,
            fee_amount,
            fill_count,
        );
        SwapOutcome {
            order_id: order_id_value,
            amount_in_used,
            amount_out,
            fee_amount,
            fill_count,
        }
    }

    public entry fun swap_exact_out(
        user: &signer,
        market_id: u64,
        is_buy: bool,
        amount_out: u64,
        max_amount_in: u64,
        limit_price: u64,
        max_match_limit: u32,
    ) acquires RouterState {
        swap_exact_out_internal(
            user,
            market_id,
            is_buy,
            amount_out,
            max_amount_in,
            limit_price,
            max_match_limit,
        );
    }

    fun swap_exact_out_internal(
        user: &signer,
        market_id: u64,
        is_buy: bool,
        amount_out: u64,
        max_amount_in: u64,
        limit_price: u64,
        max_match_limit: u32,
    ): SwapOutcome acquires RouterState {
        assert!(is_buy, EEXACT_OUT_SELL_UNSUPPORTED);
        assert!(amount_out > 0 && max_amount_in > 0 && limit_price > 0 && max_match_limit > 0, EINVALID_SWAP);
        assert!(swap_market_registry::market_exists(market_id), EMARKET_NOT_FOUND);
        let config = swap_market_registry::market_config(market_id);
        assert!(swap_market_registry::config_enabled(&config), EMARKET_DISABLED);
        assert!(
            swap_math::is_tick_aligned(limit_price, swap_market_registry::config_tick_size(&config))
                && swap_math::is_lot_aligned(amount_out, swap_market_registry::config_lot_size(&config)),
            EINVALID_SWAP,
        );

        let callbacks = swap_clearinghouse::callbacks();
        let state = borrow_global_mut<RouterState>(@aptos_clob_swap);
        assert!(state.markets.contains(market_id), EMARKET_NOT_FOUND);
        let result = order_placement::place_limit_order(
            state.markets.borrow_mut(market_id),
            user,
            limit_price,
            amount_out,
            true,
            order_book_types::immediate_or_cancel(),
            option::none(),
            swap_clearinghouse::new_order_metadata(market_id),
            option::none(),
            max_match_limit,
            true,
            &callbacks,
        );
        let (
            order_id,
            _remaining_size,
            _cancel_reason,
            receipts,
            _fill_sizes,
            _match_count,
        ) = order_placement::destroy_order_match_result(result);
        let (amount_in_used, actual_amount_out, fee_amount) = aggregate_receipts(&receipts, true);
        let fill_count = receipts.length();
        assert!(actual_amount_out == amount_out, EEXACT_OUT_NOT_FILLED);
        assert!(amount_in_used <= max_amount_in, EMAX_AMOUNT_IN);

        let order_id_value = order_book_types::get_order_id_value(&order_id);
        swap_events::emit_swap_executed(
            market_id,
            order_id_value,
            signer::address_of(user),
            true,
            true,
            max_amount_in,
            amount_in_used,
            actual_amount_out,
            fee_amount,
            fill_count,
        );
        SwapOutcome {
            order_id: order_id_value,
            amount_in_used,
            amount_out: actual_amount_out,
            fee_amount,
            fill_count,
        }
    }

    public entry fun cancel_order(
        owner: &signer,
        market_id: u64,
        order_id: u128,
    ) acquires RouterState {
        let callbacks = swap_clearinghouse::callbacks();
        let state = borrow_global_mut<RouterState>(@aptos_clob_swap);
        assert!(state.markets.contains(market_id), EMARKET_NOT_FOUND);
        let cancelled = order_operations::try_cancel_order(
            state.markets.borrow_mut(market_id),
            signer::address_of(owner),
            order_book_types::new_order_id_type(order_id),
            true,
            market_types::order_cancellation_reason_cancelled_by_user(),
            string::utf8(b"Order cancelled by user"),
            &callbacks,
        );
        assert!(cancelled.is_some(), EORDER_NOT_FOUND);
        cancelled.destroy_some();
        swap_events::emit_order_cancelled(
            market_id,
            order_id,
            signer::address_of(owner),
        );
    }

    public entry fun cancel_order_by_client_id(
        owner: &signer,
        market_id: u64,
        client_order_id: String,
    ) acquires RouterState {
        assert!(
            cancel_order_by_client_id_if_exists(owner, market_id, client_order_id),
            EORDER_NOT_FOUND,
        );
    }

    public entry fun cancel_orders_by_client_id_batch(
        owner: &signer,
        market_id: u64,
        client_order_ids: vector<String>,
    ) acquires RouterState {
        let count = client_order_ids.length();
        assert!(count > 0 && count <= MAX_BATCH_ORDERS, EINVALID_BATCH);
        let index = 0;
        while (index < count) {
            cancel_order_by_client_id_if_exists(
                owner,
                market_id,
                *client_order_ids.borrow(index),
            );
            index = index + 1;
        };
    }

    fun cancel_order_by_client_id_if_exists(
        owner: &signer,
        market_id: u64,
        client_order_id: String,
    ): bool acquires RouterState {
        let callbacks = swap_clearinghouse::callbacks();
        let state = borrow_global_mut<RouterState>(@aptos_clob_swap);
        assert!(state.markets.contains(market_id), EMARKET_NOT_FOUND);
        let market = state.markets.borrow_mut(market_id);
        let owner_address = signer::address_of(owner);
        let metadata = market_types::get_order_metadata_by_client_id(
            market,
            owner_address,
            copy client_order_id,
        );
        if (metadata.is_none()) return false;
        order_operations::cancel_order_with_client_id(
            market,
            owner_address,
            copy client_order_id,
            market_types::order_cancellation_reason_cancelled_by_user(),
            string::utf8(b"Order cancelled by client order ID"),
            &callbacks,
        );
        swap_events::emit_order_cancelled_by_client_id(
            market_id,
            client_order_id,
            owner_address,
        );
        true
    }

    #[view]
    public fun market_engine_exists(market_id: u64): bool acquires RouterState {
        borrow_global<RouterState>(@aptos_clob_swap).markets.contains(market_id)
    }

    #[view]
    public fun market_engine_address(market_id: u64): address acquires RouterState {
        let state = borrow_global<RouterState>(@aptos_clob_swap);
        assert!(state.market_addresses.contains(market_id), EMARKET_NOT_FOUND);
        *state.market_addresses.borrow(market_id)
    }

    #[view]
    public fun best_bid_price(market_id: u64): Option<u64> acquires RouterState {
        let state = borrow_global<RouterState>(@aptos_clob_swap);
        assert!(state.markets.contains(market_id), EMARKET_NOT_FOUND);
        market_types::best_bid_price(state.markets.borrow(market_id))
    }

    #[view]
    public fun best_ask_price(market_id: u64): Option<u64> acquires RouterState {
        let state = borrow_global<RouterState>(@aptos_clob_swap);
        assert!(state.markets.contains(market_id), EMARKET_NOT_FOUND);
        market_types::best_ask_price(state.markets.borrow(market_id))
    }

    fun aggregate_receipts(
        receipts: &vector<SettlementReceipt>,
        is_buy: bool,
    ): (u64, u64, u64) {
        let amount_in_used = 0;
        let amount_out = 0;
        let fee_amount = 0;
        receipts.for_each_ref(|receipt| {
            let base = swap_clearinghouse::receipt_base_amount(receipt);
            let quote = swap_clearinghouse::receipt_quote_amount(receipt);
            let fee = swap_clearinghouse::receipt_fee_amount(receipt);
            fee_amount = fee_amount + fee;
            if (is_buy) {
                amount_in_used = amount_in_used + quote + fee;
                amount_out = amount_out + base;
            } else {
                amount_in_used = amount_in_used + base;
                amount_out = amount_out + quote - fee;
            };
        });
        (amount_in_used, amount_out, fee_amount)
    }

    #[test_only]
    public fun outcome_amount_in_used(outcome: &SwapOutcome): u64 {
        outcome.amount_in_used
    }

    #[test_only]
    public fun outcome_amount_out(outcome: &SwapOutcome): u64 {
        outcome.amount_out
    }

    #[test_only]
    public(package) fun initialize_for_test(publisher: &signer, aptos_framework: &signer) {
        use aptos_framework::timestamp;

        timestamp::set_time_has_started_for_testing(aptos_framework);
        swap_market_registry::initialize_for_test(publisher);
        aptos_clob_swap::swap_vault::initialize_for_test(publisher);
        swap_clearinghouse::initialize_for_test(publisher);
        init_module(publisher);
    }

    #[test_only]
    fun create_test_asset_and_mint(
        creator: &signer,
        seed: vector<u8>,
        recipient: address,
        amount: u64,
    ): aptos_framework::object::Object<aptos_framework::fungible_asset::Metadata> {
        use aptos_framework::fungible_asset::{Self, Metadata};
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

    #[test(
        aptos_framework = @0x1,
        publisher = @aptos_clob_swap,
        creator = @0xa11ce,
        maker = @0xb,
        taker = @0xc,
    )]
    fun test_exact_in_buy_and_cancel(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
        maker: signer,
        taker: signer,
    ) acquires RouterState {
        use aptos_framework::event;
        use aptos_clob_swap::swap_vault;

        initialize_for_test(&publisher, &aptos_framework);
        let maker_address = signer::address_of(&maker);
        let taker_address = signer::address_of(&taker);
        let base = create_test_asset_and_mint(&creator, b"ROUTER_BASE_BUY", maker_address, 200);
        let quote = create_test_asset_and_mint(&creator, b"ROUTER_QUOTE_BUY", taker_address, 220);
        swap_vault::deposit(&maker, base, 200);
        swap_vault::deposit(&taker, quote, 220);
        swap_market_registry::create_market(&publisher, base, quote, 100, 1, 1, 1, 1_000);
        initialize_market(&publisher, 0);

        place_limit_order_internal(&maker, 0, 200, 100, false, true, 10);
        let outcome = swap_exact_in_internal(&taker, 0, true, 220, 100, 200, 10);
        assert!(outcome_amount_in_used(&outcome) == 220, 100);
        assert!(outcome_amount_out(&outcome) == 100, 101);
        assert!(swap_vault::available_balance(taker_address, base) == 100, 102);
        assert!(best_ask_price(0).is_none(), 103);

        let cancellable_order_id = place_limit_order_internal(&maker, 0, 250, 100, false, true, 10);
        assert!(swap_vault::reserved_balance(maker_address, base) == 100, 104);
        cancel_order(&maker, 0, cancellable_order_id);
        assert!(swap_vault::reserved_balance(maker_address, base) == 0, 105);
        let swaps = event::emitted_events<swap_events::SwapExecuted>();
        let orders = event::emitted_events<swap_events::OrderPlaced>();
        let cancellations = event::emitted_events<swap_events::OrderCancelled>();
        assert!(swaps.length() == 1, 106);
        assert!(swap_events::swap_amount_out(&swaps[0]) == 100, 107);
        assert!(orders.length() == 2, 108);
        assert!(cancellations.length() == 1, 109);

        let client_order_id = string::utf8(b"maker-ask-1");
        place_limit_order_with_optional_client_id(
            &maker,
            0,
            250,
            100,
            false,
            true,
            option::some(copy client_order_id),
            10,
        );
        assert!(swap_vault::reserved_balance(maker_address, base) == 100, 110);
        cancel_order_by_client_id(&maker, 0, client_order_id);
        assert!(swap_vault::reserved_balance(maker_address, base) == 0, 111);
        assert!(
            event::emitted_events<swap_events::OrderCancelledByClientId>().length() == 1,
            112,
        );
    }

    #[test(
        aptos_framework = @0x1,
        publisher = @aptos_clob_swap,
        creator = @0xa11ce,
        maker = @0xb,
        taker = @0xc,
    )]
    fun test_partial_exact_in_sell(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
        maker: signer,
        taker: signer,
    ) acquires RouterState {
        use aptos_clob_swap::swap_vault;

        initialize_for_test(&publisher, &aptos_framework);
        let maker_address = signer::address_of(&maker);
        let taker_address = signer::address_of(&taker);
        let base = create_test_asset_and_mint(&creator, b"ROUTER_BASE_SELL", taker_address, 150);
        let quote = create_test_asset_and_mint(&creator, b"ROUTER_QUOTE_SELL", maker_address, 200);
        swap_vault::deposit(&taker, base, 150);
        swap_vault::deposit(&maker, quote, 200);
        swap_market_registry::create_market(&publisher, base, quote, 100, 1, 1, 1, 1_000);
        initialize_market(&publisher, 0);

        place_limit_order_internal(&maker, 0, 200, 100, true, true, 10);
        let outcome = swap_exact_in_internal(&taker, 0, false, 150, 180, 200, 10);
        assert!(outcome_amount_in_used(&outcome) == 100, 100);
        assert!(outcome_amount_out(&outcome) == 180, 101);
        assert!(swap_vault::available_balance(taker_address, base) == 50, 102);
        assert!(swap_vault::available_balance(taker_address, quote) == 180, 103);
        assert!(best_bid_price(0).is_none(), 104);
    }

    #[test(
        aptos_framework = @0x1,
        publisher = @aptos_clob_swap,
        creator = @0xa11ce,
        maker = @0xb,
        taker = @0xc,
    )]
    #[expected_failure(abort_code = ESLIPPAGE, location = Self)]
    fun test_min_amount_out_failure(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
        maker: signer,
        taker: signer,
    ) acquires RouterState {
        use aptos_clob_swap::swap_vault;

        initialize_for_test(&publisher, &aptos_framework);
        let maker_address = signer::address_of(&maker);
        let taker_address = signer::address_of(&taker);
        let base = create_test_asset_and_mint(&creator, b"ROUTER_BASE_SLIP", maker_address, 100);
        let quote = create_test_asset_and_mint(&creator, b"ROUTER_QUOTE_SLIP", taker_address, 220);
        swap_vault::deposit(&maker, base, 100);
        swap_vault::deposit(&taker, quote, 220);
        swap_market_registry::create_market(&publisher, base, quote, 100, 1, 1, 1, 1_000);
        initialize_market(&publisher, 0);

        place_limit_order_internal(&maker, 0, 200, 100, false, true, 10);
        swap_exact_in_internal(&taker, 0, true, 220, 101, 200, 10);
    }

    #[test(
        aptos_framework = @0x1,
        publisher = @aptos_clob_swap,
        creator = @0xa11ce,
        taker = @0xc,
    )]
    #[expected_failure(abort_code = ENO_FILL, location = Self)]
    fun test_empty_order_book_failure(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
        taker: signer,
    ) acquires RouterState {
        use aptos_clob_swap::swap_vault;

        initialize_for_test(&publisher, &aptos_framework);
        let taker_address = signer::address_of(&taker);
        let base = create_test_asset_and_mint(&creator, b"ROUTER_BASE_EMPTY", taker_address, 100);
        let quote = create_test_asset_and_mint(&creator, b"ROUTER_QUOTE_EMPTY", taker_address, 0);
        swap_vault::deposit(&taker, base, 100);
        swap_market_registry::create_market(&publisher, base, quote, 100, 1, 1, 1, 0);
        initialize_market(&publisher, 0);

        swap_exact_in_internal(&taker, 0, false, 100, 1, 100, 10);
    }

    #[test(
        aptos_framework = @0x1,
        publisher = @aptos_clob_swap,
        creator = @0xa11ce,
        trader = @0xd,
    )]
    fun test_self_trade_is_rejected(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
        trader: signer,
    ) acquires RouterState {
        use aptos_clob_swap::swap_vault;

        initialize_for_test(&publisher, &aptos_framework);
        let trader_address = signer::address_of(&trader);
        let base = create_test_asset_and_mint(&creator, b"SELF_BASE", trader_address, 200);
        let quote = create_test_asset_and_mint(&creator, b"SELF_QUOTE", trader_address, 220);
        swap_vault::deposit(&trader, base, 200);
        swap_vault::deposit(&trader, quote, 220);
        swap_market_registry::create_market(&publisher, base, quote, 100, 1, 1, 1, 1_000);
        initialize_market(&publisher, 0);
        place_limit_order_internal(&trader, 0, 200, 100, false, true, 10);

        let callbacks = swap_clearinghouse::callbacks();
        let state = borrow_global_mut<RouterState>(@aptos_clob_swap);
        let result = order_placement::place_limit_order(
            state.markets.borrow_mut(0),
            &trader,
            200,
            100,
            true,
            order_book_types::immediate_or_cancel(),
            option::none(),
            swap_clearinghouse::new_order_metadata(0),
            option::none(),
            10,
            true,
            &callbacks,
        );
        let (_, _, cancel_reason, _, _, _) = order_placement::destroy_order_match_result(result);
        assert!(cancel_reason.is_some(), 100);
        assert!(
            order_placement::is_ioc_violation(cancel_reason.destroy_some()),
            101,
        );
        assert!(swap_vault::available_balance(trader_address, quote) == 220, 102);
        assert!(swap_vault::available_balance(trader_address, base) == 200, 103);
        assert!(swap_vault::reserved_balance(trader_address, base) == 0, 104);
        assert!(best_ask_price(0).is_none(), 105);
    }

    #[test(
        aptos_framework = @0x1,
        publisher = @aptos_clob_swap,
        creator = @0xa11ce,
        maker = @0xb,
        taker = @0xc,
    )]
    fun test_exact_out_buy(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
        maker: signer,
        taker: signer,
    ) acquires RouterState {
        use aptos_framework::event;
        use aptos_clob_swap::swap_vault;

        initialize_for_test(&publisher, &aptos_framework);
        let maker_address = signer::address_of(&maker);
        let taker_address = signer::address_of(&taker);
        let base = create_test_asset_and_mint(&creator, b"EXACT_OUT_BASE", maker_address, 100);
        let quote = create_test_asset_and_mint(&creator, b"EXACT_OUT_QUOTE", taker_address, 220);
        swap_vault::deposit(&maker, base, 100);
        swap_vault::deposit(&taker, quote, 220);
        swap_market_registry::create_market(&publisher, base, quote, 100, 1, 1, 1, 1_000);
        initialize_market(&publisher, 0);

        place_limit_order_internal(&maker, 0, 200, 100, false, true, 10);
        let outcome = swap_exact_out_internal(&taker, 0, true, 100, 220, 200, 10);
        assert!(outcome_amount_in_used(&outcome) == 220, 100);
        assert!(outcome_amount_out(&outcome) == 100, 101);
        assert!(swap_vault::available_balance(taker_address, base) == 100, 102);
        let swaps = event::emitted_events<swap_events::SwapExecuted>();
        assert!(swaps.length() == 1, 103);
        assert!(swap_events::swap_is_exact_out(&swaps[0]), 104);
    }

    #[test(
        aptos_framework = @0x1,
        publisher = @aptos_clob_swap,
        creator = @0xa11ce,
        maker = @0xb,
        taker = @0xc,
    )]
    #[expected_failure(abort_code = EEXACT_OUT_NOT_FILLED, location = Self)]
    fun test_exact_out_buy_requires_full_fill(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
        maker: signer,
        taker: signer,
    ) acquires RouterState {
        use aptos_clob_swap::swap_vault;

        initialize_for_test(&publisher, &aptos_framework);
        let maker_address = signer::address_of(&maker);
        let taker_address = signer::address_of(&taker);
        let base = create_test_asset_and_mint(&creator, b"EXACT_PART_BASE", maker_address, 50);
        let quote = create_test_asset_and_mint(&creator, b"EXACT_PART_QUOTE", taker_address, 220);
        swap_vault::deposit(&maker, base, 50);
        swap_vault::deposit(&taker, quote, 220);
        swap_market_registry::create_market(&publisher, base, quote, 100, 1, 1, 1, 1_000);
        initialize_market(&publisher, 0);

        place_limit_order_internal(&maker, 0, 200, 50, false, true, 10);
        swap_exact_out_internal(&taker, 0, true, 100, 220, 200, 10);
    }

    #[test(
        aptos_framework = @0x1,
        publisher = @aptos_clob_swap,
        creator = @0xa11ce,
        maker = @0xb,
        taker = @0xc,
    )]
    #[expected_failure(abort_code = EMAX_AMOUNT_IN, location = Self)]
    fun test_exact_out_buy_enforces_max_input(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
        maker: signer,
        taker: signer,
    ) acquires RouterState {
        use aptos_clob_swap::swap_vault;

        initialize_for_test(&publisher, &aptos_framework);
        let maker_address = signer::address_of(&maker);
        let taker_address = signer::address_of(&taker);
        let base = create_test_asset_and_mint(&creator, b"EXACT_MAX_BASE", maker_address, 100);
        let quote = create_test_asset_and_mint(&creator, b"EXACT_MAX_QUOTE", taker_address, 220);
        swap_vault::deposit(&maker, base, 100);
        swap_vault::deposit(&taker, quote, 220);
        swap_market_registry::create_market(&publisher, base, quote, 100, 1, 1, 1, 1_000);
        initialize_market(&publisher, 0);

        place_limit_order_internal(&maker, 0, 200, 100, false, true, 10);
        swap_exact_out_internal(&taker, 0, true, 100, 219, 200, 10);
    }

    #[test(taker = @0xc)]
    #[expected_failure(abort_code = EEXACT_OUT_SELL_UNSUPPORTED, location = Self)]
    fun test_exact_out_sell_is_rejected(taker: signer) acquires RouterState {
        swap_exact_out_internal(&taker, 0, false, 100, 100, 1, 1);
    }

    #[test(
        aptos_framework = @0x1,
        publisher = @aptos_clob_swap,
        creator = @0xa11ce,
        maker = @0xb,
    )]
    fun test_batch_order_lifecycle(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
        maker: signer,
    ) acquires RouterState {
        use aptos_framework::event;
        use aptos_clob_swap::swap_vault;

        initialize_for_test(&publisher, &aptos_framework);
        let maker_address = signer::address_of(&maker);
        let base = create_test_asset_and_mint(&creator, b"BATCH_BASE", maker_address, 1_000);
        let quote = create_test_asset_and_mint(&creator, b"BATCH_QUOTE", maker_address, 10_000);
        swap_vault::deposit(&maker, base, 1_000);
        swap_vault::deposit(&maker, quote, 10_000);
        swap_market_registry::create_market(&publisher, base, quote, 100, 1, 10, 10, 0);
        initialize_market(&publisher, 0);

        place_limit_orders_batch(
            &maker,
            0,
            vector[190, 180, 210, 220],
            vector[100, 100, 100, 100],
            vector[true, true, false, false],
            vector[
                string::utf8(b"batch-bid-1"),
                string::utf8(b"batch-bid-2"),
                string::utf8(b"batch-ask-1"),
                string::utf8(b"batch-ask-2"),
            ],
            20,
        );
        assert!(event::emitted_events<swap_events::OrderPlaced>().length() == 4, 100);
        assert!(swap_vault::reserved_balance(maker_address, quote) == 370, 101);
        assert!(swap_vault::reserved_balance(maker_address, base) == 200, 102);

        cancel_orders_by_client_id_batch(
            &maker,
            0,
            vector[
                string::utf8(b"batch-bid-1"),
                string::utf8(b"already-filled"),
                string::utf8(b"batch-bid-2"),
                string::utf8(b"batch-ask-1"),
                string::utf8(b"batch-ask-2"),
            ],
        );
        assert!(swap_vault::reserved_balance(maker_address, quote) == 0, 103);
        assert!(swap_vault::reserved_balance(maker_address, base) == 0, 104);
        assert!(
            event::emitted_events<swap_events::OrderCancelledByClientId>().length() == 4,
            105,
        );
    }

    #[test(maker = @0xb)]
    #[expected_failure(abort_code = EINVALID_BATCH, location = Self)]
    fun test_empty_order_batch_is_rejected(maker: signer) acquires RouterState {
        place_limit_orders_batch(
            &maker,
            0,
            vector[],
            vector[],
            vector[],
            vector[],
            20,
        );
    }

    #[test(
        aptos_framework = @0x1,
        publisher = @aptos_clob_swap,
        creator = @0xa11ce,
        maker = @0xb,
    )]
    #[expected_failure(abort_code = EMARKET_DISABLED, location = Self)]
    fun test_paused_market_rejects_new_orders(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
        maker: signer,
    ) acquires RouterState {
        initialize_for_test(&publisher, &aptos_framework);
        let maker_address = signer::address_of(&maker);
        let base = create_test_asset_and_mint(&creator, b"PAUSED_BASE", maker_address, 0);
        let quote = create_test_asset_and_mint(&creator, b"PAUSED_QUOTE", maker_address, 0);
        swap_market_registry::create_market(&publisher, base, quote, 100, 1, 1, 1, 0);
        initialize_market(&publisher, 0);
        swap_market_registry::set_market_enabled(&publisher, 0, false);

        place_limit_order_internal(&maker, 0, 200, 100, false, true, 10);
    }

    #[test(
        aptos_framework = @0x1,
        publisher = @aptos_clob_swap,
        creator = @0xa11ce,
        maker = @0xb,
    )]
    fun test_paused_market_allows_cancellation(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
        maker: signer,
    ) acquires RouterState {
        use aptos_clob_swap::swap_vault;

        initialize_for_test(&publisher, &aptos_framework);
        let maker_address = signer::address_of(&maker);
        let base = create_test_asset_and_mint(&creator, b"PAUSED_CANCEL_BASE", maker_address, 100);
        let quote = create_test_asset_and_mint(&creator, b"PAUSED_CANCEL_QUOTE", maker_address, 0);
        swap_vault::deposit(&maker, base, 100);
        swap_market_registry::create_market(&publisher, base, quote, 100, 1, 1, 1, 0);
        initialize_market(&publisher, 0);

        let order_id = place_limit_order_internal(&maker, 0, 200, 100, false, true, 10);
        assert!(swap_vault::reserved_balance(maker_address, base) == 100, 100);
        swap_market_registry::set_market_enabled(&publisher, 0, false);
        cancel_order(&maker, 0, order_id);
        assert!(swap_vault::reserved_balance(maker_address, base) == 0, 101);
        assert!(swap_vault::available_balance(maker_address, base) == 100, 102);
    }

    #[test(
        aptos_framework = @0x1,
        publisher = @aptos_clob_swap,
        creator = @0xa11ce,
        attacker = @0xbad,
    )]
    #[expected_failure(abort_code = ENOT_ADMIN, location = Self)]
    fun test_non_admin_cannot_initialize_market(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
        attacker: signer,
    ) acquires RouterState {
        initialize_for_test(&publisher, &aptos_framework);
        let attacker_address = signer::address_of(&attacker);
        let base = create_test_asset_and_mint(&creator, b"ADMIN_BASE", attacker_address, 0);
        let quote = create_test_asset_and_mint(&creator, b"ADMIN_QUOTE", attacker_address, 0);
        swap_market_registry::create_market(&publisher, base, quote, 1, 1, 1, 1, 0);
        initialize_market(&attacker, 0);
    }
}
