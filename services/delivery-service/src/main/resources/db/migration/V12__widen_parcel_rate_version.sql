-- Preserve the full version code accepted by the Pricing service.
ALTER TABLE parcels
    ALTER COLUMN rate_version TYPE VARCHAR(64);
