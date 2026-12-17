-- Test questions gain the simulation kinds: pick several, sort into groups, put in order.

-- AlterTable
ALTER TABLE `BaselineQuestion` ADD COLUMN `answer` JSON NULL,
    ADD COLUMN `groups` JSON NULL,
    ADD COLUMN `kind` VARCHAR(10) NOT NULL DEFAULT 'one';

