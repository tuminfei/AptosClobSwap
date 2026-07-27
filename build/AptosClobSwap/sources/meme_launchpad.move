module aptos_meme_launch_v2::meme_launchpad {
    use std::option::{Self, Option};
    use std::signer;
    use std::string::{Self, String};
    use aptos_framework::dispatchable_fungible_asset;
    use aptos_framework::fungible_asset::{
        Self,
        BurnRef,
        FungibleAsset,
        FungibleStore,
        Metadata,
        TransferRef,
    };
    use aptos_framework::object::{Self, Object};
    use aptos_framework::primary_fungible_store;
    use aptos_framework::timestamp;
    use aptos_std::string_utils;
    use aptos_clob_swap::meme_market_adapter;
    use aptos_clob_swap::swap_router;
    use aptos_meme_launch_v2::meme_config;
    use aptos_meme_launch_v2::meme_curve_math;
    use aptos_meme_launch_v2::meme_events;
    use aptos_meme_launch_v2::meme_graduation_math;
    use aptos_meme_launch_v2::meme_registry;
    use aptos_meme_launch_v2::meme_status;

    const ECREATION_DISABLED: u64 = 1;
    const ETRANSFERS_LOCKED: u64 = 2;
    const EBUY_NOT_ALLOWED: u64 = 3;
    const ESELL_NOT_ALLOWED: u64 = 4;
    const ESLIPPAGE_EXCEEDED: u64 = 5;
    const EDEADLINE_EXPIRED: u64 = 6;
    const ENOT_CREATOR: u64 = 7;
    const ESTATE_OVERFLOW: u64 = 8;
    const EGRADUATION_NOT_ALLOWED: u64 = 9;
    const EGRADUATION_ALREADY_COMPLETED: u64 = 10;
    const EFEE_CLAIM_NOT_ALLOWED: u64 = 11;
    const ENO_FEES_TO_CLAIM: u64 = 12;
    const EPAUSE_NOT_ALLOWED: u64 = 13;
    const EINVALID_RECIPIENT: u64 = 14;

    const VERSION: u64 = 2;
    const METADATA_SEED: vector<u8> = b"metadata";
    const MAX_U64: u64 = 18_446_744_073_709_551_615;
    const BUY_PAUSE_NONE: u8 = 0;
    const BUY_PAUSE_GRADUATION_THRESHOLD: u8 = 1;
    const BUY_PAUSE_ADMIN: u8 = 2;

    #[resource_group_member(group = aptos_framework::object::ObjectGroup)]
    struct MemeLaunch has key {
        version: u64,
        launch_id: u64,
        template_id: u64,
        creator: address,
        metadata: Object<Metadata>,
        status: u8,
        buy_pause_reason: u8,
        created_at_secs: u64,
        fixed_supply: u64,
        curve_token_reserve: u64,
        real_apt_reserve: u64,
        virtual_apt_reserve: u64,
        graduation_apt_threshold: u64,
        curve_fee_bps: u64,
        creator_fee_share_bps: u64,
        protocol_fee_balance: u64,
        creator_fee_balance: u64,
        market_id: Option<u64>,
        token_store: Object<FungibleStore>,
    }

    #[resource_group_member(group = aptos_framework::object::ObjectGroup)]
    struct MemeAssetLink has key {
        launch_address: address,
    }

    #[resource_group_member(group = aptos_framework::object::ObjectGroup)]
    struct MemeTransferController has key {
        transfer_ref: TransferRef,
    }

    #[resource_group_member(group = aptos_framework::object::ObjectGroup)]
    struct MemeBurnController has key {
        burn_ref: BurnRef,
    }

    #[resource_group_member(group = aptos_framework::object::ObjectGroup)]
    struct GraduationParameters has key {
        price_scale: u64,
        size_scale: u64,
        tick_size: u64,
        lot_size: u64,
        taker_fee_bps: u64,
        liquidity_bps: u64,
        order_step_bps: u64,
        order_count_per_side: u64,
    }

    #[resource_group_member(group = aptos_framework::object::ObjectGroup)]
    struct GraduationState has key {
        market_id: u64,
        anchor_price: u64,
        apt_liquidity: u64,
        token_liquidity: u64,
        client_order_ids: vector<String>,
        liquidity_locked: bool,
    }

    #[resource_group_member(group = aptos_framework::object::ObjectGroup)]
    struct EmergencyPauseState has key {
        former_status: u8,
    }

    /// Dispatchable FA hook. User transfers remain locked until the launch has
    /// atomically graduated to the CLOB. Curve operations use the private
    /// protocol TransferRef and therefore do not call this hook.
    public fun withdraw<T: key>(
        store: Object<T>,
        amount: u64,
        transfer_ref: &TransferRef,
    ): FungibleAsset acquires MemeAssetLink, MemeLaunch {
        let metadata = fungible_asset::transfer_ref_metadata(transfer_ref);
        let metadata_address = object::object_address(&metadata);
        let launch_address =
            borrow_global<MemeAssetLink>(metadata_address).launch_address;
        let launch = borrow_global<MemeLaunch>(launch_address);
        assert!(launch.status == meme_status::clob_active(), ETRANSFERS_LOCKED);
        fungible_asset::withdraw_with_ref(transfer_ref, store, amount)
    }

    public entry fun create_meme(
        creator: &signer,
        template_id: u64,
        name: String,
        symbol: String,
        icon_uri: String,
        project_uri: String,
    ) {
        let _launch_id = create_meme_internal(
            creator,
            template_id,
            name,
            symbol,
            icon_uri,
            project_uri,
        );
    }

    public entry fun buy_exact_in(
        trader: &signer,
        launch_id: u64,
        apt_in: u64,
        min_token_out: u64,
        deadline_secs: u64,
    ) acquires MemeLaunch, MemeTransferController, MemeBurnController {
        buy_exact_in_internal(
            trader,
            launch_id,
            apt_in,
            min_token_out,
            deadline_secs,
        );
    }

    /// Opt-in combined path. If graduation fails, the threshold-crossing buy
    /// and every CLOB mutation roll back together. The standalone buy and
    /// permissionless `graduate` remain available as the retryable path.
    public entry fun buy_exact_in_and_graduate(
        trader: &signer,
        launch_id: u64,
        apt_in: u64,
        min_token_out: u64,
        deadline_secs: u64,
    ) acquires
        MemeLaunch,
        MemeTransferController,
        MemeBurnController,
        GraduationParameters {
        buy_exact_in_internal(
            trader,
            launch_id,
            apt_in,
            min_token_out,
            deadline_secs,
        );
        graduate_internal(trader, launch_id, 1, false);
    }

    fun buy_exact_in_internal(
        trader: &signer,
        launch_id: u64,
        apt_in: u64,
        min_token_out: u64,
        deadline_secs: u64,
    ) acquires MemeLaunch, MemeTransferController, MemeBurnController {
        assert!(timestamp::now_seconds() <= deadline_secs, EDEADLINE_EXPIRED);
        let launch_address = meme_registry::launch_address(launch_id);
        let (
            token_out,
            net_apt_in,
            total_fee,
            protocol_fee,
            creator_fee,
            metadata,
            former_status,
        ) = {
            let launch = borrow_global<MemeLaunch>(launch_address);
            assert!(
                (launch.status == meme_status::created()
                    || launch.status == meme_status::curve_active())
                    && launch.real_apt_reserve
                        < launch.graduation_apt_threshold,
                EBUY_NOT_ALLOWED,
            );
            let (token_out, net_apt_in, total_fee, protocol_fee, creator_fee) =
                meme_curve_math::quote_buy(
                    launch.curve_token_reserve,
                    launch.real_apt_reserve,
                    launch.virtual_apt_reserve,
                    apt_in,
                    launch.curve_fee_bps,
                    launch.creator_fee_share_bps,
                );
            (
                token_out,
                net_apt_in,
                total_fee,
                protocol_fee,
                creator_fee,
                launch.metadata,
                launch.status,
            )
        };
        assert!(token_out >= min_token_out, ESLIPPAGE_EXCEEDED);

        let trader_address = signer::address_of(trader);
        let apt_payment =
            primary_fungible_store::withdraw(trader, apt_metadata(), apt_in);
        deposit_apt_payment(
            apt_payment,
            launch_address,
            total_fee,
        );

        let metadata_address = object::object_address(&metadata);
        let transfer_ref =
            &borrow_global<MemeTransferController>(metadata_address).transfer_ref;
        primary_fungible_store::transfer_with_ref(
            transfer_ref,
            launch_address,
            trader_address,
            token_out,
        );

        let launch = borrow_global_mut<MemeLaunch>(launch_address);
        assert!(
            launch.real_apt_reserve <= MAX_U64 - net_apt_in
                && launch.protocol_fee_balance <= MAX_U64 - protocol_fee
                && launch.creator_fee_balance <= MAX_U64 - creator_fee,
            ESTATE_OVERFLOW,
        );
        launch.curve_token_reserve = launch.curve_token_reserve - token_out;
        launch.real_apt_reserve = launch.real_apt_reserve + net_apt_in;
        launch.protocol_fee_balance =
            launch.protocol_fee_balance + protocol_fee;
        launch.creator_fee_balance =
            launch.creator_fee_balance + creator_fee;

        if (former_status == meme_status::created()) {
            let MemeBurnController { burn_ref: _ } =
                move_from<MemeBurnController>(metadata_address);
            meme_status::assert_transition(
                launch.status,
                meme_status::curve_active(),
            );
            launch.status = meme_status::curve_active();
            meme_events::emit_status_changed(
                launch_id,
                former_status,
                launch.status,
                trader_address,
            );
        };
        if (launch.real_apt_reserve >= launch.graduation_apt_threshold) {
            let former_status = launch.status;
            meme_status::assert_transition(
                former_status,
                meme_status::buy_paused(),
            );
            launch.status = meme_status::buy_paused();
            launch.buy_pause_reason = BUY_PAUSE_GRADUATION_THRESHOLD;
            meme_events::emit_status_changed(
                launch_id,
                former_status,
                launch.status,
                trader_address,
            );
        };
        if (total_fee > 0) {
            meme_events::emit_launch_fee_collected(
                launch_id,
                trader_address,
                protocol_fee,
                creator_fee,
            );
        };
        meme_events::emit_curve_trade(
            launch_id,
            object::object_address(&metadata),
            trader_address,
            true,
            apt_in,
            token_out,
            total_fee,
            launch.curve_token_reserve,
            launch.real_apt_reserve,
            launch.virtual_apt_reserve,
        );
    }

    public entry fun sell_exact_in(
        trader: &signer,
        launch_id: u64,
        token_in: u64,
        min_apt_out: u64,
        deadline_secs: u64,
    ) acquires MemeLaunch, MemeTransferController {
        assert!(timestamp::now_seconds() <= deadline_secs, EDEADLINE_EXPIRED);
        let launch_address = meme_registry::launch_address(launch_id);
        let (
            apt_out,
            gross_apt_out,
            total_fee,
            protocol_fee,
            creator_fee,
            metadata,
        ) = {
            let launch = borrow_global<MemeLaunch>(launch_address);
            assert!(
                launch.status == meme_status::curve_active()
                    || launch.status == meme_status::buy_paused(),
                ESELL_NOT_ALLOWED,
            );
            let (apt_out, gross_apt_out, total_fee, protocol_fee, creator_fee) =
                meme_curve_math::quote_sell(
                    launch.curve_token_reserve,
                    launch.real_apt_reserve,
                    launch.virtual_apt_reserve,
                    token_in,
                    launch.curve_fee_bps,
                    launch.creator_fee_share_bps,
                );
            (
                apt_out,
                gross_apt_out,
                total_fee,
                protocol_fee,
                creator_fee,
                launch.metadata,
            )
        };
        assert!(apt_out >= min_apt_out, ESLIPPAGE_EXCEEDED);

        let trader_address = signer::address_of(trader);
        let metadata_address = object::object_address(&metadata);
        let transfer_ref =
            &borrow_global<MemeTransferController>(metadata_address).transfer_ref;
        primary_fungible_store::transfer_with_ref(
            transfer_ref,
            trader_address,
            launch_address,
            token_in,
        );

        let launch_signer =
            meme_registry::generate_launch_signer(launch_address);
        let apt_payment = primary_fungible_store::withdraw(
            &launch_signer,
            apt_metadata(),
            gross_apt_out,
        );
        pay_apt_output(
            apt_payment,
            trader_address,
            total_fee,
        );

        let launch = borrow_global_mut<MemeLaunch>(launch_address);
        assert!(
            launch.curve_token_reserve <= MAX_U64 - token_in
                && launch.protocol_fee_balance <= MAX_U64 - protocol_fee
                && launch.creator_fee_balance <= MAX_U64 - creator_fee,
            ESTATE_OVERFLOW,
        );
        launch.curve_token_reserve = launch.curve_token_reserve + token_in;
        launch.real_apt_reserve =
            launch.real_apt_reserve - gross_apt_out;
        launch.protocol_fee_balance =
            launch.protocol_fee_balance + protocol_fee;
        launch.creator_fee_balance =
            launch.creator_fee_balance + creator_fee;
        if (launch.status == meme_status::buy_paused()
            && launch.buy_pause_reason == BUY_PAUSE_GRADUATION_THRESHOLD
            && launch.real_apt_reserve < launch.graduation_apt_threshold) {
            let former_status = launch.status;
            meme_status::assert_transition(
                former_status,
                meme_status::curve_active(),
            );
            launch.status = meme_status::curve_active();
            launch.buy_pause_reason = BUY_PAUSE_NONE;
            meme_events::emit_status_changed(
                launch_id,
                former_status,
                launch.status,
                trader_address,
            );
        };
        if (total_fee > 0) {
            meme_events::emit_launch_fee_collected(
                launch_id,
                trader_address,
                protocol_fee,
                creator_fee,
            );
        };
        meme_events::emit_curve_trade(
            launch_id,
            object::object_address(&metadata),
            trader_address,
            false,
            token_in,
            apt_out,
            total_fee,
            launch.curve_token_reserve,
            launch.real_apt_reserve,
            launch.virtual_apt_reserve,
        );
    }

    public entry fun cancel_untraded_launch(
        creator: &signer,
        launch_id: u64,
    ) acquires MemeLaunch, MemeTransferController, MemeBurnController {
        let launch_address = meme_registry::launch_address(launch_id);
        let launch = borrow_global_mut<MemeLaunch>(launch_address);
        assert!(
            signer::address_of(creator) == launch.creator,
            ENOT_CREATOR,
        );
        assert!(launch.status == meme_status::created(), ESELL_NOT_ALLOWED);
        let metadata_address = object::object_address(&launch.metadata);
        let MemeBurnController { burn_ref } =
            move_from<MemeBurnController>(metadata_address);
        primary_fungible_store::burn(
            &burn_ref,
            launch_address,
            launch.curve_token_reserve,
        );
        let MemeTransferController { transfer_ref: _ } =
            move_from<MemeTransferController>(metadata_address);
        let former_status = launch.status;
        meme_status::assert_transition(former_status, meme_status::cancelled());
        launch.status = meme_status::cancelled();
        launch.curve_token_reserve = 0;
        meme_events::emit_status_changed(
            launch_id,
            former_status,
            launch.status,
            signer::address_of(creator),
        );
    }

    /// Governance buy pause. Sells remain available and cannot implicitly
    /// clear this pause reason.
    public entry fun set_buy_paused(
        admin: &signer,
        launch_id: u64,
        paused: bool,
    ) acquires MemeLaunch {
        meme_config::assert_admin(admin);
        let launch_address = meme_registry::launch_address(launch_id);
        let launch = borrow_global_mut<MemeLaunch>(launch_address);
        let former_status = launch.status;
        if (paused) {
            assert!(
                former_status == meme_status::curve_active(),
                EPAUSE_NOT_ALLOWED,
            );
            meme_status::assert_transition(
                former_status,
                meme_status::buy_paused(),
            );
            launch.status = meme_status::buy_paused();
            launch.buy_pause_reason = BUY_PAUSE_ADMIN;
        } else {
            assert!(
                former_status == meme_status::buy_paused()
                    && launch.buy_pause_reason == BUY_PAUSE_ADMIN
                    && launch.real_apt_reserve
                        < launch.graduation_apt_threshold,
                EPAUSE_NOT_ALLOWED,
            );
            meme_status::assert_transition(
                former_status,
                meme_status::curve_active(),
            );
            launch.status = meme_status::curve_active();
            launch.buy_pause_reason = BUY_PAUSE_NONE;
        };
        meme_events::emit_status_changed(
            launch_id,
            former_status,
            launch.status,
            signer::address_of(admin),
        );
    }

    /// Emergency pause stops both curve directions. Recovery restores the
    /// exact pre-emergency state, including an existing admin/threshold buy
    /// pause reason stored in MemeLaunch.
    public entry fun set_emergency_paused(
        admin: &signer,
        launch_id: u64,
        paused: bool,
    ) acquires MemeLaunch, EmergencyPauseState {
        meme_config::assert_admin(admin);
        let launch_address = meme_registry::launch_address(launch_id);
        let admin_address = signer::address_of(admin);
        if (paused) {
            assert!(
                !exists<EmergencyPauseState>(launch_address),
                EPAUSE_NOT_ALLOWED,
            );
            let former_status =
                borrow_global<MemeLaunch>(launch_address).status;
            assert!(
                former_status == meme_status::curve_active()
                    || former_status == meme_status::buy_paused(),
                EPAUSE_NOT_ALLOWED,
            );
            let launch_signer =
                meme_registry::generate_launch_signer(launch_address);
            move_to(&launch_signer, EmergencyPauseState { former_status });
            let launch = borrow_global_mut<MemeLaunch>(launch_address);
            meme_status::assert_transition(
                former_status,
                meme_status::emergency_paused(),
            );
            launch.status = meme_status::emergency_paused();
            meme_events::emit_status_changed(
                launch_id,
                former_status,
                launch.status,
                admin_address,
            );
        } else {
            assert!(
                exists<EmergencyPauseState>(launch_address)
                    && borrow_global<MemeLaunch>(launch_address).status
                        == meme_status::emergency_paused(),
                EPAUSE_NOT_ALLOWED,
            );
            let EmergencyPauseState { former_status } =
                move_from<EmergencyPauseState>(launch_address);
            let launch = borrow_global_mut<MemeLaunch>(launch_address);
            meme_status::assert_transition(
                launch.status,
                former_status,
            );
            let emergency_status = launch.status;
            launch.status = former_status;
            meme_events::emit_status_changed(
                launch_id,
                emergency_status,
                former_status,
                admin_address,
            );
        };
    }

    /// Permissionless retryable graduation. Every CLOB-side change and every
    /// Meme-side capability/state change occurs in this transaction, so an
    /// Adapter, Vault, or order-placement abort rolls the entire operation
    /// back to BUY_PAUSED.
    public entry fun graduate(
        keeper: &signer,
        launch_id: u64,
    ) acquires
        MemeLaunch,
        GraduationParameters,
        MemeTransferController {
        graduate_internal(keeper, launch_id, 1, false);
    }

    fun graduate_internal(
        keeper: &signer,
        launch_id: u64,
        max_match_limit: u32,
        swap_liquidity_assets: bool,
    ) acquires
        MemeLaunch,
        GraduationParameters,
        MemeTransferController {
        let launch_address = meme_registry::launch_address(launch_id);
        assert!(
            !exists<GraduationState>(launch_address),
            EGRADUATION_ALREADY_COMPLETED,
        );
        let (
            metadata,
            real_apt_reserve,
            token_reserve,
            virtual_apt_reserve,
            former_status,
        ) = {
            let launch = borrow_global<MemeLaunch>(launch_address);
            assert!(
                (launch.status == meme_status::buy_paused()
                    || launch.status == meme_status::curve_active())
                    && launch.real_apt_reserve
                        >= launch.graduation_apt_threshold
                    && launch.market_id.is_none(),
                EGRADUATION_NOT_ALLOWED,
            );
            (
                launch.metadata,
                launch.real_apt_reserve,
                launch.curve_token_reserve,
                launch.virtual_apt_reserve,
                launch.status,
            )
        };
        let parameters =
            borrow_global<GraduationParameters>(launch_address);
        let anchor_price = meme_graduation_math::anchor_price(
            token_reserve,
            real_apt_reserve,
            virtual_apt_reserve,
            parameters.price_scale,
            parameters.tick_size,
        );
        let (prices, sizes, is_bids) =
            meme_graduation_math::build_initial_ladder(
                anchor_price,
                token_reserve,
                real_apt_reserve,
                parameters.price_scale,
                parameters.tick_size,
                parameters.lot_size,
                parameters.liquidity_bps,
                parameters.order_step_bps,
                parameters.order_count_per_side,
            );
        let client_order_ids =
            build_client_order_ids(launch_id, parameters.order_count_per_side);

        {
            let launch = borrow_global_mut<MemeLaunch>(launch_address);
            meme_status::assert_transition(
                launch.status,
                meme_status::graduating(),
            );
            launch.status = meme_status::graduating();
            launch.buy_pause_reason = BUY_PAUSE_NONE;
        };
        let keeper_address = signer::address_of(keeper);
        meme_events::emit_status_changed(
            launch_id,
            former_status,
            meme_status::graduating(),
            keeper_address,
        );
        meme_events::emit_graduation_started(
            launch_id,
            object::object_address(&metadata),
            real_apt_reserve,
            token_reserve,
        );

        let controller = meme_config::generate_controller_signer();
        let launch_signer =
            meme_registry::generate_launch_signer(launch_address);
        let market_id = meme_market_adapter::create_and_initialize_market(
            &controller,
            &launch_signer,
            metadata,
            apt_metadata(),
            parameters.price_scale,
            parameters.size_scale,
            parameters.tick_size,
            parameters.lot_size,
            parameters.taker_fee_bps,
        );

        let metadata_address = object::object_address(&metadata);
        let transfer_ref =
            &borrow_global<MemeTransferController>(
                metadata_address,
            ).transfer_ref;
        let base_funds = primary_fungible_store::withdraw_with_ref(
            transfer_ref,
            launch_address,
            token_reserve,
        );
        let quote_funds = primary_fungible_store::withdraw(
            &launch_signer,
            apt_metadata(),
            real_apt_reserve,
        );
        if (swap_liquidity_assets) {
            meme_market_adapter::deposit_graduation_liquidity(
                &controller,
                launch_address,
                market_id,
                quote_funds,
                base_funds,
            );
        } else {
            meme_market_adapter::deposit_graduation_liquidity(
                &controller,
                launch_address,
                market_id,
                base_funds,
                quote_funds,
            );
        };
        swap_router::place_limit_orders_batch(
            &launch_signer,
            market_id,
            prices,
            sizes,
            is_bids,
            copy client_order_ids,
            max_match_limit,
        );

        let MemeTransferController { transfer_ref: _ } =
            move_from<MemeTransferController>(metadata_address);
        {
            let launch = borrow_global_mut<MemeLaunch>(launch_address);
            meme_status::assert_transition(
                launch.status,
                meme_status::clob_active(),
            );
            launch.status = meme_status::clob_active();
            launch.market_id = option::some(market_id);
            launch.real_apt_reserve = 0;
            launch.curve_token_reserve = 0;
        };
        meme_events::emit_status_changed(
            launch_id,
            meme_status::graduating(),
            meme_status::clob_active(),
            keeper_address,
        );
        move_to(&launch_signer, GraduationState {
            market_id,
            anchor_price,
            apt_liquidity: real_apt_reserve,
            token_liquidity: token_reserve,
            client_order_ids,
            liquidity_locked: true,
        });
        meme_events::emit_meme_graduated(
            launch_id,
            metadata_address,
            market_id,
            anchor_price,
            real_apt_reserve,
            token_reserve,
            parameters.order_count_per_side,
            parameters.order_count_per_side,
        );
    }

    public entry fun claim_creator_fee(
        creator: &signer,
        launch_id: u64,
    ) acquires MemeLaunch {
        let launch_address = meme_registry::launch_address(launch_id);
        let creator_address = signer::address_of(creator);
        let amount = {
            let launch = borrow_global_mut<MemeLaunch>(launch_address);
            assert!(launch.creator == creator_address, ENOT_CREATOR);
            assert!(
                launch.status == meme_status::clob_active(),
                EFEE_CLAIM_NOT_ALLOWED,
            );
            let amount = launch.creator_fee_balance;
            assert!(amount > 0, ENO_FEES_TO_CLAIM);
            launch.creator_fee_balance = 0;
            amount
        };
        let controller = meme_config::generate_controller_signer();
        let funds =
            primary_fungible_store::withdraw(&controller, apt_metadata(), amount);
        primary_fungible_store::deposit(creator_address, funds);
        meme_events::emit_creator_fee_claimed(
            launch_id,
            creator_address,
            amount,
        );
    }

    public entry fun claim_protocol_fee(
        admin: &signer,
        launch_id: u64,
        recipient: address,
    ) acquires MemeLaunch {
        meme_config::assert_admin(admin);
        assert!(recipient != @0x0, EINVALID_RECIPIENT);
        let launch_address = meme_registry::launch_address(launch_id);
        let amount = {
            let launch = borrow_global_mut<MemeLaunch>(launch_address);
            let amount = launch.protocol_fee_balance;
            assert!(amount > 0, ENO_FEES_TO_CLAIM);
            launch.protocol_fee_balance = 0;
            amount
        };
        let controller = meme_config::generate_controller_signer();
        let funds =
            primary_fungible_store::withdraw(&controller, apt_metadata(), amount);
        primary_fungible_store::deposit(recipient, funds);
        meme_events::emit_protocol_fee_claimed(
            launch_id,
            recipient,
            amount,
            signer::address_of(admin),
        );
    }

    #[test_only]
    public(package) fun graduate_with_invalid_order_for_test(
        keeper: &signer,
        launch_id: u64,
    ) acquires
        MemeLaunch,
        GraduationParameters,
        MemeTransferController {
        graduate_internal(keeper, launch_id, 0, false);
    }

    #[test_only]
    public(package) fun graduate_with_invalid_liquidity_for_test(
        keeper: &signer,
        launch_id: u64,
    ) acquires
        MemeLaunch,
        GraduationParameters,
        MemeTransferController {
        graduate_internal(keeper, launch_id, 1, true);
    }

    #[view]
    public fun status(launch_id: u64): u8 acquires MemeLaunch {
        let launch_address = meme_registry::launch_address(launch_id);
        borrow_global<MemeLaunch>(launch_address).status
    }

    // Stable read model for launch identity and lifecycle fields.
    #[view]
    public fun launch_identity_info(
        launch_id: u64,
    ): (u64, u64, address, address, address, u8, u8, u64)
        acquires MemeLaunch {
        let launch_address = meme_registry::launch_address(launch_id);
        let launch = borrow_global<MemeLaunch>(launch_address);
        (
            launch.version,
            launch.template_id,
            launch_address,
            launch.creator,
            object::object_address(&launch.metadata),
            launch.status,
            launch.buy_pause_reason,
            launch.created_at_secs,
        )
    }

    // Stable read model for curve reserves, thresholds, and accrued fees.
    #[view]
    public fun launch_curve_info(
        launch_id: u64,
    ): (u64, u64, u64, u64, u64, u64, u64, u64, u64)
        acquires MemeLaunch {
        let launch_address = meme_registry::launch_address(launch_id);
        let launch = borrow_global<MemeLaunch>(launch_address);
        (
            launch.fixed_supply,
            launch.curve_token_reserve,
            launch.real_apt_reserve,
            launch.virtual_apt_reserve,
            launch.graduation_apt_threshold,
            launch.curve_fee_bps,
            launch.creator_fee_share_bps,
            launch.protocol_fee_balance,
            launch.creator_fee_balance,
        )
    }

    #[view]
    public fun metadata(launch_id: u64): Object<Metadata> acquires MemeLaunch {
        let launch_address = meme_registry::launch_address(launch_id);
        borrow_global<MemeLaunch>(launch_address).metadata
    }

    #[view]
    public fun fixed_supply(launch_id: u64): u64 acquires MemeLaunch {
        let launch_address = meme_registry::launch_address(launch_id);
        borrow_global<MemeLaunch>(launch_address).fixed_supply
    }

    #[view]
    public fun curve_token_reserve(launch_id: u64): u64 acquires MemeLaunch {
        let launch_address = meme_registry::launch_address(launch_id);
        borrow_global<MemeLaunch>(launch_address).curve_token_reserve
    }

    #[view]
    public fun real_apt_reserve(launch_id: u64): u64 acquires MemeLaunch {
        let launch_address = meme_registry::launch_address(launch_id);
        borrow_global<MemeLaunch>(launch_address).real_apt_reserve
    }

    #[view]
    public fun fee_balances(
        launch_id: u64,
    ): (u64, u64) acquires MemeLaunch {
        let launch_address = meme_registry::launch_address(launch_id);
        let launch = borrow_global<MemeLaunch>(launch_address);
        (
            launch.protocol_fee_balance,
            launch.creator_fee_balance,
        )
    }

    #[view]
    public fun market_id(
        launch_id: u64,
    ): Option<u64> acquires MemeLaunch {
        let launch_address = meme_registry::launch_address(launch_id);
        let launch = borrow_global<MemeLaunch>(launch_address);
        *(&launch.market_id)
    }

    #[view]
    public fun graduation_info(
        launch_id: u64,
    ): (u64, u64, u64, u64, u64, bool)
        acquires GraduationState {
        let launch_address = meme_registry::launch_address(launch_id);
        assert!(
            exists<GraduationState>(launch_address),
            EGRADUATION_NOT_ALLOWED,
        );
        let state = borrow_global<GraduationState>(launch_address);
        (
            state.market_id,
            state.anchor_price,
            state.apt_liquidity,
            state.token_liquidity,
            state.client_order_ids.length(),
            state.liquidity_locked,
        )
    }

    #[view]
    public fun quote_buy(
        launch_id: u64,
        apt_in: u64,
    ): (u64, u64, u64, u64, u64) acquires MemeLaunch {
        let launch_address = meme_registry::launch_address(launch_id);
        let launch = borrow_global<MemeLaunch>(launch_address);
        assert!(
            (launch.status == meme_status::created()
                || launch.status == meme_status::curve_active())
                && launch.real_apt_reserve < launch.graduation_apt_threshold,
            EBUY_NOT_ALLOWED,
        );
        meme_curve_math::quote_buy(
            launch.curve_token_reserve,
            launch.real_apt_reserve,
            launch.virtual_apt_reserve,
            apt_in,
            launch.curve_fee_bps,
            launch.creator_fee_share_bps,
        )
    }

    #[view]
    public fun quote_sell(
        launch_id: u64,
        token_in: u64,
    ): (u64, u64, u64, u64, u64) acquires MemeLaunch {
        let launch_address = meme_registry::launch_address(launch_id);
        let launch = borrow_global<MemeLaunch>(launch_address);
        assert!(
            launch.status == meme_status::curve_active()
                || launch.status == meme_status::buy_paused(),
            ESELL_NOT_ALLOWED,
        );
        meme_curve_math::quote_sell(
            launch.curve_token_reserve,
            launch.real_apt_reserve,
            launch.virtual_apt_reserve,
            token_in,
            launch.curve_fee_bps,
            launch.creator_fee_share_bps,
        )
    }

    #[view]
    public fun launch_token_balance(launch_id: u64): u64 acquires MemeLaunch {
        let launch_address = meme_registry::launch_address(launch_id);
        let launch = borrow_global<MemeLaunch>(launch_address);
        fungible_asset::balance(launch.token_store)
    }

    #[view]
    public fun has_protocol_transfer_ref(launch_id: u64): bool {
        let metadata_address = meme_registry::metadata_address(launch_id);
        exists<MemeTransferController>(metadata_address)
    }

    #[view]
    public fun has_protocol_burn_ref(launch_id: u64): bool {
        let metadata_address = meme_registry::metadata_address(launch_id);
        exists<MemeBurnController>(metadata_address)
    }

    #[view]
    public fun launch_apt_balance(launch_id: u64): u64 {
        primary_fungible_store::balance(
            meme_registry::launch_address(launch_id),
            apt_metadata(),
        )
    }

    #[view]
    public fun fee_vault_apt_balance(): u64 {
        primary_fungible_store::balance(
            meme_config::controller_address(),
            apt_metadata(),
        )
    }

    fun create_meme_internal(
        creator: &signer,
        template_id: u64,
        name: String,
        symbol: String,
        icon_uri: String,
        project_uri: String,
    ): u64 {
        assert!(meme_config::creation_enabled(), ECREATION_DISABLED);
        let (
            fixed_supply,
            decimals,
            virtual_apt_reserve,
            graduation_apt_threshold,
            curve_fee_bps,
            creator_fee_share_bps,
        ) = meme_config::template_values(template_id);
        let (
            price_scale,
            size_scale,
            tick_size,
            lot_size,
            taker_fee_bps,
            liquidity_bps,
            order_step_bps,
            order_count_per_side,
        ) = meme_config::graduation_template_values(template_id);

        let (launch_id, launch_address) = meme_registry::reserve_launch(creator);
        let launch_signer = meme_registry::generate_launch_signer(launch_address);
        let metadata_constructor =
            &object::create_named_object(&launch_signer, METADATA_SEED);
        object::set_untransferable(metadata_constructor);
        primary_fungible_store::create_primary_store_enabled_fungible_asset(
            metadata_constructor,
            option::some((fixed_supply as u128)),
            copy name,
            copy symbol,
            decimals,
            icon_uri,
            project_uri,
        );

        let mint_ref = fungible_asset::generate_mint_ref(metadata_constructor);
        let transfer_ref =
            fungible_asset::generate_transfer_ref(metadata_constructor);
        let burn_ref = fungible_asset::generate_burn_ref(metadata_constructor);
        dispatchable_fungible_asset::register_dispatch_functions(
            metadata_constructor,
            option::some(meme_config::withdraw_function()),
            option::none(),
            option::none(),
        );

        let metadata =
            object::object_from_constructor_ref<Metadata>(metadata_constructor);
        let token_store = primary_fungible_store::ensure_primary_store_exists(
            launch_address,
            metadata,
        );
        fungible_asset::mint_to(&mint_ref, token_store, fixed_supply);

        let metadata_signer = object::generate_signer(metadata_constructor);
        move_to(&metadata_signer, MemeAssetLink { launch_address });
        move_to(&metadata_signer, MemeTransferController { transfer_ref });
        move_to(&metadata_signer, MemeBurnController { burn_ref });
        meme_registry::register_metadata(launch_address, metadata);

        move_to(&launch_signer, MemeLaunch {
            version: VERSION,
            launch_id,
            template_id,
            creator: signer::address_of(creator),
            metadata,
            status: meme_status::created(),
            buy_pause_reason: BUY_PAUSE_NONE,
            created_at_secs: timestamp::now_seconds(),
            fixed_supply,
            curve_token_reserve: fixed_supply,
            real_apt_reserve: 0,
            virtual_apt_reserve,
            graduation_apt_threshold,
            curve_fee_bps,
            creator_fee_share_bps,
            protocol_fee_balance: 0,
            creator_fee_balance: 0,
            market_id: option::none(),
            token_store,
        });
        move_to(&launch_signer, GraduationParameters {
            price_scale,
            size_scale,
            tick_size,
            lot_size,
            taker_fee_bps,
            liquidity_bps,
            order_step_bps,
            order_count_per_side,
        });
        meme_events::emit_meme_created(
            launch_id,
            launch_address,
            object::object_address(&metadata),
            signer::address_of(creator),
            name,
            symbol,
            fixed_supply,
            virtual_apt_reserve,
            graduation_apt_threshold,
        );
        launch_id
    }

    fun apt_metadata(): Object<Metadata> {
        object::address_to_object<Metadata>(@aptos_fungible_asset)
    }

    fun build_client_order_ids(
        launch_id: u64,
        order_count_per_side: u64,
    ): vector<String> {
        let ids = vector[];
        let index = 0;
        while (index < order_count_per_side) {
            ids.push_back(client_order_id(launch_id, true, index));
            index = index + 1;
        };
        index = 0;
        while (index < order_count_per_side) {
            ids.push_back(client_order_id(launch_id, false, index));
            index = index + 1;
        };
        ids
    }

    fun client_order_id(
        launch_id: u64,
        is_bid: bool,
        index: u64,
    ): String {
        let value = string::utf8(b"meme-v2-");
        string::append(&mut value, string_utils::to_string(&launch_id));
        string::append_utf8(
            &mut value,
            if (is_bid) { b"-bid-" } else { b"-ask-" },
        );
        string::append(&mut value, string_utils::to_string(&index));
        value
    }

    fun deposit_apt_payment(
        apt_payment: FungibleAsset,
        launch_address: address,
        total_fee: u64,
    ) {
        let apt_payment = apt_payment;
        if (total_fee > 0) {
            let fee_payment =
                fungible_asset::extract(&mut apt_payment, total_fee);
            primary_fungible_store::deposit(
                meme_config::controller_address(),
                fee_payment,
            );
        };
        primary_fungible_store::deposit(launch_address, apt_payment);
    }

    fun pay_apt_output(
        apt_payment: FungibleAsset,
        recipient: address,
        total_fee: u64,
    ) {
        let apt_payment = apt_payment;
        if (total_fee > 0) {
            let fee_payment =
                fungible_asset::extract(&mut apt_payment, total_fee);
            primary_fungible_store::deposit(
                meme_config::controller_address(),
                fee_payment,
            );
        };
        primary_fungible_store::deposit(recipient, apt_payment);
    }

    #[test_only]
    public(package) fun initialize_test_launch(
        aptos_framework: &signer,
        publisher: &signer,
        creator: &signer,
    ): u64 {
        use std::string;

        timestamp::set_time_has_started_for_testing(aptos_framework);
        meme_config::initialize_for_test(publisher);
        meme_registry::initialize_for_test(publisher);
        meme_config::set_template(
            publisher,
            0,
            true,
            1_000_000,
            8,
            50_000,
            500_000,
            100,
            2_000,
        );
        meme_config::set_graduation_template(
            publisher,
            0,
            100_000_000,
            100_000_000,
            10,
            100,
            30,
            8_000,
            100,
            4,
        );
        meme_config::set_creation_enabled(publisher, true);
        create_meme_internal(
            creator,
            0,
            string::utf8(b"Meme V2"),
            string::utf8(b"MEMEV2"),
            string::utf8(b"https://example.com/meme.png"),
            string::utf8(b"https://example.com"),
        )
    }

    #[test_only]
    public(package) fun transfer_from_launch_for_test(
        launch_id: u64,
        recipient: address,
        amount: u64,
    ) acquires MemeTransferController {
        let launch_address = meme_registry::launch_address(launch_id);
        let metadata_address = meme_registry::metadata_address(launch_id);
        let transfer_ref =
            &borrow_global<MemeTransferController>(metadata_address).transfer_ref;
        primary_fungible_store::transfer_with_ref(
            transfer_ref,
            launch_address,
            recipient,
            amount,
        );
    }

    #[test_only]
    public(package) fun set_clob_active_for_test(
        launch_id: u64,
    ) acquires MemeLaunch {
        let launch_address = meme_registry::launch_address(launch_id);
        let launch = borrow_global_mut<MemeLaunch>(launch_address);
        meme_status::assert_transition(launch.status, meme_status::curve_active());
        launch.status = meme_status::curve_active();
        meme_status::assert_transition(launch.status, meme_status::graduating());
        launch.status = meme_status::graduating();
        meme_status::assert_transition(launch.status, meme_status::clob_active());
        launch.status = meme_status::clob_active();
    }

    #[test_only]
    public(package) fun cancel_initial_order_for_test(
        launch_id: u64,
        index: u64,
    ) acquires GraduationState {
        let launch_address = meme_registry::launch_address(launch_id);
        let (market_id, client_order_id) = {
            let state = borrow_global<GraduationState>(launch_address);
            assert!(
                index < state.client_order_ids.length(),
                EGRADUATION_NOT_ALLOWED,
            );
            (
                state.market_id,
                *state.client_order_ids.borrow(index),
            )
        };
        let launch_signer =
            meme_registry::generate_launch_signer(launch_address);
        swap_router::cancel_order_by_client_id(
            &launch_signer,
            market_id,
            client_order_id,
        );
    }

    #[test(
        aptos_framework = @aptos_framework,
        publisher = @aptos_meme_launch_v2,
        creator = @0xa11ce,
    )]
    fun test_create_fixed_supply_meme(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
    ) acquires MemeLaunch {
        use aptos_framework::event;

        let launch_id =
            initialize_test_launch(&aptos_framework, &publisher, &creator);
        let launch_address = meme_registry::launch_address(launch_id);
        let metadata = metadata(launch_id);

        assert!(launch_id == 0, 100);
        assert!(
            launch_address == meme_registry::predicted_launch_address(0),
            101,
        );
        assert!(
            object::object_address(&metadata)
                == meme_registry::predicted_metadata_address(0),
            102,
        );
        assert!(
            fungible_asset::maximum(metadata)
                == option::some((1_000_000 as u128)),
            103,
        );
        assert!(
            fungible_asset::supply(metadata)
                == option::some((1_000_000 as u128)),
            104,
        );
        assert!(fixed_supply(launch_id) == 1_000_000, 105);
        assert!(curve_token_reserve(launch_id) == 1_000_000, 106);
        assert!(launch_token_balance(launch_id) == 1_000_000, 107);
        assert!(primary_fungible_store::balance(
            signer::address_of(&creator),
            metadata,
        ) == 0, 108);
        assert!(has_protocol_transfer_ref(launch_id), 109);
        assert!(has_protocol_burn_ref(launch_id), 110);
        assert!(status(launch_id) == meme_status::created(), 111);

        let (
            version,
            template_id,
            view_launch_address,
            launch_creator,
            metadata_address,
            launch_status,
            buy_pause_reason,
            created_at_secs,
        ) = launch_identity_info(launch_id);
        assert!(
            version == VERSION
                && template_id == 0
                && view_launch_address == launch_address
                && launch_creator == signer::address_of(&creator)
                && metadata_address == object::object_address(&metadata)
                && launch_status == meme_status::created()
                && buy_pause_reason == BUY_PAUSE_NONE
                && created_at_secs == 0,
            113,
        );
        let (
            view_fixed_supply,
            view_token_reserve,
            view_real_apt_reserve,
            view_virtual_apt_reserve,
            view_graduation_threshold,
            view_curve_fee_bps,
            view_creator_fee_share_bps,
            view_protocol_fee,
            view_creator_fee,
        ) = launch_curve_info(launch_id);
        assert!(
            view_fixed_supply == 1_000_000
                && view_token_reserve == 1_000_000
                && view_real_apt_reserve == 0
                && view_virtual_apt_reserve == 50_000
                && view_graduation_threshold == 500_000
                && view_curve_fee_bps == 100
                && view_creator_fee_share_bps == 2_000
                && view_protocol_fee == 0
                && view_creator_fee == 0,
            114,
        );

        let events = event::emitted_events<meme_events::MemeCreated>();
        assert!(events.length() == 1, 112);
    }

    #[test(
        aptos_framework = @aptos_framework,
        publisher = @aptos_meme_launch_v2,
        creator = @0xa11ce,
    )]
    #[expected_failure(abort_code = ECREATION_DISABLED, location = Self)]
    fun test_creation_is_disabled_by_default(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
    ) {
        use std::string;

        timestamp::set_time_has_started_for_testing(&aptos_framework);
        meme_config::initialize_for_test(&publisher);
        meme_registry::initialize_for_test(&publisher);
        meme_config::set_template(
            &publisher,
            0,
            true,
            1_000_000,
            8,
            50_000,
            500_000,
            100,
            2_000,
        );
        create_meme_internal(
            &creator,
            0,
            string::utf8(b"Meme V2"),
            string::utf8(b"MEMEV2"),
            string::utf8(b""),
            string::utf8(b""),
        );
    }
}
