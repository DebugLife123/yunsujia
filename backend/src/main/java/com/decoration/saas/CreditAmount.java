package com.decoration.saas;

import java.math.BigDecimal;

/** Orders and APIs use displayed credits. Wallet entries store integer hundredths. */
public final class CreditAmount {
    private CreditAmount() {}

    public static long units(long credits) { return Math.multiplyExact(credits, 100L); }
    public static long units(BigDecimal credits) { return credits.movePointRight(2).longValueExact(); }
    public static BigDecimal display(long units) {
        return units % 100 == 0 ? BigDecimal.valueOf(units / 100) : BigDecimal.valueOf(units, 2);
    }
    public static BigDecimal price(BigDecimal value) { return display(units(value)); }
}
