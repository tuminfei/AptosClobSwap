module aptos_meme_launch_v2::meme_config {
    use std::signer;
    use std::string;
    use aptos_framework::event;
    use aptos_framework::function_info::{Self, FunctionInfo};
    use aptos_framework::object::{Self, ExtendRef};
    use aptos_std::table::{Self, Table};

    const ENOT_ADMIN: u64 = 1;
    const EINVALID_TEMPLATE: u64 = 2;
    const ETEMPLATE_NOT_FOUND: u64 = 3;
    const ETEMPLATES_ALREADY_INITIALIZED: u64 = 4;
    const EGRADUATION_TEMPLATES_ALREADY_INITIALIZED: u64 = 5;

    const CONTROLLER_SEED: vector<u8> = b"aptos-meme-launch-v2-controller";
    const MAX_DECIMALS: u8 = 18;
    const MAX_CURVE_FEE_BPS: u64 = 1_000;
    const BPS_DENOMINATOR: u64 = 10_000;
    const MAX_INITIAL_ORDERS_PER_SIDE: u64 = 4;

    struct Config has key {
        admin: address,
        controller_address: address,
        controller_extend_ref: ExtendRef,
        creation_enabled: bool,
        withdraw_function: FunctionInfo,
    }

    struct TemplateRegistry has key {
        templates: Table<u64, LaunchTemplate>,
    }

    struct GraduationTemplateRegistry has key {
        templates: Table<u64, GraduationTemplate>,
    }

    struct LaunchTemplate has copy, drop, store {
        enabled: bool,
        fixed_supply: u64,
        decimals: u8,
        virtual_apt_reserve: u64,
        graduation_apt_threshold: u64,
        curve_fee_bps: u64,
        creator_fee_share_bps: u64,
    }

    struct GraduationTemplate has copy, drop, store {
        price_scale: u64,
        size_scale: u64,
        tick_size: u64,
        lot_size: u64,
        taker_fee_bps: u64,
        liquidity_bps: u64,
        order_step_bps: u64,
        order_count_per_side: u64,
    }

    #[event]
    struct CreationStatusChanged has drop, store {
        enabled: bool,
        admin: address,
    }

    #[event]
    struct LaunchTemplateUpdated has drop, store {
        template_id: u64,
        enabled: bool,
        fixed_supply: u64,
        decimals: u8,
        virtual_apt_reserve: u64,
        graduation_apt_threshold: u64,
        curve_fee_bps: u64,
        creator_fee_share_bps: u64,
        admin: address,
    }

    #[event]
    struct GraduationTemplateUpdated has drop, store {
        template_id: u64,
        price_scale: u64,
        size_scale: u64,
        tick_size: u64,
        lot_size: u64,
        taker_fee_bps: u64,
        liquidity_bps: u64,
        order_step_bps: u64,
        order_count_per_side: u64,
        admin: address,
    }

    fun init_module(publisher: &signer) {
        initialize(publisher);
    }

    fun initialize(publisher: &signer) {
        initialize_config(publisher);
        initialize_templates_internal(publisher);
        initialize_graduation_templates_internal(publisher);
    }

    fun initialize_config(publisher: &signer) {
        let constructor_ref = &object::create_named_object(publisher, CONTROLLER_SEED);
        let controller_address = object::address_from_constructor_ref(constructor_ref);
        let controller_extend_ref = object::generate_extend_ref(constructor_ref);
        object::set_untransferable(constructor_ref);
        let withdraw_function = function_info::new_function_info(
            publisher,
            string::utf8(b"meme_launchpad"),
            string::utf8(b"withdraw"),
        );
        move_to(publisher, Config {
            admin: signer::address_of(publisher),
            controller_address,
            controller_extend_ref,
            creation_enabled: false,
            withdraw_function,
        });
    }

    fun initialize_templates_internal(publisher: &signer) {
        move_to(publisher, TemplateRegistry {
            templates: table::new(),
        });
    }

    fun initialize_graduation_templates_internal(publisher: &signer) {
        move_to(publisher, GraduationTemplateRegistry {
            templates: table::new(),
        });
    }

    #[test_only]
    public(package) fun initialize_for_test(publisher: &signer) {
        initialize(publisher);
    }

    #[test_only]
    public(package) fun initialize_config_for_upgrade_test(publisher: &signer) {
        initialize_config(publisher);
    }

    /// One-time initializer for upgrading a deployment that already has
    /// Config but predates the separately stored TemplateRegistry.
    public entry fun initialize_templates(
        admin: &signer,
    ) acquires Config {
        assert_admin(admin);
        assert!(
            !exists<TemplateRegistry>(@aptos_meme_launch_v2),
            ETEMPLATES_ALREADY_INITIALIZED,
        );
        initialize_templates_internal(admin);
    }

    /// One-time initializer for a compatible upgrade that predates
    /// graduation-specific template parameters.
    public entry fun initialize_graduation_templates(
        admin: &signer,
    ) acquires Config {
        assert_admin(admin);
        assert!(
            !exists<GraduationTemplateRegistry>(@aptos_meme_launch_v2),
            EGRADUATION_TEMPLATES_ALREADY_INITIALIZED,
        );
        initialize_graduation_templates_internal(admin);
    }

    public entry fun set_creation_enabled(
        admin: &signer,
        enabled: bool,
    ) acquires Config {
        let config = borrow_global_mut<Config>(@aptos_meme_launch_v2);
        let admin_address = signer::address_of(admin);
        assert!(config.admin == admin_address, ENOT_ADMIN);
        if (config.creation_enabled != enabled) {
            config.creation_enabled = enabled;
            event::emit(CreationStatusChanged { enabled, admin: admin_address });
        };
    }

    public entry fun set_template(
        admin: &signer,
        template_id: u64,
        enabled: bool,
        fixed_supply: u64,
        decimals: u8,
        virtual_apt_reserve: u64,
        graduation_apt_threshold: u64,
        curve_fee_bps: u64,
        creator_fee_share_bps: u64,
    ) acquires Config, TemplateRegistry {
        let config = borrow_global<Config>(@aptos_meme_launch_v2);
        let admin_address = signer::address_of(admin);
        assert!(config.admin == admin_address, ENOT_ADMIN);
        assert!(
            fixed_supply > 0
                && decimals <= MAX_DECIMALS
                && virtual_apt_reserve > 0
                && graduation_apt_threshold > 0
                && curve_fee_bps <= MAX_CURVE_FEE_BPS
                && creator_fee_share_bps <= BPS_DENOMINATOR,
            EINVALID_TEMPLATE,
        );
        let template = LaunchTemplate {
            enabled,
            fixed_supply,
            decimals,
            virtual_apt_reserve,
            graduation_apt_threshold,
            curve_fee_bps,
            creator_fee_share_bps,
        };
        let templates =
            &mut borrow_global_mut<TemplateRegistry>(@aptos_meme_launch_v2).templates;
        if (templates.contains(template_id)) {
            *templates.borrow_mut(template_id) = template;
        } else {
            templates.add(template_id, template);
        };
        event::emit(LaunchTemplateUpdated {
            template_id,
            enabled,
            fixed_supply,
            decimals,
            virtual_apt_reserve,
            graduation_apt_threshold,
            curve_fee_bps,
            creator_fee_share_bps,
            admin: admin_address,
        });
    }

    public entry fun set_graduation_template(
        admin: &signer,
        template_id: u64,
        price_scale: u64,
        size_scale: u64,
        tick_size: u64,
        lot_size: u64,
        taker_fee_bps: u64,
        liquidity_bps: u64,
        order_step_bps: u64,
        order_count_per_side: u64,
    ) acquires Config, GraduationTemplateRegistry {
        let admin_address = signer::address_of(admin);
        assert_admin(admin);
        assert!(
            price_scale > 0
                && size_scale > 0
                && tick_size > 0
                && lot_size > 0
                && taker_fee_bps <= MAX_CURVE_FEE_BPS
                && liquidity_bps > 0
                && liquidity_bps <= BPS_DENOMINATOR
                && order_step_bps > 0
                && order_count_per_side > 0
                && order_count_per_side <= MAX_INITIAL_ORDERS_PER_SIDE
                && order_step_bps
                    < BPS_DENOMINATOR / order_count_per_side,
            EINVALID_TEMPLATE,
        );
        let template = GraduationTemplate {
            price_scale,
            size_scale,
            tick_size,
            lot_size,
            taker_fee_bps,
            liquidity_bps,
            order_step_bps,
            order_count_per_side,
        };
        let templates =
            &mut borrow_global_mut<GraduationTemplateRegistry>(
                @aptos_meme_launch_v2,
            ).templates;
        if (templates.contains(template_id)) {
            *templates.borrow_mut(template_id) = template;
        } else {
            templates.add(template_id, template);
        };
        event::emit(GraduationTemplateUpdated {
            template_id,
            price_scale,
            size_scale,
            tick_size,
            lot_size,
            taker_fee_bps,
            liquidity_bps,
            order_step_bps,
            order_count_per_side,
            admin: admin_address,
        });
    }

    #[view]
    public fun initialized(): bool {
        exists<Config>(@aptos_meme_launch_v2)
    }

    #[view]
    public fun templates_initialized(): bool {
        exists<TemplateRegistry>(@aptos_meme_launch_v2)
    }

    #[view]
    public fun graduation_templates_initialized(): bool {
        exists<GraduationTemplateRegistry>(@aptos_meme_launch_v2)
    }

    #[view]
    public fun creation_enabled(): bool acquires Config {
        borrow_global<Config>(@aptos_meme_launch_v2).creation_enabled
    }

    #[view]
    public fun controller_address(): address acquires Config {
        borrow_global<Config>(@aptos_meme_launch_v2).controller_address
    }

    #[view]
    public fun template_exists(template_id: u64): bool acquires TemplateRegistry {
        borrow_global<TemplateRegistry>(@aptos_meme_launch_v2)
            .templates
            .contains(template_id)
    }

    #[view]
    public fun template_enabled(template_id: u64): bool acquires TemplateRegistry {
        let templates =
            &borrow_global<TemplateRegistry>(@aptos_meme_launch_v2).templates;
        templates.contains(template_id)
            && templates.borrow(template_id).enabled
    }

    #[view]
    public fun graduation_template_exists(
        template_id: u64,
    ): bool acquires GraduationTemplateRegistry {
        borrow_global<GraduationTemplateRegistry>(@aptos_meme_launch_v2)
            .templates
            .contains(template_id)
    }

    #[view]
    public fun template_info(
        template_id: u64,
    ): (bool, u64, u8, u64, u64, u64, u64) acquires TemplateRegistry {
        let templates =
            &borrow_global<TemplateRegistry>(@aptos_meme_launch_v2).templates;
        assert!(templates.contains(template_id), ETEMPLATE_NOT_FOUND);
        let template = templates.borrow(template_id);
        (
            template.enabled,
            template.fixed_supply,
            template.decimals,
            template.virtual_apt_reserve,
            template.graduation_apt_threshold,
            template.curve_fee_bps,
            template.creator_fee_share_bps,
        )
    }

    #[view]
    public fun graduation_template_info(
        template_id: u64,
    ): (u64, u64, u64, u64, u64, u64, u64, u64)
        acquires GraduationTemplateRegistry {
        let templates =
            &borrow_global<GraduationTemplateRegistry>(
                @aptos_meme_launch_v2,
            ).templates;
        assert!(templates.contains(template_id), ETEMPLATE_NOT_FOUND);
        let template = templates.borrow(template_id);
        (
            template.price_scale,
            template.size_scale,
            template.tick_size,
            template.lot_size,
            template.taker_fee_bps,
            template.liquidity_bps,
            template.order_step_bps,
            template.order_count_per_side,
        )
    }

    public(package) fun generate_controller_signer(): signer acquires Config {
        let config = borrow_global<Config>(@aptos_meme_launch_v2);
        object::generate_signer_for_extending(&config.controller_extend_ref)
    }

    public(package) fun assert_admin(admin: &signer) acquires Config {
        assert!(
            borrow_global<Config>(@aptos_meme_launch_v2).admin
                == signer::address_of(admin),
            ENOT_ADMIN,
        );
    }

    public(package) fun withdraw_function(): FunctionInfo acquires Config {
        borrow_global<Config>(@aptos_meme_launch_v2).withdraw_function
    }

    public(package) fun template_values(
        template_id: u64,
    ): (u64, u8, u64, u64, u64, u64) acquires TemplateRegistry {
        let templates =
            &borrow_global<TemplateRegistry>(@aptos_meme_launch_v2).templates;
        assert!(templates.contains(template_id), ETEMPLATE_NOT_FOUND);
        let template = templates.borrow(template_id);
        assert!(template.enabled, ETEMPLATE_NOT_FOUND);
        (
            template.fixed_supply,
            template.decimals,
            template.virtual_apt_reserve,
            template.graduation_apt_threshold,
            template.curve_fee_bps,
            template.creator_fee_share_bps,
        )
    }

    public(package) fun graduation_template_values(
        template_id: u64,
    ): (u64, u64, u64, u64, u64, u64, u64, u64)
        acquires GraduationTemplateRegistry {
        let templates =
            &borrow_global<GraduationTemplateRegistry>(
                @aptos_meme_launch_v2,
            ).templates;
        assert!(templates.contains(template_id), ETEMPLATE_NOT_FOUND);
        let template = templates.borrow(template_id);
        (
            template.price_scale,
            template.size_scale,
            template.tick_size,
            template.lot_size,
            template.taker_fee_bps,
            template.liquidity_bps,
            template.order_step_bps,
            template.order_count_per_side,
        )
    }

    #[test(publisher = @aptos_meme_launch_v2)]
    fun test_initialize_and_enable(
        publisher: signer,
    ) acquires Config, TemplateRegistry, GraduationTemplateRegistry {
        initialize(&publisher);
        assert!(initialized(), 100);
        assert!(!creation_enabled(), 101);
        let expected_controller = object::create_object_address(
            &signer::address_of(&publisher),
            CONTROLLER_SEED,
        );
        assert!(controller_address() == expected_controller, 102);
        let controller = generate_controller_signer();
        assert!(signer::address_of(&controller) == expected_controller, 103);

        set_template(
            &publisher,
            7,
            true,
            1_000_000,
            8,
            50_000,
            500_000,
            100,
            2_000,
        );
        assert!(template_exists(7) && template_enabled(7), 104);
        let (fixed_supply, decimals, virtual_reserve, threshold, fee_bps, creator_share) =
            template_values(7);
        assert!(
            fixed_supply == 1_000_000
                && decimals == 8
                && virtual_reserve == 50_000
                && threshold == 500_000
                && fee_bps == 100
                && creator_share == 2_000,
            105,
        );
        let (
            info_enabled,
            info_supply,
            info_decimals,
            info_virtual_reserve,
            info_threshold,
            info_fee_bps,
            info_creator_share,
        ) = template_info(7);
        assert!(
            info_enabled
                && info_supply == fixed_supply
                && info_decimals == decimals
                && info_virtual_reserve == virtual_reserve
                && info_threshold == threshold
                && info_fee_bps == fee_bps
                && info_creator_share == creator_share,
            112,
        );
        let template_events = event::emitted_events<LaunchTemplateUpdated>();
        assert!(
            template_events.length() == 1
                && template_events[0].template_id == 7
                && template_events[0].enabled,
            106,
        );
        set_graduation_template(
            &publisher,
            7,
            100_000_000,
            100_000_000,
            10,
            100,
            30,
            8_000,
            100,
            4,
        );
        assert!(graduation_template_exists(7), 107);
        let (
            price_scale,
            size_scale,
            tick_size,
            lot_size,
            taker_fee_bps,
            liquidity_bps,
            order_step_bps,
            order_count,
        ) = graduation_template_values(7);
        assert!(
            price_scale == 100_000_000
                && size_scale == 100_000_000
                && tick_size == 10
                && lot_size == 100
                && taker_fee_bps == 30
                && liquidity_bps == 8_000
                && order_step_bps == 100
                && order_count == 4,
            108,
        );
        let (
            info_price_scale,
            info_size_scale,
            info_tick_size,
            info_lot_size,
            info_taker_fee_bps,
            info_liquidity_bps,
            info_order_step_bps,
            info_order_count,
        ) = graduation_template_info(7);
        assert!(info_price_scale == price_scale, 113);
        assert!(info_size_scale == size_scale, 114);
        assert!(info_tick_size == tick_size, 115);
        assert!(info_lot_size == lot_size, 116);
        assert!(info_taker_fee_bps == taker_fee_bps, 117);
        assert!(info_liquidity_bps == liquidity_bps, 118);
        assert!(info_order_step_bps == order_step_bps, 119);
        assert!(info_order_count == order_count, 120);

        set_creation_enabled(&publisher, true);
        assert!(creation_enabled(), 109);
        let events = event::emitted_events<CreationStatusChanged>();
        assert!(events.length() == 1, 110);
        assert!(events[0].enabled, 111);
    }

    #[test(publisher = @aptos_meme_launch_v2, attacker = @0xbad)]
    #[expected_failure(abort_code = ENOT_ADMIN, location = Self)]
    fun test_non_admin_cannot_enable(
        publisher: signer,
        attacker: signer,
    ) acquires Config {
        initialize(&publisher);
        set_creation_enabled(&attacker, true);
    }

    #[test(publisher = @aptos_meme_launch_v2)]
    #[expected_failure(abort_code = EINVALID_TEMPLATE, location = Self)]
    fun test_invalid_template_is_rejected(
        publisher: signer,
    ) acquires Config, TemplateRegistry {
        initialize(&publisher);
        set_template(
            &publisher,
            0,
            true,
            0,
            8,
            50_000,
            500_000,
            100,
            2_000,
        );
    }

    #[test(publisher = @aptos_meme_launch_v2)]
    fun test_initialize_templates_after_compatible_upgrade(
        publisher: signer,
    ) acquires Config {
        initialize_config(&publisher);
        assert!(initialized(), 100);
        assert!(!templates_initialized(), 101);
        assert!(!graduation_templates_initialized(), 102);
        initialize_templates(&publisher);
        initialize_graduation_templates(&publisher);
        assert!(templates_initialized(), 103);
        assert!(graduation_templates_initialized(), 104);
    }
}
