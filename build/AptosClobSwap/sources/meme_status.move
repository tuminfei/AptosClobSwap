module aptos_meme_launch_v2::meme_status {
    const EINVALID_STATUS_TRANSITION: u64 = 1;

    const CREATED: u8 = 0;
    const CURVE_ACTIVE: u8 = 1;
    const BUY_PAUSED: u8 = 2;
    const GRADUATING: u8 = 3;
    const CLOB_ACTIVE: u8 = 4;
    const CANCELLED: u8 = 5;
    const EMERGENCY_PAUSED: u8 = 6;

    public fun created(): u8 { CREATED }
    public fun curve_active(): u8 { CURVE_ACTIVE }
    public fun buy_paused(): u8 { BUY_PAUSED }
    public fun graduating(): u8 { GRADUATING }
    public fun clob_active(): u8 { CLOB_ACTIVE }
    public fun cancelled(): u8 { CANCELLED }
    public fun emergency_paused(): u8 { EMERGENCY_PAUSED }

    public(package) fun assert_transition(from: u8, to: u8) {
        assert!(
            (from == CREATED && (to == CURVE_ACTIVE || to == CANCELLED))
                || (from == CURVE_ACTIVE
                    && (to == BUY_PAUSED || to == GRADUATING || to == EMERGENCY_PAUSED))
                || (from == BUY_PAUSED
                    && (to == CURVE_ACTIVE || to == GRADUATING || to == EMERGENCY_PAUSED))
                || (from == GRADUATING && to == CLOB_ACTIVE)
                || (from == EMERGENCY_PAUSED
                    && (to == CURVE_ACTIVE || to == BUY_PAUSED)),
            EINVALID_STATUS_TRANSITION,
        );
    }

    #[test]
    fun test_valid_transitions() {
        assert_transition(CREATED, CURVE_ACTIVE);
        assert_transition(CREATED, CANCELLED);
        assert_transition(CURVE_ACTIVE, BUY_PAUSED);
        assert_transition(BUY_PAUSED, CURVE_ACTIVE);
        assert_transition(CURVE_ACTIVE, GRADUATING);
        assert_transition(BUY_PAUSED, GRADUATING);
        assert_transition(GRADUATING, CLOB_ACTIVE);
        assert_transition(CURVE_ACTIVE, EMERGENCY_PAUSED);
        assert_transition(BUY_PAUSED, EMERGENCY_PAUSED);
        assert_transition(EMERGENCY_PAUSED, CURVE_ACTIVE);
        assert_transition(EMERGENCY_PAUSED, BUY_PAUSED);
    }

    #[test]
    #[expected_failure(abort_code = EINVALID_STATUS_TRANSITION, location = Self)]
    fun test_terminal_status_cannot_transition() {
        assert_transition(CLOB_ACTIVE, CURVE_ACTIVE);
    }
}
