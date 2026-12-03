-- Payment mode selected at delivery (Cash / UPI / Card), mandatory for new deliveries.
ALTER TABLE "jobs" ADD COLUMN "delivery_payment_mode" "PaymentMode";
