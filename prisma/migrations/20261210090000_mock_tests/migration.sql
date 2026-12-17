-- Tests become one of two kinds, and belong to a stream.
ALTER TABLE `BaselineTest`
    ADD COLUMN `kind` ENUM('STARTING', 'MOCK') NOT NULL DEFAULT 'STARTING',
    ADD COLUMN `stream` VARCHAR(80) NOT NULL DEFAULT 'General',
    ADD COLUMN `level` VARCHAR(20) NULL;

-- CreateIndex
CREATE INDEX `BaselineTest_kind_isActive_idx` ON `BaselineTest`(`kind`, `isActive`);

-- A section is named by the test's author, not picked from four fixed ones.
ALTER TABLE `BaselineQuestion` MODIFY `section` VARCHAR(80) NOT NULL;
UPDATE `BaselineQuestion` SET `section` = CASE `section`
    WHEN 'QUANT' THEN 'Quantitative'
    WHEN 'REASONING' THEN 'Logical reasoning'
    WHEN 'VERBAL' THEN 'Verbal ability'
    WHEN 'TECHNICAL' THEN 'Technical'
    ELSE `section` END;

-- A mock can be taken more than once: attempts are numbered.
ALTER TABLE `BaselineAttempt` ADD COLUMN `number` INTEGER NOT NULL DEFAULT 1;
-- The new unique index first: the foreign key on testId needs one to lean on.
CREATE UNIQUE INDEX `BaselineAttempt_testId_candidateId_number_key` ON `BaselineAttempt`(`testId`, `candidateId`, `number`);
DROP INDEX `BaselineAttempt_testId_candidateId_key` ON `BaselineAttempt`;
