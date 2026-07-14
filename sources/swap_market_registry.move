module aptos_clob_swap::swap_market_registry {
    use std::signer;
    use aptos_framework::event;
    use aptos_framework::fungible_asset::Metadata;
    use aptos_framework::object::{Self, Object};
    use aptos_std::table::{Self, Table};

    const ENOT_ADMIN: u64 = 1;
    const EINVALID_MARKET_CONFIG: u64 = 2;
    const EDUPLICATE_MARKET: u64 = 3;
    const EMARKET_NOT_FOUND: u64 = 4;

    const MAX_FEE_BPS: u64 = 1_000;

    struct MarketId has copy, drop, store {
        value: u64,
    }

    struct PairKey has copy, drop {
        base_asset: address,
        quote_asset: address,
    }

    struct MarketConfig has copy, drop, store {
        id: MarketId,
        base_asset: Object<Metadata>,
        quote_asset: Object<Metadata>,
        price_scale: u64,
        size_scale: u64,
        tick_size: u64,
        lot_size: u64,
        taker_fee_bps: u64,
        enabled: bool,
    }

    struct Registry has key {
        admin: address,
        next_market_id: u64,
        markets: Table<u64, MarketConfig>,
        market_ids_by_pair: Table<PairKey, u64>,
    }

    #[event]
    struct MarketCreated has drop, store {
        market_id: u64,
        base_asset: address,
        quote_asset: address,
        price_scale: u64,
        size_scale: u64,
        tick_size: u64,
        lot_size: u64,
        taker_fee_bps: u64,
    }

    #[event]
    struct MarketStatusChanged has drop, store {
        market_id: u64,
        enabled: bool,
        admin: address,
    }

    fun init_module(publisher: &signer) {
        move_to(publisher, Registry {
            admin: signer::address_of(publisher),
            next_market_id: 0,
            markets: table::new(),
            market_ids_by_pair: table::new(),
        });
    }

    #[test_only]
    public(package) fun initialize_for_test(publisher: &signer) {
        init_module(publisher);
    }

    public entry fun create_market(
        admin: &signer,
        base_asset: Object<Metadata>,
        quote_asset: Object<Metadata>,
        price_scale: u64,
        size_scale: u64,
        tick_size: u64,
        lot_size: u64,
        taker_fee_bps: u64,
    ) acquires Registry {
        create_market_internal(
            admin,
            base_asset,
            quote_asset,
            price_scale,
            size_scale,
            tick_size,
            lot_size,
            taker_fee_bps,
        );
    }

    public(package) fun create_market_for_published_token(
        base_asset: Object<Metadata>,
        quote_asset: Object<Metadata>,
        price_scale: u64,
        size_scale: u64,
        tick_size: u64,
        lot_size: u64,
        taker_fee_bps: u64,
    ): u64 acquires Registry {
        let id = create_market_unchecked_admin(
            base_asset,
            quote_asset,
            price_scale,
            size_scale,
            tick_size,
            lot_size,
            taker_fee_bps,
        );
        id.value
    }

    fun create_market_internal(
        admin: &signer,
        base_asset: Object<Metadata>,
        quote_asset: Object<Metadata>,
        price_scale: u64,
        size_scale: u64,
        tick_size: u64,
        lot_size: u64,
        taker_fee_bps: u64,
    ): MarketId acquires Registry {
        assert!(
            signer::address_of(admin) == borrow_global<Registry>(@aptos_clob_swap).admin,
            ENOT_ADMIN,
        );

        create_market_unchecked_admin(
            base_asset,
            quote_asset,
            price_scale,
            size_scale,
            tick_size,
            lot_size,
            taker_fee_bps,
        )
    }

    fun create_market_unchecked_admin(
        base_asset: Object<Metadata>,
        quote_asset: Object<Metadata>,
        price_scale: u64,
        size_scale: u64,
        tick_size: u64,
        lot_size: u64,
        taker_fee_bps: u64,
    ): MarketId acquires Registry {
        let registry = borrow_global_mut<Registry>(@aptos_clob_swap);

        let base_asset_address = object::object_address(&base_asset);
        let quote_asset_address = object::object_address(&quote_asset);
        assert!(
            base_asset_address != quote_asset_address
                && price_scale > 0
                && size_scale > 0
                && tick_size > 0
                && lot_size > 0
                && taker_fee_bps <= MAX_FEE_BPS,
            EINVALID_MARKET_CONFIG,
        );

        let pair = PairKey {
            base_asset: base_asset_address,
            quote_asset: quote_asset_address,
        };
        assert!(!registry.market_ids_by_pair.contains(pair), EDUPLICATE_MARKET);

        let market_id = registry.next_market_id;
        registry.next_market_id = market_id + 1;
        registry.markets.add(market_id, MarketConfig {
            id: MarketId { value: market_id },
            base_asset,
            quote_asset,
            price_scale,
            size_scale,
            tick_size,
            lot_size,
            taker_fee_bps,
            enabled: true,
        });
        registry.market_ids_by_pair.add(pair, market_id);

        event::emit(MarketCreated {
            market_id,
            base_asset: base_asset_address,
            quote_asset: quote_asset_address,
            price_scale,
            size_scale,
            tick_size,
            lot_size,
            taker_fee_bps,
        });
        MarketId { value: market_id }
    }

    public entry fun set_market_enabled(
        admin: &signer,
        market_id: u64,
        enabled: bool,
    ) acquires Registry {
        let registry = borrow_global_mut<Registry>(@aptos_clob_swap);
        let admin_address = signer::address_of(admin);
        assert!(admin_address == registry.admin, ENOT_ADMIN);
        assert!(registry.markets.contains(market_id), EMARKET_NOT_FOUND);
        let config = registry.markets.borrow_mut(market_id);
        if (config.enabled != enabled) {
            config.enabled = enabled;
            event::emit(MarketStatusChanged { market_id, enabled, admin: admin_address });
        };
    }

    #[view]
    public fun market_count(): u64 acquires Registry {
        borrow_global<Registry>(@aptos_clob_swap).next_market_id
    }

    #[view]
    public fun market_exists(market_id: u64): bool acquires Registry {
        borrow_global<Registry>(@aptos_clob_swap).markets.contains(market_id)
    }

    #[view]
    public fun market_enabled(market_id: u64): bool acquires Registry {
        let registry = borrow_global<Registry>(@aptos_clob_swap);
        assert!(registry.markets.contains(market_id), EMARKET_NOT_FOUND);
        registry.markets.borrow(market_id).enabled
    }

    #[view]
    public fun market_id_for_pair(
        base_asset: Object<Metadata>,
        quote_asset: Object<Metadata>,
    ): u64 acquires Registry {
        let registry = borrow_global<Registry>(@aptos_clob_swap);
        let pair = PairKey {
            base_asset: object::object_address(&base_asset),
            quote_asset: object::object_address(&quote_asset),
        };
        assert!(registry.market_ids_by_pair.contains(pair), EMARKET_NOT_FOUND);
        *registry.market_ids_by_pair.borrow(pair)
    }

    public fun market_config(market_id: u64): MarketConfig acquires Registry {
        let registry = borrow_global<Registry>(@aptos_clob_swap);
        assert!(registry.markets.contains(market_id), EMARKET_NOT_FOUND);
        *registry.markets.borrow(market_id)
    }

    #[view]
    public fun market_info(market_id: u64): (
        address,
        address,
        u64,
        u64,
        u64,
        u64,
        u64,
        bool,
        u8,
        u8,
    ) acquires Registry {
        use aptos_framework::fungible_asset;

        let config = market_config(market_id);
        (
            object::object_address(&config.base_asset),
            object::object_address(&config.quote_asset),
            config.price_scale,
            config.size_scale,
            config.tick_size,
            config.lot_size,
            config.taker_fee_bps,
            config.enabled,
            fungible_asset::decimals(config.base_asset),
            fungible_asset::decimals(config.quote_asset),
        )
    }

    public fun market_id_value(id: MarketId): u64 {
        id.value
    }

    public fun config_market_id(config: &MarketConfig): u64 {
        config.id.value
    }

    public fun config_base_asset(config: &MarketConfig): Object<Metadata> {
        config.base_asset
    }

    public fun config_quote_asset(config: &MarketConfig): Object<Metadata> {
        config.quote_asset
    }

    public fun config_price_scale(config: &MarketConfig): u64 {
        config.price_scale
    }

    public fun config_size_scale(config: &MarketConfig): u64 {
        config.size_scale
    }

    public fun config_tick_size(config: &MarketConfig): u64 {
        config.tick_size
    }

    public fun config_lot_size(config: &MarketConfig): u64 {
        config.lot_size
    }

    public fun config_taker_fee_bps(config: &MarketConfig): u64 {
        config.taker_fee_bps
    }

    public fun config_enabled(config: &MarketConfig): bool {
        config.enabled
    }

    #[test_only]
    fun create_test_asset(creator: &signer, seed: vector<u8>): Object<Metadata> {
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

    #[test(publisher = @aptos_clob_swap, asset_creator = @0xa11ce)]
    fun test_create_market(publisher: signer, asset_creator: signer) acquires Registry {
        init_module(&publisher);
        let base = create_test_asset(&asset_creator, b"BASE");
        let quote = create_test_asset(&asset_creator, b"QUOTE");

        let id = create_market_internal(&publisher, base, quote, 100_000_000, 100_000_000, 10, 100, 30);
        assert!(market_id_value(id) == 0, 100);
        assert!(market_count() == 1, 101);
        assert!(market_id_for_pair(base, quote) == 0, 102);

        let config = market_config(0);
        assert!(config_market_id(&config) == 0, 103);
        assert!(config_tick_size(&config) == 10, 104);
        assert!(config_lot_size(&config) == 100, 105);
        assert!(config_taker_fee_bps(&config) == 30, 106);
        assert!(config_enabled(&config), 107);
    }

    #[test(publisher = @aptos_clob_swap, asset_creator = @0xa11ce)]
    fun test_admin_can_pause_and_resume_market(
        publisher: signer,
        asset_creator: signer,
    ) acquires Registry {
        init_module(&publisher);
        let base = create_test_asset(&asset_creator, b"PAUSE_BASE");
        let quote = create_test_asset(&asset_creator, b"PAUSE_QUOTE");
        create_market_internal(&publisher, base, quote, 1, 1, 1, 1, 0);

        assert!(market_enabled(0), 100);
        set_market_enabled(&publisher, 0, false);
        assert!(!market_enabled(0), 101);
        set_market_enabled(&publisher, 0, true);
        assert!(market_enabled(0), 102);

        let events = event::emitted_events<MarketStatusChanged>();
        assert!(events.length() == 2, 103);
        assert!(!events[0].enabled && events[1].enabled, 104);
    }

    #[test(
        publisher = @aptos_clob_swap,
        asset_creator = @0xa11ce,
        attacker = @0xbad,
    )]
    #[expected_failure(abort_code = ENOT_ADMIN, location = Self)]
    fun test_non_admin_cannot_pause_market(
        publisher: signer,
        asset_creator: signer,
        attacker: signer,
    ) acquires Registry {
        init_module(&publisher);
        let base = create_test_asset(&asset_creator, b"PAUSE_ADMIN_BASE");
        let quote = create_test_asset(&asset_creator, b"PAUSE_ADMIN_QUOTE");
        create_market_internal(&publisher, base, quote, 1, 1, 1, 1, 0);
        set_market_enabled(&attacker, 0, false);
    }

    #[test(publisher = @aptos_clob_swap, asset_creator = @0xa11ce)]
    #[expected_failure(abort_code = EDUPLICATE_MARKET, location = Self)]
    fun test_duplicate_market_fails(publisher: signer, asset_creator: signer) acquires Registry {
        init_module(&publisher);
        let base = create_test_asset(&asset_creator, b"BASE");
        let quote = create_test_asset(&asset_creator, b"QUOTE");
        create_market_internal(&publisher, base, quote, 1, 1, 1, 1, 0);
        create_market_internal(&publisher, base, quote, 1, 1, 1, 1, 0);
    }

    #[test(publisher = @aptos_clob_swap, asset_creator = @0xa11ce)]
    #[expected_failure(abort_code = EINVALID_MARKET_CONFIG, location = Self)]
    fun test_invalid_market_config_fails(publisher: signer, asset_creator: signer) acquires Registry {
        init_module(&publisher);
        let base = create_test_asset(&asset_creator, b"BASE");
        let quote = create_test_asset(&asset_creator, b"QUOTE");
        create_market_internal(&publisher, base, quote, 1, 1, 0, 1, 0);
    }

    #[test(
        publisher = @aptos_clob_swap,
        asset_creator = @0xa11ce,
        attacker = @0xbad,
    )]
    #[expected_failure(abort_code = ENOT_ADMIN, location = Self)]
    fun test_non_admin_cannot_create_market(
        publisher: signer,
        asset_creator: signer,
        attacker: signer,
    ) acquires Registry {
        init_module(&publisher);
        let base = create_test_asset(&asset_creator, b"BASE_ADMIN");
        let quote = create_test_asset(&asset_creator, b"QUOTE_ADMIN");
        create_market_internal(&attacker, base, quote, 1, 1, 1, 1, 0);
    }
}
