-- Contraintes d'intégrité financière non exprimables dans schema.prisma.
-- À coller dans une migration (voir README, étape "Migrations").
ALTER TABLE "Cheque"  ADD CONSTRAINT "Cheque_amount_positive"   CHECK ("amount" > 0);
ALTER TABLE "Cheque"  ADD CONSTRAINT "Cheque_paid_range"        CHECK ("paidAmount" >= 0 AND "paidAmount" <= "amount");
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_amount_positive"  CHECK ("amount" > 0);
