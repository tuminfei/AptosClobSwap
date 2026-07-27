module aptos_meme_launch_v2::meme_graduation_math {
    use aptos_std::math128;

    const EINVALID_RESERVE: u64 = 1;
    const EINVALID_MARKET_CONFIG: u64 = 2;
    const EINVALID_LADDER_CONFIG: u64 = 3;
    const ERESULT_ZERO: u64 = 4;
    const ERESULT_OVERFLOW: u64 = 5;

    const BPS_DENOMINATOR: u64 = 10_000;
    const MAX_U64: u128 = 18_446_744_073_709_551_615;
    const MAX_INITIAL_ORDERS_PER_SIDE: u64 = 4;

    /// Converts the curve marginal price (effective APT / Meme) into the
    /// CLOB fixed-point representation and aligns it down to a valid tick.
    public fun anchor_price(
        token_reserve: u64,
        real_apt_reserve: u64,
        virtual_apt_reserve: u64,
        price_scale: u64,
        tick_size: u64,
    ): u64 {
        assert!(
            token_reserve > 0
                && real_apt_reserve > 0
                && virtual_apt_reserve > 0,
            EINVALID_RESERVE,
        );
        assert!(price_scale > 0 && tick_size > 0, EINVALID_MARKET_CONFIG);
        let effective_apt_reserve =
            (real_apt_reserve as u128) + (virtual_apt_reserve as u128);
        let raw_price = checked_u128_to_u64(math128::mul_div(
            effective_apt_reserve,
            price_scale as u128,
            token_reserve as u128,
        ));
        let aligned_price = align_down(raw_price, tick_size);
        assert!(aligned_price > 0, ERESULT_ZERO);
        aligned_price
    }

    /// Builds an empty-book-safe POST_ONLY ladder.
    ///
    /// The returned vectors contain all bids first, then all asks. Each bid
    /// receives an equal quote budget; asks receive equal base allocations.
    /// Rounding always leaves a buffer in the Launch-owned Vault balance.
    public fun build_initial_ladder(
        anchor: u64,
        base_inventory: u64,
        quote_inventory: u64,
        price_scale: u64,
        tick_size: u64,
        lot_size: u64,
        liquidity_bps: u64,
        order_step_bps: u64,
        order_count_per_side: u64,
    ): (vector<u64>, vector<u64>, vector<bool>) {
        assert!(
            anchor > 0
                && base_inventory > 0
                && quote_inventory > 0,
            EINVALID_RESERVE,
        );
        assert!(
            price_scale > 0 && tick_size > 0 && lot_size > 0,
            EINVALID_MARKET_CONFIG,
        );
        assert!(
            liquidity_bps > 0
                && liquidity_bps <= BPS_DENOMINATOR
                && order_step_bps > 0
                && order_step_bps < BPS_DENOMINATOR
                && order_count_per_side > 0
                && order_count_per_side <= MAX_INITIAL_ORDERS_PER_SIDE,
            EINVALID_LADDER_CONFIG,
        );

        let raw_step = checked_u128_to_u64(math128::mul_div(
            anchor as u128,
            order_step_bps as u128,
            BPS_DENOMINATOR as u128,
        ));
        let step = align_up(if (raw_step > 0) { raw_step } else { 1 }, tick_size);
        assert!(
            step <= (MAX_U64 as u64) / order_count_per_side
                && anchor > step * order_count_per_side,
            EINVALID_LADDER_CONFIG,
        );

        let quote_budget = checked_u128_to_u64(math128::mul_div(
            quote_inventory as u128,
            liquidity_bps as u128,
            BPS_DENOMINATOR as u128,
        ));
        let base_budget = checked_u128_to_u64(math128::mul_div(
            base_inventory as u128,
            liquidity_bps as u128,
            BPS_DENOMINATOR as u128,
        ));
        let quote_per_order = quote_budget / order_count_per_side;
        let ask_size = align_down(
            base_budget / order_count_per_side,
            lot_size,
        );
        assert!(quote_per_order > 0 && ask_size > 0, ERESULT_ZERO);

        let prices = vector[];
        let sizes = vector[];
        let is_bids = vector[];
        let index = 1;
        while (index <= order_count_per_side) {
            let bid_price = anchor - step * index;
            let bid_size = align_down(
                checked_u128_to_u64(math128::mul_div(
                    quote_per_order as u128,
                    price_scale as u128,
                    bid_price as u128,
                )),
                lot_size,
            );
            assert!(bid_size > 0, ERESULT_ZERO);
            prices.push_back(bid_price);
            sizes.push_back(bid_size);
            is_bids.push_back(true);
            index = index + 1;
        };

        index = 1;
        while (index <= order_count_per_side) {
            let price_delta = step * index;
            assert!(anchor <= (MAX_U64 as u64) - price_delta, ERESULT_OVERFLOW);
            prices.push_back(anchor + price_delta);
            sizes.push_back(ask_size);
            is_bids.push_back(false);
            index = index + 1;
        };
        (prices, sizes, is_bids)
    }

    public fun quote_amount_ceil(
        price: u64,
        base_amount: u64,
        price_scale: u64,
    ): u64 {
        assert!(price_scale > 0, EINVALID_MARKET_CONFIG);
        let numerator = (price as u128) * (base_amount as u128);
        let denominator = price_scale as u128;
        let quotient = numerator / denominator;
        checked_u128_to_u64(
            quotient + if (numerator % denominator == 0) { 0 } else { 1 },
        )
    }

    fun align_down(value: u64, quantum: u64): u64 {
        assert!(quantum > 0, EINVALID_MARKET_CONFIG);
        value - value % quantum
    }

    fun align_up(value: u64, quantum: u64): u64 {
        assert!(quantum > 0, EINVALID_MARKET_CONFIG);
        let remainder = value % quantum;
        if (remainder == 0) {
            value
        } else {
            let delta = quantum - remainder;
            assert!(value <= (MAX_U64 as u64) - delta, ERESULT_OVERFLOW);
            value + delta
        }
    }

    fun checked_u128_to_u64(value: u128): u64 {
        assert!(value <= MAX_U64, ERESULT_OVERFLOW);
        value as u64
    }

    #[test]
    fun test_anchor_price_uses_virtual_and_real_reserves() {
        assert!(
            anchor_price(400_000, 500_000, 50_000, 100_000_000, 10)
                == 137_500_000,
            100,
        );
    }

    #[test]
    fun test_four_by_four_ladder_is_aligned_and_funded() {
        let price_scale = 100_000_000;
        let tick_size = 10;
        let lot_size = 100;
        let base_inventory = 400_000;
        let quote_inventory = 500_000;
        let anchor =
            anchor_price(base_inventory, quote_inventory, 50_000, price_scale, tick_size);
        let (prices, sizes, is_bids) = build_initial_ladder(
            anchor,
            base_inventory,
            quote_inventory,
            price_scale,
            tick_size,
            lot_size,
            8_000,
            100,
            4,
        );
        assert!(prices.length() == 8 && sizes.length() == 8, 100);
        let bid_quote_reserved = 0;
        let ask_base_reserved = 0;
        let index = 0;
        while (index < 8) {
            assert!(*prices.borrow(index) % tick_size == 0, 101);
            assert!(*sizes.borrow(index) % lot_size == 0, 102);
            if (*is_bids.borrow(index)) {
                assert!(*prices.borrow(index) < anchor, 103);
                bid_quote_reserved = bid_quote_reserved + quote_amount_ceil(
                    *prices.borrow(index),
                    *sizes.borrow(index),
                    price_scale,
                );
            } else {
                assert!(*prices.borrow(index) > anchor, 104);
                ask_base_reserved =
                    ask_base_reserved + *sizes.borrow(index);
            };
            index = index + 1;
        };
        assert!(bid_quote_reserved <= quote_inventory * 8 / 10, 105);
        assert!(ask_base_reserved <= base_inventory * 8 / 10, 106);
        assert!(*prices.borrow(3) < *prices.borrow(4), 107);
    }

    #[test]
    #[expected_failure(abort_code = EINVALID_LADDER_CONFIG, location = Self)]
    fun test_ladder_rejects_bid_underflow() {
        build_initial_ladder(100, 1_000_000, 1_000_000, 1_000, 10, 1, 8_000, 3_000, 4);
    }

    #[test]
    #[expected_failure(abort_code = ERESULT_ZERO, location = Self)]
    fun test_ladder_rejects_dust_inventory() {
        build_initial_ladder(100_000, 10, 10, 100_000, 1, 100, 8_000, 100, 4);
    }
}
