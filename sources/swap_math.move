module aptos_clob_swap::swap_math {
    const EDIVISION_BY_ZERO: u64 = 1;
    const ERESULT_OVERFLOW: u64 = 2;
    const EINVALID_BPS: u64 = 3;

    const BPS_DENOMINATOR: u64 = 10_000;
    const MAX_U64: u128 = 18_446_744_073_709_551_615;

    /// Converts base units to quote units using a fixed-point price.
    public fun quote_amount_floor(price: u64, base_amount: u64, price_scale: u64): u64 {
        assert!(price_scale > 0, EDIVISION_BY_ZERO);
        checked_u128_to_u64((price as u128) * (base_amount as u128) / (price_scale as u128))
    }

    /// Same conversion rounded up, used when reserving a buyer's maximum payment.
    public fun quote_amount_ceil(price: u64, base_amount: u64, price_scale: u64): u64 {
        assert!(price_scale > 0, EDIVISION_BY_ZERO);
        let numerator = (price as u128) * (base_amount as u128);
        let denominator = price_scale as u128;
        let quotient = numerator / denominator;
        let rounded = quotient + if (numerator % denominator == 0) { 0 } else { 1 };
        checked_u128_to_u64(rounded)
    }

    public fun fee_amount(amount: u64, fee_bps: u64): u64 {
        assert!(fee_bps <= BPS_DENOMINATOR, EINVALID_BPS);
        checked_u128_to_u64(
            (amount as u128) * (fee_bps as u128) / (BPS_DENOMINATOR as u128),
        )
    }

    public fun amount_with_fee(amount: u64, fee_bps: u64): u64 {
        let fee = fee_amount(amount, fee_bps);
        assert!(amount <= (MAX_U64 as u64) - fee, ERESULT_OVERFLOW);
        amount + fee
    }

    /// Returns a conservative base amount purchasable with a quote budget including fees.
    public fun base_amount_for_quote_budget(
        quote_budget: u64,
        price: u64,
        price_scale: u64,
        fee_bps: u64,
    ): u64 {
        assert!(price > 0 && price_scale > 0, EDIVISION_BY_ZERO);
        assert!(fee_bps <= BPS_DENOMINATOR, EINVALID_BPS);
        let quote_before_fee = (quote_budget as u128) * (BPS_DENOMINATOR as u128)
            / ((BPS_DENOMINATOR + fee_bps) as u128);
        checked_u128_to_u64(quote_before_fee * (price_scale as u128) / (price as u128))
    }

    public fun align_down(amount: u64, lot_size: u64): u64 {
        assert!(lot_size > 0, EDIVISION_BY_ZERO);
        amount - amount % lot_size
    }

    public fun is_tick_aligned(price: u64, tick_size: u64): bool {
        tick_size > 0 && price > 0 && price % tick_size == 0
    }

    public fun is_lot_aligned(size: u64, lot_size: u64): bool {
        lot_size > 0 && size > 0 && size % lot_size == 0
    }

    fun checked_u128_to_u64(value: u128): u64 {
        assert!(value <= MAX_U64, ERESULT_OVERFLOW);
        value as u64
    }

    #[test]
    fun test_quote_rounding() {
        assert!(quote_amount_floor(3, 5, 2) == 7, 100);
        assert!(quote_amount_ceil(3, 5, 2) == 8, 101);
        assert!(quote_amount_floor(200, 40, 100) == 80, 102);
        assert!(quote_amount_ceil(200, 40, 100) == 80, 103);
    }

    #[test]
    fun test_fee_and_alignment() {
        assert!(fee_amount(1_000, 30) == 3, 100);
        assert!(amount_with_fee(1_000, 30) == 1_003, 101);
        assert!(is_tick_aligned(120, 10), 102);
        assert!(!is_tick_aligned(121, 10), 103);
        assert!(is_lot_aligned(1_000, 100), 104);
        assert!(!is_lot_aligned(1_001, 100), 105);
        assert!(base_amount_for_quote_budget(220, 200, 100, 1_000) == 100, 106);
        assert!(align_down(109, 10) == 100, 107);
    }

    #[test]
    #[expected_failure(abort_code = ERESULT_OVERFLOW, location = Self)]
    fun test_quote_overflow_fails() {
        quote_amount_floor((MAX_U64 as u64), (MAX_U64 as u64), 1);
    }
}
