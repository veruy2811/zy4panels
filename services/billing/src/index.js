'use strict';

/**
 * ZY4 Nexus — Billing, Metering, Coupons, Invoice & Payment Provider Interface
 * NOTE: Never fakes payment processing. UnconfiguredProvider fails explicitly.
 */

class UnconfiguredPaymentProvider {
  constructor() {
    this.name = 'unconfigured';
  }
  async createCheckoutSession() {
    const err = new Error(
      'Payment provider is not configured. Set PAYMENT_PROVIDER and valid API credentials in .env.'
    );
    err.code = 'PAYMENT_PROVIDER_UNCONFIGURED';
    throw err;
  }
  verifyWebhookSignature() {
    return false;
  }
}

function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function calculateHourlyCharge({ priceHourly, hoursUsed }) {
  if (priceHourly < 0 || hoursUsed < 0) throw new Error('Billing inputs cannot be negative');
  return roundMoney(Number(priceHourly) * Number(hoursUsed));
}

function applyCoupon(subtotal, coupon, now = Date.now()) {
  if (!coupon) return { discount: 0, applied: false, reason: 'No coupon' };
  if (!coupon.is_active) return { discount: 0, applied: false, reason: 'Coupon is inactive' };
  if (coupon.valid_until && new Date(coupon.valid_until).getTime() < now) {
    return { discount: 0, applied: false, reason: 'Coupon has expired' };
  }
  if (coupon.max_uses != null && coupon.used_count >= coupon.max_uses) {
    return { discount: 0, applied: false, reason: 'Coupon usage limit reached' };
  }

  let discount = 0;
  if (coupon.discount_type === 'percent') {
    discount = subtotal * (Math.min(100, Math.max(0, Number(coupon.discount_value))) / 100);
  } else if (coupon.discount_type === 'fixed') {
    discount = Math.min(subtotal, Math.max(0, Number(coupon.discount_value)));
  }

  return { discount: roundMoney(discount), applied: true, code: coupon.code };
}

function calculateInvoiceTotals({ lineItems, coupon = null, availableCredit = 0, now = Date.now() }) {
  const subtotal = roundMoney(
    (lineItems || []).reduce((sum, item) => sum + Number(item.quantity || 1) * Number(item.unit_price || 0), 0)
  );
  const couponResult = applyCoupon(subtotal, coupon, now);
  const afterDiscount = Math.max(0, roundMoney(subtotal - couponResult.discount));
  const creditApplied = roundMoney(Math.min(afterDiscount, Math.max(0, Number(availableCredit || 0))));
  const totalDue = roundMoney(Math.max(0, afterDiscount - creditApplied));

  return {
    subtotal,
    discount_amount: couponResult.discount,
    credit_applied: creditApplied,
    total_due: totalDue,
    coupon_status: couponResult,
  };
}

function shouldSuspendOverdueInvoice(invoice, gracePeriodDays = 7, now = Date.now()) {
  if (!invoice || (invoice.status !== 'unpaid' && invoice.status !== 'overdue')) return false;
  const dueMs = new Date(invoice.due_at).getTime();
  const graceMs = gracePeriodDays * 24 * 60 * 60 * 1000;
  return now > dueMs + graceMs;
}

module.exports = {
  UnconfiguredPaymentProvider,
  roundMoney,
  calculateHourlyCharge,
  applyCoupon,
  calculateInvoiceTotals,
  shouldSuspendOverdueInvoice,
};
