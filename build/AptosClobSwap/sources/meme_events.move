module aptos_meme_launch_v2::meme_events {
    use std::string::String;
    use aptos_framework::event;

    #[event]
    struct MemeCreated has copy, drop, store {
        launch_id: u64,
        launch_address: address,
        metadata: address,
        creator: address,
        name: String,
        symbol: String,
        fixed_supply: u64,
        virtual_apt_reserve: u64,
        graduation_apt_threshold: u64,
    }

    #[event]
    struct CurveTrade has copy, drop, store {
        launch_id: u64,
        metadata: address,
        trader: address,
        is_buy: bool,
        amount_in: u64,
        amount_out: u64,
        fee_amount: u64,
        token_reserve_after: u64,
        real_apt_reserve_after: u64,
        virtual_apt_reserve: u64,
    }

    #[event]
    struct LaunchStatusChanged has copy, drop, store {
        launch_id: u64,
        former_status: u8,
        new_status: u8,
        actor: address,
    }

    #[event]
    struct LaunchFeeCollected has copy, drop, store {
        launch_id: u64,
        trader: address,
        protocol_fee: u64,
        creator_fee: u64,
    }

    #[event]
    struct GraduationStarted has copy, drop, store {
        launch_id: u64,
        metadata: address,
        real_apt_reserve: u64,
        token_reserve: u64,
    }

    #[event]
    struct MemeGraduated has copy, drop, store {
        launch_id: u64,
        metadata: address,
        market_id: u64,
        anchor_price: u64,
        apt_liquidity: u64,
        token_liquidity: u64,
        bid_order_count: u64,
        ask_order_count: u64,
    }

    #[event]
    struct CreatorFeeClaimed has copy, drop, store {
        launch_id: u64,
        creator: address,
        amount: u64,
    }

    #[event]
    struct ProtocolFeeClaimed has copy, drop, store {
        launch_id: u64,
        recipient: address,
        amount: u64,
        admin: address,
    }

    public(package) fun emit_meme_created(
        launch_id: u64,
        launch_address: address,
        metadata: address,
        creator: address,
        name: String,
        symbol: String,
        fixed_supply: u64,
        virtual_apt_reserve: u64,
        graduation_apt_threshold: u64,
    ) {
        event::emit(MemeCreated {
            launch_id,
            launch_address,
            metadata,
            creator,
            name,
            symbol,
            fixed_supply,
            virtual_apt_reserve,
            graduation_apt_threshold,
        });
    }

    public(package) fun emit_curve_trade(
        launch_id: u64,
        metadata: address,
        trader: address,
        is_buy: bool,
        amount_in: u64,
        amount_out: u64,
        fee_amount: u64,
        token_reserve_after: u64,
        real_apt_reserve_after: u64,
        virtual_apt_reserve: u64,
    ) {
        event::emit(CurveTrade {
            launch_id,
            metadata,
            trader,
            is_buy,
            amount_in,
            amount_out,
            fee_amount,
            token_reserve_after,
            real_apt_reserve_after,
            virtual_apt_reserve,
        });
    }

    public(package) fun emit_status_changed(
        launch_id: u64,
        former_status: u8,
        new_status: u8,
        actor: address,
    ) {
        event::emit(LaunchStatusChanged {
            launch_id,
            former_status,
            new_status,
            actor,
        });
    }

    public(package) fun emit_launch_fee_collected(
        launch_id: u64,
        trader: address,
        protocol_fee: u64,
        creator_fee: u64,
    ) {
        event::emit(LaunchFeeCollected {
            launch_id,
            trader,
            protocol_fee,
            creator_fee,
        });
    }

    public(package) fun emit_graduation_started(
        launch_id: u64,
        metadata: address,
        real_apt_reserve: u64,
        token_reserve: u64,
    ) {
        event::emit(GraduationStarted {
            launch_id,
            metadata,
            real_apt_reserve,
            token_reserve,
        });
    }

    public(package) fun emit_meme_graduated(
        launch_id: u64,
        metadata: address,
        market_id: u64,
        anchor_price: u64,
        apt_liquidity: u64,
        token_liquidity: u64,
        bid_order_count: u64,
        ask_order_count: u64,
    ) {
        event::emit(MemeGraduated {
            launch_id,
            metadata,
            market_id,
            anchor_price,
            apt_liquidity,
            token_liquidity,
            bid_order_count,
            ask_order_count,
        });
    }

    public(package) fun emit_creator_fee_claimed(
        launch_id: u64,
        creator: address,
        amount: u64,
    ) {
        event::emit(CreatorFeeClaimed { launch_id, creator, amount });
    }

    public(package) fun emit_protocol_fee_claimed(
        launch_id: u64,
        recipient: address,
        amount: u64,
        admin: address,
    ) {
        event::emit(ProtocolFeeClaimed {
            launch_id,
            recipient,
            amount,
            admin,
        });
    }

    #[test]
    fun test_event_schemas_emit() {
        use std::string;

        emit_meme_created(
            1,
            @0x101,
            @0x102,
            @0x103,
            string::utf8(b"Meme"),
            string::utf8(b"MEME"),
            1_000_000,
            50_000,
            500_000,
        );
        emit_curve_trade(1, @0x102, @0x104, true, 100, 200, 1, 999_800, 99, 50_000);
        emit_status_changed(1, 0, 1, @0x104);
        emit_launch_fee_collected(1, @0x104, 1, 2);
        emit_graduation_started(1, @0x102, 500_000, 400_000);
        emit_meme_graduated(1, @0x102, 7, 123, 500_000, 400_000, 4, 4);
        emit_creator_fee_claimed(1, @0x103, 2);
        emit_protocol_fee_claimed(1, @0x105, 3, @0x106);

        let created_events = event::emitted_events<MemeCreated>();
        let trade_events = event::emitted_events<CurveTrade>();
        let status_events = event::emitted_events<LaunchStatusChanged>();
        let fee_events = event::emitted_events<LaunchFeeCollected>();
        let graduation_events = event::emitted_events<GraduationStarted>();
        let graduated_events = event::emitted_events<MemeGraduated>();
        let claim_events = event::emitted_events<CreatorFeeClaimed>();
        let protocol_claim_events =
            event::emitted_events<ProtocolFeeClaimed>();
        assert!(created_events.length() == 1 && created_events[0].launch_id == 1, 100);
        assert!(trade_events.length() == 1 && trade_events[0].amount_out == 200, 101);
        assert!(status_events.length() == 1 && status_events[0].new_status == 1, 102);
        assert!(fee_events.length() == 1 && fee_events[0].creator_fee == 2, 103);
        assert!(graduation_events.length() == 1, 104);
        assert!(
            graduated_events.length() == 1
                && graduated_events[0].market_id == 7
                && graduated_events[0].bid_order_count == 4
                && graduated_events[0].ask_order_count == 4,
            105,
        );
        assert!(claim_events.length() == 1 && claim_events[0].amount == 2, 106);
        assert!(
            protocol_claim_events.length() == 1
                && protocol_claim_events[0].amount == 3,
            107,
        );
    }
}
