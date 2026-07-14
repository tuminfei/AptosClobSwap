module aptos_clob_swap::token_factory {
    use std::option;
    use std::signer;
    use std::string::String;
    use std::vector;
    use aptos_framework::event;
    use aptos_framework::fungible_asset::{Self, Metadata, MintRef};
    use aptos_framework::object::{Self, Object};
    use aptos_framework::primary_fungible_store;
    use aptos_std::bcs;
    use aptos_std::table::{Self, Table};
    use aptos_clob_swap::swap_market_registry;
    use aptos_clob_swap::swap_router;

    const ENOT_TOKEN_CREATOR: u64 = 1;
    const EINVALID_TOKEN_CONFIG: u64 = 2;
    const ETOKEN_NOT_FOUND: u64 = 3;

    const MAX_TOKEN_DECIMALS: u8 = 18;
    const MAX_TAKER_FEE_BPS: u64 = 1_000;
    const TOKEN_SEED_PREFIX: vector<u8> = b"aptos-clob-token";

    struct TokenControl has key {
        creator: address,
        mint_ref: MintRef,
    }

    struct TokenInfo has copy, drop, store {
        metadata: Object<Metadata>,
        creator: address,
        decimals: u8,
    }

    struct FactoryState has key {
        next_token_id: u64,
        tokens: Table<u64, TokenInfo>,
    }

    #[event]
    struct TokenPublished has drop, store {
        token_id: u64,
        metadata: address,
        creator: address,
        name: String,
        symbol: String,
        decimals: u8,
        initial_supply: u64,
        market_id: option::Option<u64>,
    }

    #[event]
    struct TokenMinted has drop, store {
        metadata: address,
        creator: address,
        recipient: address,
        amount: u64,
    }

    #[event]
    struct TokenMarketCreated has drop, store {
        token_id: u64,
        metadata: address,
        creator: address,
        market_id: u64,
    }

    fun init_module(publisher: &signer) {
        move_to(publisher, FactoryState {
            next_token_id: 0,
            tokens: table::new(),
        });
    }

    #[test_only]
    public(package) fun initialize_for_test(publisher: &signer) {
        init_module(publisher);
    }

    public entry fun create_token(
        creator: &signer,
        name: String,
        symbol: String,
        decimals: u8,
        initial_supply: u64,
        icon_uri: String,
        project_uri: String,
    ) acquires FactoryState, TokenControl {
        let (token_id, metadata) = create_token_internal(
            creator,
            copy name,
            copy symbol,
            decimals,
            initial_supply,
            icon_uri,
            project_uri,
        );
        emit_token_published(
            token_id,
            metadata,
            signer::address_of(creator),
            name,
            symbol,
            decimals,
            initial_supply,
            option::none(),
        );
    }

    public entry fun create_token_and_apt_market(
        creator: &signer,
        name: String,
        symbol: String,
        decimals: u8,
        initial_supply: u64,
        icon_uri: String,
        project_uri: String,
        price_scale: u64,
        tick_size: u64,
        lot_size: u64,
        taker_fee_bps: u64,
    ) acquires FactoryState, TokenControl {
        assert_valid_apt_market_config(price_scale, tick_size, lot_size, taker_fee_bps);
        let (token_id, metadata) = create_token_internal(
            creator,
            copy name,
            copy symbol,
            decimals,
            initial_supply,
            icon_uri,
            project_uri,
        );
        let market_id = create_apt_market_internal(
            creator,
            token_id,
            price_scale,
            tick_size,
            lot_size,
            taker_fee_bps,
        );
        emit_token_published(
            token_id,
            metadata,
            signer::address_of(creator),
            name,
            symbol,
            decimals,
            initial_supply,
            option::some(market_id),
        );
    }

    /// Backward-compatible entry point. New callers should use `create_token` or
    /// `create_token_and_apt_market` so token-only calls do not need market placeholders.
    public entry fun publish_token(
        creator: &signer,
        name: String,
        symbol: String,
        decimals: u8,
        initial_supply: u64,
        icon_uri: String,
        project_uri: String,
        create_apt_market: bool,
        price_scale: u64,
        tick_size: u64,
        lot_size: u64,
        taker_fee_bps: u64,
    ) acquires FactoryState, TokenControl {
        if (create_apt_market) {
            assert_valid_apt_market_config(price_scale, tick_size, lot_size, taker_fee_bps);
        };
        let (token_id, metadata) = create_token_internal(
            creator,
            copy name,
            copy symbol,
            decimals,
            initial_supply,
            icon_uri,
            project_uri,
        );
        let market_id = option::none();
        if (create_apt_market) {
            let id = create_apt_market_internal(
                creator,
                token_id,
                price_scale,
                tick_size,
                lot_size,
                taker_fee_bps,
            );
            market_id = option::some(id);
        };
        emit_token_published(
            token_id,
            metadata,
            signer::address_of(creator),
            name,
            symbol,
            decimals,
            initial_supply,
            market_id,
        );
    }

    fun create_token_internal(
        creator: &signer,
        name: String,
        symbol: String,
        decimals: u8,
        initial_supply: u64,
        icon_uri: String,
        project_uri: String,
    ): (u64, Object<Metadata>) acquires FactoryState, TokenControl {
        assert!(decimals <= MAX_TOKEN_DECIMALS && initial_supply > 0, EINVALID_TOKEN_CONFIG);

        let token_id = {
            let state = borrow_global_mut<FactoryState>(@aptos_clob_swap);
            let id = state.next_token_id;
            state.next_token_id = id + 1;
            id
        };

        let seed = copy TOKEN_SEED_PREFIX;
        vector::append(&mut seed, bcs::to_bytes(&token_id));
        let constructor_ref = &object::create_named_object(creator, seed);
        primary_fungible_store::create_primary_store_enabled_fungible_asset(
            constructor_ref,
            option::none(),
            copy name,
            copy symbol,
            decimals,
            icon_uri,
            project_uri,
        );
        let metadata = object::object_from_constructor_ref<Metadata>(constructor_ref);
        let metadata_signer = object::generate_signer(constructor_ref);
        let mint_ref = fungible_asset::generate_mint_ref(constructor_ref);
        move_to(&metadata_signer, TokenControl {
            creator: signer::address_of(creator),
            mint_ref,
        });
        primary_fungible_store::mint(
            &borrow_global<TokenControl>(object::object_address(&metadata)).mint_ref,
            signer::address_of(creator),
            initial_supply,
        );
        borrow_global_mut<FactoryState>(@aptos_clob_swap).tokens.add(token_id, TokenInfo {
            metadata,
            creator: signer::address_of(creator),
            decimals,
        });
        (token_id, metadata)
    }

    fun emit_token_published(
        token_id: u64,
        metadata: Object<Metadata>,
        creator: address,
        name: String,
        symbol: String,
        decimals: u8,
        initial_supply: u64,
        market_id: option::Option<u64>,
    ) {
        event::emit(TokenPublished {
            token_id,
            metadata: object::object_address(&metadata),
            creator,
            name,
            symbol,
            decimals,
            initial_supply,
            market_id,
        });
    }

    public entry fun create_apt_market(
        creator: &signer,
        token_id: u64,
        price_scale: u64,
        tick_size: u64,
        lot_size: u64,
        taker_fee_bps: u64,
    ) acquires FactoryState {
        create_apt_market_internal(
            creator,
            token_id,
            price_scale,
            tick_size,
            lot_size,
            taker_fee_bps,
        );
    }

    fun create_apt_market_internal(
        creator: &signer,
        token_id: u64,
        price_scale: u64,
        tick_size: u64,
        lot_size: u64,
        taker_fee_bps: u64,
    ): u64 acquires FactoryState {
        assert_valid_apt_market_config(price_scale, tick_size, lot_size, taker_fee_bps);
        let (metadata, decimals) = {
            let state = borrow_global<FactoryState>(@aptos_clob_swap);
            assert!(state.tokens.contains(token_id), ETOKEN_NOT_FOUND);
            let info = state.tokens.borrow(token_id);
            assert!(info.creator == signer::address_of(creator), ENOT_TOKEN_CREATOR);
            (info.metadata, info.decimals)
        };
        let apt_metadata = object::address_to_object<Metadata>(@aptos_fungible_asset);
        let market_id = swap_market_registry::create_market_for_published_token(
            metadata,
            apt_metadata,
            price_scale,
            pow10(decimals),
            tick_size,
            lot_size,
            taker_fee_bps,
        );
        swap_router::initialize_published_market(creator, market_id);
        event::emit(TokenMarketCreated {
            token_id,
            metadata: object::object_address(&metadata),
            creator: signer::address_of(creator),
            market_id,
        });
        market_id
    }

    fun assert_valid_apt_market_config(
        price_scale: u64,
        tick_size: u64,
        lot_size: u64,
        taker_fee_bps: u64,
    ) {
        assert!(
            price_scale > 0
                && tick_size > 0
                && lot_size > 0
                && taker_fee_bps <= MAX_TAKER_FEE_BPS,
            EINVALID_TOKEN_CONFIG,
        );
    }

    public entry fun mint(
        creator: &signer,
        metadata: Object<Metadata>,
        recipient: address,
        amount: u64,
    ) acquires TokenControl {
        assert!(amount > 0, EINVALID_TOKEN_CONFIG);
        let metadata_address = object::object_address(&metadata);
        assert!(exists<TokenControl>(metadata_address), ETOKEN_NOT_FOUND);
        let control = borrow_global<TokenControl>(metadata_address);
        assert!(control.creator == signer::address_of(creator), ENOT_TOKEN_CREATOR);
        primary_fungible_store::mint(&control.mint_ref, recipient, amount);
        event::emit(TokenMinted {
            metadata: metadata_address,
            creator: signer::address_of(creator),
            recipient,
            amount,
        });
    }

    #[view]
    public fun token_count(): u64 acquires FactoryState {
        borrow_global<FactoryState>(@aptos_clob_swap).next_token_id
    }

    #[view]
    public fun token_info(token_id: u64): (address, address, u8) acquires FactoryState {
        let state = borrow_global<FactoryState>(@aptos_clob_swap);
        assert!(state.tokens.contains(token_id), ETOKEN_NOT_FOUND);
        let info = state.tokens.borrow(token_id);
        (object::object_address(&info.metadata), info.creator, info.decimals)
    }

    fun pow10(decimals: u8): u64 {
        let result = 1;
        let index = 0;
        while (index < decimals) {
            result = result * 10;
            index = index + 1;
        };
        result
    }

    #[test(publisher = @aptos_clob_swap, creator = @0xa11ce, recipient = @0xb0b)]
    fun test_publish_and_mint_token(
        publisher: signer,
        creator: signer,
        recipient: signer,
    ) acquires FactoryState, TokenControl {
        init_module(&publisher);
        create_token(
            &creator,
            std::string::utf8(b"Precision Token"),
            std::string::utf8(b"PTK"),
            6,
            1_000_000,
            std::string::utf8(b""),
            std::string::utf8(b""),
        );

        assert!(token_count() == 1, 100);
        let (metadata_address, owner, decimals) = token_info(0);
        assert!(owner == signer::address_of(&creator) && decimals == 6, 101);
        let metadata = object::address_to_object<Metadata>(metadata_address);
        assert!(primary_fungible_store::balance(signer::address_of(&creator), metadata) == 1_000_000, 102);

        mint(&creator, metadata, signer::address_of(&recipient), 250_000);
        assert!(primary_fungible_store::balance(signer::address_of(&recipient), metadata) == 250_000, 103);
    }

    #[test(publisher = @aptos_clob_swap, creator = @0xa11ce)]
    fun test_legacy_publish_token_without_market(
        publisher: signer,
        creator: signer,
    ) acquires FactoryState, TokenControl {
        init_module(&publisher);
        publish_token(
            &creator,
            std::string::utf8(b"Legacy Token"),
            std::string::utf8(b"LEG"),
            8,
            1_000,
            std::string::utf8(b""),
            std::string::utf8(b""),
            false,
            0,
            0,
            0,
            0,
        );
        assert!(token_count() == 1, 104);
    }

    #[test(publisher = @aptos_clob_swap, creator = @0xa11ce)]
    #[expected_failure(abort_code = EINVALID_TOKEN_CONFIG, location = Self)]
    fun test_combined_creation_validates_market_before_token(
        publisher: signer,
        creator: signer,
    ) acquires FactoryState, TokenControl {
        init_module(&publisher);
        create_token_and_apt_market(
            &creator,
            std::string::utf8(b"Invalid Market Token"),
            std::string::utf8(b"IMT"),
            8,
            1_000,
            std::string::utf8(b""),
            std::string::utf8(b""),
            100_000_000,
            0,
            1,
            30,
        );
    }

    #[test(
        aptos_framework = @aptos_framework,
        publisher = @aptos_clob_swap,
        creator = @0xa11ce,
    )]
    fun test_publish_token_with_apt_market(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
    ) acquires FactoryState, TokenControl {
        use aptos_framework::aptos_coin;

        swap_router::initialize_for_test(&publisher, &aptos_framework);
        init_module(&publisher);
        aptos_coin::ensure_initialized_with_apt_fa_metadata_for_test();
        create_token_and_apt_market(
            &creator,
            std::string::utf8(b"APT Market Token"),
            std::string::utf8(b"AMT"),
            6,
            1_000_000,
            std::string::utf8(b""),
            std::string::utf8(b""),
            1_000_000,
            10_000,
            100,
            30,
        );

        let (base, quote, price_scale, size_scale, tick_size, lot_size, fee_bps, enabled, base_decimals, quote_decimals) =
            swap_market_registry::market_info(0);
        let (metadata, _, _) = token_info(0);
        assert!(base == metadata && quote == @aptos_fungible_asset, 110);
        assert!(price_scale == 1_000_000 && size_scale == 1_000_000, 111);
        assert!(tick_size == 10_000 && lot_size == 100 && fee_bps == 30, 112);
        assert!(enabled && base_decimals == 6 && quote_decimals == 8, 113);
        assert!(swap_router::market_engine_exists(0), 114);
    }

    #[test(
        aptos_framework = @aptos_framework,
        publisher = @aptos_clob_swap,
        creator = @0xa11ce,
    )]
    fun test_publish_then_create_apt_market(
        aptos_framework: signer,
        publisher: signer,
        creator: signer,
    ) acquires FactoryState, TokenControl {
        use aptos_framework::aptos_coin;

        swap_router::initialize_for_test(&publisher, &aptos_framework);
        init_module(&publisher);
        aptos_coin::ensure_initialized_with_apt_fa_metadata_for_test();
        create_token(
            &creator,
            std::string::utf8(b"Split Market Token"),
            std::string::utf8(b"SMT"),
            6,
            1_000_000,
            std::string::utf8(b""),
            std::string::utf8(b""),
        );
        create_apt_market(&creator, 0, 1_000_000, 10_000, 100, 30);

        let (base, quote, _, _, tick_size, lot_size, fee_bps, enabled, _, _) =
            swap_market_registry::market_info(0);
        let (metadata, _, _) = token_info(0);
        assert!(base == metadata && quote == @aptos_fungible_asset, 120);
        assert!(tick_size == 10_000 && lot_size == 100 && fee_bps == 30, 121);
        assert!(enabled && swap_router::market_engine_exists(0), 122);
    }

    #[test(publisher = @aptos_clob_swap, creator = @0xa11ce, attacker = @0xbad)]
    #[expected_failure(abort_code = ENOT_TOKEN_CREATOR, location = Self)]
    fun test_only_creator_can_create_apt_market(
        publisher: signer,
        creator: signer,
        attacker: signer,
    ) acquires FactoryState, TokenControl {
        init_module(&publisher);
        create_token(
            &creator,
            std::string::utf8(b"Creator Market Token"),
            std::string::utf8(b"CMT"),
            6,
            1_000_000,
            std::string::utf8(b""),
            std::string::utf8(b""),
        );
        create_apt_market(&attacker, 0, 1_000_000, 10_000, 100, 30);
    }

    #[test(publisher = @aptos_clob_swap, creator = @0xa11ce, attacker = @0xbad)]
    #[expected_failure(abort_code = ENOT_TOKEN_CREATOR, location = Self)]
    fun test_only_creator_can_mint(
        publisher: signer,
        creator: signer,
        attacker: signer,
    ) acquires FactoryState, TokenControl {
        init_module(&publisher);
        create_token(
            &creator,
            std::string::utf8(b"Owned Token"),
            std::string::utf8(b"OWN"),
            8,
            1,
            std::string::utf8(b""),
            std::string::utf8(b""),
        );
        let (metadata_address, _, _) = token_info(0);
        mint(&attacker, object::address_to_object(metadata_address), signer::address_of(&attacker), 1);
    }
}
