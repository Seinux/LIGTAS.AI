BEGIN;

ALTER TABLE community_reports
    ADD COLUMN barangay VARCHAR(150),
    ADD COLUMN city VARCHAR(150);

CREATE INDEX community_reports_barangay_city_idx
    ON community_reports (barangay, city);

COMMIT;
