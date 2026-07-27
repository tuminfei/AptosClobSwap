#[test_only]
module aptos_meme_launch_v2::meme_launchpad_tests {
    use std::option;
    use std::signer;
    use aptos_framework::aptos_coin;
    use aptos_framework::event;
    use aptos_framework::fungible_asset::{Self, Metadata};
    use aptos_framework::object;
    use aptos_framework::primary_fungible_store;
    use aptos_framework::timestamp;
    use aptos_clob_swap::meme_market_adapter;
    use aptos_clob_swap::swap_market_registry;
    use aptos_clob_swap::swap_router;
    use aptos_clob_swap::swap_vault;
    use aptos_meme_launch_v2::meme_config;
    use aptos_meme_launch_v2::meme_events;
    use aptos_meme_launch_v2::meme_launchpad;
    use aptos_meme_launch_v2::meme_registry;
    use aptos_meme_launch_v2::meme_status;

    fun fund_apt(account: address, amount: u64) {
        let apt = aptos_coin::mint_apt_fa_for_test(amount);
        primary_fungible_store::deposit(account, apt);
    }

    #[test(
        aptos_framework = @aptos_framework,
        publisher = @aptos_meme_launch_v2,
        creator = @0xa11ce,
        trader = @0xb0b,
    )]
    fun test_curve_buy_and_sell_asset_conservation(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
        trader: signer,
    ) {
        let launch_id = meme_launchpad::initialize_test_launch(
            &aptos_framework,
            &publisher,
            &creator,
        );
        let trader_address = signer::address_of(&trader);
        let metadata = meme_launchpad::metadata(launch_id);
        fund_apt(trader_address, 1_000_000);

        let (
            token_out,
            net_apt_in,
            buy_fee,
            buy_protocol_fee,
            buy_creator_fee,
        ) = meme_launchpad::quote_buy(launch_id, 10_000);
        meme_launchpad::buy_exact_in(
            &trader,
            launch_id,
            10_000,
            token_out,
            100,
        );
        assert!(
            primary_fungible_store::balance(trader_address, metadata)
                == token_out,
            100,
        );
        assert!(
            primary_fungible_store::balance(
                trader_address,
                object::address_to_object<Metadata>(@aptos_fungible_asset),
            ) == 990_000,
            101,
        );
        assert!(meme_launchpad::real_apt_reserve(launch_id) == net_apt_in, 102);
        assert!(meme_launchpad::launch_apt_balance(launch_id) == net_apt_in, 103);
        assert!(meme_launchpad::fee_vault_apt_balance() == buy_fee, 104);
        let (protocol_fee_balance, creator_fee_balance) =
            meme_launchpad::fee_balances(launch_id);
        assert!(
            protocol_fee_balance == buy_protocol_fee
                && creator_fee_balance == buy_creator_fee,
            105,
        );
        assert!(!meme_launchpad::has_protocol_burn_ref(launch_id), 106);
        assert!(
            meme_launchpad::status(launch_id) == meme_status::curve_active(),
            107,
        );

        let token_in = token_out / 2;
        let (
            apt_out,
            gross_apt_out,
            sell_fee,
            sell_protocol_fee,
            sell_creator_fee,
        ) = meme_launchpad::quote_sell(launch_id, token_in);
        meme_launchpad::sell_exact_in(
            &trader,
            launch_id,
            token_in,
            apt_out,
            100,
        );
        assert!(
            primary_fungible_store::balance(trader_address, metadata)
                == token_out - token_in,
            108,
        );
        assert!(
            meme_launchpad::real_apt_reserve(launch_id)
                == net_apt_in - gross_apt_out,
            109,
        );
        assert!(
            meme_launchpad::launch_apt_balance(launch_id)
                == net_apt_in - gross_apt_out,
            110,
        );
        assert!(
            meme_launchpad::fee_vault_apt_balance() == buy_fee + sell_fee,
            111,
        );
        let (protocol_fee_balance, creator_fee_balance) =
            meme_launchpad::fee_balances(launch_id);
        assert!(
            protocol_fee_balance
                    == buy_protocol_fee + sell_protocol_fee
                && creator_fee_balance
                    == buy_creator_fee + sell_creator_fee,
            112,
        );
        assert!(
            meme_launchpad::curve_token_reserve(launch_id)
                == meme_launchpad::launch_token_balance(launch_id),
            113,
        );
        assert!(
            primary_fungible_store::balance(
                trader_address,
                object::address_to_object<Metadata>(@aptos_fungible_asset),
            ) == 990_000 + apt_out,
            114,
        );

        let trade_events = event::emitted_events<meme_events::CurveTrade>();
        let fee_events =
            event::emitted_events<meme_events::LaunchFeeCollected>();
        assert!(trade_events.length() == 2, 115);
        assert!(fee_events.length() == 2, 116);
    }

    #[test(
        aptos_framework = @aptos_framework,
        publisher = @aptos_meme_launch_v2,
        creator = @0xa11ce,
        trader_a = @0xb0b,
        trader_b = @0xb0c,
    )]
    fun test_randomized_real_fa_asset_conservation(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
        trader_a: signer,
        trader_b: signer,
    ) {
        let launch_id = meme_launchpad::initialize_test_launch(
            &aptos_framework,
            &publisher,
            &creator,
        );
        let trader_a_address = signer::address_of(&trader_a);
        let trader_b_address = signer::address_of(&trader_b);
        let metadata = meme_launchpad::metadata(launch_id);
        let initial_apt = 2_000_000;
        let fixed_supply = meme_launchpad::fixed_supply(launch_id);
        fund_apt(trader_a_address, initial_apt / 2);
        fund_apt(trader_b_address, initial_apt / 2);
        let apt_metadata =
            object::address_to_object<Metadata>(@aptos_fungible_asset);

        let seed = 29;
        let index = 0;
        while (index < 250) {
            seed = (
                ((seed as u128) * 1_103_515_245 + 12_345)
                    % 2_147_483_647
            ) as u64;
            let trader =
                if (seed % 2 == 0) { &trader_a } else { &trader_b };
            let trader_address = signer::address_of(trader);
            let trader_token_balance =
                primary_fungible_store::balance(trader_address, metadata);
            let should_buy =
                seed % 3 != 0 || trader_token_balance < 20;
            if (should_buy) {
                let apt_in = seed % 2_000 + 100;
                let (token_out, _, _, _, _) =
                    meme_launchpad::quote_buy(launch_id, apt_in);
                let apt_before =
                    primary_fungible_store::balance(
                        trader_address,
                        apt_metadata,
                    );
                meme_launchpad::buy_exact_in(
                    trader,
                    launch_id,
                    apt_in,
                    token_out,
                    100,
                );
                assert!(
                    primary_fungible_store::balance(
                        trader_address,
                        apt_metadata,
                    ) + apt_in == apt_before,
                    120,
                );
                assert!(
                    primary_fungible_store::balance(
                        trader_address,
                        metadata,
                    ) == trader_token_balance + token_out,
                    121,
                );
            } else {
                let token_in = trader_token_balance / 20;
                let (apt_out, _, _, _, _) =
                    meme_launchpad::quote_sell(launch_id, token_in);
                let apt_before =
                    primary_fungible_store::balance(
                        trader_address,
                        apt_metadata,
                    );
                meme_launchpad::sell_exact_in(
                    trader,
                    launch_id,
                    token_in,
                    apt_out,
                    100,
                );
                assert!(
                    primary_fungible_store::balance(
                        trader_address,
                        apt_metadata,
                    ) == apt_before + apt_out,
                    122,
                );
                assert!(
                    primary_fungible_store::balance(
                        trader_address,
                        metadata,
                    ) + token_in == trader_token_balance,
                    123,
                );
            };

            let launch_apt =
                meme_launchpad::launch_apt_balance(launch_id);
            let fee_apt = meme_launchpad::fee_vault_apt_balance();
            assert!(
                primary_fungible_store::balance(
                    trader_a_address,
                    apt_metadata,
                )
                    + primary_fungible_store::balance(
                        trader_b_address,
                        apt_metadata,
                    )
                    + launch_apt
                    + fee_apt
                    == initial_apt,
                124,
            );
            assert!(
                primary_fungible_store::balance(
                    trader_a_address,
                    metadata,
                )
                    + primary_fungible_store::balance(
                        trader_b_address,
                        metadata,
                    )
                    + meme_launchpad::launch_token_balance(launch_id)
                    == fixed_supply,
                125,
            );
            assert!(
                meme_launchpad::real_apt_reserve(launch_id) == launch_apt,
                126,
            );
            assert!(
                meme_launchpad::curve_token_reserve(launch_id)
                    == meme_launchpad::launch_token_balance(launch_id),
                127,
            );
            let (protocol_fee, creator_fee) =
                meme_launchpad::fee_balances(launch_id);
            assert!(protocol_fee + creator_fee == fee_apt, 128);
            assert!(
                fungible_asset::supply(metadata)
                    == option::some((fixed_supply as u128)),
                129,
            );
            assert!(
                meme_launchpad::status(launch_id)
                    == meme_status::curve_active(),
                130,
            );
            index = index + 1;
        };
    }

    #[test(
        aptos_framework = @aptos_framework,
        publisher = @aptos_meme_launch_v2,
        creator = @0xa11ce,
        trader = @0xb0b,
    )]
    #[expected_failure(
        abort_code = 5,
        location = aptos_meme_launch_v2::meme_launchpad,
    )]
    fun test_buy_slippage_rolls_back(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
        trader: signer,
    ) {
        let launch_id = meme_launchpad::initialize_test_launch(
            &aptos_framework,
            &publisher,
            &creator,
        );
        fund_apt(signer::address_of(&trader), 100_000);
        let (token_out, _, _, _, _) =
            meme_launchpad::quote_buy(launch_id, 10_000);
        meme_launchpad::buy_exact_in(
            &trader,
            launch_id,
            10_000,
            token_out + 1,
            100,
        );
    }

    #[test(
        aptos_framework = @aptos_framework,
        publisher = @aptos_meme_launch_v2,
        creator = @0xa11ce,
        trader = @0xb0b,
    )]
    #[expected_failure(
        abort_code = 6,
        location = aptos_meme_launch_v2::meme_launchpad,
    )]
    fun test_buy_deadline_is_enforced(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
        trader: signer,
    ) {
        let launch_id = meme_launchpad::initialize_test_launch(
            &aptos_framework,
            &publisher,
            &creator,
        );
        fund_apt(signer::address_of(&trader), 100_000);
        timestamp::update_global_time_for_test_secs(10);
        meme_launchpad::buy_exact_in(&trader, launch_id, 10_000, 1, 9);
    }

    #[test(
        aptos_framework = @aptos_framework,
        publisher = @aptos_meme_launch_v2,
        creator = @0xa11ce,
    )]
    fun test_untraded_cancel_burns_supply_and_capabilities(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
    ) {
        let launch_id = meme_launchpad::initialize_test_launch(
            &aptos_framework,
            &publisher,
            &creator,
        );
        let metadata = meme_launchpad::metadata(launch_id);
        meme_launchpad::cancel_untraded_launch(&creator, launch_id);
        assert!(
            fungible_asset::supply(metadata) == option::some(0),
            100,
        );
        assert!(meme_launchpad::launch_token_balance(launch_id) == 0, 101);
        assert!(
            meme_launchpad::status(launch_id) == meme_status::cancelled(),
            102,
        );
        assert!(!meme_launchpad::has_protocol_burn_ref(launch_id), 103);
        assert!(!meme_launchpad::has_protocol_transfer_ref(launch_id), 104);
    }

    #[test(
        aptos_framework = @aptos_framework,
        publisher = @aptos_meme_launch_v2,
        creator = @0xa11ce,
        trader = @0xb0b,
    )]
    fun test_graduation_threshold_pauses_buy_until_reserve_recedes(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
        trader: signer,
    ) {
        let launch_id = meme_launchpad::initialize_test_launch(
            &aptos_framework,
            &publisher,
            &creator,
        );
        let trader_address = signer::address_of(&trader);
        fund_apt(trader_address, 700_000);
        let (token_out, _, _, _, _) =
            meme_launchpad::quote_buy(launch_id, 600_000);
        meme_launchpad::buy_exact_in(
            &trader,
            launch_id,
            600_000,
            token_out,
            100,
        );
        assert!(
            meme_launchpad::real_apt_reserve(launch_id) >= 500_000,
            100,
        );
        assert!(
            meme_launchpad::status(launch_id) == meme_status::buy_paused(),
            101,
        );

        let (apt_out, _, _, _, _) =
            meme_launchpad::quote_sell(launch_id, token_out);
        meme_launchpad::sell_exact_in(
            &trader,
            launch_id,
            token_out,
            apt_out,
            100,
        );
        assert!(
            meme_launchpad::real_apt_reserve(launch_id) < 500_000,
            102,
        );
        assert!(
            meme_launchpad::status(launch_id) == meme_status::curve_active(),
            103,
        );
    }

    #[test(
        aptos_framework = @aptos_framework,
        publisher = @aptos_meme_launch_v2,
        creator = @0xa11ce,
        receiver = @0xb0b,
    )]
    #[expected_failure(
        abort_code = 2,
        location = aptos_meme_launch_v2::meme_launchpad,
    )]
    fun test_user_transfer_is_locked_before_graduation(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
        receiver: signer,
    ) {
        let launch_id = meme_launchpad::initialize_test_launch(
            &aptos_framework,
            &publisher,
            &creator,
        );
        let metadata = meme_launchpad::metadata(launch_id);
        meme_launchpad::transfer_from_launch_for_test(
            launch_id,
            signer::address_of(&creator),
            100,
        );
        primary_fungible_store::transfer(
            &creator,
            metadata,
            signer::address_of(&receiver),
            1,
        );
    }

    #[test(
        aptos_framework = @aptos_framework,
        publisher = @aptos_meme_launch_v2,
        creator = @0xa11ce,
        receiver = @0xb0b,
    )]
    fun test_user_transfer_opens_after_graduation(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
        receiver: signer,
    ) {
        let launch_id = meme_launchpad::initialize_test_launch(
            &aptos_framework,
            &publisher,
            &creator,
        );
        let metadata = meme_launchpad::metadata(launch_id);
        meme_launchpad::transfer_from_launch_for_test(
            launch_id,
            signer::address_of(&creator),
            100,
        );
        meme_launchpad::set_clob_active_for_test(launch_id);

        primary_fungible_store::transfer(
            &creator,
            metadata,
            signer::address_of(&receiver),
            40,
        );
        assert!(primary_fungible_store::balance(
            signer::address_of(&creator),
            metadata,
        ) == 60, 100);
        assert!(primary_fungible_store::balance(
            signer::address_of(&receiver),
            metadata,
        ) == 40, 101);
    }

    #[test(
        aptos_framework = @aptos_framework,
        clob_publisher = @aptos_clob_swap,
        publisher = @aptos_meme_launch_v2,
        creator = @0xa11ce,
        trader = @0xb0b,
        keeper = @0xcafe,
    )]
    fun test_permissionless_graduation_is_atomic_and_locks_liquidity(
        aptos_framework: signer,
        clob_publisher: signer,
        publisher: signer,
        creator: signer,
        trader: signer,
        keeper: signer,
    ) {
        meme_market_adapter::initialize_integration_for_test(
            &clob_publisher,
            &aptos_framework,
        );
        let launch_id = meme_launchpad::initialize_test_launch(
            &aptos_framework,
            &publisher,
            &creator,
        );
        meme_market_adapter::set_integrator(
            &clob_publisher,
            meme_config::controller_address(),
            true,
        );
        let trader_address = signer::address_of(&trader);
        fund_apt(trader_address, 700_000);
        let (token_out, _, _, _, _) =
            meme_launchpad::quote_buy(launch_id, 600_000);
        meme_launchpad::buy_exact_in(
            &trader,
            launch_id,
            600_000,
            token_out,
            100,
        );
        let apt_liquidity =
            meme_launchpad::real_apt_reserve(launch_id);
        let token_liquidity =
            meme_launchpad::curve_token_reserve(launch_id);
        let launch_address = meme_registry::launch_address(launch_id);
        let metadata = meme_launchpad::metadata(launch_id);
        let apt_metadata =
            object::address_to_object<Metadata>(@aptos_fungible_asset);

        meme_launchpad::graduate(&keeper, launch_id);

        assert!(
            meme_launchpad::status(launch_id) == meme_status::clob_active(),
            200,
        );
        assert!(meme_launchpad::market_id(launch_id) == option::some(0), 201);
        assert!(swap_market_registry::market_count() == 1, 202);
        assert!(swap_router::market_engine_exists(0), 203);
        assert!(!meme_launchpad::has_protocol_transfer_ref(launch_id), 204);
        assert!(meme_launchpad::launch_token_balance(launch_id) == 0, 205);
        assert!(meme_launchpad::launch_apt_balance(launch_id) == 0, 206);
        assert!(meme_launchpad::curve_token_reserve(launch_id) == 0, 207);
        assert!(meme_launchpad::real_apt_reserve(launch_id) == 0, 208);

        let token_available =
            swap_vault::available_balance(launch_address, metadata);
        let token_reserved =
            swap_vault::reserved_balance(launch_address, metadata);
        let apt_available =
            swap_vault::available_balance(launch_address, apt_metadata);
        let apt_reserved =
            swap_vault::reserved_balance(launch_address, apt_metadata);
        assert!(
            token_available + token_reserved == token_liquidity,
            209,
        );
        assert!(
            apt_available + apt_reserved == apt_liquidity,
            210,
        );
        assert!(token_available > 0 && token_reserved > 0, 211);
        assert!(apt_available > 0 && apt_reserved > 0, 212);

        let best_bid = swap_router::best_bid_price(0);
        let best_ask = swap_router::best_ask_price(0);
        assert!(
            best_bid.is_some()
                && best_ask.is_some()
                && *best_bid.borrow() < *best_ask.borrow(),
            213,
        );
        let (
            graduated_market_id,
            anchor_price,
            recorded_apt,
            recorded_token,
            client_order_count,
            liquidity_locked,
        ) = meme_launchpad::graduation_info(launch_id);
        assert!(
            graduated_market_id == 0
                && anchor_price > 0
                && recorded_apt == apt_liquidity
                && recorded_token == token_liquidity
                && client_order_count == 8
                && liquidity_locked,
            214,
        );

        primary_fungible_store::transfer(
            &trader,
            metadata,
            signer::address_of(&creator),
            1,
        );
        assert!(
            primary_fungible_store::balance(
                signer::address_of(&creator),
                metadata,
            ) == 1,
            215,
        );
        let started_events =
            event::emitted_events<meme_events::GraduationStarted>();
        let graduated_events =
            event::emitted_events<meme_events::MemeGraduated>();
        assert!(started_events.length() == 1, 216);
        assert!(graduated_events.length() == 1, 217);
    }

    #[test(
        aptos_framework = @aptos_framework,
        clob_publisher = @aptos_clob_swap,
        publisher = @aptos_meme_launch_v2,
        creator = @0xa11ce,
        trader = @0xb0b,
        keeper = @0xcafe,
    )]
    #[expected_failure(
        abort_code = 2,
        location = aptos_clob_swap::meme_market_adapter,
    )]
    fun test_graduation_requires_authorized_adapter(
        aptos_framework: signer,
        clob_publisher: signer,
        publisher: signer,
        creator: signer,
        trader: signer,
        keeper: signer,
    ) {
        meme_market_adapter::initialize_integration_for_test(
            &clob_publisher,
            &aptos_framework,
        );
        let launch_id = meme_launchpad::initialize_test_launch(
            &aptos_framework,
            &publisher,
            &creator,
        );
        fund_apt(signer::address_of(&trader), 700_000);
        let (token_out, _, _, _, _) =
            meme_launchpad::quote_buy(launch_id, 600_000);
        meme_launchpad::buy_exact_in(
            &trader,
            launch_id,
            600_000,
            token_out,
            100,
        );
        meme_launchpad::graduate(&keeper, launch_id);
    }

    #[test(
        aptos_framework = @aptos_framework,
        publisher = @aptos_meme_launch_v2,
        creator = @0xa11ce,
        keeper = @0xcafe,
    )]
    #[expected_failure(
        abort_code = 9,
        location = aptos_meme_launch_v2::meme_launchpad,
    )]
    fun test_graduation_rejects_insufficient_threshold(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
        keeper: signer,
    ) {
        let launch_id = meme_launchpad::initialize_test_launch(
            &aptos_framework,
            &publisher,
            &creator,
        );
        meme_launchpad::graduate(&keeper, launch_id);
    }

    #[test(
        aptos_framework = @aptos_framework,
        clob_publisher = @aptos_clob_swap,
        publisher = @aptos_meme_launch_v2,
        creator = @0xa11ce,
        trader = @0xb0b,
        keeper = @0xcafe,
    )]
    #[expected_failure(
        abort_code = 10,
        location = aptos_meme_launch_v2::meme_launchpad,
    )]
    fun test_graduation_cannot_be_replayed(
        aptos_framework: signer,
        clob_publisher: signer,
        publisher: signer,
        creator: signer,
        trader: signer,
        keeper: signer,
    ) {
        meme_market_adapter::initialize_integration_for_test(
            &clob_publisher,
            &aptos_framework,
        );
        let launch_id = meme_launchpad::initialize_test_launch(
            &aptos_framework,
            &publisher,
            &creator,
        );
        meme_market_adapter::set_integrator(
            &clob_publisher,
            meme_config::controller_address(),
            true,
        );
        fund_apt(signer::address_of(&trader), 700_000);
        let (token_out, _, _, _, _) =
            meme_launchpad::quote_buy(launch_id, 600_000);
        meme_launchpad::buy_exact_in(
            &trader,
            launch_id,
            600_000,
            token_out,
            100,
        );
        meme_launchpad::graduate(&keeper, launch_id);
        meme_launchpad::graduate(&keeper, launch_id);
    }

    #[test(
        aptos_framework = @aptos_framework,
        clob_publisher = @aptos_clob_swap,
        publisher = @aptos_meme_launch_v2,
        creator = @0xa11ce,
        trader = @0xb0b,
    )]
    fun test_threshold_buy_can_atomically_graduate(
        aptos_framework: signer,
        clob_publisher: signer,
        publisher: signer,
        creator: signer,
        trader: signer,
    ) {
        meme_market_adapter::initialize_integration_for_test(
            &clob_publisher,
            &aptos_framework,
        );
        let launch_id = meme_launchpad::initialize_test_launch(
            &aptos_framework,
            &publisher,
            &creator,
        );
        meme_market_adapter::set_integrator(
            &clob_publisher,
            meme_config::controller_address(),
            true,
        );
        let trader_address = signer::address_of(&trader);
        fund_apt(trader_address, 700_000);
        let (token_out, _, _, _, _) =
            meme_launchpad::quote_buy(launch_id, 600_000);

        meme_launchpad::buy_exact_in_and_graduate(
            &trader,
            launch_id,
            600_000,
            token_out,
            100,
        );

        assert!(
            meme_launchpad::status(launch_id) == meme_status::clob_active(),
            300,
        );
        assert!(meme_launchpad::market_id(launch_id) == option::some(0), 301);
        assert!(swap_router::market_engine_exists(0), 302);
        assert!(
            primary_fungible_store::balance(
                trader_address,
                meme_launchpad::metadata(launch_id),
            ) == token_out,
            303,
        );
        assert!(!meme_launchpad::has_protocol_transfer_ref(launch_id), 304);
    }

    #[test(
        aptos_framework = @aptos_framework,
        clob_publisher = @aptos_clob_swap,
        publisher = @aptos_meme_launch_v2,
        creator = @0xa11ce,
        trader = @0xb0b,
        keeper = @0xcafe,
    )]
    #[expected_failure(
        abort_code = 4,
        location = aptos_clob_swap::swap_router,
    )]
    fun test_initial_order_failure_aborts_graduation(
        aptos_framework: signer,
        clob_publisher: signer,
        publisher: signer,
        creator: signer,
        trader: signer,
        keeper: signer,
    ) {
        meme_market_adapter::initialize_integration_for_test(
            &clob_publisher,
            &aptos_framework,
        );
        let launch_id = meme_launchpad::initialize_test_launch(
            &aptos_framework,
            &publisher,
            &creator,
        );
        meme_market_adapter::set_integrator(
            &clob_publisher,
            meme_config::controller_address(),
            true,
        );
        fund_apt(signer::address_of(&trader), 700_000);
        let (token_out, _, _, _, _) =
            meme_launchpad::quote_buy(launch_id, 600_000);
        meme_launchpad::buy_exact_in(
            &trader,
            launch_id,
            600_000,
            token_out,
            100,
        );
        meme_launchpad::graduate_with_invalid_order_for_test(
            &keeper,
            launch_id,
        );
    }

    #[test(
        aptos_framework = @aptos_framework,
        clob_publisher = @aptos_clob_swap,
        publisher = @aptos_meme_launch_v2,
        creator = @0xa11ce,
        trader = @0xb0b,
        keeper = @0xcafe,
    )]
    #[expected_failure(
        abort_code = 3,
        location = aptos_clob_swap::meme_market_adapter,
    )]
    fun test_invalid_vault_assets_abort_graduation(
        aptos_framework: signer,
        clob_publisher: signer,
        publisher: signer,
        creator: signer,
        trader: signer,
        keeper: signer,
    ) {
        meme_market_adapter::initialize_integration_for_test(
            &clob_publisher,
            &aptos_framework,
        );
        let launch_id = meme_launchpad::initialize_test_launch(
            &aptos_framework,
            &publisher,
            &creator,
        );
        meme_market_adapter::set_integrator(
            &clob_publisher,
            meme_config::controller_address(),
            true,
        );
        fund_apt(signer::address_of(&trader), 700_000);
        let (token_out, _, _, _, _) =
            meme_launchpad::quote_buy(launch_id, 600_000);
        meme_launchpad::buy_exact_in(
            &trader,
            launch_id,
            600_000,
            token_out,
            100,
        );
        meme_launchpad::graduate_with_invalid_liquidity_for_test(
            &keeper,
            launch_id,
        );
    }

    #[test(
        aptos_framework = @aptos_framework,
        clob_publisher = @aptos_clob_swap,
        publisher = @aptos_meme_launch_v2,
        creator = @0xa11ce,
        seller = @0xb0b,
        buyer = @0xd00d,
        keeper = @0xcafe,
    )]
    fun test_post_graduation_clob_trade_cancel_and_withdraw(
        aptos_framework: signer,
        clob_publisher: signer,
        publisher: signer,
        creator: signer,
        seller: signer,
        buyer: signer,
        keeper: signer,
    ) {
        meme_market_adapter::initialize_integration_for_test(
            &clob_publisher,
            &aptos_framework,
        );
        let launch_id = meme_launchpad::initialize_test_launch(
            &aptos_framework,
            &publisher,
            &creator,
        );
        meme_market_adapter::set_integrator(
            &clob_publisher,
            meme_config::controller_address(),
            true,
        );
        let seller_address = signer::address_of(&seller);
        let buyer_address = signer::address_of(&buyer);
        fund_apt(seller_address, 700_000);
        fund_apt(buyer_address, 200_000);
        let (token_out, _, _, _, _) =
            meme_launchpad::quote_buy(launch_id, 600_000);
        meme_launchpad::buy_exact_in(
            &seller,
            launch_id,
            600_000,
            token_out,
            100,
        );
        meme_launchpad::graduate(&keeper, launch_id);

        let metadata = meme_launchpad::metadata(launch_id);
        let apt_metadata =
            object::address_to_object<Metadata>(@aptos_fungible_asset);
        swap_vault::deposit(&buyer, apt_metadata, 100_000);
        let best_ask = swap_router::best_ask_price(0);
        assert!(best_ask.is_some(), 400);
        swap_router::swap_exact_in(
            &buyer,
            0,
            true,
            100_000,
            1,
            *best_ask.borrow(),
            10,
        );
        let buyer_token_out =
            swap_vault::available_balance(buyer_address, metadata);
        assert!(buyer_token_out > 0, 401);
        swap_vault::withdraw(&buyer, metadata, buyer_token_out);
        assert!(
            primary_fungible_store::balance(buyer_address, metadata)
                == buyer_token_out,
            402,
        );

        let seller_token_in = 10_000;
        swap_vault::deposit(&seller, metadata, seller_token_in);
        let best_bid = swap_router::best_bid_price(0);
        assert!(best_bid.is_some(), 403);
        swap_router::swap_exact_in(
            &seller,
            0,
            false,
            seller_token_in,
            1,
            *best_bid.borrow(),
            10,
        );
        let seller_apt_out =
            swap_vault::available_balance(seller_address, apt_metadata);
        assert!(seller_apt_out > 0, 404);
        let seller_wallet_apt_before =
            primary_fungible_store::balance(seller_address, apt_metadata);
        swap_vault::withdraw(&seller, apt_metadata, seller_apt_out);
        assert!(
            primary_fungible_store::balance(seller_address, apt_metadata)
                == seller_wallet_apt_before + seller_apt_out,
            405,
        );

        let launch_address = meme_registry::launch_address(launch_id);
        let apt_reserved_before =
            swap_vault::reserved_balance(launch_address, apt_metadata);
        let apt_available_before =
            swap_vault::available_balance(launch_address, apt_metadata);
        meme_launchpad::cancel_initial_order_for_test(launch_id, 0);
        let apt_reserved_after =
            swap_vault::reserved_balance(launch_address, apt_metadata);
        let apt_available_after =
            swap_vault::available_balance(launch_address, apt_metadata);
        assert!(apt_reserved_after < apt_reserved_before, 406);
        assert!(apt_available_after > apt_available_before, 407);
        assert!(
            apt_reserved_after + apt_available_after
                == apt_reserved_before + apt_available_before,
            408,
        );
    }

    #[test(
        aptos_framework = @aptos_framework,
        publisher = @aptos_meme_launch_v2,
        creator = @0xa11ce,
        trader = @0xb0b,
    )]
    fun test_admin_and_emergency_pause_restore_exact_state(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
        trader: signer,
    ) {
        let launch_id = meme_launchpad::initialize_test_launch(
            &aptos_framework,
            &publisher,
            &creator,
        );
        fund_apt(signer::address_of(&trader), 100_000);
        let (token_out, _, _, _, _) =
            meme_launchpad::quote_buy(launch_id, 10_000);
        meme_launchpad::buy_exact_in(
            &trader,
            launch_id,
            10_000,
            token_out,
            100,
        );

        meme_launchpad::set_buy_paused(&publisher, launch_id, true);
        assert!(
            meme_launchpad::status(launch_id) == meme_status::buy_paused(),
            500,
        );
        let token_in = token_out / 10;
        let (apt_out, _, _, _, _) =
            meme_launchpad::quote_sell(launch_id, token_in);
        meme_launchpad::sell_exact_in(
            &trader,
            launch_id,
            token_in,
            apt_out,
            100,
        );
        assert!(
            meme_launchpad::status(launch_id) == meme_status::buy_paused(),
            501,
        );

        meme_launchpad::set_emergency_paused(&publisher, launch_id, true);
        assert!(
            meme_launchpad::status(launch_id)
                == meme_status::emergency_paused(),
            502,
        );
        meme_launchpad::set_emergency_paused(&publisher, launch_id, false);
        assert!(
            meme_launchpad::status(launch_id) == meme_status::buy_paused(),
            503,
        );
        meme_launchpad::set_buy_paused(&publisher, launch_id, false);
        assert!(
            meme_launchpad::status(launch_id) == meme_status::curve_active(),
            504,
        );

        meme_launchpad::set_emergency_paused(&publisher, launch_id, true);
        meme_launchpad::set_emergency_paused(&publisher, launch_id, false);
        assert!(
            meme_launchpad::status(launch_id) == meme_status::curve_active(),
            505,
        );
    }

    #[test(
        aptos_framework = @aptos_framework,
        publisher = @aptos_meme_launch_v2,
        creator = @0xa11ce,
        trader = @0xb0b,
    )]
    #[expected_failure(
        abort_code = 3,
        location = aptos_meme_launch_v2::meme_launchpad,
    )]
    fun test_admin_buy_pause_blocks_buy(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
        trader: signer,
    ) {
        let launch_id = meme_launchpad::initialize_test_launch(
            &aptos_framework,
            &publisher,
            &creator,
        );
        fund_apt(signer::address_of(&trader), 100_000);
        let (token_out, _, _, _, _) =
            meme_launchpad::quote_buy(launch_id, 10_000);
        meme_launchpad::buy_exact_in(
            &trader,
            launch_id,
            10_000,
            token_out,
            100,
        );
        meme_launchpad::set_buy_paused(&publisher, launch_id, true);
        meme_launchpad::buy_exact_in(&trader, launch_id, 1_000, 1, 100);
    }

    #[test(
        aptos_framework = @aptos_framework,
        publisher = @aptos_meme_launch_v2,
        creator = @0xa11ce,
        trader = @0xb0b,
    )]
    #[expected_failure(
        abort_code = 4,
        location = aptos_meme_launch_v2::meme_launchpad,
    )]
    fun test_emergency_pause_blocks_sell(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
        trader: signer,
    ) {
        let launch_id = meme_launchpad::initialize_test_launch(
            &aptos_framework,
            &publisher,
            &creator,
        );
        fund_apt(signer::address_of(&trader), 100_000);
        let (token_out, _, _, _, _) =
            meme_launchpad::quote_buy(launch_id, 10_000);
        meme_launchpad::buy_exact_in(
            &trader,
            launch_id,
            10_000,
            token_out,
            100,
        );
        meme_launchpad::set_emergency_paused(&publisher, launch_id, true);
        meme_launchpad::sell_exact_in(
            &trader,
            launch_id,
            token_out / 10,
            1,
            100,
        );
    }

    #[test(
        aptos_framework = @aptos_framework,
        clob_publisher = @aptos_clob_swap,
        publisher = @aptos_meme_launch_v2,
        creator = @0xa11ce,
        trader = @0xb0b,
        treasury = @0xfee,
    )]
    fun test_creator_and_protocol_fee_claims_are_isolated(
        aptos_framework: signer,
        clob_publisher: signer,
        publisher: signer,
        creator: signer,
        trader: signer,
        treasury: signer,
    ) {
        meme_market_adapter::initialize_integration_for_test(
            &clob_publisher,
            &aptos_framework,
        );
        let launch_id = meme_launchpad::initialize_test_launch(
            &aptos_framework,
            &publisher,
            &creator,
        );
        meme_market_adapter::set_integrator(
            &clob_publisher,
            meme_config::controller_address(),
            true,
        );
        fund_apt(signer::address_of(&trader), 700_000);
        let (token_out, _, _, _, _) =
            meme_launchpad::quote_buy(launch_id, 600_000);
        meme_launchpad::buy_exact_in_and_graduate(
            &trader,
            launch_id,
            600_000,
            token_out,
            100,
        );
        let (protocol_fee, creator_fee) =
            meme_launchpad::fee_balances(launch_id);
        assert!(protocol_fee > 0 && creator_fee > 0, 510);
        assert!(
            meme_launchpad::fee_vault_apt_balance()
                == protocol_fee + creator_fee,
            511,
        );

        let creator_address = signer::address_of(&creator);
        meme_launchpad::claim_creator_fee(&creator, launch_id);
        let apt_metadata =
            object::address_to_object<Metadata>(@aptos_fungible_asset);
        assert!(
            primary_fungible_store::balance(creator_address, apt_metadata)
                == creator_fee,
            512,
        );
        let (remaining_protocol_fee, remaining_creator_fee) =
            meme_launchpad::fee_balances(launch_id);
        assert!(
            remaining_protocol_fee == protocol_fee
                && remaining_creator_fee == 0,
            513,
        );
        assert!(
            meme_launchpad::fee_vault_apt_balance() == protocol_fee,
            514,
        );

        let treasury_address = signer::address_of(&treasury);
        meme_launchpad::claim_protocol_fee(
            &publisher,
            launch_id,
            treasury_address,
        );
        assert!(
            primary_fungible_store::balance(treasury_address, apt_metadata)
                == protocol_fee,
            515,
        );
        let (final_protocol_fee, final_creator_fee) =
            meme_launchpad::fee_balances(launch_id);
        assert!(
            final_protocol_fee == 0 && final_creator_fee == 0,
            516,
        );
        assert!(meme_launchpad::fee_vault_apt_balance() == 0, 517);
        assert!(meme_launchpad::launch_apt_balance(launch_id) == 0, 518);

        let creator_claims =
            event::emitted_events<meme_events::CreatorFeeClaimed>();
        let protocol_claims =
            event::emitted_events<meme_events::ProtocolFeeClaimed>();
        assert!(creator_claims.length() == 1, 519);
        assert!(protocol_claims.length() == 1, 520);
    }

    #[test(
        aptos_framework = @aptos_framework,
        publisher = @aptos_meme_launch_v2,
        creator = @0xa11ce,
        trader = @0xb0b,
    )]
    #[expected_failure(
        abort_code = 11,
        location = aptos_meme_launch_v2::meme_launchpad,
    )]
    fun test_creator_cannot_claim_before_graduation(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
        trader: signer,
    ) {
        let launch_id = meme_launchpad::initialize_test_launch(
            &aptos_framework,
            &publisher,
            &creator,
        );
        fund_apt(signer::address_of(&trader), 100_000);
        let (token_out, _, _, _, _) =
            meme_launchpad::quote_buy(launch_id, 10_000);
        meme_launchpad::buy_exact_in(
            &trader,
            launch_id,
            10_000,
            token_out,
            100,
        );
        meme_launchpad::claim_creator_fee(&creator, launch_id);
    }

    #[test(
        aptos_framework = @aptos_framework,
        publisher = @aptos_meme_launch_v2,
        creator = @0xa11ce,
        attacker = @0xbad,
    )]
    #[expected_failure(
        abort_code = 1,
        location = aptos_meme_launch_v2::meme_config,
    )]
    fun test_non_admin_cannot_pause_launch(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
        attacker: signer,
    ) {
        let launch_id = meme_launchpad::initialize_test_launch(
            &aptos_framework,
            &publisher,
            &creator,
        );
        meme_launchpad::set_emergency_paused(&attacker, launch_id, true);
    }

    #[test(
        aptos_framework = @aptos_framework,
        publisher = @aptos_meme_launch_v2,
        creator = @0xa11ce,
        trader = @0xb0b,
        attacker = @0xbad,
    )]
    #[expected_failure(
        abort_code = 7,
        location = aptos_meme_launch_v2::meme_launchpad,
    )]
    fun test_non_creator_cannot_claim_creator_fee(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
        trader: signer,
        attacker: signer,
    ) {
        let launch_id = meme_launchpad::initialize_test_launch(
            &aptos_framework,
            &publisher,
            &creator,
        );
        fund_apt(signer::address_of(&trader), 100_000);
        let (token_out, _, _, _, _) =
            meme_launchpad::quote_buy(launch_id, 10_000);
        meme_launchpad::buy_exact_in(
            &trader,
            launch_id,
            10_000,
            token_out,
            100,
        );
        meme_launchpad::claim_creator_fee(&attacker, launch_id);
    }

    #[test(
        aptos_framework = @aptos_framework,
        publisher = @aptos_meme_launch_v2,
        creator = @0xa11ce,
        trader = @0xb0b,
        attacker = @0xbad,
    )]
    #[expected_failure(
        abort_code = 1,
        location = aptos_meme_launch_v2::meme_config,
    )]
    fun test_non_admin_cannot_claim_protocol_fee(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
        trader: signer,
        attacker: signer,
    ) {
        let launch_id = meme_launchpad::initialize_test_launch(
            &aptos_framework,
            &publisher,
            &creator,
        );
        fund_apt(signer::address_of(&trader), 100_000);
        let (token_out, _, _, _, _) =
            meme_launchpad::quote_buy(launch_id, 10_000);
        meme_launchpad::buy_exact_in(
            &trader,
            launch_id,
            10_000,
            token_out,
            100,
        );
        meme_launchpad::claim_protocol_fee(
            &attacker,
            launch_id,
            signer::address_of(&attacker),
        );
    }
}
