-- Keep customized platform names. Historical migrations are immutable.
ALTER TABLE platform_contact_settings ALTER COLUMN platform_name SET DEFAULT '云速佳';
UPDATE platform_contact_settings SET platform_name = '云速佳' WHERE platform_name IN ('简易装','简艺装');
