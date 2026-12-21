-- Live talks, workshops and Q&A, hosted by a college, a company or the university.
CREATE TABLE `LiveSession` (
  `id` VARCHAR(191) NOT NULL,
  `hostKind` ENUM('COLLEGE', 'COMPANY', 'UNIVERSITY') NOT NULL,
  `tenantId` VARCHAR(191) NULL,
  `collegeId` VARCHAR(191) NULL,
  `companyId` VARCHAR(191) NULL,
  `createdById` VARCHAR(191) NOT NULL,
  `title` VARCHAR(160) NOT NULL,
  `about` TEXT NOT NULL,
  `speaker` VARCHAR(160) NULL,
  `startsAt` DATETIME(3) NOT NULL,
  `durationMin` INTEGER NOT NULL,
  `seats` INTEGER NULL,
  `onlyApplicants` BOOLEAN NOT NULL DEFAULT false,
  `link` VARCHAR(500) NULL,
  `cancelledAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  INDEX `LiveSession_startsAt_idx`(`startsAt`),
  INDEX `LiveSession_collegeId_idx`(`collegeId`),
  INDEX `LiveSession_companyId_idx`(`companyId`),
  INDEX `LiveSession_tenantId_idx`(`tenantId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `LiveSessionSeat` (
  `id` VARCHAR(191) NOT NULL,
  `sessionId` VARCHAR(191) NOT NULL,
  `candidateId` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `LiveSessionSeat_sessionId_candidateId_key`(`sessionId`, `candidateId`),
  INDEX `LiveSessionSeat_candidateId_idx`(`candidateId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `LiveSessionSeat` ADD CONSTRAINT `LiveSessionSeat_sessionId_fkey` FOREIGN KEY (`sessionId`) REFERENCES `LiveSession`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `LiveSessionSeat` ADD CONSTRAINT `LiveSessionSeat_candidateId_fkey` FOREIGN KEY (`candidateId`) REFERENCES `Candidate`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `CallVisit` ADD COLUMN `liveSessionId` VARCHAR(191) NULL;
ALTER TABLE `CallVisit` ADD CONSTRAINT `CallVisit_liveSessionId_fkey` FOREIGN KEY (`liveSessionId`) REFERENCES `LiveSession`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
