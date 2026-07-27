module aptos_clob_swap::meme_market_adapter {
    use std::signer;
    use aptos_framework::event;
    use aptos_framework::fungible_asset::{Self, FungibleAsset, Metadata};
    use aptos_framework::object::{Self, Object};
    use aptos_std::table::{Self, Table};
    use aptos_clob_swap::swap_market_registry;
    use aptos_clob_swap::swap_router;
    use aptos_clob_swap::swap_vault;

    const ENOT_ADMIN: u64 = 1;
    const EINTEGRATOR_NOT_AUTHORIZED: u64 = 2;
    const EINVALID_QUOTE_ASSET: u64 = 3;
    const EALREADY_INITIALIZED: u64 = 4;

    struct AdapterState has key {
        admin: address,
        authorized_integrators: Table<address, bool>,
    }

    #[event]
    struct IntegratorAuthorizationChanged has drop, store {
        integrator: address,
        enabled: bool,
        admin: address,
    }

    #[event]
    struct IntegratedMarketCreated has drop, store {
        integrator: address,
        market_creator: address,
        market_id: u64,
        base_asset: address,
        quote_asset: address,
    }

    fun init_module(publisher: &signer) {
        move_to(publisher, AdapterState {
            admin: signer::address_of(publisher),
            authorized_integrators: table::new(),
        });
    }

    /// One-time initializer for a compatible CLOB package upgrade that adds
    /// this module after the package has already been published.
    public entry fun initialize_adapter(publisher: &signer) {
        assert!(signer::address_of(publisher) == @aptos_clob_swap, ENOT_ADMIN);
        assert!(!initialized(), EALREADY_INITIALIZED);
        init_module(publisher);
    }

    #[test_only]
    public(package) fun initialize_for_test(publisher: &signer) {
        init_module(publisher);
    }

    // Cross-package test harness; removed from production bytecode.
    #[test_only]
    public fun initialize_integration_for_test(
        publisher: &signer,
        aptos_framework: &signer,
    ) {
        swap_router::initialize_for_test(publisher, aptos_framework);
        init_module(publisher);
    }

    public entry fun set_integrator(
        admin: &signer,
        integrator: address,
        enabled: bool,
    ) acquires AdapterState {
        let state = borrow_global_mut<AdapterState>(@aptos_clob_swap);
        let admin_address = signer::address_of(admin);
        assert!(admin_address == state.admin, ENOT_ADMIN);
        if (state.authorized_integrators.contains(integrator)) {
            *state.authorized_integrators.borrow_mut(integrator) = enabled;
        } else {
            state.authorized_integrators.add(integrator, enabled);
        };
        event::emit(IntegratorAuthorizationChanged {
            integrator,
            enabled,
            admin: admin_address,
        });
    }

    #[view]
    public fun initialized(): bool {
        exists<AdapterState>(@aptos_clob_swap)
    }

    #[view]
    public fun is_integrator_authorized(integrator: address): bool acquires AdapterState {
        let state = borrow_global<AdapterState>(@aptos_clob_swap);
        state.authorized_integrators.contains(integrator)
            && *state.authorized_integrators.borrow(integrator)
    }

    public fun create_and_initialize_market(
        integrator: &signer,
        market_creator: &signer,
        base_asset: Object<Metadata>,
        quote_asset: Object<Metadata>,
        price_scale: u64,
        size_scale: u64,
        tick_size: u64,
        lot_size: u64,
        taker_fee_bps: u64,
    ): u64 acquires AdapterState {
        let integrator_address = signer::address_of(integrator);
        assert!(is_integrator_authorized(integrator_address), EINTEGRATOR_NOT_AUTHORIZED);
        assert!(
            object::object_address(&quote_asset) == @aptos_fungible_asset,
            EINVALID_QUOTE_ASSET,
        );

        let market_id = swap_market_registry::create_market_for_published_token(
            base_asset,
            quote_asset,
            price_scale,
            size_scale,
            tick_size,
            lot_size,
            taker_fee_bps,
        );
        swap_router::initialize_published_market(market_creator, market_id);
        event::emit(IntegratedMarketCreated {
            integrator: integrator_address,
            market_creator: signer::address_of(market_creator),
            market_id,
            base_asset: object::object_address(&base_asset),
            quote_asset: object::object_address(&quote_asset),
        });
        market_id
    }

    /// Deposits a newly graduated market's already-withdrawn base and quote
    /// funds into the CLOB Vault under the immutable Launch Object owner.
    public fun deposit_graduation_liquidity(
        integrator: &signer,
        owner: address,
        market_id: u64,
        base_funds: FungibleAsset,
        quote_funds: FungibleAsset,
    ) acquires AdapterState {
        let integrator_address = signer::address_of(integrator);
        assert!(
            is_integrator_authorized(integrator_address),
            EINTEGRATOR_NOT_AUTHORIZED,
        );
        let config = swap_market_registry::market_config(market_id);
        let expected_base =
            swap_market_registry::config_base_asset(&config);
        let expected_quote =
            swap_market_registry::config_quote_asset(&config);
        assert!(
            fungible_asset::asset_metadata(&base_funds) == expected_base
                && fungible_asset::asset_metadata(&quote_funds)
                    == expected_quote
                && object::object_address(&expected_quote)
                    == @aptos_fungible_asset,
            EINVALID_QUOTE_ASSET,
        );
        swap_vault::deposit_funds(owner, base_funds);
        swap_vault::deposit_funds(owner, quote_funds);
    }

    #[test_only]
    fun create_test_asset(
        creator: &signer,
        seed: vector<u8>,
    ): Object<Metadata> {
        use std::option;
        use std::string;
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
        object::object_from_constructor_ref<Metadata>(constructor_ref)
    }

    #[test(
        aptos_framework = @aptos_framework,
        publisher = @aptos_clob_swap,
        integrator = @0x777,
        asset_creator = @0xa11ce,
    )]
    fun test_authorized_integrator_creates_market(
        aptos_framework: signer,
        publisher: signer,
        integrator: signer,
        asset_creator: signer,
    ) acquires AdapterState {
        use aptos_framework::aptos_coin;

        swap_router::initialize_for_test(&publisher, &aptos_framework);
        init_module(&publisher);
        aptos_coin::ensure_initialized_with_apt_fa_metadata_for_test();
        let base = create_test_asset(&asset_creator, b"MEME_ADAPTER_BASE");
        let quote = object::address_to_object<Metadata>(@aptos_fungible_asset);

        let integrator_address = signer::address_of(&integrator);
        set_integrator(&publisher, integrator_address, true);
        let market_id = create_and_initialize_market(
            &integrator,
            &integrator,
            base,
            quote,
            100_000_000,
            100_000_000,
            10,
            100,
            30,
        );

        assert!(market_id == 0, 100);
        assert!(swap_market_registry::market_count() == 1, 101);
        assert!(swap_router::market_engine_exists(market_id), 102);
        assert!(is_integrator_authorized(integrator_address), 103);
        let authorization_events = event::emitted_events<IntegratorAuthorizationChanged>();
        assert!(authorization_events.length() == 1, 104);
        assert!(
            authorization_events[0].integrator == integrator_address
                && authorization_events[0].enabled
                && authorization_events[0].admin == signer::address_of(&publisher),
            105,
        );
        let events = event::emitted_events<IntegratedMarketCreated>();
        assert!(events.length() == 1, 106);
        assert!(events[0].integrator == integrator_address, 107);
        assert!(events[0].market_id == market_id, 108);
    }

    #[test(
        aptos_framework = @aptos_framework,
        publisher = @aptos_clob_swap,
        integrator = @0x777,
        asset_creator = @0xa11ce,
    )]
    #[expected_failure(abort_code = EINTEGRATOR_NOT_AUTHORIZED, location = Self)]
    fun test_unauthorized_integrator_is_rejected(
        aptos_framework: signer,
        publisher: signer,
        integrator: signer,
        asset_creator: signer,
    ) acquires AdapterState {
        use aptos_framework::aptos_coin;

        swap_router::initialize_for_test(&publisher, &aptos_framework);
        init_module(&publisher);
        aptos_coin::ensure_initialized_with_apt_fa_metadata_for_test();
        let base = create_test_asset(&asset_creator, b"MEME_UNAUTHORIZED_BASE");
        let quote = object::address_to_object<Metadata>(@aptos_fungible_asset);
        create_and_initialize_market(
            &integrator,
            &integrator,
            base,
            quote,
            1,
            1,
            1,
            1,
            0,
        );
    }

    #[test(
        aptos_framework = @aptos_framework,
        publisher = @aptos_clob_swap,
        integrator = @0x777,
        asset_creator = @0xa11ce,
    )]
    #[expected_failure(abort_code = EINTEGRATOR_NOT_AUTHORIZED, location = Self)]
    fun test_revoked_integrator_is_rejected(
        aptos_framework: signer,
        publisher: signer,
        integrator: signer,
        asset_creator: signer,
    ) acquires AdapterState {
        use aptos_framework::aptos_coin;

        swap_router::initialize_for_test(&publisher, &aptos_framework);
        init_module(&publisher);
        aptos_coin::ensure_initialized_with_apt_fa_metadata_for_test();
        let base = create_test_asset(&asset_creator, b"MEME_REVOKED_BASE");
        let quote = object::address_to_object<Metadata>(@aptos_fungible_asset);
        let integrator_address = signer::address_of(&integrator);
        set_integrator(&publisher, integrator_address, true);
        set_integrator(&publisher, integrator_address, false);
        create_and_initialize_market(
            &integrator,
            &integrator,
            base,
            quote,
            1,
            1,
            1,
            1,
            0,
        );
    }

    #[test(
        aptos_framework = @aptos_framework,
        publisher = @aptos_clob_swap,
        integrator = @0x777,
        asset_creator = @0xa11ce,
    )]
    #[expected_failure(abort_code = EINVALID_QUOTE_ASSET, location = Self)]
    fun test_non_apt_quote_is_rejected(
        aptos_framework: signer,
        publisher: signer,
        integrator: signer,
        asset_creator: signer,
    ) acquires AdapterState {
        swap_router::initialize_for_test(&publisher, &aptos_framework);
        init_module(&publisher);
        let base = create_test_asset(&asset_creator, b"MEME_NON_APT_BASE");
        let quote = create_test_asset(&asset_creator, b"MEME_NON_APT_QUOTE");
        let integrator_address = signer::address_of(&integrator);
        set_integrator(&publisher, integrator_address, true);
        create_and_initialize_market(
            &integrator,
            &integrator,
            base,
            quote,
            1,
            1,
            1,
            1,
            0,
        );
    }

    #[test(publisher = @aptos_clob_swap, attacker = @0xbad)]
    #[expected_failure(abort_code = ENOT_ADMIN, location = Self)]
    fun test_non_admin_cannot_authorize(
        publisher: signer,
        attacker: signer,
    ) acquires AdapterState {
        init_module(&publisher);
        set_integrator(&attacker, @0x777, true);
    }

    #[test(publisher = @aptos_clob_swap)]
    #[expected_failure]
    fun test_duplicate_initialize_is_rejected(publisher: signer) {
        init_module(&publisher);
        init_module(&publisher);
    }

    #[test(publisher = @aptos_clob_swap)]
    fun test_initialize_adapter_after_compatible_upgrade(publisher: signer) {
        assert!(!initialized(), 100);
        initialize_adapter(&publisher);
        assert!(initialized(), 101);
    }

    #[test(publisher = @aptos_clob_swap)]
    #[expected_failure(abort_code = EALREADY_INITIALIZED, location = Self)]
    fun test_initialize_adapter_rejects_duplicate(publisher: signer) {
        init_module(&publisher);
        initialize_adapter(&publisher);
    }

    #[test(attacker = @0xbad)]
    #[expected_failure(abort_code = ENOT_ADMIN, location = Self)]
    fun test_initialize_adapter_rejects_non_publisher(attacker: signer) {
        initialize_adapter(&attacker);
    }

    #[test(
        aptos_framework = @aptos_framework,
        publisher = @aptos_clob_swap,
        integrator = @0x777,
        asset_creator = @0xa11ce,
    )]
    #[expected_failure]
    fun test_duplicate_pair_is_rejected(
        aptos_framework: signer,
        publisher: signer,
        integrator: signer,
        asset_creator: signer,
    ) acquires AdapterState {
        use aptos_framework::aptos_coin;

        swap_router::initialize_for_test(&publisher, &aptos_framework);
        init_module(&publisher);
        aptos_coin::ensure_initialized_with_apt_fa_metadata_for_test();
        let base = create_test_asset(&asset_creator, b"MEME_DUPLICATE_BASE");
        let quote = object::address_to_object<Metadata>(@aptos_fungible_asset);
        let integrator_address = signer::address_of(&integrator);
        set_integrator(&publisher, integrator_address, true);
        create_and_initialize_market(
            &integrator,
            &integrator,
            base,
            quote,
            1,
            1,
            1,
            1,
            0,
        );
        create_and_initialize_market(
            &integrator,
            &integrator,
            base,
            quote,
            1,
            1,
            1,
            1,
            0,
        );
    }

    #[test(
        aptos_framework = @aptos_framework,
        publisher = @aptos_clob_swap,
        integrator = @0x777,
        asset_creator = @0xa11ce,
    )]
    #[expected_failure]
    fun test_invalid_market_config_is_rejected(
        aptos_framework: signer,
        publisher: signer,
        integrator: signer,
        asset_creator: signer,
    ) acquires AdapterState {
        use aptos_framework::aptos_coin;

        swap_router::initialize_for_test(&publisher, &aptos_framework);
        init_module(&publisher);
        aptos_coin::ensure_initialized_with_apt_fa_metadata_for_test();
        let base = create_test_asset(&asset_creator, b"MEME_INVALID_CONFIG_BASE");
        let quote = object::address_to_object<Metadata>(@aptos_fungible_asset);
        let integrator_address = signer::address_of(&integrator);
        set_integrator(&publisher, integrator_address, true);
        create_and_initialize_market(
            &integrator,
            &integrator,
            base,
            quote,
            1,
            1,
            0,
            1,
            0,
        );
    }
}
