-- Existing jobs remain recoverable after rollout. Each new acquisition gets a fresh identity.
ALTER TABLE webhook_deliveries
    ADD COLUMN lease_token UUID;
