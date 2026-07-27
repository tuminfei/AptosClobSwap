module aptos_clob_swap::swap_vault {
    use std::signer;
    use aptos_framework::event;
    use aptos_framework::fungible_asset::{Self, FungibleAsset, Metadata};
    use aptos_framework::object::{Self, ExtendRef, Object};
    use aptos_framework::primary_fungible_store;
    use aptos_std::table::{Self, Table};

    const EZERO_AMOUNT: u64 = 1;
    const EINSUFFICIENT_AVAILABLE: u64 = 2;
    const EINSUFFICIENT_RESERVED: u64 = 3;

    const VAULT_SEED: vector<u8> = b"aptos-clob-swap-vault";

    struct BalanceKey has copy, drop {
        owner: address,
        asset: address,
    }

    struct Balance has copy, drop, store {
        available: u64,
        reserved: u64,
    }

    struct VaultState has key {
        vault_address: address,
        vault_extend_ref: ExtendRef,
        balances: Table<BalanceKey, Balance>,
    }

    #[event]
    struct Deposited has drop, store {
        owner: address,
        asset: address,
        amount: u64,
    }

    #[event]
    struct Withdrawn has drop, store {
        owner: address,
        asset: address,
        amount: u64,
    }

    fun init_module(publisher: &signer) {
        let constructor_ref = &object::create_named_object(publisher, VAULT_SEED);
        let vault_address = object::address_from_constructor_ref(constructor_ref);
        let vault_extend_ref = object::generate_extend_ref(constructor_ref);
        object::set_untransferable(constructor_ref);
        move_to(publisher, VaultState {
            vault_address,
            vault_extend_ref,
            balances: table::new(),
        });
    }

    #[test_only]
    public(package) fun initialize_for_test(publisher: &signer) {
        init_module(publisher);
    }

    public entry fun deposit(
        owner: &signer,
        asset: Object<Metadata>,
        amount: u64,
    ) acquires VaultState {
        assert!(amount > 0, EZERO_AMOUNT);
        let owner_address = signer::address_of(owner);
        let vault_address = vault_address();
        let funds = primary_fungible_store::withdraw(owner, asset, amount);
        primary_fungible_store::deposit(vault_address, funds);

        let state = borrow_global_mut<VaultState>(@aptos_clob_swap);
        let balance = balance_mut(state, owner_address, asset);
        balance.available = balance.available + amount;
        event::emit(Deposited {
            owner: owner_address,
            asset: object::object_address(&asset),
            amount,
        });
    }

    /// Credits already-withdrawn funds to an owner without performing another
    /// source-store withdraw. Restricted to this package so authenticated
    /// integration adapters can avoid dispatch-hook reentrancy.
    public(package) fun deposit_funds(
        owner: address,
        funds: FungibleAsset,
    ) acquires VaultState {
        let amount = fungible_asset::amount(&funds);
        assert!(amount > 0, EZERO_AMOUNT);
        let asset = fungible_asset::asset_metadata(&funds);
        primary_fungible_store::deposit(vault_address(), funds);

        let state = borrow_global_mut<VaultState>(@aptos_clob_swap);
        let balance = balance_mut(state, owner, asset);
        balance.available = balance.available + amount;
        event::emit(Deposited {
            owner,
            asset: object::object_address(&asset),
            amount,
        });
    }

    public entry fun withdraw(
        owner: &signer,
        asset: Object<Metadata>,
        amount: u64,
    ) acquires VaultState {
        assert!(amount > 0, EZERO_AMOUNT);
        let owner_address = signer::address_of(owner);
        debit_available(owner_address, asset, amount);

        let vault_signer = {
            let state = borrow_global<VaultState>(@aptos_clob_swap);
            object::generate_signer_for_extending(&state.vault_extend_ref)
        };
        let funds = primary_fungible_store::withdraw(&vault_signer, asset, amount);
        primary_fungible_store::deposit(owner_address, funds);
        event::emit(Withdrawn {
            owner: owner_address,
            asset: object::object_address(&asset),
            amount,
        });
    }

    public(package) fun reserve_for_order(
        owner: address,
        asset: Object<Metadata>,
        amount: u64,
    ) acquires VaultState {
        assert!(amount > 0, EZERO_AMOUNT);
        let state = borrow_global_mut<VaultState>(@aptos_clob_swap);
        let balance = balance_mut(state, owner, asset);
        assert!(balance.available >= amount, EINSUFFICIENT_AVAILABLE);
        balance.available = balance.available - amount;
        balance.reserved = balance.reserved + amount;
    }

    public(package) fun release_order_reserve(
        owner: address,
        asset: Object<Metadata>,
        amount: u64,
    ) acquires VaultState {
        assert!(amount > 0, EZERO_AMOUNT);
        let state = borrow_global_mut<VaultState>(@aptos_clob_swap);
        let balance = balance_mut(state, owner, asset);
        assert!(balance.reserved >= amount, EINSUFFICIENT_RESERVED);
        balance.reserved = balance.reserved - amount;
        balance.available = balance.available + amount;
    }

    public(package) fun settle_available_transfer(
        from: address,
        to: address,
        asset: Object<Metadata>,
        amount: u64,
    ) acquires VaultState {
        assert!(amount > 0, EZERO_AMOUNT);
        debit_available(from, asset, amount);
        credit_available(to, asset, amount);
    }

    public(package) fun settle_reserved_transfer(
        from: address,
        to: address,
        asset: Object<Metadata>,
        amount: u64,
    ) acquires VaultState {
        assert!(amount > 0, EZERO_AMOUNT);
        let state = borrow_global_mut<VaultState>(@aptos_clob_swap);
        let source_balance = balance_mut(state, from, asset);
        assert!(source_balance.reserved >= amount, EINSUFFICIENT_RESERVED);
        source_balance.reserved = source_balance.reserved - amount;
        let destination_balance = balance_mut(state, to, asset);
        destination_balance.available = destination_balance.available + amount;
    }

    #[view]
    public fun vault_address(): address acquires VaultState {
        borrow_global<VaultState>(@aptos_clob_swap).vault_address
    }

    #[view]
    public fun available_balance(owner: address, asset: Object<Metadata>): u64 acquires VaultState {
        let state = borrow_global<VaultState>(@aptos_clob_swap);
        let key = balance_key(owner, asset);
        if (state.balances.contains(key)) {
            state.balances.borrow(key).available
        } else {
            0
        }
    }

    #[view]
    public fun reserved_balance(owner: address, asset: Object<Metadata>): u64 acquires VaultState {
        let state = borrow_global<VaultState>(@aptos_clob_swap);
        let key = balance_key(owner, asset);
        if (state.balances.contains(key)) {
            state.balances.borrow(key).reserved
        } else {
            0
        }
    }

    fun balance_key(owner: address, asset: Object<Metadata>): BalanceKey {
        BalanceKey {
            owner,
            asset: object::object_address(&asset),
        }
    }

    fun balance_mut(
        state: &mut VaultState,
        owner: address,
        asset: Object<Metadata>,
    ): &mut Balance {
        state.balances.borrow_mut_with_default(
            balance_key(owner, asset),
            Balance { available: 0, reserved: 0 },
        )
    }

    fun debit_available(owner: address, asset: Object<Metadata>, amount: u64) acquires VaultState {
        let state = borrow_global_mut<VaultState>(@aptos_clob_swap);
        let balance = balance_mut(state, owner, asset);
        assert!(balance.available >= amount, EINSUFFICIENT_AVAILABLE);
        balance.available = balance.available - amount;
    }

    fun credit_available(owner: address, asset: Object<Metadata>, amount: u64) acquires VaultState {
        let state = borrow_global_mut<VaultState>(@aptos_clob_swap);
        let balance = balance_mut(state, owner, asset);
        balance.available = balance.available + amount;
    }

    #[test_only]
    fun create_test_asset_and_mint(
        creator: &signer,
        recipient: address,
        amount: u64,
    ): Object<Metadata> {
        use std::option;
        use std::string;
        use aptos_framework::fungible_asset;

        let constructor_ref = &object::create_named_object(creator, b"VAULT_TEST_ASSET");
        primary_fungible_store::create_primary_store_enabled_fungible_asset(
            constructor_ref,
            option::none(),
            string::utf8(b"Vault Test Asset"),
            string::utf8(b"VTA"),
            8,
            string::utf8(b""),
            string::utf8(b""),
        );
        let asset = object::object_from_constructor_ref<Metadata>(constructor_ref);
        let mint_ref = fungible_asset::generate_mint_ref(constructor_ref);
        let recipient_store = primary_fungible_store::ensure_primary_store_exists(recipient, asset);
        fungible_asset::mint_to(&mint_ref, recipient_store, amount);
        asset
    }

    #[test(publisher = @aptos_clob_swap, creator = @0xa11ce, alice = @0xa, bob = @0xb)]
    fun test_deposit_withdraw_and_reserve(
        publisher: signer,
        creator: signer,
        alice: signer,
        bob: signer,
    ) acquires VaultState {
        init_module(&publisher);
        let alice_address = signer::address_of(&alice);
        let bob_address = signer::address_of(&bob);
        let asset = create_test_asset_and_mint(&creator, alice_address, 1_000);

        deposit(&alice, asset, 700);
        assert!(available_balance(alice_address, asset) == 700, 100);
        assert!(primary_fungible_store::balance(vault_address(), asset) == 700, 101);

        reserve_for_order(alice_address, asset, 300);
        assert!(available_balance(alice_address, asset) == 400, 102);
        assert!(reserved_balance(alice_address, asset) == 300, 103);

        release_order_reserve(alice_address, asset, 100);
        assert!(available_balance(alice_address, asset) == 500, 104);
        assert!(reserved_balance(alice_address, asset) == 200, 105);

        settle_reserved_transfer(alice_address, bob_address, asset, 150);
        assert!(reserved_balance(alice_address, asset) == 50, 106);
        assert!(available_balance(bob_address, asset) == 150, 107);

        withdraw(&bob, asset, 100);
        assert!(available_balance(bob_address, asset) == 50, 108);
        assert!(primary_fungible_store::balance(bob_address, asset) == 100, 109);
        assert!(primary_fungible_store::balance(vault_address(), asset) == 600, 110);
    }

    #[test(publisher = @aptos_clob_swap, creator = @0xa11ce, alice = @0xa)]
    #[expected_failure(abort_code = EINSUFFICIENT_AVAILABLE, location = Self)]
    fun test_reserved_balance_cannot_be_withdrawn(
        publisher: signer,
        creator: signer,
        alice: signer,
    ) acquires VaultState {
        init_module(&publisher);
        let alice_address = signer::address_of(&alice);
        let asset = create_test_asset_and_mint(&creator, alice_address, 100);
        deposit(&alice, asset, 100);
        reserve_for_order(alice_address, asset, 80);
        withdraw(&alice, asset, 21);
    }

    #[test(publisher = @aptos_clob_swap, creator = @0xa11ce, alice = @0xa)]
    #[expected_failure(abort_code = EINSUFFICIENT_AVAILABLE, location = Self)]
    fun test_available_balance_cannot_be_reserved_twice(
        publisher: signer,
        creator: signer,
        alice: signer,
    ) acquires VaultState {
        init_module(&publisher);
        let alice_address = signer::address_of(&alice);
        let asset = create_test_asset_and_mint(&creator, alice_address, 100);
        deposit(&alice, asset, 100);
        reserve_for_order(alice_address, asset, 80);
        reserve_for_order(alice_address, asset, 21);
    }
}
