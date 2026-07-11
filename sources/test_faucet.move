module aptos_clob_swap::test_faucet {
    use std::option;
    use std::signer;
    use std::string;
    use aptos_framework::event;
    use aptos_framework::fungible_asset::{Self, Metadata, MintRef};
    use aptos_framework::object::{Self, Object};
    use aptos_framework::primary_fungible_store;
    use aptos_clob_swap::swap_market_registry;
    use aptos_clob_swap::swap_router;
    use aptos_clob_swap::swap_vault;

    const BASE_SEED: vector<u8> = b"aptos-clob-test-base";
    const QUOTE_SEED: vector<u8> = b"aptos-clob-test-quote";

    const BASE_WALLET_AMOUNT: u64 = 100_000;
    const BASE_TRADING_AMOUNT: u64 = 100_000;
    const QUOTE_WALLET_AMOUNT: u64 = 1_000_000;
    const QUOTE_TRADING_AMOUNT: u64 = 1_000_000;

    struct FaucetState has key {
        base_asset: Object<Metadata>,
        quote_asset: Object<Metadata>,
        base_mint_ref: MintRef,
        quote_mint_ref: MintRef,
    }

    #[event]
    struct TestFundsClaimed has drop, store {
        account: address,
        base_wallet_amount: u64,
        base_trading_amount: u64,
        quote_wallet_amount: u64,
        quote_trading_amount: u64,
    }

    fun init_module(publisher: &signer) {
        let (base_asset, base_mint_ref) = create_asset(
            publisher,
            BASE_SEED,
            b"CLOB Test Base",
            b"tBASE",
        );
        let (quote_asset, quote_mint_ref) = create_asset(
            publisher,
            QUOTE_SEED,
            b"CLOB Test Quote",
            b"tQUOTE",
        );
        move_to(publisher, FaucetState {
            base_asset,
            quote_asset,
            base_mint_ref,
            quote_mint_ref,
        });
    }

    fun create_asset(
        publisher: &signer,
        seed: vector<u8>,
        name: vector<u8>,
        symbol: vector<u8>,
    ): (Object<Metadata>, MintRef) {
        let constructor_ref = &object::create_named_object(publisher, seed);
        primary_fungible_store::create_primary_store_enabled_fungible_asset(
            constructor_ref,
            option::none(),
            string::utf8(name),
            string::utf8(symbol),
            0,
            string::utf8(b""),
            string::utf8(b""),
        );
        (
            object::object_from_constructor_ref<Metadata>(constructor_ref),
            fungible_asset::generate_mint_ref(constructor_ref),
        )
    }

    public entry fun initialize_test_market(admin: &signer) acquires FaucetState {
        let state = borrow_global<FaucetState>(@aptos_clob_swap);
        swap_market_registry::create_market(
            admin,
            state.base_asset,
            state.quote_asset,
            100,
            1,
            10,
            10,
            30,
        );
        swap_router::initialize_market(admin, 0);
    }

    public entry fun claim(user: &signer) acquires FaucetState {
        let account = signer::address_of(user);
        let state = borrow_global<FaucetState>(@aptos_clob_swap);

        mint_to(
            &state.base_mint_ref,
            state.base_asset,
            account,
            BASE_WALLET_AMOUNT + BASE_TRADING_AMOUNT,
        );
        mint_to(
            &state.quote_mint_ref,
            state.quote_asset,
            account,
            QUOTE_WALLET_AMOUNT + QUOTE_TRADING_AMOUNT,
        );
        swap_vault::deposit(user, state.base_asset, BASE_TRADING_AMOUNT);
        swap_vault::deposit(user, state.quote_asset, QUOTE_TRADING_AMOUNT);

        event::emit(TestFundsClaimed {
            account,
            base_wallet_amount: BASE_WALLET_AMOUNT,
            base_trading_amount: BASE_TRADING_AMOUNT,
            quote_wallet_amount: QUOTE_WALLET_AMOUNT,
            quote_trading_amount: QUOTE_TRADING_AMOUNT,
        });
    }

    fun mint_to(
        mint_ref: &MintRef,
        asset: Object<Metadata>,
        recipient: address,
        amount: u64,
    ) {
        let store = primary_fungible_store::ensure_primary_store_exists(recipient, asset);
        fungible_asset::mint_to(mint_ref, store, amount);
    }

    #[view]
    public fun asset_addresses(): (address, address) acquires FaucetState {
        let state = borrow_global<FaucetState>(@aptos_clob_swap);
        (
            object::object_address(&state.base_asset),
            object::object_address(&state.quote_asset),
        )
    }

    #[view]
    public fun balances(account: address): (u64, u64, u64, u64) acquires FaucetState {
        let state = borrow_global<FaucetState>(@aptos_clob_swap);
        (
            primary_fungible_store::balance(account, state.base_asset),
            swap_vault::available_balance(account, state.base_asset),
            primary_fungible_store::balance(account, state.quote_asset),
            swap_vault::available_balance(account, state.quote_asset),
        )
    }

    #[test(publisher = @aptos_clob_swap, alice = @0xa11ce)]
    fun test_claim_funds(publisher: signer, alice: signer) acquires FaucetState {
        swap_vault::initialize_for_test(&publisher);
        init_module(&publisher);
        claim(&alice);

        let (base_wallet, base_trading, quote_wallet, quote_trading) = balances(@0xa11ce);
        assert!(base_wallet == BASE_WALLET_AMOUNT, 100);
        assert!(base_trading == BASE_TRADING_AMOUNT, 101);
        assert!(quote_wallet == QUOTE_WALLET_AMOUNT, 102);
        assert!(quote_trading == QUOTE_TRADING_AMOUNT, 103);
    }
}
