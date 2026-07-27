module aptos_meme_launch_v2::meme_registry {
    use std::bcs;
    use std::option::{Self, Option};
    use std::signer;
    use std::vector;
    use aptos_framework::fungible_asset::Metadata;
    use aptos_framework::object::{Self, ExtendRef, Object};
    use aptos_std::table::{Self, Table};
    use aptos_meme_launch_v2::meme_config;

    const ELAUNCH_NOT_FOUND: u64 = 1;
    const EMETADATA_ALREADY_REGISTERED: u64 = 2;
    const EMETADATA_NOT_REGISTERED: u64 = 3;
    const EMETADATA_ALREADY_USED: u64 = 4;
    const EREGISTRY_ALREADY_INITIALIZED: u64 = 5;

    const LAUNCH_SEED_PREFIX: vector<u8> = b"meme-launch-v2:";
    const METADATA_SEED: vector<u8> = b"metadata";

    struct LaunchRegistry has key {
        next_launch_id: u64,
        launch_addresses: Table<u64, address>,
        metadata_to_launch: Table<address, address>,
    }

    #[resource_group_member(group = aptos_framework::object::ObjectGroup)]
    struct LaunchIdentity has key {
        launch_id: u64,
        creator: address,
        extend_ref: ExtendRef,
        metadata_address: Option<address>,
    }

    fun init_module(publisher: &signer) {
        initialize(publisher);
    }

    fun initialize(publisher: &signer) {
        move_to(publisher, LaunchRegistry {
            next_launch_id: 0,
            launch_addresses: table::new(),
            metadata_to_launch: table::new(),
        });
    }

    #[test_only]
    public(package) fun initialize_for_test(publisher: &signer) {
        initialize(publisher);
    }

    /// One-time initializer for a compatible upgrade from a deployment that
    /// predates LaunchRegistry.
    public entry fun initialize_registry(
        admin: &signer,
    ) {
        meme_config::assert_admin(admin);
        assert!(!initialized(), EREGISTRY_ALREADY_INITIALIZED);
        initialize(admin);
    }

    #[view]
    public fun initialized(): bool {
        exists<LaunchRegistry>(@aptos_meme_launch_v2)
    }

    #[view]
    public fun launch_count(): u64 acquires LaunchRegistry {
        borrow_global<LaunchRegistry>(@aptos_meme_launch_v2).next_launch_id
    }

    #[view]
    public fun predicted_launch_address(launch_id: u64): address {
        let controller = meme_config::controller_address();
        object::create_object_address(&controller, launch_seed(launch_id))
    }

    #[view]
    public fun predicted_metadata_address(launch_id: u64): address {
        let launch = predicted_launch_address(launch_id);
        object::create_object_address(&launch, METADATA_SEED)
    }

    #[view]
    public fun launch_address(launch_id: u64): address acquires LaunchRegistry {
        let registry = borrow_global<LaunchRegistry>(@aptos_meme_launch_v2);
        assert!(registry.launch_addresses.contains(launch_id), ELAUNCH_NOT_FOUND);
        *registry.launch_addresses.borrow(launch_id)
    }

    #[view]
    public fun launch_exists(launch_id: u64): bool acquires LaunchRegistry {
        let registry = borrow_global<LaunchRegistry>(@aptos_meme_launch_v2);
        registry.launch_addresses.contains(launch_id)
    }

    #[view]
    public fun launch_address_for_metadata(
        metadata_address: address,
    ): address acquires LaunchRegistry {
        let registry = borrow_global<LaunchRegistry>(@aptos_meme_launch_v2);
        assert!(
            registry.metadata_to_launch.contains(metadata_address),
            EMETADATA_NOT_REGISTERED,
        );
        *registry.metadata_to_launch.borrow(metadata_address)
    }

    #[view]
    public fun metadata_address(launch_id: u64): address acquires LaunchRegistry, LaunchIdentity {
        let launch = launch_address(launch_id);
        let identity = borrow_global<LaunchIdentity>(launch);
        assert!(identity.metadata_address.is_some(), EMETADATA_NOT_REGISTERED);
        *identity.metadata_address.borrow()
    }

    #[view]
    public fun metadata_addresses(
        offset: u64,
        limit: u64,
    ): vector<address> acquires LaunchRegistry, LaunchIdentity {
        let result = vector[];
        let count = launch_count();
        if (offset >= count || limit == 0) {
            return result
        };
        let remaining = count - offset;
        let length = if (limit < remaining) { limit } else { remaining };
        let index = offset;
        let end = offset + length;
        while (index < end) {
            vector::push_back(&mut result, metadata_address(index));
            index = index + 1;
        };
        result
    }

    #[view]
    public fun creator(launch_id: u64): address acquires LaunchRegistry, LaunchIdentity {
        let launch = launch_address(launch_id);
        borrow_global<LaunchIdentity>(launch).creator
    }

    public(package) fun reserve_launch(creator: &signer): (u64, address)
    acquires LaunchRegistry {
        let registry = borrow_global_mut<LaunchRegistry>(@aptos_meme_launch_v2);
        let launch_id = registry.next_launch_id;
        registry.next_launch_id = launch_id + 1;

        let controller = meme_config::generate_controller_signer();
        let constructor_ref = &object::create_named_object(
            &controller,
            launch_seed(launch_id),
        );
        let launch_address = object::address_from_constructor_ref(constructor_ref);
        let launch_signer = object::generate_signer(constructor_ref);
        object::set_untransferable(constructor_ref);
        move_to(&launch_signer, LaunchIdentity {
            launch_id,
            creator: signer::address_of(creator),
            extend_ref: object::generate_extend_ref(constructor_ref),
            metadata_address: option::none(),
        });
        registry.launch_addresses.add(launch_id, launch_address);
        (launch_id, launch_address)
    }

    public(package) fun generate_launch_signer(
        launch_address: address,
    ): signer acquires LaunchIdentity {
        assert!(exists<LaunchIdentity>(launch_address), ELAUNCH_NOT_FOUND);
        let identity = borrow_global<LaunchIdentity>(launch_address);
        object::generate_signer_for_extending(&identity.extend_ref)
    }

    public(package) fun register_metadata(
        launch_address: address,
        metadata: Object<Metadata>,
    ) acquires LaunchRegistry, LaunchIdentity {
        assert!(exists<LaunchIdentity>(launch_address), ELAUNCH_NOT_FOUND);
        let metadata_address = object::object_address(&metadata);
        let registry = borrow_global_mut<LaunchRegistry>(@aptos_meme_launch_v2);
        assert!(
            !registry.metadata_to_launch.contains(metadata_address),
            EMETADATA_ALREADY_USED,
        );
        let identity = borrow_global_mut<LaunchIdentity>(launch_address);
        assert!(identity.metadata_address.is_none(), EMETADATA_ALREADY_REGISTERED);
        identity.metadata_address = option::some(metadata_address);
        registry.metadata_to_launch.add(metadata_address, launch_address);
    }

    fun launch_seed(launch_id: u64): vector<u8> {
        let seed = LAUNCH_SEED_PREFIX;
        vector::append(&mut seed, bcs::to_bytes(&launch_id));
        seed
    }

    #[test(publisher = @aptos_meme_launch_v2, creator = @0xa11ce)]
    fun test_deterministic_launch_and_metadata_addresses(
        publisher: signer,
        creator: signer,
    ) acquires LaunchRegistry, LaunchIdentity {
        use std::string;
        use aptos_framework::primary_fungible_store;

        meme_config::initialize_for_test(&publisher);
        initialize(&publisher);

        let expected_launch_0 = predicted_launch_address(0);
        let expected_metadata_0 = predicted_metadata_address(0);
        let (launch_id_0, launch_0) = reserve_launch(&creator);
        assert!(launch_id_0 == 0, 100);
        assert!(launch_0 == expected_launch_0, 101);
        assert!(launch_address(0) == expected_launch_0, 102);
        assert!(creator(0) == signer::address_of(&creator), 103);
        assert!(
            signer::address_of(&generate_launch_signer(launch_0)) == launch_0,
            104,
        );

        let launch_signer = generate_launch_signer(launch_0);
        let metadata_constructor =
            &object::create_named_object(&launch_signer, METADATA_SEED);
        primary_fungible_store::create_primary_store_enabled_fungible_asset(
            metadata_constructor,
            option::some(1_000_000),
            string::utf8(b"Registry Test"),
            string::utf8(b"REG"),
            8,
            string::utf8(b""),
            string::utf8(b""),
        );
        let metadata =
            object::object_from_constructor_ref<Metadata>(metadata_constructor);
        assert!(object::object_address(&metadata) == expected_metadata_0, 105);
        register_metadata(launch_0, metadata);
        assert!(metadata_address(0) == expected_metadata_0, 106);
        assert!(
            launch_address_for_metadata(expected_metadata_0) == launch_0,
            107,
        );

        let expected_launch_1 = predicted_launch_address(1);
        let (launch_id_1, launch_1) = reserve_launch(&creator);
        assert!(launch_id_1 == 1, 108);
        assert!(launch_1 == expected_launch_1, 109);
        assert!(launch_count() == 2, 110);
        assert!(launch_exists(0) && launch_exists(1), 111);
        assert!(
            metadata_addresses(0, 1) == vector[expected_metadata_0],
            112,
        );
        assert!(vector::is_empty(&metadata_addresses(2, 10)), 113);
    }

    #[test(publisher = @aptos_meme_launch_v2)]
    #[expected_failure]
    fun test_duplicate_initialize_is_rejected(publisher: signer) {
        initialize(&publisher);
        initialize(&publisher);
    }

    #[test(publisher = @aptos_meme_launch_v2)]
    fun test_initialize_registry_after_compatible_upgrade(
        publisher: signer,
    ) acquires LaunchRegistry {
        meme_config::initialize_for_test(&publisher);
        assert!(!initialized(), 100);
        initialize_registry(&publisher);
        assert!(initialized(), 101);
        assert!(launch_count() == 0, 102);
    }
}
