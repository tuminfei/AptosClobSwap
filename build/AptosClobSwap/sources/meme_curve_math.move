module aptos_meme_launch_v2::meme_curve_math {
    use aptos_std::math128;

    const EINVALID_AMOUNT: u64 = 1;
    const EINVALID_RESERVE: u64 = 2;
    const EINVALID_BPS: u64 = 3;
    const ERESULT_ZERO: u64 = 4;
    const EINSUFFICIENT_REAL_RESERVE: u64 = 5;
    const ERESULT_OVERFLOW: u64 = 6;

    const BPS_DENOMINATOR: u64 = 10_000;
    const MAX_U64: u128 = 18_446_744_073_709_551_615;

    /// Returns:
    /// (token_out, net_apt_in, total_fee, protocol_fee, creator_fee).
    ///
    /// Both token output and fees round down. Any fee split remainder is
    /// assigned to the protocol so protocol_fee + creator_fee == total_fee.
    public fun quote_buy(
        token_reserve: u64,
        real_apt_reserve: u64,
        virtual_apt_reserve: u64,
        apt_in: u64,
        fee_bps: u64,
        creator_fee_share_bps: u64,
    ): (u64, u64, u64, u64, u64) {
        assert!(apt_in > 0, EINVALID_AMOUNT);
        assert!(
            token_reserve > 0 && virtual_apt_reserve > 0,
            EINVALID_RESERVE,
        );
        assert_valid_bps(fee_bps, creator_fee_share_bps);

        let total_fee = fee_amount(apt_in, fee_bps);
        let net_apt_in = apt_in - total_fee;
        assert!(net_apt_in > 0, ERESULT_ZERO);
        let effective_apt_reserve =
            (real_apt_reserve as u128) + (virtual_apt_reserve as u128);
        let denominator = effective_apt_reserve + (net_apt_in as u128);
        let token_out = checked_u128_to_u64(math128::mul_div(
            token_reserve as u128,
            net_apt_in as u128,
            denominator,
        ));
        assert!(token_out > 0 && token_out < token_reserve, ERESULT_ZERO);
        let (protocol_fee, creator_fee) =
            split_fee(total_fee, creator_fee_share_bps);
        (
            token_out,
            net_apt_in,
            total_fee,
            protocol_fee,
            creator_fee,
        )
    }

    /// Returns:
    /// (apt_out, gross_apt_out, total_fee, protocol_fee, creator_fee).
    ///
    /// Gross APT output and fees round down. The gross output, which includes
    /// fees, must be fully backed by the real APT reserve.
    public fun quote_sell(
        token_reserve: u64,
        real_apt_reserve: u64,
        virtual_apt_reserve: u64,
        token_in: u64,
        fee_bps: u64,
        creator_fee_share_bps: u64,
    ): (u64, u64, u64, u64, u64) {
        assert!(token_in > 0, EINVALID_AMOUNT);
        assert!(
            token_reserve > 0 && virtual_apt_reserve > 0,
            EINVALID_RESERVE,
        );
        assert_valid_bps(fee_bps, creator_fee_share_bps);

        let effective_apt_reserve =
            (real_apt_reserve as u128) + (virtual_apt_reserve as u128);
        let denominator = (token_reserve as u128) + (token_in as u128);
        let gross_apt_out = checked_u128_to_u64(math128::mul_div(
            effective_apt_reserve,
            token_in as u128,
            denominator,
        ));
        assert!(gross_apt_out > 0, ERESULT_ZERO);
        assert!(
            gross_apt_out <= real_apt_reserve,
            EINSUFFICIENT_REAL_RESERVE,
        );
        let total_fee = fee_amount(gross_apt_out, fee_bps);
        let apt_out = gross_apt_out - total_fee;
        assert!(apt_out > 0, ERESULT_ZERO);
        let (protocol_fee, creator_fee) =
            split_fee(total_fee, creator_fee_share_bps);
        (
            apt_out,
            gross_apt_out,
            total_fee,
            protocol_fee,
            creator_fee,
        )
    }

    public fun fee_amount(amount: u64, fee_bps: u64): u64 {
        assert!(fee_bps <= BPS_DENOMINATOR, EINVALID_BPS);
        checked_u128_to_u64(math128::mul_div(
            amount as u128,
            fee_bps as u128,
            BPS_DENOMINATOR as u128,
        ))
    }

    public fun split_fee(
        total_fee: u64,
        creator_fee_share_bps: u64,
    ): (u64, u64) {
        assert!(creator_fee_share_bps <= BPS_DENOMINATOR, EINVALID_BPS);
        let creator_fee = checked_u128_to_u64(math128::mul_div(
            total_fee as u128,
            creator_fee_share_bps as u128,
            BPS_DENOMINATOR as u128,
        ));
        (total_fee - creator_fee, creator_fee)
    }

    fun assert_valid_bps(
        fee_bps: u64,
        creator_fee_share_bps: u64,
    ) {
        assert!(
            fee_bps <= BPS_DENOMINATOR
                && creator_fee_share_bps <= BPS_DENOMINATOR,
            EINVALID_BPS,
        );
    }

    fun checked_u128_to_u64(value: u128): u64 {
        assert!(value <= MAX_U64, ERESULT_OVERFLOW);
        value as u64
    }

    #[test]
    fun test_buy_quote_and_fee_conservation() {
        let (token_out, net_apt_in, fee, protocol_fee, creator_fee) =
            quote_buy(1_000_000, 0, 50_000, 10_000, 100, 2_000);
        assert!(token_out == 165_275, 100);
        assert!(net_apt_in == 9_900, 101);
        assert!(fee == 100, 102);
        assert!(protocol_fee == 80 && creator_fee == 20, 103);
        assert!(protocol_fee + creator_fee == fee, 104);

        let old_k = (50_000 as u128) * (1_000_000 as u128);
        let new_k =
            ((50_000 + net_apt_in) as u128)
                * ((1_000_000 - token_out) as u128);
        assert!(new_k >= old_k, 105);
    }

    #[test]
    fun test_sell_quote_and_round_trip_is_not_profitable() {
        let apt_in = 10_000;
        let (token_out, net_apt_in, buy_fee, _, _) =
            quote_buy(1_000_000, 0, 50_000, apt_in, 100, 2_000);
        let token_reserve_after = 1_000_000 - token_out;
        let (apt_out, gross_apt_out, sell_fee, protocol_fee, creator_fee) =
            quote_sell(
                token_reserve_after,
                net_apt_in,
                50_000,
                token_out,
                100,
                2_000,
            );
        assert!(gross_apt_out <= net_apt_in, 100);
        assert!(apt_out < apt_in, 101);
        assert!(buy_fee > 0 && sell_fee > 0, 102);
        assert!(protocol_fee + creator_fee == sell_fee, 103);

        let old_k =
            ((50_000 + net_apt_in) as u128)
                * (token_reserve_after as u128);
        let new_k =
            ((50_000 + net_apt_in - gross_apt_out) as u128)
                * ((token_reserve_after + token_out) as u128);
        assert!(new_k >= old_k, 104);
    }

    #[test]
    fun test_sequential_buy_output_decreases() {
        let (first_out, first_net, _, _, _) =
            quote_buy(1_000_000, 0, 50_000, 10_000, 100, 2_000);
        let (second_out, _, _, _, _) = quote_buy(
            1_000_000 - first_out,
            first_net,
            50_000,
            10_000,
            100,
            2_000,
        );
        assert!(second_out < first_out, 100);
    }

    #[test]
    fun test_fee_rounding_and_split_remainder() {
        assert!(fee_amount(99, 100) == 0, 100);
        assert!(fee_amount(100, 100) == 1, 101);
        let (protocol_fee, creator_fee) = split_fee(7, 3_333);
        assert!(creator_fee == 2, 102);
        assert!(protocol_fee == 5, 103);
        assert!(protocol_fee + creator_fee == 7, 104);
    }

    #[test]
    #[expected_failure(abort_code = EINVALID_AMOUNT, location = Self)]
    fun test_zero_buy_input_is_rejected() {
        quote_buy(1_000_000, 0, 50_000, 0, 100, 2_000);
    }

    #[test]
    #[expected_failure(abort_code = ERESULT_ZERO, location = Self)]
    fun test_zero_buy_output_is_rejected() {
        quote_buy(1, 0, 50_000, 1, 0, 0);
    }

    #[test]
    #[expected_failure(
        abort_code = EINSUFFICIENT_REAL_RESERVE,
        location = Self,
    )]
    fun test_sell_cannot_use_virtual_reserve() {
        quote_sell(1_000_000, 0, 50_000, 100_000, 100, 2_000);
    }

    #[test]
    #[expected_failure(abort_code = EINVALID_BPS, location = Self)]
    fun test_invalid_fee_is_rejected() {
        quote_buy(1_000_000, 0, 50_000, 10_000, 10_001, 2_000);
    }

    #[test]
    #[expected_failure(abort_code = ERESULT_OVERFLOW, location = Self)]
    fun test_sell_output_overflow_is_rejected() {
        let max_u64 = MAX_U64 as u64;
        quote_sell(1, max_u64, max_u64, max_u64, 0, 0);
    }

    #[test]
    fun test_randomized_constant_product_sequences() {
        let token_reserve = 1_000_000_000;
        let real_apt_reserve = 100_000_000;
        let virtual_apt_reserve = 50_000_000;
        let user_token_balance = 0;
        let seed = 17;
        let i = 0;
        while (i < 1_000) {
            seed = (
                ((seed as u128) * 1_103_515_245 + 12_345)
                    % 2_147_483_647
            ) as u64;
            let should_buy = seed % 3 != 0 || user_token_balance == 0;
            let old_k =
                ((real_apt_reserve as u128)
                    + (virtual_apt_reserve as u128))
                    * (token_reserve as u128);
            if (should_buy) {
                let apt_in = seed % 100_000 + 1_000;
                let (token_out, net_apt_in, fee, protocol_fee, creator_fee) =
                    quote_buy(
                        token_reserve,
                        real_apt_reserve,
                        virtual_apt_reserve,
                        apt_in,
                        100,
                        2_000,
                    );
                token_reserve = token_reserve - token_out;
                real_apt_reserve = real_apt_reserve + net_apt_in;
                user_token_balance = user_token_balance + token_out;
                assert!(protocol_fee + creator_fee == fee, 100);
            } else {
                let token_in = seed % user_token_balance + 1;
                let (
                    _apt_out,
                    gross_apt_out,
                    fee,
                    protocol_fee,
                    creator_fee,
                ) = quote_sell(
                    token_reserve,
                    real_apt_reserve,
                    virtual_apt_reserve,
                    token_in,
                    100,
                    2_000,
                );
                token_reserve = token_reserve + token_in;
                real_apt_reserve = real_apt_reserve - gross_apt_out;
                user_token_balance = user_token_balance - token_in;
                assert!(protocol_fee + creator_fee == fee, 101);
            };
            let new_k =
                ((real_apt_reserve as u128)
                    + (virtual_apt_reserve as u128))
                    * (token_reserve as u128);
            assert!(new_k >= old_k, 102);
            i = i + 1;
        };
    }
}
