import Stripe from "stripe";

let _stripe: Stripe | null = null;

export function getStripe(): Stripe {
  if (!_stripe) {
    if (!process.env.STRIPE_SECRET_KEY) {
      throw new Error("STRIPE_SECRET_KEY not set");
    }
    _stripe = new Stripe(process.env.STRIPE_SECRET_KEY, {
      apiVersion: "2026-03-25.dahlia",
    });
  }
  return _stripe;
}

export const PLANS = {
  pro_monthly: {
    price: process.env.STRIPE_PRO_MONTHLY_PRICE_ID || "",
    name: "Pro Monthly",
    amount: "$7.99/month",
  },
  pro_yearly: {
    price: process.env.STRIPE_PRO_YEARLY_PRICE_ID || "",
    name: "Pro Yearly",
    amount: "$59.99/year",
  },
};
