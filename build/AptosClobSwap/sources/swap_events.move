module aptos_clob_swap::swap_events {
    use std::option::Option;
    use std::string::String;
    use aptos_framework::event;

    const SETTLEMENT_INVALID_MATCH: u8 = 1;
    const SETTLEMENT_MAKER_RESERVE_NOT_FOUND: u8 = 2;
    const SETTLEMENT_MAKER_RESERVE_MISMATCH: u8 = 3;
    const SETTLEMENT_ZERO_QUOTE_AMOUNT: u8 = 4;
    const SETTLEMENT_INSUFFICIENT_TAKER_QUOTE: u8 = 5;
    const SETTLEMENT_INSUFFICIENT_TAKER_BASE: u8 = 6;

    #[event]
    struct MarketEngineCreated has copy, drop, store {
        market_id: u64,
        market_address: address,
    }

    #[event]
    struct OrderPlaced has copy, drop, store {
        market_id: u64,
        order_id: u128,
        owner: address,
        is_bid: bool,
        price: u64,
        original_size: u64,
        remaining_size: u64,
        time_in_force: u8,
        client_order_id: Option<String>,
        cancelled: bool,
    }

    #[event]
    struct OrderCancelled has copy, drop, store {
        market_id: u64,
        order_id: u128,
        owner: address,
    }

    #[event]
    struct OrderCancelledByClientId has copy, drop, store {
        market_id: u64,
        client_order_id: String,
        owner: address,
    }

    #[event]
    struct SwapExecuted has copy, drop, store {
        market_id: u64,
        order_id: u128,
        user: address,
        is_buy: bool,
        is_exact_out: bool,
        amount_in_requested: u64,
        amount_in_used: u64,
        amount_out: u64,
        fee_amount: u64,
        fill_count: u64,
    }

    #[event]
    struct FeeCollected has copy, drop, store {
        market_id: u64,
        taker: address,
        maker: address,
        asset: address,
        amount: u64,
        base_amount: u64,
        quote_amount: u64,
    }

    #[event]
    struct SettlementFailed has copy, drop, store {
        market_id: u64,
        taker: address,
        maker: address,
        cancel_maker: bool,
        reason_code: u8,
    }

    public(package) fun emit_market_engine_created(market_id: u64, market_address: address) {
        event::emit(MarketEngineCreated { market_id, market_address });
    }

    public(package) fun emit_order_placed(
        market_id: u64,
        order_id: u128,
        owner: address,
        is_bid: bool,
        price: u64,
        original_size: u64,
        remaining_size: u64,
        time_in_force: u8,
        client_order_id: Option<String>,
        cancelled: bool,
    ) {
        event::emit(OrderPlaced {
            market_id,
            order_id,
            owner,
            is_bid,
            price,
            original_size,
            remaining_size,
            time_in_force,
            client_order_id,
            cancelled,
        });
    }

    public(package) fun emit_order_cancelled(market_id: u64, order_id: u128, owner: address) {
        event::emit(OrderCancelled { market_id, order_id, owner });
    }

    public(package) fun emit_order_cancelled_by_client_id(
        market_id: u64,
        client_order_id: String,
        owner: address,
    ) {
        event::emit(OrderCancelledByClientId { market_id, client_order_id, owner });
    }

    public(package) fun emit_swap_executed(
        market_id: u64,
        order_id: u128,
        user: address,
        is_buy: bool,
        is_exact_out: bool,
        amount_in_requested: u64,
        amount_in_used: u64,
        amount_out: u64,
        fee_amount: u64,
        fill_count: u64,
    ) {
        event::emit(SwapExecuted {
            market_id,
            order_id,
            user,
            is_buy,
            is_exact_out,
            amount_in_requested,
            amount_in_used,
            amount_out,
            fee_amount,
            fill_count,
        });
    }

    public(package) fun emit_fee_collected(
        market_id: u64,
        taker: address,
        maker: address,
        asset: address,
        amount: u64,
        base_amount: u64,
        quote_amount: u64,
    ) {
        event::emit(FeeCollected {
            market_id,
            taker,
            maker,
            asset,
            amount,
            base_amount,
            quote_amount,
        });
    }

    public(package) fun emit_settlement_failed(
        market_id: u64,
        taker: address,
        maker: address,
        cancel_maker: bool,
        reason_code: u8,
    ) {
        event::emit(SettlementFailed {
            market_id,
            taker,
            maker,
            cancel_maker,
            reason_code,
        });
    }

    public fun settlement_invalid_match(): u8 { SETTLEMENT_INVALID_MATCH }
    public fun settlement_maker_reserve_not_found(): u8 { SETTLEMENT_MAKER_RESERVE_NOT_FOUND }
    public fun settlement_maker_reserve_mismatch(): u8 { SETTLEMENT_MAKER_RESERVE_MISMATCH }
    public fun settlement_zero_quote_amount(): u8 { SETTLEMENT_ZERO_QUOTE_AMOUNT }
    public fun settlement_insufficient_taker_quote(): u8 { SETTLEMENT_INSUFFICIENT_TAKER_QUOTE }
    public fun settlement_insufficient_taker_base(): u8 { SETTLEMENT_INSUFFICIENT_TAKER_BASE }

    public fun swap_amount_out(value: &SwapExecuted): u64 { value.amount_out }
    public fun swap_fee_amount(value: &SwapExecuted): u64 { value.fee_amount }
    public fun swap_is_exact_out(value: &SwapExecuted): bool { value.is_exact_out }
    public fun fee_collected_amount(value: &FeeCollected): u64 { value.amount }
    public fun settlement_failure_reason(value: &SettlementFailed): u8 { value.reason_code }
    public fun order_placed_id(value: &OrderPlaced): u128 { value.order_id }
    public fun order_cancelled_id(value: &OrderCancelled): u128 { value.order_id }

    #[test]
    fun test_event_schemas_decode() {
        emit_market_engine_created(7, @0x77);
        emit_order_placed(7, 11, @0xa, true, 200, 100, 100, 1, std::option::none(), false);
        emit_order_cancelled(7, 11, @0xa);
        emit_order_cancelled_by_client_id(7, std::string::utf8(b"client-11"), @0xa);
        emit_swap_executed(7, 12, @0xb, true, false, 220, 220, 100, 20, 2);
        emit_fee_collected(7, @0xb, @0xa, @0xc, 20, 100, 200);
        emit_settlement_failed(7, @0xb, @0xa, true, SETTLEMENT_MAKER_RESERVE_MISMATCH);

        let market_events = event::emitted_events<MarketEngineCreated>();
        let order_events = event::emitted_events<OrderPlaced>();
        let cancel_events = event::emitted_events<OrderCancelled>();
        let client_cancel_events = event::emitted_events<OrderCancelledByClientId>();
        let swap_events = event::emitted_events<SwapExecuted>();
        let fee_events = event::emitted_events<FeeCollected>();
        let failure_events = event::emitted_events<SettlementFailed>();
        assert!(market_events.length() == 1, 100);
        assert!(order_placed_id(&order_events[0]) == 11, 101);
        assert!(order_cancelled_id(&cancel_events[0]) == 11, 102);
        assert!(client_cancel_events.length() == 1, 107);
        assert!(swap_amount_out(&swap_events[0]) == 100, 103);
        assert!(swap_fee_amount(&swap_events[0]) == 20, 104);
        assert!(!swap_is_exact_out(&swap_events[0]), 108);
        assert!(fee_collected_amount(&fee_events[0]) == 20, 105);
        assert!(settlement_failure_reason(&failure_events[0]) == SETTLEMENT_MAKER_RESERVE_MISMATCH, 106);
    }
}
