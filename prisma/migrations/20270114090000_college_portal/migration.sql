-- A branded sign-in page for each college: /c/<portalSlug>.
ALTER TABLE `College`
    ADD COLUMN `portalSlug` VARCHAR(40) NULL,
    ADD COLUMN `portalLive` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `logoUrl` VARCHAR(500) NULL,
    ADD COLUMN `brandColor` VARCHAR(7) NULL,
    ADD COLUMN `tagline` VARCHAR(160) NULL,
    ADD COLUMN `supportEmail` VARCHAR(160) NULL,
    ADD COLUMN `supportPhone` VARCHAR(24) NULL,
    ADD COLUMN `officeHours` VARCHAR(120) NULL;

CREATE UNIQUE INDEX `College_portalSlug_key` ON `College`(`portalSlug`);
